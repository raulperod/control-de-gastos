"""Esquemas del panel principal.

El panel se sirve en una sola respuesta agregada para que la pantalla se pinte con
una única petición.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from .catalogos import GastoPorEtiqueta, ResumenTarjeta
from .comunes import ModeloBase
from .credito import CompromisoMensual
from .planeacion import MetaLeer, PresupuestoLeer
from .prestamo import CompromisoCredito, CreditoLeer
from .recurrentes import OcurrenciaPendiente
from .respaldo import EstadoRespaldo


class ResumenDelMes(ModeloBase):
    anio: int
    mes: int
    etiqueta_periodo: str
    ingresos_centavos: int
    gastos_centavos: int
    # De qué se compone `gastos_centavos`. Los cuatro suman exactamente ese total.
    # Existen porque el gasto del mes incluye cosas que no aparecen en la pantalla
    # de gastos, y sin desglosarlo el número parece no cuadrar con nada.
    gastos_directos_centavos: int = 0
    mensualidades_msi_centavos: int = 0
    pagos_credito_centavos: int = 0
    abonos_credito_centavos: int = 0
    balance_centavos: int
    ingresos_mes_anterior_centavos: int
    gastos_mes_anterior_centavos: int
    variacion_gastos_porcentaje: float | None = None
    variacion_ingresos_porcentaje: float | None = None


class MovimientoDelGasto(ModeloBase):
    """Un renglón del gasto del mes, con lo justo para reconocerlo."""

    origen: Literal["gasto", "msi", "credito", "abono_credito"]
    # Cuándo ocurrió: la compra, o el corte al que carga la mensualidad.
    fecha: date
    # Cuándo sale el dinero. Es la que decide en qué mes cuenta, y difiere de
    # `fecha` en todo lo que va a crédito.
    fecha_pago: date
    descripcion: str
    detalle: str = ""
    monto_centavos: int


class DetalleGastoDelMes(ModeloBase):
    """Todos los movimientos que componen el gasto de un mes.

    Va aparte del panel y no dentro de él: es una lista larga que solo hace falta
    cuando el usuario pide ver el detalle, y cargarla siempre encarecería la pantalla
    de entrada.
    """

    anio: int
    mes: int
    etiqueta_periodo: str
    total_centavos: int
    movimientos: list[MovimientoDelGasto] = Field(default_factory=list)


class MovimientoDeIngreso(ModeloBase):
    """Un renglón de los ingresos del mes."""

    fecha: date
    descripcion: str
    detalle: str = ""
    monto_centavos: int


class DetalleIngresosDelMes(ModeloBase):
    """Todos los ingresos que componen la cifra del mes."""

    anio: int
    mes: int
    etiqueta_periodo: str
    total_centavos: int
    movimientos: list[MovimientoDeIngreso] = Field(default_factory=list)


class PuntoEvolucion(ModeloBase):
    anio: int
    mes: int
    etiqueta_periodo: str
    ingresos_centavos: int
    gastos_centavos: int
    balance_centavos: int


class PagoProximo(ModeloBase):
    tarjeta_id: int
    tarjeta_alias: str
    color: str
    fecha_limite_pago: date
    dias_restantes: int
    monto_centavos: int
    # Verdadero cuando lo que se debe viene de un corte ya cerrado, no del actual.
    es_saldo_anterior: bool = False
    # El corte del que viene, cuando es uno ya cerrado.
    fecha_corte: date | None = None
    vencido: bool = False


class PagoCreditoProximo(ModeloBase):
    """Un pago de crédito sin registrar que vence este mes o el siguiente."""

    credito_id: int
    descripcion: str
    institucion: str
    numero: int
    num_pagos: int
    fecha_programada: date
    dias_restantes: int
    monto_centavos: int
    # Se descuenta del sueldo en vez de pagarse a mano: el panel no lo marca
    # como urgente ni vencido.
    descuenta_de_nomina: bool = False


class SaldoDeCuenta(ModeloBase):
    """Lo que hay hoy en una cuenta activa."""

    id: int
    nombre: str
    tipo: str
    color: str
    saldo_centavos: int


class Dashboard(ModeloBase):
    hoy: date
    # Siempre de hoy, aunque se consulte otro mes. Solo cuentas activas.
    cuentas: list[SaldoDeCuenta] = Field(default_factory=list)
    dinero_disponible_centavos: int = 0
    resumen: ResumenDelMes
    gastos_por_etiqueta: list[GastoPorEtiqueta] = Field(default_factory=list)
    evolucion: list[PuntoEvolucion] = Field(default_factory=list)
    tarjetas: list[ResumenTarjeta] = Field(default_factory=list)
    pagos_proximos: list[PagoProximo] = Field(default_factory=list)
    pagos_creditos_proximos: list[PagoCreditoProximo] = Field(default_factory=list)
    compromisos_msi: list[CompromisoMensual] = Field(default_factory=list)
    compromisos_creditos: list[CompromisoCredito] = Field(default_factory=list)
    creditos: list[CreditoLeer] = Field(default_factory=list)
    ingresos_pendientes: list[OcurrenciaPendiente] = Field(default_factory=list)
    gastos_pendientes: list[OcurrenciaPendiente] = Field(default_factory=list)
    presupuestos_criticos: list[PresupuestoLeer] = Field(default_factory=list)
    metas: list[MetaLeer] = Field(default_factory=list)
    aviso_respaldo: EstadoRespaldo
