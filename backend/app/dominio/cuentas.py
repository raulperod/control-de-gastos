"""Cuentas: dónde está el dinero (débito, ahorro, efectivo) y cuánto hay.

Reglas del sistema:

1. Todos los montos son enteros de **centavos**.
2. El saldo **no se almacena**: se calcula con el saldo inicial más todos los
   movimientos vinculados a la cuenta. Corregir un movimiento nunca deja la cuenta
   descuadrada.
3. El saldo inicial es el saldo **al cierre** de su fecha. Los movimientos de ese
   mismo día, o anteriores, ya están dentro de esa cifra y no se cuentan otra vez.
4. Un movimiento con fecha futura no cuenta hasta su día.
5. Solo una cuenta de débito puede tener saldo negativo (sobregiro). En ahorro y
   efectivo no existe dinero que no esté.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Literal

TIPO_DEBITO = "debito"
TIPOS_CUENTA = ("debito", "ahorro", "efectivo")

TIPOS_MOVIMIENTO_CUENTA = (
    "entrada",
    "salida",
    "rendimiento",
    "ajuste_a_favor",
    "ajuste_en_contra",
)

SENTIDO_POR_TIPO: dict[str, Literal["entrada", "salida"]] = {
    "entrada": "entrada",
    "salida": "salida",
    "rendimiento": "entrada",
    "ajuste_a_favor": "entrada",
    "ajuste_en_contra": "salida",
}


@dataclass(frozen=True)
class MovimientoDeSaldo:
    """Un movimiento que mueve el saldo de una cuenta, ya reducido a lo esencial."""

    fecha: date
    monto_centavos: int
    sentido: Literal["entrada", "salida"]


def saldo_de_cuenta(
    saldo_inicial_centavos: int,
    fecha_saldo_inicial: date | None,
    movimientos: Iterable[MovimientoDeSaldo],
    hoy: date,
) -> int:
    """Saldo de la cuenta al cierre de ``hoy``.

    Cuenta los movimientos posteriores a ``fecha_saldo_inicial`` (si no hay fecha,
    todos) y que no sean posteriores a ``hoy``.
    """
    saldo = saldo_inicial_centavos
    for movimiento in movimientos:
        if movimiento.sentido not in ("entrada", "salida"):
            raise ValueError(f"Sentido de movimiento desconocido: {movimiento.sentido}")
        if movimiento.fecha > hoy:
            continue
        if fecha_saldo_inicial is not None and movimiento.fecha <= fecha_saldo_inicial:
            continue
        if movimiento.sentido == "entrada":
            saldo += movimiento.monto_centavos
        else:
            saldo -= movimiento.monto_centavos
    return saldo


def validar_tipo_cuenta(tipo: str) -> str:
    """Valida el tipo de cuenta."""
    if tipo not in TIPOS_CUENTA:
        raise ValueError("El tipo de cuenta debe ser débito, ahorro o efectivo.")
    return tipo


def validar_saldo_inicial(tipo: str, centavos: int) -> int:
    """Valida el saldo inicial según el tipo de cuenta."""
    validar_tipo_cuenta(tipo)
    if not isinstance(centavos, int) or isinstance(centavos, bool):
        raise TypeError("El saldo inicial debe ser un entero de centavos.")
    if centavos < 0 and tipo != TIPO_DEBITO:
        raise ValueError(
            "El saldo inicial no puede ser negativo en una cuenta de ahorro o efectivo."
        )
    return centavos


def ajuste_para(saldo_app_centavos: int, saldo_banco_centavos: int) -> tuple[str, int] | None:
    """Ajuste que cuadra el saldo de la aplicación con el del banco.

    Devuelve ``(tipo, monto)`` con monto positivo, o ``None`` si ya coinciden.
    """
    diferencia = saldo_banco_centavos - saldo_app_centavos
    if diferencia == 0:
        return None
    if diferencia > 0:
        return ("ajuste_a_favor", diferencia)
    return ("ajuste_en_contra", -diferencia)
