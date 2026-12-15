"""Créditos con pagos fijos: alta, calendario, pagos y proyección."""

from __future__ import annotations

from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..dominio import creditos as dominio
from ..dominio.calendario import sumar_meses
from ..esquemas.prestamo import (
    AbonoCrear,
    AbonoLeer,
    CompromisoCredito,
    CreditoActualizar,
    CreditoCrear,
    CreditoLeer,
    PagoCreditoLeer,
    ProyeccionCreditos,
    SimulacionAbono,
    SimulacionPago,
)
from ..modelos import (
    CREDITO_ACTIVO,
    CREDITO_LIQUIDADO,
    AbonoCredito,
    Credito,
    Etiqueta,
    PagoCredito,
)
from .comunes import (
    ahora,
    error_conflicto,
    error_solicitud,
    etiqueta_periodo,
    hoy_local,
    obtener_o_error,
)
from .servicio_cuentas import (
    cuenta_activa_propia,
    cuenta_elegida_o_habitual,
    cuenta_heredable,
)
from .servicio_tarjetas import VENTANA_ANTIDUPLICADO


def _a_calendario(credito: Credito) -> list[dominio.PagoCalculado]:
    """Traduce los pagos guardados al tipo del dominio."""
    return [
        dominio.PagoCalculado(
            numero=p.numero,
            monto_centavos=p.monto_centavos,
            fecha_programada=p.fecha_programada,
            pagado=p.pagado,
            capital_centavos=p.capital_centavos,
            interes_centavos=p.interes_centavos,
            saldo_despues_centavos=p.saldo_despues_centavos,
        )
        for p in credito.pagos
    ]


def a_lectura(credito: Credito, hoy: date | None = None) -> CreditoLeer:
    """Construye la representación de salida con los valores calculados."""
    fecha_hoy = hoy or hoy_local()
    calendario = _a_calendario(credito)
    hechos = dominio.pagos_realizados(calendario)
    siguiente = dominio.proximo_pago(calendario)
    # Un abono es dinero pagado al crédito fuera del calendario: cuenta en lo pagado
    # y en el total, y el capital que amortiza el calendario es lo que el abono dejó.
    abonado = sum(a.monto_centavos for a in credito.abonos)

    return CreditoLeer(
        id=credito.id,
        descripcion=credito.descripcion,
        tipo=credito.tipo,
        institucion=credito.institucion,
        monto_original_centavos=credito.monto_original_centavos,
        num_pagos=credito.num_pagos,
        pago_centavos=credito.pago_centavos,
        tasa_anual_bps=credito.tasa_anual_bps,
        periodicidad=credito.periodicidad,
        fecha_primer_pago=credito.fecha_primer_pago,
        dia_pago_1=credito.dia_pago_1,
        dia_pago_2=credito.dia_pago_2,
        forma_pago=credito.forma_pago,
        cuenta_pago_id=credito.cuenta_pago_id,
        estado=credito.estado,
        etiqueta=credito.etiqueta,
        pagos_realizados=hechos,
        saldo_pendiente_centavos=dominio.saldo_pendiente(calendario),
        total_pagado_centavos=dominio.total_pagado(calendario) + abonado,
        total_a_pagar_centavos=dominio.total_a_pagar(calendario) + abonado,
        interes_total_centavos=dominio.interes_total(
            calendario, credito.monto_original_centavos - abonado
        ),
        capital_pendiente_centavos=dominio.capital_pendiente(calendario),
        porcentaje_avance=round(hechos * 100 / credito.num_pagos, 1),
        fecha_liquidacion=dominio.fecha_liquidacion(calendario),
        proximo_pago_fecha=siguiente.fecha_programada if siguiente else None,
        proximo_pago_centavos=siguiente.monto_centavos if siguiente else None,
        pagos_vencidos=len(dominio.pagos_vencidos(calendario, fecha_hoy)),
        descuenta_de_nomina=credito.forma_pago == dominio.FORMA_DESCUENTO_NOMINA,
        pagos=[PagoCreditoLeer.model_validate(p) for p in credito.pagos],
        abonos=[
            AbonoLeer.model_validate(a)
            for a in sorted(credito.abonos, key=lambda a: (a.fecha, a.id))
        ],
    )


def listar(
    sesion: Session,
    solo_activos: bool = False,
    tipo: str | None = None,
    hoy: date | None = None,
) -> list[CreditoLeer]:
    """Créditos ordenados por urgencia: primero los que tienen pagos vencidos."""
    # Pagos y abonos viajan en la misma consulta: sin esto cada listado hacía una
    # más por relación. Los abonos son pocos, así que el producto cruzado es menor.
    consulta = (
        select(Credito)
        .options(joinedload(Credito.pagos), joinedload(Credito.abonos))
        .order_by(Credito.estado, Credito.fecha_primer_pago.desc())
    )
    if solo_activos:
        consulta = consulta.where(Credito.estado == CREDITO_ACTIVO)
    if tipo is not None:
        consulta = consulta.where(Credito.tipo == tipo)

    lecturas = [a_lectura(c, hoy) for c in sesion.scalars(consulta).unique().all()]
    # Los créditos con pagos atrasados encabezan la lista; después, los que vencen
    # antes. Los liquidados quedan al final.
    return sorted(
        lecturas,
        key=lambda c: (
            c.estado == CREDITO_LIQUIDADO,
            -c.pagos_vencidos,
            c.proximo_pago_fecha or date.max,
        ),
    )


def obtener(sesion: Session, credito_id: int, hoy: date | None = None) -> CreditoLeer:
    """Un crédito con su calendario completo."""
    return a_lectura(obtener_o_error(sesion, Credito, credito_id, "el crédito"), hoy)


def simular(
    monto_original_centavos: int,
    num_pagos: int,
    tasa_anual_bps: int,
    periodicidad: str,
) -> SimulacionPago:
    """Calcula el pago que amortiza un crédito, para proponerlo en la interfaz."""
    try:
        sugerido = dominio.pago_sugerido(
            monto_original_centavos, num_pagos, tasa_anual_bps, periodicidad
        )
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error

    total = sugerido * num_pagos
    return SimulacionPago(
        pago_sugerido_centavos=sugerido,
        total_a_pagar_centavos=total,
        interes_total_centavos=max(0, total - monto_original_centavos),
    )


def crear(sesion: Session, datos: CreditoCrear, hoy: date | None = None) -> CreditoLeer:
    """Da de alta un crédito y materializa su calendario de pagos.

    Admite créditos **ya en curso**: al indicar cuántos pagos se llevan hechos, esos
    nacen marcados y el saldo pendiente refleja solo lo que falta. La fecha del primer
    pago debe ser la original del crédito, no la del próximo pago.
    """
    # Un doble clic no debe generar dos calendarios. La comparación incluye todos
    # los campos que definen el crédito, no solo los descriptivos: al migrar varios
    # créditos de una hoja de cálculo es plausible que dos coincidan en monto, plazo
    # y fecha, y confundirlos haría desaparecer el segundo alta sin decir nada.
    reciente = sesion.scalar(
        select(Credito)
        .where(
            Credito.descripcion == datos.descripcion,
            Credito.monto_original_centavos == datos.monto_original_centavos,
            Credito.num_pagos == datos.num_pagos,
            Credito.fecha_primer_pago == datos.fecha_primer_pago,
            Credito.pago_centavos == datos.pago_centavos,
            Credito.tipo == datos.tipo,
            Credito.institucion == datos.institucion,
            Credito.forma_pago == datos.forma_pago,
            Credito.periodicidad == datos.periodicidad,
            Credito.tasa_anual_bps.is_(datos.tasa_anual_bps)
            if datos.tasa_anual_bps is None
            else Credito.tasa_anual_bps == datos.tasa_anual_bps,
            Credito.creada_en >= ahora() - VENTANA_ANTIDUPLICADO,
        )
        .order_by(Credito.id.desc())
        .limit(1)
    )
    if reciente is not None:
        return a_lectura(reciente, hoy)

    cuenta_pago_id = cuenta_activa_propia(sesion, datos.cuenta_pago_id)
    etiqueta = None
    if datos.etiqueta_id is not None:
        etiqueta = obtener_o_error(sesion, Etiqueta, datos.etiqueta_id, "la etiqueta")
        if not etiqueta.activa:
            raise error_solicitud(
                f"La etiqueta '{etiqueta.nombre}' está desactivada y no puede usarse "
                "en un registro nuevo."
            )

    try:
        calendario = dominio.generar_calendario(
            monto_original_centavos=datos.monto_original_centavos,
            num_pagos=datos.num_pagos,
            pago_centavos=datos.pago_centavos,
            periodicidad=datos.periodicidad,
            fecha_primer_pago=datos.fecha_primer_pago,
            dia_pago_1=datos.dia_pago_1,
            dia_pago_2=datos.dia_pago_2,
            tasa_anual_bps=datos.tasa_anual_bps,
            pagos_realizados=datos.pagos_realizados,
        )
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error

    credito = Credito(
        descripcion=datos.descripcion,
        tipo=datos.tipo,
        institucion=datos.institucion,
        monto_original_centavos=datos.monto_original_centavos,
        num_pagos=datos.num_pagos,
        pago_centavos=datos.pago_centavos,
        tasa_anual_bps=datos.tasa_anual_bps,
        periodicidad=datos.periodicidad,
        fecha_primer_pago=datos.fecha_primer_pago,
        dia_pago_1=datos.dia_pago_1,
        dia_pago_2=datos.dia_pago_2,
        forma_pago=datos.forma_pago,
        pagos_realizados_al_alta=datos.pagos_realizados,
        etiqueta_id=datos.etiqueta_id,
        cuenta_pago_id=cuenta_pago_id,
        estado=CREDITO_ACTIVO,
    )
    credito.pagos = [
        PagoCredito(
            numero=p.numero,
            monto_centavos=p.monto_centavos,
            capital_centavos=p.capital_centavos,
            interes_centavos=p.interes_centavos,
            saldo_despues_centavos=p.saldo_despues_centavos,
            fecha_programada=p.fecha_programada,
            pagado=p.pagado,
            # Los pagos ya hechos al migrar no tienen fecha exacta: se registra la
            # fecha programada correspondiente.
            fecha_pago=p.fecha_programada if p.pagado else None,
        )
        for p in calendario
    ]

    sesion.add(credito)
    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


def actualizar(
    sesion: Session, credito_id: int, datos: CreditoActualizar, hoy: date | None = None
) -> CreditoLeer:
    """Edita los datos descriptivos del crédito; el calendario no se toca."""
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    # Se distingue el campo omitido del enviado en nulo: sin esa distinción no
    # habría forma de **quitarle** la etiqueta a un crédito, solo de cambiarla.
    # Un nulo explícito vacía el campo; omitirlo lo deja intacto. La descripción es
    # la excepción, porque la columna no admite nulos y un crédito sin nombre no
    # se podría distinguir en la lista.
    cambios = datos.model_dump(exclude_unset=True)

    if cambios.get("descripcion") is not None:
        credito.descripcion = cambios["descripcion"]
    if "institucion" in cambios:
        credito.institucion = cambios["institucion"] or ""
    if "etiqueta_id" in cambios:
        if cambios["etiqueta_id"] is not None:
            obtener_o_error(sesion, Etiqueta, cambios["etiqueta_id"], "la etiqueta")
        credito.etiqueta_id = cambios["etiqueta_id"]
    if "cuenta_pago_id" in cambios:
        credito.cuenta_pago_id = cuenta_activa_propia(sesion, cambios["cuenta_pago_id"])

    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


def eliminar(sesion: Session, credito_id: int) -> None:
    """Elimina un crédito y su calendario completo."""
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    sesion.delete(credito)
    sesion.commit()


def _cuenta_del_pago(
    sesion: Session, credito: Credito, cuenta_id: int | None, sin_cuenta: bool
) -> int | None:
    """De qué cuenta sale un pago del calendario.

    Con descuento de nómina, de ninguna: el sueldo ya llega neto y el pago nunca
    pasa por una cuenta. Si no, la elegida, o la habitual del crédito si sigue activa.
    """
    if credito.forma_pago == dominio.FORMA_DESCUENTO_NOMINA or sin_cuenta:
        return None
    if cuenta_id is not None:
        return cuenta_activa_propia(sesion, cuenta_id)
    return cuenta_heredable(sesion, credito.cuenta_pago_id)


def marcar_pago(
    sesion: Session,
    pago_id: int,
    pagado: bool,
    fecha: date | None = None,
    hoy: date | None = None,
    *,
    cuenta_id: int | None = None,
    sin_cuenta: bool = False,
) -> CreditoLeer:
    """Marca o desmarca un pago del calendario.

    Al marcarlo, ``cuenta_id`` elige de dónde salió; sin ella se usa la habitual del
    crédito, y ``sin_cuenta`` lo deja fuera de las cuentas. Al desmarcarlo, la
    cuenta se quita: el dinero ya no salió.
    """
    pago = obtener_o_error(sesion, PagoCredito, pago_id, "el pago del crédito")
    credito = pago.credito

    if pagado:
        pago.cuenta_id = _cuenta_del_pago(sesion, credito, cuenta_id, sin_cuenta)
        pago.pagado = True
        pago.fecha_pago = fecha or hoy_local()
    else:
        pago.pagado = False
        pago.fecha_pago = None
        pago.cuenta_id = None

    credito.estado = (
        CREDITO_LIQUIDADO if all(p.pagado for p in credito.pagos) else CREDITO_ACTIVO
    )
    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


def marcar_pagos_atrasados(
    sesion: Session, credito_id: int, *, hoy: date | None = None
) -> tuple[int, int]:
    """Marca como hechos los pagos pendientes programados antes de ``hoy``.

    Cada uno queda pagado en su fecha programada. Devuelve cuántos se marcaron y
    cuánto suman; si no había atrasados, ``(0, 0)``.
    """
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")

    # El criterio de «atrasado» es el mismo que cuenta los vencidos del crédito.
    numeros = {
        p.numero for p in dominio.pagos_vencidos(_a_calendario(credito), hoy or hoy_local())
    }
    atrasados = [p for p in credito.pagos if p.numero in numeros]
    cuenta_id = _cuenta_del_pago(sesion, credito, None, sin_cuenta=False)
    for pago in atrasados:
        pago.pagado = True
        pago.fecha_pago = pago.fecha_programada
        pago.cuenta_id = cuenta_id

    if atrasados:
        credito.estado = (
            CREDITO_LIQUIDADO if all(p.pagado for p in credito.pagos) else CREDITO_ACTIVO
        )
        sesion.commit()
    return len(atrasados), sum(p.monto_centavos for p in atrasados)


def liquidar(
    sesion: Session, credito_id: int, fecha: date, hoy: date | None = None
) -> CreditoLeer:
    """Liquidación anticipada: marca todos los pagos pendientes como hechos."""
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    if credito.estado == CREDITO_LIQUIDADO:
        raise error_conflicto("Este crédito ya está liquidado.")

    cuenta_id = _cuenta_del_pago(sesion, credito, None, sin_cuenta=False)
    for pago in credito.pagos:
        if not pago.pagado:
            pago.pagado = True
            pago.fecha_pago = fecha
            pago.cuenta_id = cuenta_id

    credito.estado = CREDITO_LIQUIDADO
    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


MENSAJE_PAGOS_FUERA_DE_ORDEN = (
    "Hay pagos registrados fuera de orden; revísalos antes de abonar."
)
MENSAJE_PAGOS_DESPUES_DEL_ABONO = "Desmarca primero los pagos registrados después del abono."
MENSAJE_PAGOS_CAMBIARON = (
    "Los pagos cambiaron desde el abono; déjalos como estaban para deshacerlo."
)


def _pagos_en_orden(credito: Credito) -> bool:
    """Si los pagados son justo los primeros del calendario, sin huecos."""
    pendientes = [p.numero for p in credito.pagos if not p.pagado]
    if not pendientes:
        return True
    primero_pendiente = min(pendientes)
    return all(p.numero < primero_pendiente for p in credito.pagos if p.pagado)


def _resultado_del_abono(
    credito: Credito, monto_centavos: int, modo: str, fecha: date, hoy: date | None
) -> dominio.ResultadoAbono:
    """Valida el abono contra el estado del crédito y calcula cómo queda."""
    if credito.estado == CREDITO_LIQUIDADO:
        raise error_conflicto("Este crédito ya está liquidado.")
    if fecha > (hoy or hoy_local()):
        raise error_solicitud("La fecha del abono no puede ser posterior a hoy.")
    # El dominio supone que lo pagado es un prefijo del calendario: con un pago
    # marcado más adelante que uno pendiente, el capital de base saldría mal.
    if not _pagos_en_orden(credito):
        raise error_conflicto(MENSAJE_PAGOS_FUERA_DE_ORDEN)
    # Deshacer va del último al primero: un abono fechado antes de otro, o antes de
    # un pago ya registrado, no se podría deshacer nunca.
    if credito.abonos:
        ultimo_abono = max(credito.abonos, key=lambda a: a.id)
        if fecha < ultimo_abono.fecha:
            raise error_solicitud(
                "La fecha del abono no puede ser anterior a la del último abono "
                f"({ultimo_abono.fecha.strftime('%d/%m/%Y')})."
            )
    pagados = [p for p in credito.pagos if p.pagado]
    if pagados:
        # Un pago adelantado puede registrarse antes que uno anterior: cuenta el
        # registro más reciente de todos, no solo el del último pago.
        ultimo_pago = max(pagados, key=lambda p: p.numero)
        limite = max(
            ultimo_pago.fecha_programada,
            max(p.fecha_pago or date.min for p in pagados),
        )
        if fecha < limite:
            raise error_solicitud(
                "La fecha del abono no puede ser anterior a tu último pago registrado "
                f"({limite.strftime('%d/%m/%Y')})."
            )
    try:
        return dominio.simular_abono(
            _a_calendario(credito),
            monto_centavos,
            modo,
            fecha,
            credito.tasa_anual_bps,
            credito.periodicidad,
        )
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error


def _reemplazar_pendientes(
    sesion: Session, credito: Credito, nuevos: list[dominio.PagoCalculado]
) -> None:
    """Cambia los pagos no pagados por ``nuevos``, numerados tras el último pagado."""
    pagados = [p for p in credito.pagos if p.pagado]
    ultimo = max((p.numero for p in pagados), default=0)
    credito.pagos = pagados
    # Los pendientes viejos se borran antes de insertar los nuevos: comparten
    # números y `uq_pago_por_credito` no admite que convivan.
    sesion.flush()
    for desplazamiento, pago in enumerate(sorted(nuevos, key=lambda p: p.numero), 1):
        credito.pagos.append(
            PagoCredito(
                numero=ultimo + desplazamiento,
                monto_centavos=pago.monto_centavos,
                capital_centavos=pago.capital_centavos,
                interes_centavos=pago.interes_centavos,
                saldo_despues_centavos=pago.saldo_despues_centavos,
                fecha_programada=pago.fecha_programada,
                pagado=False,
                fecha_pago=None,
            )
        )


def simular_abono(
    sesion: Session,
    credito_id: int,
    monto_centavos: int,
    modo: str,
    fecha: date,
    hoy: date | None = None,
) -> SimulacionAbono:
    """Vista previa de un abono a capital: no guarda nada."""
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    resultado = _resultado_del_abono(credito, monto_centavos, modo, fecha, hoy)
    return SimulacionAbono(
        num_pagos_restantes=sum(1 for p in resultado.calendario if not p.pagado),
        pago_centavos=resultado.pago_centavos,
        fecha_liquidacion=resultado.fecha_liquidacion,
        interes_ahorrado_centavos=resultado.interes_ahorrado_centavos,
    )


def registrar_abono(
    sesion: Session, credito_id: int, datos: AbonoCrear, hoy: date | None = None
) -> CreditoLeer:
    """Registra un abono a capital y regenera los pagos pendientes.

    El abono guarda cómo estaba el calendario (plazo, pago y capital pendiente)
    para que deshacerlo lo deje exactamente igual.
    """
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    # Aun con descuento de nómina: el abono se paga aparte, no sale del sueldo.
    cuenta_id = cuenta_elegida_o_habitual(sesion, datos, credito.cuenta_pago_id)
    resultado = _resultado_del_abono(
        credito, datos.monto_centavos, datos.modo, datos.fecha, hoy
    )

    credito.abonos.append(
        AbonoCredito(
            fecha=datos.fecha,
            monto_centavos=datos.monto_centavos,
            modo=datos.modo,
            cuenta_id=cuenta_id,
            num_pagos_antes=credito.num_pagos,
            pago_centavos_antes=credito.pago_centavos,
            capital_antes_centavos=dominio.capital_pendiente(_a_calendario(credito)),
        )
    )
    _reemplazar_pendientes(
        sesion, credito, [p for p in resultado.calendario if not p.pagado]
    )
    credito.num_pagos = resultado.num_pagos
    credito.pago_centavos = resultado.pago_centavos
    # Si se desmarcaron pagos del alta, reducir el plazo puede dejarlo por debajo de
    # ellos. Es un dato histórico del alta y la base exige que sea menor al plazo.
    credito.pagos_realizados_al_alta = min(
        credito.pagos_realizados_al_alta, credito.num_pagos - 1
    )

    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


def eliminar_ultimo_abono(
    sesion: Session, credito_id: int, hoy: date | None = None
) -> CreditoLeer:
    """Deshace el abono más reciente y deja el calendario como estaba antes de él."""
    credito = obtener_o_error(sesion, Credito, credito_id, "el crédito")
    if not credito.abonos:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Este crédito no tiene abonos que deshacer.",
        )
    abono = max(credito.abonos, key=lambda a: a.id)

    if any(
        p.pagado and p.fecha_pago is not None and p.fecha_pago > abono.fecha
        for p in credito.pagos
    ):
        raise error_conflicto(MENSAJE_PAGOS_DESPUES_DEL_ABONO)
    # Lo pendiente debe ser justo lo que el abono dejó: si se marcó o desmarcó un
    # pago desde entonces, el estado guardado ya no describe este calendario.
    calendario = _a_calendario(credito)
    capital = dominio.capital_pendiente(calendario)
    pagados = dominio.pagos_realizados(calendario)
    if (
        not _pagos_en_orden(credito)
        or capital is None
        or capital + abono.monto_centavos != abono.capital_antes_centavos
        or pagados >= abono.num_pagos_antes
    ):
        raise error_conflicto(MENSAJE_PAGOS_CAMBIARON)

    try:
        fechas = dominio.fechas_de_pago(
            credito.periodicidad,
            credito.fecha_primer_pago,
            abono.num_pagos_antes,
            credito.dia_pago_1,
            credito.dia_pago_2,
        )
        restaurados = dominio.restaurar_pendientes(
            capital_centavos=abono.capital_antes_centavos,
            pago_centavos=abono.pago_centavos_antes,
            fechas=fechas[pagados:],
            primer_numero=pagados + 1,
            tasa_anual_bps=credito.tasa_anual_bps,
            periodicidad=credito.periodicidad,
        )
    except ValueError as error:
        raise error_conflicto(str(error)) from error

    _reemplazar_pendientes(sesion, credito, restaurados)
    credito.num_pagos = abono.num_pagos_antes
    credito.pago_centavos = abono.pago_centavos_antes
    credito.estado = CREDITO_ACTIVO
    credito.abonos.remove(abono)

    sesion.commit()
    sesion.refresh(credito)
    return a_lectura(credito, hoy)


def proyeccion(
    sesion: Session, meses: int = 12, hoy: date | None = None
) -> ProyeccionCreditos:
    """Compromisos de pagos de crédito por mes, de todos los créditos activos."""
    pendientes = sesion.scalars(
        select(PagoCredito).where(PagoCredito.pagado.is_(False))
    ).unique().all()
    return proyeccion_de_pagos(pendientes, meses, hoy)


def proyeccion_de_creditos(
    creditos: list[CreditoLeer], meses: int = 12, hoy: date | None = None
) -> ProyeccionCreditos:
    """Lo mismo que :func:`proyeccion`, a partir de créditos ya cargados.

    Un crédito liquidado no tiene pagos sin hacer, así que basta con los activos.
    """
    pendientes = [p for credito in creditos for p in credito.pagos if not p.pagado]
    return proyeccion_de_pagos(pendientes, meses, hoy)


def proyeccion_de_pagos(
    pendientes, meses: int = 12, hoy: date | None = None
) -> ProyeccionCreditos:
    """Agrupa por mes los pagos pendientes (cualquier objeto con los mismos campos)."""
    fecha_hoy = hoy or hoy_local()

    acumulado: dict[tuple[int, int], list[int]] = {}
    for pago in pendientes:
        clave = (pago.fecha_programada.year, pago.fecha_programada.month)
        registro = acumulado.setdefault(clave, [0, 0])
        registro[0] += pago.monto_centavos
        registro[1] += 1

    compromisos: list[CompromisoCredito] = []
    for desplazamiento in range(meses):
        anio, mes = sumar_meses(fecha_hoy.year, fecha_hoy.month, desplazamiento)
        total, cantidad = acumulado.get((anio, mes), [0, 0])
        compromisos.append(
            CompromisoCredito(
                anio=anio,
                mes=mes,
                etiqueta_periodo=etiqueta_periodo(anio, mes),
                total_centavos=total,
                cantidad_pagos=cantidad,
            )
        )

    return ProyeccionCreditos(
        meses=compromisos,
        total_comprometido_centavos=sum(c.total_centavos for c in compromisos),
        saldo_pendiente_total_centavos=sum(p.monto_centavos for p in pendientes),
        capital_pendiente_total_centavos=sum(
            p.capital_centavos or 0 for p in pendientes if p.capital_centavos is not None
        ),
    )
