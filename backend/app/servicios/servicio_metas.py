"""Metas de ahorro y sus aportaciones."""

from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..dominio.calendario import fecha_con_dia_recortado
from ..esquemas.planeacion import (
    AportacionCrear,
    AportacionLeer,
    MetaActualizar,
    MetaCrear,
    MetaLeer,
)
from ..modelos import META_ACTIVA, META_COMPLETADA, AportacionMeta, MetaAhorro
from .comunes import error_solicitud, hoy_local, obtener_o_error


def _meses_entre(desde: date, hasta: date) -> int:
    """Meses completos que faltan entre dos fechas, con piso en cero.

    El día se compara recortado a fin de mes: del 31 de enero al 28 de febrero ha
    transcurrido un mes completo, porque el 28 es el vencimiento natural del 31 en
    un mes que no tiene día 31.
    """
    meses = (hasta.year - desde.year) * 12 + (hasta.month - desde.month)
    equivalente = fecha_con_dia_recortado(hasta.year, hasta.month, desde.day)
    if hasta < equivalente:
        meses -= 1
    return max(0, meses)


def a_lectura(meta: MetaAhorro, hoy: date | None = None) -> MetaLeer:
    """Construye la salida con el avance calculado."""
    fecha_hoy = hoy or hoy_local()
    total = sum(a.monto_centavos for a in meta.aportaciones)
    restante = max(0, meta.monto_objetivo_centavos - total)
    porcentaje = (
        round(total * 100 / meta.monto_objetivo_centavos, 2)
        if meta.monto_objetivo_centavos
        else 0.0
    )

    meses_restantes: int | None = None
    ritmo: int | None = None
    if meta.fecha_objetivo is not None and restante > 0:
        meses_restantes = _meses_entre(fecha_hoy, meta.fecha_objetivo)
        # Si la fecha objetivo ya llegó o pasa este mismo mes, hay que aportar todo.
        divisor = meses_restantes if meses_restantes > 0 else 1
        ritmo = -(-restante // divisor)  # división entera hacia arriba

    return MetaLeer(
        id=meta.id,
        nombre=meta.nombre,
        monto_objetivo_centavos=meta.monto_objetivo_centavos,
        fecha_objetivo=meta.fecha_objetivo,
        estado=meta.estado,
        total_aportado_centavos=total,
        restante_centavos=restante,
        porcentaje=porcentaje,
        meses_restantes=meses_restantes,
        ritmo_mensual_sugerido_centavos=ritmo,
        aportaciones=[AportacionLeer.model_validate(a) for a in meta.aportaciones],
    )


def listar(
    sesion: Session, incluir_archivadas: bool = False, hoy: date | None = None
) -> list[MetaLeer]:
    """Metas de ahorro, primero las activas."""
    consulta = select(MetaAhorro).order_by(MetaAhorro.creada_en.desc())
    if not incluir_archivadas:
        consulta = consulta.where(MetaAhorro.estado != "archivada")
    return [a_lectura(m, hoy) for m in sesion.scalars(consulta).unique().all()]


def obtener(sesion: Session, meta_id: int, hoy: date | None = None) -> MetaLeer:
    """Una meta con sus aportaciones."""
    return a_lectura(obtener_o_error(sesion, MetaAhorro, meta_id, "la meta"), hoy)


def crear(sesion: Session, datos: MetaCrear, hoy: date | None = None) -> MetaLeer:
    """Crea una meta de ahorro."""
    fecha_hoy = hoy or hoy_local()
    if datos.fecha_objetivo is not None and datos.fecha_objetivo < fecha_hoy:
        raise error_solicitud("La fecha objetivo no puede estar en el pasado.")

    meta = MetaAhorro(
        nombre=datos.nombre,
        monto_objetivo_centavos=datos.monto_objetivo_centavos,
        fecha_objetivo=datos.fecha_objetivo,
        estado=META_ACTIVA,
    )
    sesion.add(meta)
    sesion.commit()
    sesion.refresh(meta)
    return a_lectura(meta, fecha_hoy)


def actualizar(
    sesion: Session, meta_id: int, datos: MetaActualizar, hoy: date | None = None
) -> MetaLeer:
    """Edita una meta existente."""
    meta = obtener_o_error(sesion, MetaAhorro, meta_id, "la meta")
    for campo, valor in datos.model_dump(exclude_unset=True).items():
        # La fecha objetivo es opcional: mandarla vacía la quita. Los demás
        # campos son obligatorios en la meta y un nulo significa «sin cambio».
        if valor is not None or campo == "fecha_objetivo":
            setattr(meta, campo, valor)
    sesion.commit()
    sesion.refresh(meta)
    return a_lectura(meta, hoy)


def eliminar(sesion: Session, meta_id: int) -> None:
    """Elimina una meta y sus aportaciones."""
    meta = obtener_o_error(sesion, MetaAhorro, meta_id, "la meta")
    sesion.delete(meta)
    sesion.commit()


def agregar_aportacion(
    sesion: Session, meta_id: int, datos: AportacionCrear, hoy: date | None = None
) -> MetaLeer:
    """Registra una aportación y completa la meta si ya se alcanzó el objetivo."""
    meta = obtener_o_error(sesion, MetaAhorro, meta_id, "la meta")

    aportacion = AportacionMeta(
        meta_id=meta.id,
        fecha=datos.fecha,
        monto_centavos=datos.monto_centavos,
        nota=datos.nota,
    )
    sesion.add(aportacion)
    sesion.flush()
    sesion.refresh(meta)

    total = sum(a.monto_centavos for a in meta.aportaciones)
    if total >= meta.monto_objetivo_centavos:
        meta.estado = META_COMPLETADA

    sesion.commit()
    sesion.refresh(meta)
    return a_lectura(meta, hoy)


def eliminar_aportacion(
    sesion: Session, aportacion_id: int, hoy: date | None = None
) -> MetaLeer:
    """Elimina una aportación y recalcula el estado de la meta."""
    aportacion = obtener_o_error(sesion, AportacionMeta, aportacion_id, "la aportación")
    meta = aportacion.meta
    sesion.delete(aportacion)
    sesion.flush()
    sesion.refresh(meta)

    total = sum(a.monto_centavos for a in meta.aportaciones)
    if meta.estado == META_COMPLETADA and total < meta.monto_objetivo_centavos:
        meta.estado = META_ACTIVA

    sesion.commit()
    sesion.refresh(meta)
    return a_lectura(meta, hoy)
