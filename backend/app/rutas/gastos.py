"""Rutas de gastos."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, status

from ..esquemas.movimientos import (
    DescripcionReciente,
    FiltrosGastos,
    GastoActualizar,
    GastoCrear,
    GastoLeer,
    PaginaGastos,
)
from ..servicios import servicio_gastos
from .dependencias import SesionBD

router = APIRouter(prefix="/api/gastos", tags=["Gastos"])


@router.get(
    "",
    response_model=PaginaGastos,
    summary="Buscar gastos con filtros",
)
def listar(sesion: SesionBD, filtros: Annotated[FiltrosGastos, Query()]) -> PaginaGastos:
    return servicio_gastos.listar(sesion, filtros)


@router.get(
    "/descripciones-recientes",
    response_model=list[DescripcionReciente],
    summary="Descripciones de gastos ya usadas, con los datos del más reciente",
)
def descripciones_recientes(sesion: SesionBD) -> list[DescripcionReciente]:
    return servicio_gastos.descripciones_recientes(sesion)


@router.get("/{gasto_id}", response_model=GastoLeer, summary="Consultar un gasto")
def obtener(sesion: SesionBD, gasto_id: int) -> GastoLeer:
    return servicio_gastos.obtener(sesion, gasto_id)


@router.post(
    "",
    response_model=GastoLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un gasto",
)
def crear(sesion: SesionBD, datos: GastoCrear) -> GastoLeer:
    return servicio_gastos.crear(sesion, datos)


@router.put("/{gasto_id}", response_model=GastoLeer, summary="Editar un gasto")
def actualizar(sesion: SesionBD, gasto_id: int, datos: GastoActualizar) -> GastoLeer:
    return servicio_gastos.actualizar(sesion, gasto_id, datos)


@router.delete(
    "/{gasto_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un gasto",
)
def eliminar(sesion: SesionBD, gasto_id: int) -> None:
    servicio_gastos.eliminar(sesion, gasto_id)
