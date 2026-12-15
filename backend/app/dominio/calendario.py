"""Utilidades de aritmética de calendario.

Todas las operaciones que avanzan o retroceden meses viven aquí. Se usa aritmética
de (año, mes) y nunca sumas de días: sumar 30 días produce deriva y rompe los cortes
en meses de distinta longitud.
"""

from __future__ import annotations

from calendar import monthrange
from datetime import date

# Rango aceptado para un "día del mes" configurado por el usuario (día de corte,
# día límite de pago, día de cobro de un servicio).
DIA_MINIMO = 1
DIA_MAXIMO = 31


def validar_dia_del_mes(dia: int, nombre_campo: str = "día") -> int:
    """Valida que un día configurado esté entre 1 y 31."""
    if not isinstance(dia, int) or isinstance(dia, bool):
        raise TypeError(f"El {nombre_campo} debe ser un número entero.")
    if dia < DIA_MINIMO or dia > DIA_MAXIMO:
        raise ValueError(f"El {nombre_campo} debe estar entre {DIA_MINIMO} y {DIA_MAXIMO}.")
    return dia


def ultimo_dia_del_mes(anio: int, mes: int) -> int:
    """Devuelve el último día del mes indicado (28, 29, 30 o 31)."""
    return monthrange(anio, mes)[1]


def sumar_meses(anio: int, mes: int, meses: int) -> tuple[int, int]:
    """Avanza (o retrocede, con valores negativos) una cantidad de meses.

    Trabaja solo con año y mes para evitar cualquier deriva por longitud de mes.
    """
    total = (anio * 12 + (mes - 1)) + meses
    return total // 12, (total % 12) + 1


def fecha_con_dia_recortado(anio: int, mes: int, dia: int) -> date:
    """Construye una fecha recortando el día al último día real del mes.

    Es la regla base del sistema: un día 31 se convierte en 30 de abril,
    en 28 de febrero (o 29 si el año es bisiesto).
    """
    return date(anio, mes, min(dia, ultimo_dia_del_mes(anio, mes)))
