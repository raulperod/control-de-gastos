"""Cálculo de compras a Meses Sin Intereses (MSI).

Reglas del sistema:

1. Todos los montos son enteros de **centavos**. Nunca se usan flotantes ni redondeos.
2. El reparto es ``base = monto_total // num_meses``; el residuo (``monto_total %
   num_meses``) se suma a la **primera** mensualidad. Así la suma de las mensualidades
   es exactamente igual al monto total y el saldo pendiente nunca queda sobreestimado.
3. La primera mensualidad se carga al corte que cubre la fecha de compra; la
   mensualidad *k* se carga al corte del mes *k−1* posterior, recortado a fin de mes.
4. Una compra puede darse de alta **ya en curso** (migración desde Excel): las primeras
   ``meses_pagados`` mensualidades nacen marcadas como pagadas.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from .calendario import sumar_meses
from .periodos import corte_que_cubre, dia_corte_efectivo

# Rango razonable de plazos MSI aceptados por el sistema.
MESES_MINIMO = 2
MESES_MAXIMO = 60

# Plazos que ofrecen habitualmente los bancos; la interfaz los sugiere, pero se
# acepta cualquier valor dentro del rango anterior.
PLAZOS_SUGERIDOS = (3, 6, 9, 12, 18, 24)


@dataclass(frozen=True)
class MensualidadCalculada:
    """Una mensualidad del calendario de una compra a MSI."""

    numero: int
    monto_centavos: int
    fecha_corte: date
    pagada: bool


def validar_parametros(monto_total_centavos: int, num_meses: int, meses_pagados: int = 0) -> None:
    """Valida los datos de alta de una compra a MSI."""
    if not isinstance(monto_total_centavos, int) or isinstance(monto_total_centavos, bool):
        raise TypeError("El monto total debe ser un entero de centavos.")
    if monto_total_centavos <= 0:
        raise ValueError("El monto total debe ser mayor a cero.")
    if not isinstance(num_meses, int) or isinstance(num_meses, bool):
        raise TypeError("El número de meses debe ser un entero.")
    if num_meses < MESES_MINIMO or num_meses > MESES_MAXIMO:
        raise ValueError(
            f"El número de meses debe estar entre {MESES_MINIMO} y {MESES_MAXIMO}."
        )
    if not isinstance(meses_pagados, int) or isinstance(meses_pagados, bool):
        raise TypeError("Los meses pagados deben ser un entero.")
    if meses_pagados < 0:
        raise ValueError("Los meses pagados no pueden ser negativos.")
    if meses_pagados >= num_meses:
        raise ValueError(
            "Los meses pagados deben ser menores al plazo total; si ya pagaste todas "
            "las mensualidades, la compra está liquidada."
        )


def calcular_montos(monto_total_centavos: int, num_meses: int) -> list[int]:
    """Reparte el monto total entre las mensualidades, en centavos.

    El residuo de la división se suma a la primera mensualidad, de modo que
    ``sum(resultado) == monto_total_centavos`` siempre.
    """
    validar_parametros(monto_total_centavos, num_meses)
    base = monto_total_centavos // num_meses
    residuo = monto_total_centavos % num_meses
    montos = [base] * num_meses
    montos[0] += residuo
    return montos


def generar_calendario(
    monto_total_centavos: int,
    num_meses: int,
    fecha_compra: date,
    dia_corte: int,
    meses_pagados: int = 0,
) -> list[MensualidadCalculada]:
    """Genera el calendario completo de mensualidades de una compra a MSI."""
    validar_parametros(monto_total_centavos, num_meses, meses_pagados)
    montos = calcular_montos(monto_total_centavos, num_meses)
    primer_corte = corte_que_cubre(fecha_compra, dia_corte)

    calendario: list[MensualidadCalculada] = []
    for indice, monto in enumerate(montos):
        anio, mes = sumar_meses(primer_corte.year, primer_corte.month, indice)
        calendario.append(
            MensualidadCalculada(
                numero=indice + 1,
                monto_centavos=monto,
                fecha_corte=dia_corte_efectivo(dia_corte, anio, mes),
                pagada=indice < meses_pagados,
            )
        )
    return calendario


def recalcular_fechas_corte(
    calendario: list[MensualidadCalculada], dia_corte: int
) -> list[MensualidadCalculada]:
    """Reasigna las fechas de corte de las mensualidades **pendientes**.

    Se usa cuando el usuario cambia el día de corte de una tarjeta que ya tiene
    compras a MSI en curso. Las mensualidades ya pagadas conservan su fecha
    histórica: son un hecho consumado.
    """
    if not calendario:
        return []
    pendientes = [m for m in calendario if not m.pagada]
    if not pendientes:
        return list(calendario)

    primera_pendiente = min(pendientes, key=lambda m: m.numero)
    ancla = dia_corte_efectivo(
        dia_corte, primera_pendiente.fecha_corte.year, primera_pendiente.fecha_corte.month
    )

    resultado: list[MensualidadCalculada] = []
    for mensualidad in sorted(calendario, key=lambda m: m.numero):
        if mensualidad.pagada:
            resultado.append(mensualidad)
            continue
        desplazamiento = mensualidad.numero - primera_pendiente.numero
        anio, mes = sumar_meses(ancla.year, ancla.month, desplazamiento)
        resultado.append(
            MensualidadCalculada(
                numero=mensualidad.numero,
                monto_centavos=mensualidad.monto_centavos,
                fecha_corte=dia_corte_efectivo(dia_corte, anio, mes),
                pagada=False,
            )
        )
    return resultado


def saldo_pendiente(calendario: list[MensualidadCalculada]) -> int:
    """Suma en centavos de las mensualidades que aún no se pagan."""
    return sum(m.monto_centavos for m in calendario if not m.pagada)


def total_pagado(calendario: list[MensualidadCalculada]) -> int:
    """Suma en centavos de las mensualidades ya pagadas."""
    return sum(m.monto_centavos for m in calendario if m.pagada)


def mensualidades_pagadas(calendario: list[MensualidadCalculada]) -> int:
    """Cantidad de mensualidades marcadas como pagadas."""
    return sum(1 for m in calendario if m.pagada)


def fecha_liquidacion(calendario: list[MensualidadCalculada]) -> date | None:
    """Fecha de corte de la última mensualidad: cuándo termina de pagarse la compra."""
    if not calendario:
        return None
    return max(m.fecha_corte for m in calendario)


def proyeccion_mensual(
    calendario: list[MensualidadCalculada],
) -> dict[tuple[int, int], int]:
    """Compromiso pendiente por (año, mes) según la fecha de corte de cada mensualidad.

    Sirve para responder "cuánto de mi ingreso futuro ya está comprometido".
    """
    proyeccion: dict[tuple[int, int], int] = {}
    for mensualidad in calendario:
        if mensualidad.pagada:
            continue
        clave = (mensualidad.fecha_corte.year, mensualidad.fecha_corte.month)
        proyeccion[clave] = proyeccion.get(clave, 0) + mensualidad.monto_centavos
    return proyeccion
