"""Rutas de cuentas: saldo al día, historial, transferencias y ajustes."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, status

from ..esquemas.cuentas import (
    AjusteCrear,
    CuentaCrear,
    CuentaEditar,
    CuentaLeer,
    EliminacionCuenta,
    MovimientoHistorial,
    TransferenciaCrear,
)
from ..servicios import servicio_cuentas
from .dependencias import SesionBD

router = APIRouter(prefix="/api/cuentas", tags=["Cuentas"])


@router.get("", response_model=list[CuentaLeer], summary="Cuentas con su saldo de hoy")
def listar(
    sesion: SesionBD, hoy: date | None = None, incluir_inactivas: bool = False
) -> list[CuentaLeer]:
    return servicio_cuentas.listar(sesion, hoy, incluir_inactivas)


@router.post(
    "",
    response_model=CuentaLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Dar de alta una cuenta",
)
def crear(sesion: SesionBD, datos: CuentaCrear, hoy: date | None = None) -> CuentaLeer:
    return servicio_cuentas.crear(sesion, datos, hoy)


@router.post(
    "/transferencias",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Transferir entre cuentas o desde o hacia fuera de ellas",
)
def transferir(sesion: SesionBD, datos: TransferenciaCrear, hoy: date | None = None) -> None:
    servicio_cuentas.transferir(sesion, datos, hoy)


@router.delete(
    "/transferencias/{transferencia}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar una transferencia con sus dos patas",
)
def eliminar_transferencia(sesion: SesionBD, transferencia: str) -> None:
    servicio_cuentas.eliminar_transferencia(sesion, transferencia)


@router.delete(
    "/movimientos/{movimiento_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un movimiento propio de una cuenta",
)
def eliminar_movimiento(sesion: SesionBD, movimiento_id: int) -> None:
    servicio_cuentas.eliminar_movimiento(sesion, movimiento_id)


@router.put("/{cuenta_id}", response_model=CuentaLeer, summary="Editar una cuenta")
def actualizar(
    sesion: SesionBD, cuenta_id: int, datos: CuentaEditar, hoy: date | None = None
) -> CuentaLeer:
    return servicio_cuentas.actualizar(sesion, cuenta_id, datos, hoy)


@router.delete(
    "/{cuenta_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar una cuenta, o desactivarla si tiene movimientos",
)
def eliminar(sesion: SesionBD, cuenta_id: int) -> None:
    servicio_cuentas.eliminar_o_desactivar(sesion, cuenta_id)


@router.get(
    "/{cuenta_id}/eliminacion",
    response_model=EliminacionCuenta,
    summary="Si eliminar la cuenta la borraría o solo la desactivaría",
)
def eliminacion(sesion: SesionBD, cuenta_id: int) -> EliminacionCuenta:
    return EliminacionCuenta(accion=servicio_cuentas.accion_al_eliminar(sesion, cuenta_id))


@router.get(
    "/{cuenta_id}/movimientos",
    response_model=list[MovimientoHistorial],
    summary="Historial de la cuenta con todos sus orígenes",
)
def movimientos(
    sesion: SesionBD, cuenta_id: int, hasta: date | None = None
) -> list[MovimientoHistorial]:
    return servicio_cuentas.movimientos_de_cuenta(sesion, cuenta_id, hasta)


@router.post(
    "/{cuenta_id}/ajustes",
    response_model=CuentaLeer,
    summary="Ajustar al saldo del banco",
)
def ajustar(
    sesion: SesionBD, cuenta_id: int, datos: AjusteCrear, hoy: date | None = None
) -> CuentaLeer:
    return servicio_cuentas.ajustar(sesion, cuenta_id, datos, hoy)
