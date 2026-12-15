"""Cálculo de ocurrencias de movimientos recurrentes.

Cubre tanto la nómina (ingreso quincenal o mensual) como los gastos fijos
(mensual, bimestral o anual).

El sistema **no ejecuta tareas en segundo plano**: la aplicación no corre todo el
tiempo. En su lugar, las ocurrencias vencidas se calculan al vuelo comparando la
regla contra la fecha de la última confirmación. El cálculo no escribe nada, así
que consultarlo mil veces es inofensivo: solo al confirmar se crea el movimiento.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from .calendario import fecha_con_dia_recortado, sumar_meses, validar_dia_del_mes

PERIODICIDAD_QUINCENAL = "quincenal"
PERIODICIDAD_MENSUAL = "mensual"
PERIODICIDAD_BIMESTRAL = "bimestral"
PERIODICIDAD_ANUAL = "anual"

PERIODICIDADES_INGRESO = (PERIODICIDAD_QUINCENAL, PERIODICIDAD_MENSUAL)
PERIODICIDADES_GASTO = (
    PERIODICIDAD_MENSUAL,
    PERIODICIDAD_BIMESTRAL,
    PERIODICIDAD_ANUAL,
)
PERIODICIDADES_VALIDAS = (
    PERIODICIDAD_QUINCENAL,
    PERIODICIDAD_MENSUAL,
    PERIODICIDAD_BIMESTRAL,
    PERIODICIDAD_ANUAL,
)


@dataclass(frozen=True)
class ReglaRecurrencia:
    """Describe cada cuándo ocurre un movimiento recurrente.

    ``dias`` son los días del mes en que ocurre (uno para las periodicidades
    mensual, bimestral y anual; dos para la quincenal). Un día 31 significa
    "último día del mes" gracias al recorte.

    ``mes_ancla`` indica, para las periodicidades bimestral y anual, uno de los
    meses en que sí ocurre el cobro (por ejemplo, un recibo bimestral anclado a
    enero ocurre en enero, marzo, mayo...).
    """

    periodicidad: str
    dias: tuple[int, ...]
    mes_ancla: int | None = None

    def __post_init__(self) -> None:
        if self.periodicidad not in PERIODICIDADES_VALIDAS:
            raise ValueError(
                "Periodicidad no válida. Usa: " + ", ".join(PERIODICIDADES_VALIDAS) + "."
            )
        if not self.dias:
            raise ValueError("La regla necesita al menos un día de cobro.")
        for dia in self.dias:
            validar_dia_del_mes(dia, "día de cobro")
        if self.periodicidad == PERIODICIDAD_QUINCENAL and len(self.dias) != 2:
            raise ValueError("Una regla quincenal necesita exactamente dos días de pago.")
        if self.periodicidad != PERIODICIDAD_QUINCENAL and len(self.dias) != 1:
            raise ValueError("Esta periodicidad admite un solo día de cobro.")
        if self.periodicidad in (PERIODICIDAD_BIMESTRAL, PERIODICIDAD_ANUAL):
            if self.mes_ancla is None:
                raise ValueError(
                    "Las reglas bimestral y anual necesitan un mes de referencia."
                )
            if not 1 <= self.mes_ancla <= 12:
                raise ValueError("El mes de referencia debe estar entre 1 y 12.")


def _mes_aplica(regla: ReglaRecurrencia, mes: int) -> bool:
    """Indica si la regla produce ocurrencias en el mes indicado."""
    if regla.periodicidad in (PERIODICIDAD_QUINCENAL, PERIODICIDAD_MENSUAL):
        return True
    if regla.periodicidad == PERIODICIDAD_BIMESTRAL:
        return (mes - (regla.mes_ancla or 1)) % 2 == 0
    return mes == regla.mes_ancla


def ocurrencias_entre(regla: ReglaRecurrencia, desde: date, hasta: date) -> list[date]:
    """Fechas en que ocurre el movimiento dentro del rango (ambos extremos inclusive)."""
    if desde > hasta:
        return []

    fechas: list[date] = []
    anio, mes = desde.year, desde.month
    while (anio, mes) <= (hasta.year, hasta.month):
        if _mes_aplica(regla, mes):
            for dia in sorted(set(regla.dias)):
                fecha = fecha_con_dia_recortado(anio, mes, dia)
                if desde <= fecha <= hasta:
                    fechas.append(fecha)
        anio, mes = sumar_meses(anio, mes, 1)
    # Se deduplica porque dos días distintos pueden recortarse al mismo: los días 30
    # y 31 caen ambos en el 28 de febrero, y eso es un cobro, no dos.
    return sorted(set(fechas))


def corresponde_al_dia(fecha: date, dia_de_pago: int) -> bool:
    """¿Esta fecha es la que produce ese día de pago en su mes, ya recortado?

    No basta comparar ``fecha.day``: un pago el 31 cae el 28 en febrero, y ahí
    ``fecha.day`` vale 28 aunque el día de pago configurado sea 31.
    """
    return fecha_con_dia_recortado(fecha.year, fecha.month, dia_de_pago) == fecha


def pendientes(
    regla: ReglaRecurrencia,
    hoy: date,
    inicio: date,
    ultima_confirmacion: date | None = None,
) -> list[date]:
    """Ocurrencias ya vencidas que aún no se han confirmado, de la más antigua a la más reciente.

    ``inicio`` es la fecha de alta de la regla: nunca se sugieren periodos previos.
    El cálculo es idempotente porque no escribe nada; al confirmar una ocurrencia,
    ``ultima_confirmacion`` avanza y esa fecha deja de aparecer.
    """
    desde = inicio
    if ultima_confirmacion is not None:
        desde = max(desde, ultima_confirmacion + timedelta(days=1))
    return ocurrencias_entre(regla, desde, hoy)


def proxima_ocurrencia(regla: ReglaRecurrencia, hoy: date) -> date | None:
    """Siguiente fecha en que ocurrirá el movimiento, a partir de mañana."""
    desde = hoy + timedelta(days=1)
    # Un horizonte de 13 meses cubre incluso la periodicidad anual.
    anio, mes = sumar_meses(desde.year, desde.month, 13)
    horizonte = fecha_con_dia_recortado(anio, mes, 28)
    futuras = ocurrencias_entre(regla, desde, horizonte)
    return futuras[0] if futuras else None


def ocurrencias_por_mes(regla: ReglaRecurrencia, anio: int, mes: int) -> int:
    """Cuántas veces ocurre el movimiento en un mes concreto.

    Útil para calcular el total mensual comprometido en gastos fijos.
    """
    primero = date(anio, mes, 1)
    ultimo = fecha_con_dia_recortado(anio, mes, 31)
    return len(ocurrencias_entre(regla, primero, ultimo))
