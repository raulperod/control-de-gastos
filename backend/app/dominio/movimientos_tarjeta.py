"""Sumas de una tarjeta sobre sus movimientos ya cargados en memoria.

Quien llama carga una vez los movimientos de la tarjeta con
``servicio_tarjetas.cargar_movimientos`` y de ahí salen todos los totales. Este
módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from typing import NamedTuple

from .periodos import corte_que_cubre, cortes_en_rango


class CargoDeTarjeta(NamedTuple):
    """Gasto cargado a la tarjeta."""

    fecha: date
    monto_centavos: int


class PagoDeTarjeta(NamedTuple):
    """Pago hecho a la tarjeta."""

    fecha: date
    monto_centavos: int


class MensualidadDeTarjeta(NamedTuple):
    """Mensualidad MSI de una compra de la tarjeta.

    ``cubierta_por_pago`` dice que un pago de tarjeta la abonó; ``pagada`` es la
    marca con la que el saldo insoluto la deja de contar. Son independientes: una
    compra en curso nace con mensualidades pagadas sin pago ligado.
    """

    fecha_corte: date
    monto_centavos: int
    cubierta_por_pago: bool
    pagada: bool


@dataclass(frozen=True)
class MovimientosDeTarjeta:
    """Movimientos de una tarjeta, cargados una vez."""

    gastos: tuple[CargoDeTarjeta, ...]
    mensualidades: tuple[MensualidadDeTarjeta, ...]
    pagos: tuple[PagoDeTarjeta, ...]


def total_gastos_periodo(m: MovimientosDeTarjeta, inicio: date, fin: date) -> int:
    """Gastos a crédito con fecha dentro del periodo, ambos extremos incluidos."""
    return sum(g.monto_centavos for g in m.gastos if inicio <= g.fecha <= fin)


def total_mensualidades_corte(m: MovimientosDeTarjeta, fecha_corte: date) -> int:
    """Mensualidades MSI cargadas exactamente a ese corte."""
    return sum(x.monto_centavos for x in m.mensualidades if x.fecha_corte == fecha_corte)


def total_gastos_a_credito(m: MovimientosDeTarjeta) -> int:
    """Todos los gastos cargados a la tarjeta, sin acotar a un periodo."""
    return sum(g.monto_centavos for g in m.gastos)


def pagos_aplicados_a_gastos(m: MovimientosDeTarjeta) -> int:
    """Parte de los pagos que abonó gastos, no mensualidades MSI."""
    cubiertas = sum(x.monto_centavos for x in m.mensualidades if x.cubierta_por_pago)
    return max(0, total_pagos(m) - cubiertas)


def cargos_facturados_hasta(m: MovimientosDeTarjeta, corte: date) -> int:
    """Gastos con fecha hasta el corte más mensualidades cargadas a ese corte o antes."""
    gastos = sum(g.monto_centavos for g in m.gastos if g.fecha <= corte)
    mensualidades = sum(
        x.monto_centavos for x in m.mensualidades if x.fecha_corte <= corte
    )
    return gastos + mensualidades


def primer_movimiento(m: MovimientosDeTarjeta) -> date | None:
    """Fecha del cargo más antiguo de la tarjeta."""
    fechas = [g.fecha for g in m.gastos] + [x.fecha_corte for x in m.mensualidades]
    return min(fechas) if fechas else None


def cargos_por_corte_cerrado(
    m: MovimientosDeTarjeta, dia_corte: int, hasta_corte: date
) -> list[tuple[date, int]]:
    """Lo facturado en cada corte ya cerrado, del más viejo al más nuevo.

    Las mensualidades cuya fecha de corte no coincide con un corte del calendario
    de la tarjeta no cuentan.
    """
    primero = primer_movimiento(m)
    if primero is None:
        return []

    por_corte: defaultdict[date, int] = defaultdict(int)
    for g in m.gastos:
        por_corte[corte_que_cubre(g.fecha, dia_corte)] += g.monto_centavos
    for x in m.mensualidades:
        por_corte[x.fecha_corte] += x.monto_centavos

    cargos: list[tuple[date, int]] = []
    for corte in cortes_en_rango(corte_que_cubre(primero, dia_corte), hasta_corte, dia_corte):
        total = por_corte.get(corte, 0)
        if total > 0:
            cargos.append((corte, total))
    return cargos


def total_pagos(m: MovimientosDeTarjeta) -> int:
    """Todos los pagos hechos a la tarjeta, sin acotar a un periodo."""
    return sum(p.monto_centavos for p in m.pagos)


def total_pagos_periodo(m: MovimientosDeTarjeta, inicio: date, fin: date) -> int:
    """Pagos registrados a la tarjeta dentro del periodo."""
    return sum(p.monto_centavos for p in m.pagos if inicio <= p.fecha <= fin)


def saldo_msi_pendiente(m: MovimientosDeTarjeta) -> int:
    """Saldo insoluto de las mensualidades que no están marcadas como pagadas."""
    return sum(x.monto_centavos for x in m.mensualidades if not x.pagada)
