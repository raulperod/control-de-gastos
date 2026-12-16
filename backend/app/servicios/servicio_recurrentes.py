"""Movimientos recurrentes: plantillas de nómina y de gastos fijos.

El sistema nunca crea movimientos por su cuenta: calcula qué ocurrencias ya
vencieron y espera la confirmación del usuario, que puede ajustar el monto real
(indispensable para servicios variables como la luz).
"""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import Integer, Select, literal, select, union_all
from sqlalchemy.orm import Session

from ..dominio.recurrencias import (
    ReglaRecurrencia,
    corresponde_al_dia,
    ocurrencias_por_mes,
    pendientes as calcular_pendientes,
    proxima_ocurrencia,
)
from ..esquemas.recurrentes import (
    ConfirmarOcurrencia,
    GastoRecurrenteActualizar,
    GastoRecurrenteCrear,
    GastoRecurrenteLeer,
    IngresoRecurrenteActualizar,
    IngresoRecurrenteCrear,
    IngresoRecurrenteLeer,
    MovimientoParecido,
    OcurrenciaPendiente,
    OmitirOcurrencia,
    PendientesRecurrentes,
)
from ..modelos import (
    METODO_CREDITO,
    Etiqueta,
    Gasto,
    GastoRecurrente,
    Ingreso,
    IngresoRecurrente,
    Tarjeta,
)
from .comunes import error_solicitud, hoy_local, obtener_o_error
from .servicio_cuentas import cuenta_activa_propia, cuenta_elegida_o_habitual


def regla_de_ingreso(plantilla: IngresoRecurrente) -> ReglaRecurrencia:
    """Traduce una plantilla de ingreso a la regla del dominio."""
    if plantilla.periodicidad == "quincenal":
        dias = (plantilla.dia_pago_1, plantilla.dia_pago_2 or 31)
    else:
        dias = (plantilla.dia_pago_1,)
    return ReglaRecurrencia(periodicidad=plantilla.periodicidad, dias=dias)


def regla_de_gasto(plantilla: GastoRecurrente) -> ReglaRecurrencia:
    """Traduce una plantilla de gasto fijo a la regla del dominio."""
    return ReglaRecurrencia(
        periodicidad=plantilla.periodicidad,
        dias=(plantilla.dia_cobro,),
        mes_ancla=plantilla.mes_ancla,
    )


# ------------------------------------------------------------- ingresos recurrentes


def _a_lectura_ingreso(
    plantilla: IngresoRecurrente, hoy: date
) -> IngresoRecurrenteLeer:
    lectura = IngresoRecurrenteLeer.model_validate(plantilla)
    lectura.proxima_ocurrencia = proxima_ocurrencia(regla_de_ingreso(plantilla), hoy)
    return lectura


def listar_ingresos_recurrentes(
    sesion: Session, incluir_inactivas: bool = False, hoy: date | None = None
) -> list[IngresoRecurrenteLeer]:
    """Plantillas de ingreso recurrente."""
    fecha_hoy = hoy or hoy_local()
    consulta = select(IngresoRecurrente).order_by(IngresoRecurrente.descripcion)
    if not incluir_inactivas:
        consulta = consulta.where(IngresoRecurrente.activa.is_(True))
    return [_a_lectura_ingreso(p, fecha_hoy) for p in sesion.scalars(consulta).all()]


def crear_ingreso_recurrente(
    sesion: Session, datos: IngresoRecurrenteCrear, hoy: date | None = None
) -> IngresoRecurrenteLeer:
    """Da de alta una plantilla de ingreso periódico (típicamente la nómina)."""
    cuenta_activa_propia(sesion, datos.cuenta_id)
    plantilla = IngresoRecurrente(**datos.model_dump())
    sesion.add(plantilla)
    sesion.commit()
    sesion.refresh(plantilla)
    return _a_lectura_ingreso(plantilla, hoy or hoy_local())


def actualizar_ingreso_recurrente(
    sesion: Session,
    plantilla_id: int,
    datos: IngresoRecurrenteActualizar,
    hoy: date | None = None,
) -> IngresoRecurrenteLeer:
    """Edita el monto sugerido, la descripción o el estado de una plantilla."""
    plantilla = obtener_o_error(
        sesion, IngresoRecurrente, plantilla_id, "el ingreso recurrente"
    )
    cambios = datos.model_dump(exclude_unset=True)
    if "cuenta_id" in cambios:
        cambios["cuenta_id"] = cuenta_activa_propia(sesion, cambios["cuenta_id"])
    for campo, valor in cambios.items():
        # `monto_centavos_2` y `cuenta_id` son los únicos que admiten nulo: el
        # primero iguala las dos quincenas y el segundo quita la cuenta. En los
        # demás, un nulo significa «no lo toques».
        if valor is not None or campo in ("monto_centavos_2", "cuenta_id"):
            setattr(plantilla, campo, valor)
    sesion.commit()
    sesion.refresh(plantilla)
    return _a_lectura_ingreso(plantilla, hoy or hoy_local())


def eliminar_ingreso_recurrente(sesion: Session, plantilla_id: int) -> None:
    """Elimina una plantilla de ingreso. Los ingresos ya registrados se conservan."""
    plantilla = obtener_o_error(
        sesion, IngresoRecurrente, plantilla_id, "el ingreso recurrente"
    )
    sesion.delete(plantilla)
    sesion.commit()


# ---------------------------------------------------------------- gastos recurrentes


def _a_lectura_gasto(plantilla: GastoRecurrente, hoy: date) -> GastoRecurrenteLeer:
    lectura = GastoRecurrenteLeer.model_validate(plantilla)
    lectura.etiqueta_nombre = plantilla.etiqueta.nombre if plantilla.etiqueta else None
    lectura.etiqueta_color = plantilla.etiqueta.color if plantilla.etiqueta else None
    lectura.proxima_ocurrencia = proxima_ocurrencia(regla_de_gasto(plantilla), hoy)
    return lectura


def listar_gastos_recurrentes(
    sesion: Session, incluir_inactivas: bool = False, hoy: date | None = None
) -> list[GastoRecurrenteLeer]:
    """Servicios y suscripciones registrados."""
    fecha_hoy = hoy or hoy_local()
    consulta = select(GastoRecurrente).order_by(GastoRecurrente.descripcion)
    if not incluir_inactivas:
        consulta = consulta.where(GastoRecurrente.activa.is_(True))
    return [_a_lectura_gasto(p, fecha_hoy) for p in sesion.scalars(consulta).unique().all()]


def crear_gasto_recurrente(
    sesion: Session, datos: GastoRecurrenteCrear, hoy: date | None = None
) -> GastoRecurrenteLeer:
    """Da de alta un servicio o suscripción periódica."""
    if datos.tarjeta_id is not None:
        obtener_o_error(sesion, Tarjeta, datos.tarjeta_id, "la tarjeta")
    if datos.etiqueta_id is not None:
        obtener_o_error(sesion, Etiqueta, datos.etiqueta_id, "la etiqueta")
    valores = datos.model_dump()
    # Un fijo a crédito no sale de ninguna cuenta, igual que un gasto a crédito.
    valores["cuenta_id"] = (
        None
        if datos.metodo_pago == METODO_CREDITO
        else cuenta_activa_propia(sesion, datos.cuenta_id)
    )
    plantilla = GastoRecurrente(**valores)
    sesion.add(plantilla)
    sesion.commit()
    sesion.refresh(plantilla)
    return _a_lectura_gasto(plantilla, hoy or hoy_local())


def actualizar_gasto_recurrente(
    sesion: Session,
    plantilla_id: int,
    datos: GastoRecurrenteActualizar,
    hoy: date | None = None,
) -> GastoRecurrenteLeer:
    """Edita el monto estimado, la etiqueta o el estado de un gasto fijo."""
    plantilla = obtener_o_error(
        sesion, GastoRecurrente, plantilla_id, "el gasto recurrente"
    )
    cambios = datos.model_dump(exclude_unset=True)
    # La etiqueta admite nulo, que la quita; omitida se queda.
    if "etiqueta_id" in cambios:
        etiqueta_id = cambios.pop("etiqueta_id")
        if etiqueta_id is not None:
            obtener_o_error(sesion, Etiqueta, etiqueta_id, "la etiqueta")
        plantilla.etiqueta_id = etiqueta_id
    # La cuenta admite nulo, que la quita; con crédito nunca lleva una.
    if "cuenta_id" in cambios:
        cuenta_id = cambios.pop("cuenta_id")
        plantilla.cuenta_id = (
            None
            if plantilla.metodo_pago == METODO_CREDITO
            else cuenta_activa_propia(sesion, cuenta_id)
        )
    for campo, valor in cambios.items():
        if valor is not None:
            setattr(plantilla, campo, valor)
    sesion.commit()
    sesion.refresh(plantilla)
    return _a_lectura_gasto(plantilla, hoy or hoy_local())


def eliminar_gasto_recurrente(sesion: Session, plantilla_id: int) -> None:
    """Elimina una plantilla de gasto fijo. Los gastos ya registrados se conservan."""
    plantilla = obtener_o_error(
        sesion, GastoRecurrente, plantilla_id, "el gasto recurrente"
    )
    sesion.delete(plantilla)
    sesion.commit()


# ------------------------------------------------------------------------ pendientes


def monto_sugerido_de_ingreso(plantilla: IngresoRecurrente, fecha: date) -> int:
    """Qué monto proponer para esa fecha.

    Muchas nóminas no pagan lo mismo las dos quincenas —la segunda suele traer los
    ajustes del mes—, así que la plantilla puede guardar un monto por quincena. Sin
    el segundo, ambas proponen el primero.

    Si los dos días de pago se recortan al mismo (por ejemplo 29 y 31 en febrero),
    esa única fecha corresponde a ambos y se propone el monto de la **segunda**:
    con un solo cobro en el mes, lo razonable es sugerir el importe que trae los
    ajustes. Solo ocurre con dos días ≥ 29, que es una configuración inusual.
    """
    if plantilla.monto_centavos_2 is None or plantilla.dia_pago_2 is None:
        return plantilla.monto_centavos
    if corresponde_al_dia(fecha, plantilla.dia_pago_2):
        return plantilla.monto_centavos_2
    return plantilla.monto_centavos


# Cuántos días alrededor de la fecha de la ocurrencia se busca un movimiento
# parecido. La nómina a veces llega un día antes o se captura un día después.
DIAS_DE_TOLERANCIA_PARECIDO = 3


def _primer_parecido(
    candidatos, fecha: date, monto: int, descripcion: str
) -> MovimientoParecido | None:
    """El primer candidato a pocos días con el mismo monto o la misma descripción."""
    tolerancia = timedelta(days=DIAS_DE_TOLERANCIA_PARECIDO)
    buscada = descripcion.strip().casefold()
    for movimiento in candidatos:
        if abs(movimiento.fecha - fecha) > tolerancia:
            continue
        if movimiento.monto_centavos == monto or (
            movimiento.descripcion.strip().casefold() == buscada
        ):
            return MovimientoParecido(
                id=movimiento.id,
                fecha=movimiento.fecha,
                descripcion=movimiento.descripcion,
                monto_centavos=movimiento.monto_centavos,
            )
    return None


def movimiento_parecido(
    sesion: Session,
    modelo: type[Ingreso] | type[Gasto],
    columna_plantilla,
    fecha: date,
    monto: int,
    descripcion: str,
) -> MovimientoParecido | None:
    """Un movimiento capturado a mano que parece ser esta ocurrencia.

    Solo cuentan los que no vienen de ninguna plantilla: los que sí vienen ya
    movieron la marca de confirmación y no pueden estar duplicados. Coincide si
    cae a pocos días y tiene el mismo monto o la misma descripción.
    """
    tolerancia = timedelta(days=DIAS_DE_TOLERANCIA_PARECIDO)
    candidatos = sesion.scalars(
        select(modelo)
        .where(
            columna_plantilla.is_(None),
            modelo.fecha >= fecha - tolerancia,
            modelo.fecha <= fecha + tolerancia,
        )
        .order_by(modelo.fecha, modelo.id)
    ).unique().all()
    return _primer_parecido(candidatos, fecha, monto, descripcion)


def movimientos_parecidos(
    sesion: Session,
    modelo: type[Ingreso] | type[Gasto],
    columna_plantilla,
    ocurrencias: list[tuple[date, int, str]],
) -> list[MovimientoParecido | None]:
    """Lo mismo que :func:`movimiento_parecido` para varias ocurrencias, en una consulta.

    Devuelve un resultado por ocurrencia, en el mismo orden. Lee solo las columnas
    que hacen falta: las etiquetas del gasto no intervienen en el parecido.
    """
    if not ocurrencias:
        return []
    candidatos = sesion.execute(
        _candidatos_parecidos(modelo, columna_plantilla, ocurrencias, 0).order_by(
            modelo.fecha, modelo.id
        )
    ).all()
    return [
        _primer_parecido(candidatos, fecha, monto, descripcion)
        for fecha, monto, descripcion in ocurrencias
    ]


def _candidatos_parecidos(
    modelo: type[Ingreso] | type[Gasto],
    columna_plantilla,
    ocurrencias: list[tuple[date, int, str]],
    tipo: int,
) -> Select:
    """Movimientos sin plantilla en la ventana que cubre todas las ocurrencias."""
    tolerancia = timedelta(days=DIAS_DE_TOLERANCIA_PARECIDO)
    primera = min(fecha for fecha, _, _ in ocurrencias) - tolerancia
    ultima = max(fecha for fecha, _, _ in ocurrencias) + tolerancia
    return select(
        literal(tipo, Integer).label("tipo"),
        modelo.id.label("id"),
        modelo.fecha.label("fecha"),
        modelo.descripcion.label("descripcion"),
        modelo.monto_centavos.label("monto_centavos"),
    ).where(
        columna_plantilla.is_(None),
        modelo.fecha >= primera,
        modelo.fecha <= ultima,
    )


_INGRESO, _GASTO = 0, 1


def parecidos_de_ingresos_y_gastos(
    sesion: Session,
    ocurrencias_ingreso: list[tuple[date, int, str]],
    ocurrencias_gasto: list[tuple[date, int, str]],
) -> tuple[list[MovimientoParecido | None], list[MovimientoParecido | None]]:
    """:func:`movimientos_parecidos` de ingresos y de gastos, en una sola consulta."""
    if not ocurrencias_ingreso or not ocurrencias_gasto:
        return (
            movimientos_parecidos(
                sesion, Ingreso, Ingreso.ingreso_recurrente_id, ocurrencias_ingreso
            ),
            movimientos_parecidos(sesion, Gasto, Gasto.gasto_recurrente_id, ocurrencias_gasto),
        )
    union = union_all(
        _candidatos_parecidos(
            Ingreso, Ingreso.ingreso_recurrente_id, ocurrencias_ingreso, _INGRESO
        ),
        _candidatos_parecidos(Gasto, Gasto.gasto_recurrente_id, ocurrencias_gasto, _GASTO),
    ).subquery()
    filas = sesion.execute(
        select(union).order_by(union.c.tipo, union.c.fecha, union.c.id)
    ).all()
    candidatos = {
        tipo: [f for f in filas if f.tipo == tipo] for tipo in (_INGRESO, _GASTO)
    }
    return (
        [_primer_parecido(candidatos[_INGRESO], *o) for o in ocurrencias_ingreso],
        [_primer_parecido(candidatos[_GASTO], *o) for o in ocurrencias_gasto],
    )


def obtener_pendientes(sesion: Session, hoy: date | None = None) -> PendientesRecurrentes:
    """Ocurrencias vencidas que esperan confirmación, ingresos y gastos."""
    fecha_hoy = hoy or hoy_local()

    plantillas_ingreso = sesion.scalars(
        select(IngresoRecurrente).where(IngresoRecurrente.activa.is_(True))
    ).all()
    vencidas_ingreso = [
        (plantilla, fecha, monto_sugerido_de_ingreso(plantilla, fecha))
        for plantilla in plantillas_ingreso
        for fecha in calcular_pendientes(
            regla_de_ingreso(plantilla),
            hoy=fecha_hoy,
            inicio=plantilla.fecha_inicio,
            ultima_confirmacion=plantilla.ultima_confirmacion,
        )
    ]

    plantillas_gasto = sesion.scalars(
        select(GastoRecurrente).where(GastoRecurrente.activa.is_(True))
    ).unique().all()
    vencidas_gasto = [
        (plantilla, fecha)
        for plantilla in plantillas_gasto
        for fecha in calcular_pendientes(
            regla_de_gasto(plantilla),
            hoy=fecha_hoy,
            inicio=plantilla.fecha_inicio,
            ultima_confirmacion=plantilla.ultima_confirmacion,
        )
    ]
    parecidos_ingreso, parecidos_gasto = parecidos_de_ingresos_y_gastos(
        sesion,
        [(fecha, monto, p.descripcion) for p, fecha, monto in vencidas_ingreso],
        [(fecha, p.monto_centavos, p.descripcion) for p, fecha in vencidas_gasto],
    )
    ingresos = [
        OcurrenciaPendiente(
            recurrente_id=plantilla.id,
            descripcion=plantilla.descripcion,
            fecha=fecha,
            monto_sugerido_centavos=monto,
            dias_de_retraso=(fecha_hoy - fecha).days,
            parecido=parecido,
        )
        for (plantilla, fecha, monto), parecido in zip(
            vencidas_ingreso, parecidos_ingreso, strict=True
        )
    ]
    gastos = [
        OcurrenciaPendiente(
            recurrente_id=plantilla.id,
            descripcion=plantilla.descripcion,
            fecha=fecha,
            monto_sugerido_centavos=plantilla.monto_centavos,
            dias_de_retraso=(fecha_hoy - fecha).days,
            parecido=parecido,
        )
        for (plantilla, fecha), parecido in zip(
            vencidas_gasto, parecidos_gasto, strict=True
        )
    ]

    ingresos.sort(key=lambda o: o.fecha)
    gastos.sort(key=lambda o: o.fecha)

    return PendientesRecurrentes(
        ingresos=ingresos,
        gastos=gastos,
        total_ingresos_centavos=sum(o.monto_sugerido_centavos for o in ingresos),
        total_gastos_centavos=sum(o.monto_sugerido_centavos for o in gastos),
    )


def _validar_orden_de_confirmacion(
    pendientes_de_la_plantilla: list[date], fecha: date, nombre: str
) -> None:
    """Exige confirmar la ocurrencia más antigua primero.

    ``ultima_confirmacion`` es una sola marca de agua: confirmar una fecha reciente
    saltaría en silencio todas las anteriores. Si alguien no abrió la aplicación en
    un mes, esas ocurrencias son reales y no pueden desaparecer sin aviso.
    """
    if not pendientes_de_la_plantilla:
        raise error_solicitud(
            f"No hay {nombre} pendientes de confirmar para esa fecha. "
            "Actualiza la lista de pendientes."
        )
    mas_antigua = pendientes_de_la_plantilla[0]
    if fecha != mas_antigua:
        raise error_solicitud(
            f"Confirma primero {nombre} del {mas_antigua.strftime('%d/%m/%Y')}, "
            "que es la ocurrencia pendiente más antigua."
        )


def confirmar_ingreso(
    sesion: Session, plantilla_id: int, datos: ConfirmarOcurrencia, hoy: date | None = None
) -> Ingreso:
    """Registra el ingreso de una ocurrencia pendiente y avanza la confirmación.

    Sin ``cuenta_id`` en la petición, el ingreso entra a la cuenta de la plantilla
    si sigue activa; con ella en nulo, a ninguna.
    """
    plantilla = obtener_o_error(
        sesion, IngresoRecurrente, plantilla_id, "el ingreso recurrente"
    )
    cuenta_id = cuenta_elegida_o_habitual(sesion, datos, plantilla.cuenta_id)
    if plantilla.ultima_confirmacion and datos.fecha <= plantilla.ultima_confirmacion:
        raise error_solicitud(
            "Esa quincena ya se había confirmado. Actualiza la lista de pendientes."
        )

    _validar_orden_de_confirmacion(
        calcular_pendientes(
            regla_de_ingreso(plantilla),
            hoy=max(hoy or hoy_local(), datos.fecha),
            inicio=plantilla.fecha_inicio,
            ultima_confirmacion=plantilla.ultima_confirmacion,
        ),
        datos.fecha,
        "el periodo",
    )

    ingreso = Ingreso(
        fecha=datos.fecha,
        tipo=plantilla.tipo,
        monto_centavos=datos.monto_centavos,
        descripcion=plantilla.descripcion,
        cuenta_id=cuenta_id,
        ingreso_recurrente_id=plantilla.id,
    )
    sesion.add(ingreso)
    plantilla.ultima_confirmacion = datos.fecha
    sesion.commit()
    sesion.refresh(ingreso)
    return ingreso


def confirmar_gasto(
    sesion: Session, plantilla_id: int, datos: ConfirmarOcurrencia, hoy: date | None = None
) -> Gasto:
    """Registra el gasto de una ocurrencia pendiente y avanza la confirmación.

    La cuenta se elige igual que al confirmar un ingreso, salvo con crédito: esa
    compra no sale de ninguna cuenta.
    """
    plantilla = obtener_o_error(
        sesion, GastoRecurrente, plantilla_id, "el gasto recurrente"
    )
    cuenta_id = (
        None
        if plantilla.metodo_pago == METODO_CREDITO
        else cuenta_elegida_o_habitual(sesion, datos, plantilla.cuenta_id)
    )
    if plantilla.ultima_confirmacion and datos.fecha <= plantilla.ultima_confirmacion:
        raise error_solicitud(
            "Ese periodo ya se había confirmado. Actualiza la lista de pendientes."
        )

    _validar_orden_de_confirmacion(
        calcular_pendientes(
            regla_de_gasto(plantilla),
            hoy=max(hoy or hoy_local(), datos.fecha),
            inicio=plantilla.fecha_inicio,
            ultima_confirmacion=plantilla.ultima_confirmacion,
        ),
        datos.fecha,
        "el cobro",
    )

    gasto = Gasto(
        fecha=datos.fecha,
        descripcion=plantilla.descripcion,
        monto_centavos=datos.monto_centavos,
        metodo_pago=plantilla.metodo_pago,
        tarjeta_id=plantilla.tarjeta_id,
        cuenta_id=cuenta_id,
        gasto_recurrente_id=plantilla.id,
        etiquetas=[plantilla.etiqueta] if plantilla.etiqueta else [],
    )
    sesion.add(gasto)
    plantilla.ultima_confirmacion = datos.fecha
    sesion.commit()
    sesion.refresh(gasto)
    return gasto


def _omitir(
    sesion: Session,
    plantilla: IngresoRecurrente | GastoRecurrente,
    regla: ReglaRecurrencia,
    datos: OmitirOcurrencia,
    hoy: date | None,
    nombre: str,
) -> None:
    """Avanza la marca de agua sin registrar nada.

    Es para lo que ya se capturó a mano: confirmarlo lo duplicaría, y dejarlo
    pendiente lo sumaría otra vez en las proyecciones. Obedece el mismo orden que
    confirmar, porque la marca de agua es la misma.
    """
    if plantilla.ultima_confirmacion and datos.fecha <= plantilla.ultima_confirmacion:
        raise error_solicitud(
            f"Ya se había atendido {nombre} de esa fecha. Actualiza la lista de pendientes."
        )
    _validar_orden_de_confirmacion(
        calcular_pendientes(
            regla,
            hoy=max(hoy or hoy_local(), datos.fecha),
            inicio=plantilla.fecha_inicio,
            ultima_confirmacion=plantilla.ultima_confirmacion,
        ),
        datos.fecha,
        nombre,
    )
    plantilla.ultima_confirmacion = datos.fecha
    sesion.commit()


def omitir_ingreso(
    sesion: Session, plantilla_id: int, datos: OmitirOcurrencia, hoy: date | None = None
) -> None:
    """Da por atendido un periodo de nómina que ya se capturó a mano."""
    plantilla = obtener_o_error(
        sesion, IngresoRecurrente, plantilla_id, "el ingreso recurrente"
    )
    _omitir(sesion, plantilla, regla_de_ingreso(plantilla), datos, hoy, "el periodo")


def omitir_gasto(
    sesion: Session, plantilla_id: int, datos: OmitirOcurrencia, hoy: date | None = None
) -> None:
    """Da por atendido un cobro que ya se capturó a mano."""
    plantilla = obtener_o_error(
        sesion, GastoRecurrente, plantilla_id, "el gasto recurrente"
    )
    _omitir(sesion, plantilla, regla_de_gasto(plantilla), datos, hoy, "el cobro")


def total_mensual_comprometido(sesion: Session, anio: int, mes: int) -> int:
    """Suma de los gastos fijos que se cobran en un mes concreto."""
    plantillas = sesion.scalars(
        select(GastoRecurrente).where(GastoRecurrente.activa.is_(True))
    ).unique().all()
    return sum(
        p.monto_centavos * ocurrencias_por_mes(regla_de_gasto(p), anio, mes)
        for p in plantillas
    )
