"""Rutas de movimientos recurrentes: nómina y gastos fijos."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, status

from ..esquemas.movimientos import GastoLeer, IngresoLeer
from ..esquemas.recurrentes import (
    ConfirmarOcurrencia,
    GastoRecurrenteActualizar,
    GastoRecurrenteCrear,
    GastoRecurrenteLeer,
    IngresoRecurrenteActualizar,
    IngresoRecurrenteCrear,
    IngresoRecurrenteLeer,
    OmitirOcurrencia,
    PendientesRecurrentes,
)
from ..servicios import servicio_gastos, servicio_recurrentes
from .dependencias import SesionBD

router = APIRouter(prefix="/api", tags=["Recurrentes"])


# ------------------------------------------------------------- ingresos recurrentes


@router.get(
    "/ingresos-recurrentes",
    response_model=list[IngresoRecurrenteLeer],
    summary="Listar plantillas de ingreso recurrente",
)
def listar_ingresos(
    sesion: SesionBD, incluir_inactivas: bool = False, hoy: date | None = None
) -> list[IngresoRecurrenteLeer]:
    return servicio_recurrentes.listar_ingresos_recurrentes(sesion, incluir_inactivas, hoy)


@router.post(
    "/ingresos-recurrentes",
    response_model=IngresoRecurrenteLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Configurar un ingreso recurrente (nómina)",
)
def crear_ingreso(
    sesion: SesionBD, datos: IngresoRecurrenteCrear
) -> IngresoRecurrenteLeer:
    return servicio_recurrentes.crear_ingreso_recurrente(sesion, datos)


@router.put(
    "/ingresos-recurrentes/{plantilla_id}",
    response_model=IngresoRecurrenteLeer,
    summary="Editar un ingreso recurrente",
)
def actualizar_ingreso(
    sesion: SesionBD, plantilla_id: int, datos: IngresoRecurrenteActualizar
) -> IngresoRecurrenteLeer:
    return servicio_recurrentes.actualizar_ingreso_recurrente(sesion, plantilla_id, datos)


@router.delete(
    "/ingresos-recurrentes/{plantilla_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un ingreso recurrente",
)
def eliminar_ingreso(sesion: SesionBD, plantilla_id: int) -> None:
    servicio_recurrentes.eliminar_ingreso_recurrente(sesion, plantilla_id)


@router.post(
    "/ingresos-recurrentes/{plantilla_id}/confirmar",
    response_model=IngresoLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Confirmar una quincena vencida, ajustando el monto si hace falta",
)
def confirmar_ingreso(
    sesion: SesionBD,
    plantilla_id: int,
    datos: ConfirmarOcurrencia,
    hoy: date | None = None,
) -> IngresoLeer:
    ingreso = servicio_recurrentes.confirmar_ingreso(sesion, plantilla_id, datos, hoy)
    return IngresoLeer.model_validate(ingreso)


@router.post(
    "/ingresos-recurrentes/{plantilla_id}/omitir",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Dar por atendida una quincena que ya se capturó a mano",
)
def omitir_ingreso(
    sesion: SesionBD,
    plantilla_id: int,
    datos: OmitirOcurrencia,
    hoy: date | None = None,
) -> None:
    servicio_recurrentes.omitir_ingreso(sesion, plantilla_id, datos, hoy)


# -------------------------------------------------------------- gastos recurrentes


@router.get(
    "/gastos-recurrentes",
    response_model=list[GastoRecurrenteLeer],
    summary="Listar servicios y suscripciones",
)
def listar_gastos(
    sesion: SesionBD, incluir_inactivas: bool = False, hoy: date | None = None
) -> list[GastoRecurrenteLeer]:
    return servicio_recurrentes.listar_gastos_recurrentes(sesion, incluir_inactivas, hoy)


@router.post(
    "/gastos-recurrentes",
    response_model=GastoRecurrenteLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un gasto fijo",
)
def crear_gasto(sesion: SesionBD, datos: GastoRecurrenteCrear) -> GastoRecurrenteLeer:
    return servicio_recurrentes.crear_gasto_recurrente(sesion, datos)


@router.put(
    "/gastos-recurrentes/{plantilla_id}",
    response_model=GastoRecurrenteLeer,
    summary="Editar un gasto fijo",
)
def actualizar_gasto(
    sesion: SesionBD, plantilla_id: int, datos: GastoRecurrenteActualizar
) -> GastoRecurrenteLeer:
    return servicio_recurrentes.actualizar_gasto_recurrente(sesion, plantilla_id, datos)


@router.delete(
    "/gastos-recurrentes/{plantilla_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un gasto fijo",
)
def eliminar_gasto(sesion: SesionBD, plantilla_id: int) -> None:
    servicio_recurrentes.eliminar_gasto_recurrente(sesion, plantilla_id)


@router.post(
    "/gastos-recurrentes/{plantilla_id}/confirmar",
    response_model=GastoLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Confirmar el cobro de un periodo, ajustando el monto real",
)
def confirmar_gasto(
    sesion: SesionBD,
    plantilla_id: int,
    datos: ConfirmarOcurrencia,
    hoy: date | None = None,
) -> GastoLeer:
    gasto = servicio_recurrentes.confirmar_gasto(sesion, plantilla_id, datos, hoy)
    return servicio_gastos.a_lectura(gasto)


# ------------------------------------------------------------------------ pendientes


@router.get(
    "/recurrentes/pendientes",
    response_model=PendientesRecurrentes,
    summary="Ocurrencias vencidas que esperan confirmación",
)
def pendientes(sesion: SesionBD, hoy: date | None = None) -> PendientesRecurrentes:
    return servicio_recurrentes.obtener_pendientes(sesion, hoy)


@router.get(
    "/recurrentes/comprometido",
    summary="Total mensual comprometido en gastos fijos",
)
def comprometido(sesion: SesionBD, anio: int, mes: int) -> dict[str, int]:
    return {
        "total_centavos": servicio_recurrentes.total_mensual_comprometido(sesion, anio, mes)
    }


@router.post(
    "/gastos-recurrentes/{plantilla_id}/omitir",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Dar por atendido un cobro que ya se capturó a mano",
)
def omitir_gasto(
    sesion: SesionBD,
    plantilla_id: int,
    datos: OmitirOcurrencia,
    hoy: date | None = None,
) -> None:
    servicio_recurrentes.omitir_gasto(sesion, plantilla_id, datos, hoy)
