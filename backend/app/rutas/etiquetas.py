"""Rutas del catálogo de etiquetas."""

from __future__ import annotations

from fastapi import APIRouter, status

from ..esquemas.catalogos import EtiquetaActualizar, EtiquetaCrear, EtiquetaLeer
from ..servicios import servicio_etiquetas
from .dependencias import SesionBD

router = APIRouter(prefix="/api/etiquetas", tags=["Etiquetas"])


@router.get("", response_model=list[EtiquetaLeer], summary="Listar etiquetas")
def listar(sesion: SesionBD, incluir_inactivas: bool = False) -> list[EtiquetaLeer]:
    return servicio_etiquetas.listar(sesion, incluir_inactivas)


@router.post(
    "",
    response_model=EtiquetaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Crear etiqueta",
)
def crear(sesion: SesionBD, datos: EtiquetaCrear) -> EtiquetaLeer:
    return servicio_etiquetas.crear(sesion, datos)


@router.put(
    "/{etiqueta_id}",
    response_model=EtiquetaLeer,
    summary="Renombrar, recolorear o desactivar una etiqueta",
)
def actualizar(
    sesion: SesionBD, etiqueta_id: int, datos: EtiquetaActualizar
) -> EtiquetaLeer:
    return servicio_etiquetas.actualizar(sesion, etiqueta_id, datos)
