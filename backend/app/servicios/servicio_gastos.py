"""Registro, búsqueda y edición de gastos."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from ..base_datos import MENSAJE_SIN_USUARIO
from ..esquemas.movimientos import (
    DescripcionReciente,
    FiltrosGastos,
    GastoActualizar,
    GastoCrear,
    GastoLeer,
    PaginaGastos,
)
from ..modelos import METODO_CREDITO, Gasto, Tarjeta, gasto_etiqueta
from .comunes import error_solicitud, obtener_o_error, resolver_etiquetas
from .consultas import suma_centavos
from .servicio_cuentas import cuenta_activa_propia


def a_lectura(gasto: Gasto) -> GastoLeer:
    """Convierte el modelo a su representación de salida."""
    return GastoLeer(
        id=gasto.id,
        fecha=gasto.fecha,
        descripcion=gasto.descripcion,
        monto_centavos=gasto.monto_centavos,
        metodo_pago=gasto.metodo_pago,
        tarjeta_id=gasto.tarjeta_id,
        tarjeta_alias=gasto.tarjeta.alias if gasto.tarjeta else None,
        cuenta_id=gasto.cuenta_id,
        gasto_recurrente_id=gasto.gasto_recurrente_id,
        etiquetas=gasto.etiquetas,
    )


def _aplicar_filtros(consulta, filtros: FiltrosGastos):
    """Aplica los filtros de búsqueda a una consulta de gastos."""
    if filtros.desde is not None:
        consulta = consulta.where(Gasto.fecha >= filtros.desde)
    if filtros.hasta is not None:
        consulta = consulta.where(Gasto.fecha <= filtros.hasta)
    if filtros.metodo_pago is not None:
        consulta = consulta.where(Gasto.metodo_pago == filtros.metodo_pago)
    if filtros.tarjeta_id is not None:
        consulta = consulta.where(Gasto.tarjeta_id == filtros.tarjeta_id)
    if filtros.monto_min_centavos is not None:
        consulta = consulta.where(Gasto.monto_centavos >= filtros.monto_min_centavos)
    if filtros.monto_max_centavos is not None:
        consulta = consulta.where(Gasto.monto_centavos <= filtros.monto_max_centavos)
    if filtros.texto:
        # Se escapan los comodines de LIKE para que buscar «50%» o «a_b» encuentre
        # justamente eso y no cualquier texto.
        literal = (
            filtros.texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        )
        consulta = consulta.where(Gasto.descripcion.ilike(f"%{literal}%", escape="\\"))
    if filtros.etiquetas:
        # Un gasto coincide si tiene al menos una de las etiquetas solicitadas.
        subconsulta = (
            select(gasto_etiqueta.c.gasto_id)
            .where(gasto_etiqueta.c.etiqueta_id.in_(filtros.etiquetas))
            .distinct()
        )
        consulta = consulta.where(Gasto.id.in_(subconsulta))
    return consulta


_COLUMNAS_ORDEN = {
    "fecha": Gasto.fecha,
    # Sin distinguir mayúsculas: «oxxo» y «OXXO» van juntos, no en extremos.
    "descripcion": func.lower(Gasto.descripcion),
    "monto": Gasto.monto_centavos,
}


def listar(sesion: Session, filtros: FiltrosGastos) -> PaginaGastos:
    """Gastos que cumplen los filtros, por omisión del más reciente al más antiguo.

    El orden se aplica en la consulta y no en la pantalla: con paginación, ordenar
    solo la página visible dejaría fuera el gasto más caro si está en la página 3.
    """
    if (
        filtros.monto_min_centavos is not None
        and filtros.monto_max_centavos is not None
        and filtros.monto_min_centavos > filtros.monto_max_centavos
    ):
        raise error_solicitud("El monto mínimo no puede ser mayor que el máximo.")
    if filtros.desde is not None and filtros.hasta is not None and filtros.desde > filtros.hasta:
        raise error_solicitud("La fecha inicial no puede ser posterior a la final.")

    total = sesion.scalar(_aplicar_filtros(select(func.count(Gasto.id)), filtros)) or 0
    total_centavos = (
        sesion.scalar(
            _aplicar_filtros(select(suma_centavos(Gasto.monto_centavos)), filtros)
        )
        or 0
    )

    columna = _COLUMNAS_ORDEN[filtros.orden]
    consulta = _aplicar_filtros(select(Gasto), filtros)
    consulta = (
        consulta.order_by(
            columna.desc() if filtros.direccion == "desc" else columna.asc(),
            # Desempate estable: sin él, dos gastos del mismo monto podían
            # cambiar de página entre una consulta y la siguiente.
            Gasto.fecha.desc(),
            Gasto.id.desc(),
        )
        .offset((filtros.pagina - 1) * filtros.por_pagina)
        .limit(filtros.por_pagina)
    )
    gastos = sesion.scalars(consulta).unique().all()
    return PaginaGastos(
        total=int(total),
        pagina=filtros.pagina,
        por_pagina=filtros.por_pagina,
        elementos=[a_lectura(g) for g in gastos],
        total_centavos=int(total_centavos),
    )


LIMITE_DESCRIPCIONES = 200


def descripciones_recientes(sesion: Session) -> list[DescripcionReciente]:
    """Descripciones distintas de los gastos, la más reciente primero, con sus datos.

    Dos descripciones son la misma si solo difieren en mayúsculas o en espacios de los
    extremos. De cada una se devuelven los datos del gasto más reciente (fecha e id
    descendentes). Son dos consultas: los gastos y las etiquetas de esos gastos.

    Ninguna de las dos pasa por el candado del ORM (una sale de una subconsulta y la
    otra es de Core), así que el dueño se exige aquí, con el mismo criterio.
    """
    usuario_id = sesion.info.get("usuario_id")
    if usuario_id is None and not sesion.info.get("sin_dueno"):
        raise RuntimeError(MENSAJE_SIN_USUARIO)
    clave = func.lower(func.trim(Gasto.descripcion))
    ultimos = (
        select(
            Gasto.id,
            Gasto.fecha,
            Gasto.descripcion,
            Gasto.metodo_pago,
            Gasto.tarjeta_id,
            Gasto.monto_centavos,
        )
        .ext(distinct_on(clave))
        .order_by(clave, Gasto.fecha.desc(), Gasto.id.desc())
        .subquery()
    )
    filas = sesion.execute(
        select(ultimos)
        .order_by(ultimos.c.fecha.desc(), ultimos.c.id.desc())
        .limit(LIMITE_DESCRIPCIONES)
    ).all()
    if not filas:
        return []

    etiquetas: dict[int, list[int]] = {fila.id: [] for fila in filas}
    consulta = (
        select(gasto_etiqueta.c.gasto_id, gasto_etiqueta.c.etiqueta_id)
        .where(gasto_etiqueta.c.gasto_id.in_(list(etiquetas)))
        .order_by(gasto_etiqueta.c.etiqueta_id)
    )
    # Core no pasa por el filtro del ORM: el dueño se pide aquí también.
    if usuario_id is not None:
        consulta = consulta.where(gasto_etiqueta.c.usuario_id == usuario_id)
    for gasto_id, etiqueta_id in sesion.execute(consulta):
        etiquetas[gasto_id].append(etiqueta_id)

    return [
        DescripcionReciente(
            descripcion=fila.descripcion,
            metodo_pago=fila.metodo_pago,
            tarjeta_id=fila.tarjeta_id,
            etiquetas=etiquetas[fila.id],
            monto_centavos=fila.monto_centavos,
        )
        for fila in filas
    ]


def obtener(sesion: Session, gasto_id: int) -> GastoLeer:
    """Un gasto por su identificador."""
    return a_lectura(obtener_o_error(sesion, Gasto, gasto_id, "el gasto"))


def _validar_tarjeta(sesion: Session, tarjeta_id: int | None) -> None:
    if tarjeta_id is None:
        return
    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    if not tarjeta.activa:
        raise error_solicitud(
            f"La tarjeta '{tarjeta.alias}' está desactivada y no admite gastos nuevos."
        )


def _cuenta_del_gasto(sesion: Session, metodo_pago: str, cuenta_id: int | None) -> int | None:
    # Una compra a crédito no sale de ninguna cuenta: sale el pago a la tarjeta.
    if metodo_pago == METODO_CREDITO:
        return None
    return cuenta_activa_propia(sesion, cuenta_id)


def crear(sesion: Session, datos: GastoCrear) -> GastoLeer:
    """Registra un gasto nuevo con sus etiquetas."""
    _validar_tarjeta(sesion, datos.tarjeta_id)
    cuenta_id = _cuenta_del_gasto(sesion, datos.metodo_pago, datos.cuenta_id)
    etiquetas = resolver_etiquetas(sesion, datos.etiquetas, solo_activas=True)

    gasto = Gasto(
        fecha=datos.fecha,
        descripcion=datos.descripcion,
        monto_centavos=datos.monto_centavos,
        metodo_pago=datos.metodo_pago,
        tarjeta_id=datos.tarjeta_id,
        cuenta_id=cuenta_id,
        etiquetas=etiquetas,
    )
    sesion.add(gasto)
    sesion.commit()
    sesion.refresh(gasto)
    return a_lectura(gasto)


def actualizar(sesion: Session, gasto_id: int, datos: GastoActualizar) -> GastoLeer:
    """Edita un gasto existente.

    Se permiten etiquetas desactivadas porque el gasto pudo clasificarse con ellas
    en su momento; el periodo de corte no se guarda, se recalcula al consultarlo.

    La cuenta omitida se conserva y una nula se quita. Pasar el gasto a crédito la
    quita siempre: la base no admite un gasto a crédito con cuenta.
    """
    gasto = obtener_o_error(sesion, Gasto, gasto_id, "el gasto")
    _validar_tarjeta(sesion, datos.tarjeta_id)
    if "cuenta_id" in datos.model_fields_set:
        cuenta_id = _cuenta_del_gasto(sesion, datos.metodo_pago, datos.cuenta_id)
    else:
        cuenta_id = None if datos.metodo_pago == METODO_CREDITO else gasto.cuenta_id

    gasto.fecha = datos.fecha
    gasto.descripcion = datos.descripcion
    gasto.monto_centavos = datos.monto_centavos
    gasto.metodo_pago = datos.metodo_pago
    gasto.tarjeta_id = datos.tarjeta_id
    gasto.cuenta_id = cuenta_id
    gasto.etiquetas = resolver_etiquetas(sesion, datos.etiquetas, solo_activas=False)

    sesion.commit()
    sesion.refresh(gasto)
    return a_lectura(gasto)


def eliminar(sesion: Session, gasto_id: int) -> None:
    """Elimina un gasto. La confirmación es responsabilidad de la interfaz."""
    gasto = obtener_o_error(sesion, Gasto, gasto_id, "el gasto")
    sesion.delete(gasto)
    sesion.commit()
