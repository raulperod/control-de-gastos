"""Rutas de presupuestos y metas de ahorro."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Query, status

from ..esquemas.catalogos import GastoPorEtiqueta
from ..esquemas.planeacion import (
    AportacionCrear,
    CopiarPresupuestos,
    CumplimientoMes,
    MetaActualizar,
    MetaCrear,
    MetaLeer,
    PresupuestosGuardarLote,
    ResumenPresupuestos,
)
from ..servicios import servicio_metas, servicio_presupuestos
from .dependencias import SesionBD

router_presupuestos = APIRouter(prefix="/api/presupuestos", tags=["Presupuestos"])
router_metas = APIRouter(prefix="/api/metas", tags=["Metas de ahorro"])


# ----------------------------------------------------------------------- presupuestos


@router_presupuestos.get(
    "",
    response_model=ResumenPresupuestos,
    summary="Presupuestos de un mes con el gasto real de cada etiqueta",
)
def obtener_mes(
    sesion: SesionBD,
    anio: int = Query(ge=2000, le=2999),
    mes: int = Query(ge=1, le=12),
) -> ResumenPresupuestos:
    """Consulta pura: no crea presupuestos aunque el mes esté vacío."""
    return servicio_presupuestos.obtener_mes(sesion, anio, mes)


@router_presupuestos.put(
    "",
    response_model=ResumenPresupuestos,
    summary="Guardar los presupuestos de un mes",
)
def guardar_mes(
    sesion: SesionBD, datos: PresupuestosGuardarLote
) -> ResumenPresupuestos:
    return servicio_presupuestos.guardar_mes(sesion, datos)


@router_presupuestos.post(
    "/copiar-mes-anterior",
    response_model=ResumenPresupuestos,
    status_code=status.HTTP_201_CREATED,
    summary="Copiar a este mes los presupuestos del mes anterior",
)
def copiar_mes_anterior(
    sesion: SesionBD, datos: CopiarPresupuestos
) -> ResumenPresupuestos:
    return servicio_presupuestos.copiar_del_mes_anterior(sesion, datos.anio, datos.mes)


@router_presupuestos.get(
    "/historico",
    response_model=list[CumplimientoMes],
    summary="Cumplimiento de presupuestos de los últimos meses",
)
def historico(
    sesion: SesionBD,
    anio: int = Query(ge=2000, le=2999),
    mes: int = Query(ge=1, le=12),
    meses: int = Query(default=12, ge=1, le=36),
) -> list[CumplimientoMes]:
    return servicio_presupuestos.historico(sesion, anio, mes, meses)


@router_presupuestos.get(
    "/gasto-por-etiqueta",
    response_model=list[GastoPorEtiqueta],
    summary="Gasto de un mes por etiqueta",
)
def gasto_por_etiqueta(
    sesion: SesionBD,
    anio: int = Query(ge=2000, le=2999),
    mes: int = Query(ge=1, le=12),
) -> list[GastoPorEtiqueta]:
    return servicio_presupuestos.gasto_por_etiqueta(sesion, anio, mes)


# ------------------------------------------------------------------------------ metas


@router_metas.get("", response_model=list[MetaLeer], summary="Listar metas de ahorro")
def listar_metas(
    sesion: SesionBD, incluir_archivadas: bool = False, hoy: date | None = None
) -> list[MetaLeer]:
    return servicio_metas.listar(sesion, incluir_archivadas, hoy)


@router_metas.post(
    "",
    response_model=MetaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Crear una meta de ahorro",
)
def crear_meta(sesion: SesionBD, datos: MetaCrear, hoy: date | None = None) -> MetaLeer:
    return servicio_metas.crear(sesion, datos, hoy)


@router_metas.get("/{meta_id}", response_model=MetaLeer, summary="Consultar una meta")
def obtener_meta(sesion: SesionBD, meta_id: int, hoy: date | None = None) -> MetaLeer:
    return servicio_metas.obtener(sesion, meta_id, hoy)


@router_metas.put("/{meta_id}", response_model=MetaLeer, summary="Editar una meta")
def actualizar_meta(sesion: SesionBD, meta_id: int, datos: MetaActualizar) -> MetaLeer:
    return servicio_metas.actualizar(sesion, meta_id, datos)


@router_metas.delete(
    "/{meta_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar una meta y sus aportaciones",
)
def eliminar_meta(sesion: SesionBD, meta_id: int) -> None:
    servicio_metas.eliminar(sesion, meta_id)


@router_metas.post(
    "/{meta_id}/aportaciones",
    response_model=MetaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar una aportación",
)
def agregar_aportacion(
    sesion: SesionBD, meta_id: int, datos: AportacionCrear, hoy: date | None = None
) -> MetaLeer:
    return servicio_metas.agregar_aportacion(sesion, meta_id, datos, hoy)


@router_metas.delete(
    "/aportaciones/{aportacion_id}",
    response_model=MetaLeer,
    summary="Eliminar una aportación",
)
def eliminar_aportacion(sesion: SesionBD, aportacion_id: int) -> MetaLeer:
    return servicio_metas.eliminar_aportacion(sesion, aportacion_id)
