"""Rutas de créditos con pagos fijos (nómina, automotriz, personal)."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query, status

from ..esquemas.prestamo import (
    AbonoCrear,
    CreditoActualizar,
    CreditoCrear,
    CreditoLeer,
    LiquidarCredito,
    ModoAbono,
    PagosAtrasadosMarcados,
    ProyeccionCreditos,
    SimulacionAbono,
    SimulacionPago,
)
from ..servicios import servicio_creditos
from .dependencias import SesionBD, usuario_actual

router = APIRouter(prefix="/api/creditos", tags=["Créditos"])


@router.get("", response_model=list[CreditoLeer], summary="Listar créditos")
def listar(
    sesion: SesionBD,
    solo_activos: bool = False,
    tipo: str | None = None,
    hoy: date | None = None,
) -> list[CreditoLeer]:
    return servicio_creditos.listar(sesion, solo_activos, tipo, hoy)


@router.get(
    "/proyeccion",
    response_model=ProyeccionCreditos,
    summary="Compromisos mensuales de todos los créditos",
)
def proyeccion(
    sesion: SesionBD,
    meses: int = Query(default=12, ge=1, le=60),
    hoy: date | None = None,
) -> ProyeccionCreditos:
    return servicio_creditos.proyeccion(sesion, meses, hoy)


@router.get(
    "/simular",
    response_model=SimulacionPago,
    summary="Calcular el pago que amortiza un crédito",
    # No toca la base de datos, pero toda la API es solo para quien inició sesión.
    dependencies=[Depends(usuario_actual)],
)
def simular(
    monto_original_centavos: int = Query(gt=0, le=99_999_999_99),
    num_pagos: int = Query(ge=2, le=360),
    tasa_anual_bps: int = Query(ge=0, le=20_000),
    periodicidad: str = Query(default="mensual", pattern="^(quincenal|mensual)$"),
) -> SimulacionPago:
    return servicio_creditos.simular(
        monto_original_centavos, num_pagos, tasa_anual_bps, periodicidad
    )


@router.get(
    "/{credito_id}",
    response_model=CreditoLeer,
    summary="Consultar un crédito con su tabla de amortización",
)
def obtener(sesion: SesionBD, credito_id: int, hoy: date | None = None) -> CreditoLeer:
    return servicio_creditos.obtener(sesion, credito_id, hoy)


@router.post(
    "",
    response_model=CreditoLeer,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un crédito (admite créditos ya en curso)",
)
def crear(sesion: SesionBD, datos: CreditoCrear, hoy: date | None = None) -> CreditoLeer:
    return servicio_creditos.crear(sesion, datos, hoy)


@router.put(
    "/{credito_id}",
    response_model=CreditoLeer,
    summary="Editar los datos descriptivos de un crédito",
)
def actualizar(
    sesion: SesionBD,
    credito_id: int,
    datos: CreditoActualizar,
    hoy: date | None = None,
) -> CreditoLeer:
    return servicio_creditos.actualizar(sesion, credito_id, datos, hoy)


@router.delete(
    "/{credito_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar un crédito y su calendario",
)
def eliminar(sesion: SesionBD, credito_id: int) -> None:
    servicio_creditos.eliminar(sesion, credito_id)


@router.post(
    "/{credito_id}/liquidar",
    response_model=CreditoLeer,
    summary="Liquidación anticipada de un crédito",
)
def liquidar(
    sesion: SesionBD, credito_id: int, datos: LiquidarCredito, hoy: date | None = None
) -> CreditoLeer:
    return servicio_creditos.liquidar(sesion, credito_id, datos.fecha, hoy)


@router.get(
    "/{credito_id}/simular-abono",
    response_model=SimulacionAbono,
    summary="Calcular cómo queda un crédito tras un abono a capital, sin guardarlo",
)
def simular_abono(
    sesion: SesionBD,
    credito_id: int,
    modo: ModoAbono,
    fecha: date,
    monto_centavos: int = Query(gt=0, le=99_999_999_99),
    hoy: date | None = None,
) -> SimulacionAbono:
    return servicio_creditos.simular_abono(
        sesion, credito_id, monto_centavos, modo, fecha, hoy
    )


@router.post(
    "/{credito_id}/abonos",
    response_model=CreditoLeer,
    summary="Registrar un abono a capital y recalcular los pagos pendientes",
)
def registrar_abono(
    sesion: SesionBD, credito_id: int, datos: AbonoCrear, hoy: date | None = None
) -> CreditoLeer:
    return servicio_creditos.registrar_abono(sesion, credito_id, datos, hoy)


@router.delete(
    "/{credito_id}/abonos/ultimo",
    response_model=CreditoLeer,
    summary="Deshacer el último abono a capital",
)
def eliminar_ultimo_abono(
    sesion: SesionBD, credito_id: int, hoy: date | None = None
) -> CreditoLeer:
    return servicio_creditos.eliminar_ultimo_abono(sesion, credito_id, hoy)


@router.post(
    "/{credito_id}/pagos-atrasados",
    response_model=PagosAtrasadosMarcados,
    summary="Marcar como hechos los pagos programados antes de una fecha",
)
def marcar_pagos_atrasados(
    sesion: SesionBD,
    credito_id: int,
    fecha: date | None = None,
) -> PagosAtrasadosMarcados:
    marcados, total = servicio_creditos.marcar_pagos_atrasados(
        sesion, credito_id, hoy=fecha
    )
    return PagosAtrasadosMarcados(marcados=marcados, total_centavos=total)


@router.post(
    "/pagos/{pago_id}/pagar",
    response_model=CreditoLeer,
    summary="Marcar un pago del crédito como realizado",
)
def pagar(
    sesion: SesionBD,
    pago_id: int,
    fecha: date | None = None,
    hoy: date | None = None,
    cuenta_id: int | None = None,
    sin_cuenta: bool = False,
) -> CreditoLeer:
    return servicio_creditos.marcar_pago(
        sesion, pago_id, True, fecha, hoy, cuenta_id=cuenta_id, sin_cuenta=sin_cuenta
    )


@router.post(
    "/pagos/{pago_id}/despagar",
    response_model=CreditoLeer,
    summary="Deshacer el marcado de un pago",
)
def despagar(sesion: SesionBD, pago_id: int, hoy: date | None = None) -> CreditoLeer:
    return servicio_creditos.marcar_pago(sesion, pago_id, False, None, hoy)
