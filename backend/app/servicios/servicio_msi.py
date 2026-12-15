"""Compras a Meses Sin Intereses: alta, calendario, pagos y proyección."""

from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..dominio import msi as dominio_msi
from ..esquemas.credito import (
    CompraMSIActualizar,
    CompraMSICrear,
    CompraMSILeer,
    CompromisoMensual,
    MensualidadLeer,
    ProyeccionMSI,
    SimulacionMSI,
)
from ..modelos import (
    ESTADO_ACTIVA,
    ESTADO_LIQUIDADA,
    CompraMSI,
    MensualidadMSI,
    Tarjeta,
)
from .comunes import (
    ahora,
    error_conflicto,
    error_solicitud,
    etiqueta_periodo,
    hoy_local,
    obtener_o_error,
    resolver_etiquetas,
)
from ..dominio.calendario import sumar_meses
from .servicio_tarjetas import VENTANA_ANTIDUPLICADO


def _a_calendario(compra: CompraMSI) -> list[dominio_msi.MensualidadCalculada]:
    """Traduce las mensualidades guardadas al tipo del dominio."""
    return [
        dominio_msi.MensualidadCalculada(
            numero=m.numero,
            monto_centavos=m.monto_centavos,
            fecha_corte=m.fecha_corte,
            pagada=m.pagada,
        )
        for m in compra.mensualidades
    ]


def a_lectura(compra: CompraMSI) -> CompraMSILeer:
    """Construye la representación de salida con los valores calculados."""
    calendario = _a_calendario(compra)
    return CompraMSILeer(
        id=compra.id,
        tarjeta_id=compra.tarjeta_id,
        tarjeta_alias=compra.tarjeta.alias if compra.tarjeta else None,
        descripcion=compra.descripcion,
        monto_total_centavos=compra.monto_total_centavos,
        num_meses=compra.num_meses,
        fecha_compra=compra.fecha_compra,
        estado=compra.estado,
        etiquetas=compra.etiquetas,
        # Mensualidad de referencia: el reparto base. La primera puede llevar unos
        # centavos más (el residuo), y eso se ve en el detalle del calendario.
        mensualidad_centavos=compra.monto_total_centavos // compra.num_meses,
        mensualidades_pagadas=dominio_msi.mensualidades_pagadas(calendario),
        saldo_pendiente_centavos=dominio_msi.saldo_pendiente(calendario),
        total_pagado_centavos=dominio_msi.total_pagado(calendario),
        fecha_liquidacion=dominio_msi.fecha_liquidacion(calendario),
        mensualidades=[MensualidadLeer.model_validate(m) for m in compra.mensualidades],
    )


def listar(
    sesion: Session, solo_activas: bool = False, tarjeta_id: int | None = None
) -> list[CompraMSILeer]:
    """Compras a MSI, de la más reciente a la más antigua."""
    consulta = select(CompraMSI).order_by(CompraMSI.fecha_compra.desc(), CompraMSI.id.desc())
    if solo_activas:
        consulta = consulta.where(CompraMSI.estado == ESTADO_ACTIVA)
    if tarjeta_id is not None:
        consulta = consulta.where(CompraMSI.tarjeta_id == tarjeta_id)
    return [a_lectura(c) for c in sesion.scalars(consulta).unique().all()]


def obtener(sesion: Session, compra_id: int) -> CompraMSILeer:
    """Una compra con su calendario completo."""
    return a_lectura(obtener_o_error(sesion, CompraMSI, compra_id, "la compra a MSI"))


def crear(sesion: Session, datos: CompraMSICrear) -> CompraMSILeer:
    """Da de alta una compra a MSI y materializa su calendario de mensualidades.

    Admite compras **ya en curso**: al indicar cuántas mensualidades se llevan
    pagadas, esas nacen marcadas y el saldo pendiente refleja solo lo que falta.
    """
    tarjeta = obtener_o_error(sesion, Tarjeta, datos.tarjeta_id, "la tarjeta")
    if not tarjeta.activa:
        raise error_solicitud(
            f"La tarjeta '{tarjeta.alias}' está desactivada y no admite compras nuevas."
        )

    # Un doble clic no debe generar dos calendarios: si acaba de registrarse una
    # compra idéntica, se devuelve esa.
    reciente = sesion.scalar(
        select(CompraMSI)
        .where(
            CompraMSI.tarjeta_id == datos.tarjeta_id,
            CompraMSI.descripcion == datos.descripcion,
            CompraMSI.monto_total_centavos == datos.monto_total_centavos,
            CompraMSI.num_meses == datos.num_meses,
            CompraMSI.fecha_compra == datos.fecha_compra,
            CompraMSI.creada_en >= ahora() - VENTANA_ANTIDUPLICADO,
        )
        .order_by(CompraMSI.id.desc())
    )
    if reciente is not None:
        return a_lectura(reciente)

    etiquetas = resolver_etiquetas(sesion, datos.etiquetas, solo_activas=True)

    try:
        calendario = dominio_msi.generar_calendario(
            monto_total_centavos=datos.monto_total_centavos,
            num_meses=datos.num_meses,
            fecha_compra=datos.fecha_compra,
            dia_corte=tarjeta.dia_corte,
            meses_pagados=datos.meses_pagados,
        )
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error

    compra = CompraMSI(
        tarjeta_id=datos.tarjeta_id,
        descripcion=datos.descripcion,
        monto_total_centavos=datos.monto_total_centavos,
        num_meses=datos.num_meses,
        fecha_compra=datos.fecha_compra,
        meses_pagados_al_alta=datos.meses_pagados,
        estado=ESTADO_ACTIVA,
        etiquetas=etiquetas,
    )
    compra.mensualidades = [
        MensualidadMSI(
            numero=m.numero,
            monto_centavos=m.monto_centavos,
            fecha_corte=m.fecha_corte,
            pagada=m.pagada,
            # Las mensualidades ya pagadas al migrar no tienen fecha de pago exacta:
            # se registra la fecha del corte correspondiente.
            fecha_pago=m.fecha_corte if m.pagada else None,
        )
        for m in calendario
    ]

    sesion.add(compra)
    sesion.commit()
    sesion.refresh(compra)
    return a_lectura(compra)


def _rehacer_calendario(
    sesion: Session,
    compra: CompraMSI,
    tarjeta_id: int,
    monto_total_centavos: int,
    num_meses: int,
    fecha_compra: date,
) -> None:
    """Vuelve a calcular el calendario de una compra que ya existe.

    Se conserva **cuántas** mensualidades estaban pagadas, no cuáles: el calendario
    nuevo marca las primeras, que es el mismo criterio con el que se dan de alta las
    compras ya en curso. La fecha de pago de cada una se arrastra en la misma
    posición, para no perder cuándo se pagó.
    """
    # Una mensualidad ligada a un pago de tarjeta representa dinero que de verdad
    # salió. Reescribir su monto descuadraría el periodo de esa tarjeta, así que se
    # exige deshacer el pago primero en vez de corromper el histórico en silencio.
    cubiertas = sum(1 for m in compra.mensualidades if m.pago_tarjeta_id is not None)
    if cubiertas:
        raise error_solicitud(
            "No se puede rehacer el calendario: "
            + (
                "1 mensualidad ya quedó cubierta"
                if cubiertas == 1
                else f"{cubiertas} mensualidades ya quedaron cubiertas"
            )
            + " por un pago a la tarjeta. Elimina ese pago desde el detalle de la "
            "tarjeta y vuelve a intentarlo."
        )

    pagadas = sum(1 for m in compra.mensualidades if m.pagada)
    if pagadas >= num_meses:
        raise error_solicitud(
            "Esta compra ya tiene "
            + ("1 mensualidad pagada" if pagadas == 1 else f"{pagadas} mensualidades pagadas")
            + f", así que el plazo nuevo tiene que ser mayor que {pagadas}."
        )

    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    if not tarjeta.activa:
        raise error_solicitud(
            f"La tarjeta '{tarjeta.alias}' está desactivada y no admite compras."
        )

    fechas_de_pago = [m.fecha_pago for m in compra.mensualidades]

    try:
        calendario = dominio_msi.generar_calendario(
            monto_total_centavos=monto_total_centavos,
            num_meses=num_meses,
            fecha_compra=fecha_compra,
            dia_corte=tarjeta.dia_corte,
            meses_pagados=pagadas,
        )
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error

    compra.tarjeta_id = tarjeta_id
    compra.monto_total_centavos = monto_total_centavos
    compra.num_meses = num_meses
    compra.fecha_compra = fecha_compra

    # Las viejas se borran y se vuelca antes de insertar las nuevas: solo puede
    # haber un (compra, número), y en un único volcado SQLAlchemy insertaría la
    # número 1 nueva antes de haber borrado la vieja.
    compra.mensualidades.clear()
    sesion.flush()

    def fecha_de_pago(indice: int, pagada: bool) -> date | None:
        if not pagada:
            return None
        anterior = fechas_de_pago[indice] if indice < len(fechas_de_pago) else None
        # Si la que había se perdió, se usa la del corte, igual que al dar de alta
        # una compra que ya venía en curso.
        return anterior or calendario[indice].fecha_corte

    compra.mensualidades = [
        MensualidadMSI(
            numero=m.numero,
            monto_centavos=m.monto_centavos,
            fecha_corte=m.fecha_corte,
            pagada=m.pagada,
            fecha_pago=fecha_de_pago(indice, m.pagada),
        )
        for indice, m in enumerate(calendario)
    ]
    compra.estado = (
        ESTADO_LIQUIDADA if all(m.pagada for m in compra.mensualidades) else ESTADO_ACTIVA
    )


def actualizar(
    sesion: Session, compra_id: int, datos: CompraMSIActualizar
) -> CompraMSILeer:
    """Edita una compra. Si cambia algo que define el calendario, se rehace."""
    compra = obtener_o_error(sesion, CompraMSI, compra_id, "la compra a MSI")
    cambios = datos.model_dump(exclude_unset=True)

    if cambios.get("descripcion") is not None:
        compra.descripcion = cambios["descripcion"]
    if cambios.get("etiquetas") is not None:
        compra.etiquetas = resolver_etiquetas(
            sesion, cambios["etiquetas"], solo_activas=False
        )

    # Solo se rehace el calendario si de verdad cambió alguno de los cuatro campos
    # que lo determinan: reenviar los mismos valores no debe borrar nada.
    tarjeta_id = cambios.get("tarjeta_id") or compra.tarjeta_id
    monto = cambios.get("monto_total_centavos") or compra.monto_total_centavos
    plazo = cambios.get("num_meses") or compra.num_meses
    fecha = cambios.get("fecha_compra") or compra.fecha_compra

    if (
        tarjeta_id != compra.tarjeta_id
        or monto != compra.monto_total_centavos
        or plazo != compra.num_meses
        or fecha != compra.fecha_compra
    ):
        _rehacer_calendario(sesion, compra, tarjeta_id, monto, plazo, fecha)

    sesion.commit()
    sesion.refresh(compra)
    return a_lectura(compra)


def eliminar(sesion: Session, compra_id: int) -> None:
    """Elimina una compra y su calendario completo."""
    compra = obtener_o_error(sesion, CompraMSI, compra_id, "la compra a MSI")
    sesion.delete(compra)
    sesion.commit()


# ------------------------------------------------------------------- mensualidades


def marcar_mensualidad(
    sesion: Session, mensualidad_id: int, pagada: bool, fecha: date | None = None
) -> CompraMSILeer:
    """Marca o desmarca una mensualidad como pagada."""
    mensualidad = obtener_o_error(
        sesion, MensualidadMSI, mensualidad_id, "la mensualidad"
    )
    compra = mensualidad.compra

    if pagada:
        mensualidad.pagada = True
        mensualidad.fecha_pago = fecha or hoy_local()
    else:
        mensualidad.pagada = False
        mensualidad.fecha_pago = None
        mensualidad.pago_tarjeta_id = None

    compra.estado = (
        ESTADO_LIQUIDADA if all(m.pagada for m in compra.mensualidades) else ESTADO_ACTIVA
    )
    sesion.commit()
    sesion.refresh(compra)
    return a_lectura(compra)


def liquidar(sesion: Session, compra_id: int, fecha: date) -> CompraMSILeer:
    """Liquidación anticipada: marca todas las mensualidades pendientes como pagadas."""
    compra = obtener_o_error(sesion, CompraMSI, compra_id, "la compra a MSI")
    if compra.estado == ESTADO_LIQUIDADA:
        raise error_conflicto("Esta compra ya está liquidada.")

    for mensualidad in compra.mensualidades:
        if not mensualidad.pagada:
            mensualidad.pagada = True
            mensualidad.fecha_pago = fecha

    compra.estado = ESTADO_LIQUIDADA
    sesion.commit()
    sesion.refresh(compra)
    return a_lectura(compra)


# --------------------------------------------------------------------- proyección


def simular(monto_total_centavos: int, num_meses: int) -> SimulacionMSI:
    """Cómo quedaría repartida una compra, sin darla de alta."""
    try:
        montos = dominio_msi.calcular_montos(monto_total_centavos, num_meses)
    except (ValueError, TypeError) as error:
        raise error_solicitud(str(error)) from error

    return SimulacionMSI(
        primera_mensualidad_centavos=montos[0],
        # Con dos meses o más siempre hay una segunda; el residuo va en la primera.
        demas_mensualidades_centavos=montos[-1],
        num_meses=num_meses,
    )


def proyeccion(
    sesion: Session, meses: int = 12, hoy: date | None = None
) -> ProyeccionMSI:
    """Compromisos de mensualidades MSI por mes, de todas las tarjetas.

    Responde a la pregunta "cuánto de mi ingreso futuro ya está comprometido".
    """
    pendientes = sesion.scalars(
        select(MensualidadMSI).where(MensualidadMSI.pagada.is_(False))
    ).unique().all()
    return proyeccion_de_pendientes(
        [(m.fecha_corte, m.monto_centavos) for m in pendientes], meses, hoy
    )


def proyeccion_de_pendientes(
    pendientes: list[tuple[date, int]], meses: int = 12, hoy: date | None = None
) -> ProyeccionMSI:
    """Lo mismo que :func:`proyeccion`, de mensualidades no pagadas ya leídas.

    Cada una es ``(fecha_corte, monto_centavos)``.
    """
    fecha_hoy = hoy or hoy_local()

    acumulado: dict[tuple[int, int], list[int]] = {}
    for fecha_corte, monto in pendientes:
        clave = (fecha_corte.year, fecha_corte.month)
        registro = acumulado.setdefault(clave, [0, 0])
        registro[0] += monto
        registro[1] += 1

    # Se recorre el horizonte completo para incluir también los meses sin compromiso:
    # un hueco en la gráfica es información útil.
    compromisos: list[CompromisoMensual] = []
    for desplazamiento in range(meses):
        anio, mes = sumar_meses(fecha_hoy.year, fecha_hoy.month, desplazamiento)
        total, cantidad = acumulado.get((anio, mes), [0, 0])
        compromisos.append(
            CompromisoMensual(
                anio=anio,
                mes=mes,
                etiqueta_periodo=etiqueta_periodo(anio, mes),
                total_centavos=total,
                cantidad_mensualidades=cantidad,
            )
        )

    return ProyeccionMSI(
        meses=compromisos,
        total_comprometido_centavos=sum(c.total_centavos for c in compromisos),
        saldo_pendiente_total_centavos=sum(monto for _, monto in pendientes),
    )
