"""Rutas de ingresos."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, status

from ..esquemas.movimientos import (
    FiltrosIngresos,
    IngresoActualizar,
    IngresoCrear,
    IngresoLeer,
    PaginaIngresos,
)
from ..servicios import servicio_ingresos
from .dependencias import SesionBD

router = APIRouter(prefix="/api/ingresos", tags=["Ingresos"])


@router.get("", response_model=PaginaIngresos, summary="Listar ingresos")
def listar(
    sesion: SesionBD, filtros: Annotated[FiltrosIngresos, Depends()]
) -> PaginaIngresos:
    return servicio_ingresos.listar(sesion, filtros)


@router.post(
    "",
    response_model=IngresoLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un ingreso",
)
def crear(sesion: SesionBD, datos: IngresoCrear) -> IngresoLeer:
    return servicio_ingresos.crear(sesion, datos)


@router.put("/{ingreso_id}", response_model=IngresoLeer, summary="Editar un ingreso")
def actualizar(
    sesion: SesionBD, ingreso_id: int, datos: IngresoActualizar
) -> IngresoLeer:
    return servicio_ingresos.actualizar(sesion, ingreso_id, datos)


@router.delete(
    "/{ingreso_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un ingreso",
)
def eliminar(sesion: SesionBD, ingreso_id: int) -> None:
    servicio_ingresos.eliminar(sesion, ingreso_id)
