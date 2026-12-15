"""Esquemas de compras a Meses Sin Intereses y pagos a tarjeta."""

from __future__ import annotations

from datetime import date

from pydantic import Field, model_validator

from .catalogos import EtiquetaLeer
from .comunes import ModeloBase, ModeloEntrada, MontoCentavos, TextoCorto


class CompraMSICrear(ModeloEntrada):
    tarjeta_id: int
    descripcion: TextoCorto
    monto_total_centavos: MontoCentavos
    num_meses: int = Field(ge=2, le=60, description="Plazo en meses (2 a 60)")
    fecha_compra: date
    meses_pagados: int = Field(
        default=0,
        ge=0,
        description="Mensualidades ya pagadas al momento del alta (compras en curso)",
    )
    etiquetas: list[int] = Field(default_factory=list)


class CompraMSIActualizar(ModeloEntrada):
    """Todo lo que se puede corregir de una compra ya registrada.

    La descripción y las etiquetas no afectan al calendario. Los cuatro campos de
    abajo sí lo definen, así que cambiarlos obliga a rehacerlo; el servicio explica
    en qué casos se niega a hacerlo.
    """

    descripcion: TextoCorto | None = None
    etiquetas: list[int] | None = None
    tarjeta_id: int | None = None
    monto_total_centavos: MontoCentavos | None = None
    num_meses: int | None = Field(default=None, ge=2, le=60)
    fecha_compra: date | None = None


class MensualidadLeer(ModeloBase):
    id: int
    numero: int
    monto_centavos: int
    fecha_corte: date
    pagada: bool
    fecha_pago: date | None = None
    pago_tarjeta_id: int | None = None


class CompraMSILeer(ModeloBase):
    id: int
    tarjeta_id: int
    tarjeta_alias: str | None = None
    descripcion: str
    monto_total_centavos: int
    num_meses: int
    fecha_compra: date
    estado: str
    etiquetas: list[EtiquetaLeer] = Field(default_factory=list)
    # Valores calculados a partir del calendario
    mensualidad_centavos: int
    mensualidades_pagadas: int
    saldo_pendiente_centavos: int
    total_pagado_centavos: int
    fecha_liquidacion: date | None = None
    mensualidades: list[MensualidadLeer] = Field(default_factory=list)


class CompromisoMensual(ModeloBase):
    """Total de mensualidades MSI comprometidas en un mes futuro."""

    anio: int
    mes: int
    etiqueta_periodo: str  # "ago 2026"
    total_centavos: int
    cantidad_mensualidades: int


class SimulacionMSI(ModeloBase):
    """Reparto de una compra a meses, para mostrarlo antes de darla de alta.

    Existe para que la interfaz no recalcule el reparto por su cuenta: la regla de
    a quién le toca el residuo vive en el dominio y solo debe estar ahí.
    """

    primera_mensualidad_centavos: int
    demas_mensualidades_centavos: int
    num_meses: int


class ProyeccionMSI(ModeloBase):
    meses: list[CompromisoMensual]
    total_comprometido_centavos: int
    saldo_pendiente_total_centavos: int


class LiquidarCompra(ModeloEntrada):
    fecha: date


class PagoTarjetaCrear(ModeloEntrada):
    fecha: date
    monto_centavos: MontoCentavos
    nota: str = Field(default="", max_length=200)
    # Omitida, se usa la cuenta de pago habitual de la tarjeta; nula, ninguna.
    cuenta_id: int | None = None
    marcar_mensualidades_del_corte: bool = Field(
        default=False,
        description="Marca como pagadas las mensualidades MSI cargadas a ese corte",
    )
    fecha_corte: date | None = Field(
        default=None,
        description="Corte cuyas mensualidades se marcan; si se omite, se usa el corte "
        "que cubre la fecha del pago",
    )
    marcar_mensualidades_hasta: date | None = Field(
        default=None,
        description="Marca como pagadas las mensualidades MSI de todos los cortes "
        "hasta esa fecha, inclusive",
    )

    @model_validator(mode="after")
    def validar_un_solo_criterio(self):
        if self.marcar_mensualidades_hasta is not None and (
            self.fecha_corte is not None or self.marcar_mensualidades_del_corte
        ):
            raise ValueError("Elige un corte o una fecha límite, no ambos.")
        return self


class PagoTarjetaLeer(ModeloBase):
    id: int
    tarjeta_id: int
    fecha: date
    monto_centavos: int
    nota: str
    cuenta_id: int | None = None
    mensualidades_cubiertas: int = 0
