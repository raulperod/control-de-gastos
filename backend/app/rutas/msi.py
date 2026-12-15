"""Rutas de compras a Meses Sin Intereses."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query, status

from ..esquemas.credito import (
    CompraMSIActualizar,
    CompraMSICrear,
    CompraMSILeer,
    LiquidarCompra,
    ProyeccionMSI,
    SimulacionMSI,
)
from ..servicios import servicio_msi
from .dependencias import SesionBD, usuario_actual

router = APIRouter(prefix="/api/msi", tags=["Meses Sin Intereses"])


@router.get(
    "",
    response_model=list[CompraMSILeer],
    summary="Listar compras a meses sin intereses",
)
def listar(
    sesion: SesionBD, solo_activas: bool = False, tarjeta_id: int | None = None
) -> list[CompraMSILeer]:
    return servicio_msi.listar(sesion, solo_activas, tarjeta_id)


@router.get(
    "/proyeccion",
    response_model=ProyeccionMSI,
    summary="Compromisos mensuales de todas las compras a MSI",
)
def proyeccion(
    sesion: SesionBD,
    meses: int = Query(default=12, ge=1, le=60),
    hoy: date | None = None,
) -> ProyeccionMSI:
    return servicio_msi.proyeccion(sesion, meses, hoy)


@router.get(
    "/simular",
    response_model=SimulacionMSI,
    summary="Cómo se repartiría una compra a meses",
    # No toca la base de datos, pero toda la API es solo para quien inició sesión.
    dependencies=[Depends(usuario_actual)],
)
def simular(
    monto_total_centavos: int = Query(gt=0),
    num_meses: int = Query(ge=2, le=60),
) -> SimulacionMSI:
    return servicio_msi.simular(monto_total_centavos, num_meses)


@router.get(
    "/{compra_id}",
    response_model=CompraMSILeer,
    summary="Consultar una compra con su calendario",
)
def obtener(sesion: SesionBD, compra_id: int) -> CompraMSILeer:
    return servicio_msi.obtener(sesion, compra_id)


@router.post(
    "",
    response_model=CompraMSILeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar una compra a MSI (admite compras ya en curso)",
)
def crear(sesion: SesionBD, datos: CompraMSICrear) -> CompraMSILeer:
    return servicio_msi.crear(sesion, datos)


@router.put(
    "/{compra_id}",
    response_model=CompraMSILeer,
    summary="Editar la descripción o las etiquetas de una compra",
)
def actualizar(
    sesion: SesionBD, compra_id: int, datos: CompraMSIActualizar
) -> CompraMSILeer:
    return servicio_msi.actualizar(sesion, compra_id, datos)


@router.delete(
    "/{compra_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar una compra y su calendario",
)
def eliminar(sesion: SesionBD, compra_id: int) -> None:
    servicio_msi.eliminar(sesion, compra_id)


@router.post(
    "/{compra_id}/liquidar",
    response_model=CompraMSILeer,
    summary="Liquidación anticipada de una compra",
)
def liquidar(sesion: SesionBD, compra_id: int, datos: LiquidarCompra) -> CompraMSILeer:
    return servicio_msi.liquidar(sesion, compra_id, datos.fecha)


@router.post(
    "/mensualidades/{mensualidad_id}/pagar",
    response_model=CompraMSILeer,
    summary="Marcar una mensualidad como pagada",
)
def pagar_mensualidad(
    sesion: SesionBD, mensualidad_id: int, fecha: date | None = None
) -> CompraMSILeer:
    return servicio_msi.marcar_mensualidad(sesion, mensualidad_id, True, fecha)


@router.post(
    "/mensualidades/{mensualidad_id}/despagar",
    response_model=CompraMSILeer,
    summary="Deshacer el marcado de una mensualidad",
)
def despagar_mensualidad(sesion: SesionBD, mensualidad_id: int) -> CompraMSILeer:
    return servicio_msi.marcar_mensualidad(sesion, mensualidad_id, False)
