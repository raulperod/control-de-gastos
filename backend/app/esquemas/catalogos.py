"""Esquemas de etiquetas, tarjetas de crédito y configuración."""

from __future__ import annotations

from datetime import date

from pydantic import Field

from .comunes import (
    ColorHexadecimal,
    DiaDelMes,
    ModeloBase,
    ModeloEntrada,
    MontoCentavos,
)

# --------------------------------------------------------------------------- etiquetas


class GastoPorEtiqueta(ModeloBase):
    """Cuánto aporta una etiqueta a un total, y qué parte del mismo representa.

    Vive aquí y no en los esquemas del panel porque también lo usa el detalle de un
    corte: el panel ya importa de este módulo, y al revés habría un ciclo.
    """

    etiqueta_id: int | None
    nombre: str
    color: str
    total_centavos: int
    porcentaje: float


class EtiquetaCrear(ModeloEntrada):
    nombre: str = Field(min_length=1, max_length=60)
    color: ColorHexadecimal = "#8e8e93"


class EtiquetaActualizar(ModeloEntrada):
    nombre: str | None = Field(default=None, min_length=1, max_length=60)
    color: ColorHexadecimal | None = None
    activa: bool | None = None


class EtiquetaLeer(ModeloBase):
    id: int
    nombre: str
    color: str
    activa: bool


# --------------------------------------------------------------------------- tarjetas


class TarjetaCrear(ModeloEntrada):
    alias: str = Field(min_length=1, max_length=60)
    banco: str = Field(min_length=1, max_length=60)
    dia_corte: DiaDelMes
    dia_limite_pago: DiaDelMes
    limite_credito_centavos: MontoCentavos
    color: ColorHexadecimal = "#007aff"
    cuenta_pago_id: int | None = None


class TarjetaActualizar(ModeloEntrada):
    alias: str | None = Field(default=None, min_length=1, max_length=60)
    banco: str | None = Field(default=None, min_length=1, max_length=60)
    dia_corte: DiaDelMes | None = None
    dia_limite_pago: DiaDelMes | None = None
    limite_credito_centavos: MontoCentavos | None = None
    color: ColorHexadecimal | None = None
    activa: bool | None = None
    # A diferencia de los demás campos, un nulo explícito sí se guarda: quita la cuenta.
    cuenta_pago_id: int | None = None
    # El cambio del día de corte reprograma las mensualidades MSI pendientes.
    # La interfaz debe pedir confirmación explícita antes de enviarlo en verdadero.
    reprogramar_mensualidades_pendientes: bool = False


class TarjetaLeer(ModeloBase):
    id: int
    alias: str
    banco: str
    dia_corte: int
    dia_limite_pago: int
    limite_credito_centavos: int
    color: str
    activa: bool
    cuenta_pago_id: int | None = None


class CorteConSaldo(ModeloBase):
    """Un corte ya cerrado que todavía debe dinero."""

    fecha_corte: date
    fecha_limite_pago: date
    saldo_centavos: int
    vencido: bool


class ResumenTarjeta(ModeloBase):
    """Estado del periodo en curso de una tarjeta."""

    tarjeta: TarjetaLeer
    fecha_corte_actual: date
    fecha_corte_anterior: date
    inicio_periodo: date
    fecha_limite_pago: date
    dias_para_corte: int
    dias_para_limite_pago: int
    gastos_periodo_centavos: int
    mensualidades_periodo_centavos: int
    pagos_periodo_centavos: int
    pago_para_no_generar_intereses_centavos: int
    saldo_msi_pendiente_centavos: int
    # Lo ya facturado en cortes cerrados que sigue sin pagarse: se debe ahora, no
    # en el corte que viene.
    saldo_corte_anterior_centavos: int
    fecha_limite_pago_anterior: date
    saldo_anterior_vencido: bool
    # Desglose de ese saldo: qué corte cerrado aporta cuánto, del más viejo al más
    # nuevo. Suma exactamente `saldo_corte_anterior_centavos`.
    cortes_pendientes: list[CorteConSaldo] = Field(default_factory=list)
    # Lo que ya pasó su fecha límite, de todos los cortes cerrados.
    saldo_vencido_centavos: int = 0
    # El pago pendiente más cercano que todavía no vence: el de un corte cerrado
    # si queda alguno al corriente, si no el del corte en curso. Es la cifra que
    # responde «qué pago y para cuándo». Nulo si no hay nada por pagar.
    proximo_pago_centavos: int | None = None
    proximo_pago_fecha: date | None = None
    proximo_pago_dias: int | None = None
    proximo_pago_es_corte_en_curso: bool = False
    deuda_utilizada_centavos: int
    credito_disponible_centavos: int
    porcentaje_utilizacion: float
    nivel_alerta: str


class MovimientoDelPeriodo(ModeloBase):
    """Renglón del detalle de un periodo de corte."""

    tipo: str  # gasto | mensualidad_msi | pago
    fecha: date
    descripcion: str
    monto_centavos: int
    referencia_id: int
    # Verdadero cuando el gasto nació de una plantilla de gasto fijo. Cuenta igual
    # que cualquier otro; se distingue solo para que se reconozca de un vistazo.
    es_recurrente: bool = False


class DetallePeriodo(ModeloBase):
    tarjeta_id: int
    fecha_corte: date
    inicio_periodo: date
    fecha_limite_pago: date
    gastos: list[MovimientoDelPeriodo]
    mensualidades: list[MovimientoDelPeriodo]
    pagos: list[MovimientoDelPeriodo]
    total_gastos_centavos: int
    total_mensualidades_centavos: int
    total_pagos_centavos: int
    # Lo que este corte facturó: gastos más mensualidades, sin restar abonos. Es la
    # suma de los movimientos que devuelve este mismo detalle.
    total_cargado_centavos: int
    # En qué se fue lo que carga a este corte. No cuenta los pagos: son abonos a la
    # deuda, no gasto, y sumarlos falsearía el reparto.
    por_etiqueta: list[GastoPorEtiqueta] = Field(default_factory=list)


# ---------------------------------------------------------------------- configuración


class ConfiguracionLeer(ModeloBase):
    umbral_utilizacion_medio: int
    umbral_utilizacion_alto: int
    umbral_presupuesto_alerta: int
    umbral_presupuesto_excedido: int
    tasa_isr_ahorro_bps: int


class ConfiguracionActualizar(ModeloEntrada):
    umbral_utilizacion_medio: int | None = Field(default=None, ge=1, le=100)
    umbral_utilizacion_alto: int | None = Field(default=None, ge=1, le=100)
    umbral_presupuesto_alerta: int | None = Field(default=None, ge=1, le=100)
    umbral_presupuesto_excedido: int | None = Field(default=None, ge=1, le=200)
    # Admite cero: una cuenta exenta de retención es un caso real.
    tasa_isr_ahorro_bps: int | None = Field(default=None, ge=0, le=2_000)
