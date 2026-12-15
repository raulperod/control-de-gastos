"""Esquemas de créditos con pagos fijos: nómina, automotriz, personal."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .catalogos import EtiquetaLeer
from .comunes import DiaDelMes, ModeloBase, ModeloEntrada, MontoCentavos, TextoCorto

TipoCredito = Literal["nomina", "automotriz", "personal", "hipotecario"]
FormaPagoCredito = Literal["descuento_nomina", "debito", "efectivo"]
PeriodicidadCredito = Literal["quincenal", "mensual"]
ModoAbono = Literal["reducir_plazo", "reducir_mensualidad"]

# La tasa viaja en puntos base para no usar decimales: 1250 = 12.50 % anual.
TasaAnualBps = Field(
    default=None,
    ge=0,
    le=20_000,
    description="Tasa anual en puntos base (1250 = 12.50 %). Opcional.",
)


class CreditoCrear(ModeloEntrada):
    descripcion: TextoCorto
    tipo: TipoCredito
    institucion: str = Field(default="", max_length=120)
    monto_original_centavos: MontoCentavos
    num_pagos: int = Field(ge=2, le=360, description="Número total de pagos (2 a 360)")
    pago_centavos: MontoCentavos
    tasa_anual_bps: int | None = TasaAnualBps
    periodicidad: PeriodicidadCredito
    fecha_primer_pago: date
    dia_pago_1: DiaDelMes
    dia_pago_2: DiaDelMes | None = None
    forma_pago: FormaPagoCredito
    pagos_realizados: int = Field(
        default=0,
        ge=0,
        description="Pagos ya realizados al momento del alta (créditos en curso)",
    )
    etiqueta_id: int | None = None
    cuenta_pago_id: int | None = None

    @model_validator(mode="after")
    def validar_dias_de_pago(self) -> CreditoCrear:
        if self.periodicidad == "quincenal" and self.dia_pago_2 is None:
            raise ValueError(
                "Un crédito quincenal necesita sus dos días de pago del mes."
            )
        if self.periodicidad == "quincenal" and self.dia_pago_2 == self.dia_pago_1:
            raise ValueError("Los dos días de pago quincenales deben ser distintos.")
        if self.periodicidad == "mensual" and self.dia_pago_2 is not None:
            raise ValueError("Un crédito mensual solo tiene un día de pago.")
        return self


class CreditoActualizar(ModeloEntrada):
    """Solo se editan los datos descriptivos: el calendario ya está comprometido."""

    descripcion: TextoCorto | None = None
    institucion: str | None = Field(default=None, max_length=120)
    etiqueta_id: int | None = None
    cuenta_pago_id: int | None = None


class PagoCreditoLeer(ModeloBase):
    id: int
    numero: int
    monto_centavos: int
    capital_centavos: int | None = None
    interes_centavos: int | None = None
    saldo_despues_centavos: int | None = None
    fecha_programada: date
    pagado: bool
    fecha_pago: date | None = None
    cuenta_id: int | None = None


class AbonoLeer(ModeloBase):
    id: int
    fecha: date
    monto_centavos: int
    modo: str
    cuenta_id: int | None = None


class CreditoLeer(ModeloBase):
    id: int
    descripcion: str
    tipo: str
    institucion: str
    monto_original_centavos: int
    num_pagos: int
    pago_centavos: int
    tasa_anual_bps: int | None = None
    periodicidad: str
    fecha_primer_pago: date
    dia_pago_1: int
    dia_pago_2: int | None = None
    forma_pago: str
    cuenta_pago_id: int | None = None
    estado: str
    etiqueta: EtiquetaLeer | None = None
    # Valores calculados a partir del calendario
    pagos_realizados: int
    saldo_pendiente_centavos: int
    total_pagado_centavos: int
    total_a_pagar_centavos: int
    interes_total_centavos: int
    # Nulo cuando el crédito no tiene tasa: sin ella no se separa capital de interés.
    capital_pendiente_centavos: int | None = None
    porcentaje_avance: float
    fecha_liquidacion: date | None = None
    proximo_pago_fecha: date | None = None
    proximo_pago_centavos: int | None = None
    pagos_vencidos: int = 0
    # Verdadero cuando los pagos se descuentan de la nómina: no cuentan como gasto
    # del mes porque el sueldo ya llega neto.
    descuenta_de_nomina: bool
    pagos: list[PagoCreditoLeer] = Field(default_factory=list)
    # Del más antiguo al más reciente: solo el último se puede deshacer.
    abonos: list[AbonoLeer] = Field(default_factory=list)


class CompromisoCredito(ModeloBase):
    """Total de pagos de crédito comprometidos en un mes futuro."""

    anio: int
    mes: int
    etiqueta_periodo: str
    total_centavos: int
    cantidad_pagos: int


class ProyeccionCreditos(ModeloBase):
    meses: list[CompromisoCredito]
    total_comprometido_centavos: int
    saldo_pendiente_total_centavos: int
    # Solo de los créditos que sí tienen tasa capturada.
    capital_pendiente_total_centavos: int


class LiquidarCredito(ModeloEntrada):
    fecha: date


class PagosAtrasadosMarcados(ModeloBase):
    marcados: int
    total_centavos: int


class SimulacionPago(ModeloBase):
    """Pago sugerido para un monto, plazo y tasa dados."""

    pago_sugerido_centavos: int
    total_a_pagar_centavos: int
    interes_total_centavos: int


class AbonoCrear(ModeloEntrada):
    """Un abono a capital. La fecha no puede ser futura: es dinero que ya salió."""

    monto_centavos: MontoCentavos
    modo: ModoAbono
    fecha: date
    # Omitida, se usa la cuenta de pago habitual del crédito; nula, ninguna. Cuenta
    # aun con descuento de nómina: el abono se paga aparte del sueldo.
    cuenta_id: int | None = None


class SimulacionAbono(ModeloBase):
    """Cómo queda el crédito si se registra el abono, sin guardar nada."""

    num_pagos_restantes: int
    pago_centavos: int
    fecha_liquidacion: date
    interes_ahorrado_centavos: int
