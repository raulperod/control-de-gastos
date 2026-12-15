"""Esquemas del simulador de dinero disponible."""

from __future__ import annotations

from datetime import date

from pydantic import Field

from .comunes import ModeloBase


class MesSimulado(ModeloBase):
    """Un mes de la proyección, con lo que entra y lo que sale por separado.

    Se distingue lo **registrado** de lo **proyectado** a propósito: no es lo mismo
    una mensualidad que ya está en el calendario que una nómina que se supone que
    llegará. Mezclarlas daría una cifra igual de precisa en apariencia y muy
    distinta en confianza.
    """

    anio: int
    mes: int
    etiqueta_periodo: str

    ingresos_registrados_centavos: int
    ingresos_proyectados_centavos: int
    rendimientos_centavos: int

    salidas_registradas_centavos: int
    salidas_proyectadas_centavos: int

    total_entra_centavos: int
    total_sale_centavos: int
    # Lo que sobra o falta ese mes por sí solo.
    disponible_centavos: int
    # La suma corrida desde hoy: dice si un mes malo se compensa con los anteriores.
    acumulado_centavos: int


class Simulacion(ModeloBase):
    hoy: date
    meses: list[MesSimulado] = Field(default_factory=list)
    # Lo que hay guardado en cajas de ahorro. No entra en el flujo del mes: es un
    # colchón que se puede usar, no dinero que llegue.
    saldo_en_ahorro_centavos: int
    peor_mes: str
    meses_en_negativo: int
    tasa_isr_bps: int
    # Sin una plantilla activa de nómina o ingreso fijo, «Nómina proyectada» vale 0
    # por falta de datos, no porque no vaya a entrar nada.
    tiene_ingresos_recurrentes: bool
