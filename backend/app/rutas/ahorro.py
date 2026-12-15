"""Rutas del rendimiento de las cajas de ahorro.

Meter o sacar dinero y eliminar una caja se hace por ``/api/cuentas``: una caja
es una cuenta de tipo ahorro.
"""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Query, status

from ..esquemas.ahorro import (
    CajaAhorroActualizar,
    CajaAhorroCrear,
    CajaAhorroLeer,
    RendimientoPendiente,
    ResumenAhorro,
)
from ..esquemas.comunes import ModeloEntrada
from ..esquemas.simulador import Simulacion
from ..servicios import servicio_ahorro, servicio_simulador
from ..servicios.servicio_simulador import MESES_MAXIMO, MESES_POR_OMISION
from .dependencias import SesionBD

router = APIRouter(prefix="/api/ahorro", tags=["Ahorro"])


class ConfirmacionRendimiento(ModeloEntrada):
    fecha: date
    monto_centavos: int


@router.get("", response_model=ResumenAhorro, summary="Cajas de ahorro y su rendimiento")
def resumen(sesion: SesionBD, hoy: date | None = None) -> ResumenAhorro:
    return servicio_ahorro.resumen(sesion, hoy)


@router.post(
    "",
    response_model=CajaAhorroLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Dar de alta una caja de ahorro",
)
def crear(sesion: SesionBD, datos: CajaAhorroCrear) -> CajaAhorroLeer:
    return servicio_ahorro.crear(sesion, datos)


@router.put("/{caja_id}", response_model=CajaAhorroLeer, summary="Editar una caja")
def actualizar(
    sesion: SesionBD, caja_id: int, datos: CajaAhorroActualizar
) -> CajaAhorroLeer:
    return servicio_ahorro.actualizar(sesion, caja_id, datos)


@router.post(
    "/{caja_id}/rendimientos",
    response_model=CajaAhorroLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Confirmar el rendimiento abonado",
)
def confirmar_rendimiento(
    sesion: SesionBD,
    caja_id: int,
    datos: ConfirmacionRendimiento,
    hoy: date | None = None,
) -> CajaAhorroLeer:
    return servicio_ahorro.confirmar_rendimiento(
        sesion, caja_id, datos.fecha, datos.monto_centavos, hoy
    )


@router.get(
    "/{caja_id}/generado",
    response_model=RendimientoPendiente,
    summary="Lo generado hasta una fecha, para cotejarlo con el banco",
)
def generado_hasta(
    sesion: SesionBD, caja_id: int, hasta: date | None = None
) -> RendimientoPendiente:
    return servicio_ahorro.generado_hasta(sesion, caja_id, hasta)


@router.delete(
    "/movimientos/{movimiento_id}",
    response_model=CajaAhorroLeer,
    summary="Eliminar un movimiento",
)
def eliminar_movimiento(sesion: SesionBD, movimiento_id: int) -> CajaAhorroLeer:
    return servicio_ahorro.eliminar_movimiento(sesion, movimiento_id)


router_simulador = APIRouter(prefix="/api/simulador", tags=["Simulador"])


@router_simulador.get(
    "", response_model=Simulacion, summary="Dinero disponible mes a mes"
)
def simular(
    sesion: SesionBD,
    meses: int = Query(default=MESES_POR_OMISION, ge=1, le=MESES_MAXIMO),
    hoy: date | None = None,
) -> Simulacion:
    return servicio_simulador.simular(sesion, meses, hoy)
