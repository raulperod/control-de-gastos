"""Rutas de tarjetas de crédito: catálogo, resumen del periodo y pagos."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, status

from ..esquemas.catalogos import (
    DetallePeriodo,
    ResumenTarjeta,
    TarjetaActualizar,
    TarjetaCrear,
    TarjetaLeer,
)
from ..esquemas.credito import PagoTarjetaCrear, PagoTarjetaLeer
from ..servicios import servicio_tarjetas
from .dependencias import SesionBD

router = APIRouter(prefix="/api/tarjetas", tags=["Tarjetas"])


@router.get("", response_model=list[TarjetaLeer], summary="Listar tarjetas")
def listar(sesion: SesionBD, incluir_inactivas: bool = False) -> list[TarjetaLeer]:
    return servicio_tarjetas.listar(sesion, incluir_inactivas)


@router.get(
    "/resumen",
    response_model=list[ResumenTarjeta],
    summary="Resumen de todas las tarjetas, por urgencia de pago",
)
def resumen_de_todas(sesion: SesionBD, hoy: date | None = None) -> list[ResumenTarjeta]:
    return servicio_tarjetas.resumen_de_todas(sesion, hoy)


@router.post(
    "",
    response_model=TarjetaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Dar de alta una tarjeta",
)
def crear(sesion: SesionBD, datos: TarjetaCrear) -> TarjetaLeer:
    return servicio_tarjetas.crear(sesion, datos)


@router.put("/{tarjeta_id}", response_model=TarjetaLeer, summary="Editar una tarjeta")
def actualizar(
    sesion: SesionBD, tarjeta_id: int, datos: TarjetaActualizar
) -> TarjetaLeer:
    return servicio_tarjetas.actualizar(sesion, tarjeta_id, datos)


@router.get(
    "/{tarjeta_id}/resumen",
    response_model=ResumenTarjeta,
    summary="Estado del periodo en curso de una tarjeta",
)
def resumen(sesion: SesionBD, tarjeta_id: int, hoy: date | None = None) -> ResumenTarjeta:
    return servicio_tarjetas.resumen(sesion, tarjeta_id, hoy)


@router.get(
    "/{tarjeta_id}/periodos/{fecha_corte}",
    response_model=DetallePeriodo,
    summary="Movimientos de un periodo de corte",
)
def detalle_periodo(
    sesion: SesionBD, tarjeta_id: int, fecha_corte: date
) -> DetallePeriodo:
    return servicio_tarjetas.detalle_periodo(sesion, tarjeta_id, fecha_corte)


@router.get(
    "/{tarjeta_id}/pagos",
    response_model=list[PagoTarjetaLeer],
    summary="Pagos registrados a una tarjeta",
)
def listar_pagos(sesion: SesionBD, tarjeta_id: int) -> list[PagoTarjetaLeer]:
    return servicio_tarjetas.listar_pagos(sesion, tarjeta_id)


@router.post(
    "/{tarjeta_id}/pagos",
    response_model=PagoTarjetaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un pago a la tarjeta",
)
def registrar_pago(
    sesion: SesionBD, tarjeta_id: int, datos: PagoTarjetaCrear
) -> PagoTarjetaLeer:
    return servicio_tarjetas.registrar_pago(sesion, tarjeta_id, datos)


@router.delete(
    "/pagos/{pago_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un pago y revertir las mensualidades que marcó",
)
def eliminar_pago(sesion: SesionBD, pago_id: int) -> None:
    servicio_tarjetas.eliminar_pago(sesion, pago_id)
