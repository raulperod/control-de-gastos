"""Esquemas de gastos e ingresos."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .catalogos import EtiquetaLeer
from .comunes import ModeloBase, ModeloEntrada, MontoCentavos, TextoCorto

MetodoPago = Literal["efectivo", "debito", "credito"]
TipoIngreso = Literal["nomina", "bono", "trabajo_extra", "rendimiento"]

# Los tipos que admite una **plantilla** recurrente. El rendimiento queda fuera a
# propósito: lo genera una caja de ahorro y se confirma desde ahí. Permitir una
# plantilla de rendimiento dejaría dos fuentes para el mismo ingreso, y quien las
# usara ambas vería su dinero pasivo contado dos veces.
TipoIngresoRecurrente = Literal["nomina", "bono", "trabajo_extra"]


# ----------------------------------------------------------------------------- gastos


class _GastoEntrada(ModeloEntrada):
    fecha: date
    descripcion: TextoCorto
    monto_centavos: MontoCentavos
    metodo_pago: MetodoPago
    tarjeta_id: int | None = None
    # Con crédito se ignora: la compra no sale de ninguna cuenta, sale el pago a la
    # tarjeta. Al editar, omitirla deja la que tenía; un nulo la quita.
    cuenta_id: int | None = None
    etiquetas: list[int] = Field(default_factory=list)

    @model_validator(mode="after")
    def validar_tarjeta_segun_metodo(self):
        """Un gasto a crédito necesita tarjeta; uno en efectivo o débito, no."""
        if self.metodo_pago == "credito" and self.tarjeta_id is None:
            raise ValueError("Un gasto con tarjeta de crédito requiere elegir la tarjeta.")
        if self.metodo_pago != "credito" and self.tarjeta_id is not None:
            raise ValueError(
                "Solo los gastos con método 'credito' pueden tener tarjeta asociada."
            )
        return self


class GastoCrear(_GastoEntrada):
    pass


class GastoActualizar(_GastoEntrada):
    pass


class GastoLeer(ModeloBase):
    id: int
    fecha: date
    descripcion: str
    monto_centavos: int
    metodo_pago: str
    tarjeta_id: int | None
    tarjeta_alias: str | None = None
    cuenta_id: int | None = None
    gasto_recurrente_id: int | None = None
    etiquetas: list[EtiquetaLeer] = Field(default_factory=list)


class FiltrosGastos(ModeloEntrada):
    """Filtros admitidos en el listado de gastos."""

    desde: date | None = None
    hasta: date | None = None
    etiquetas: list[int] = Field(default_factory=list)
    metodo_pago: MetodoPago | None = None
    tarjeta_id: int | None = None
    monto_min_centavos: int | None = Field(default=None, ge=0)
    monto_max_centavos: int | None = Field(default=None, ge=0)
    texto: str | None = Field(default=None, max_length=100)
    orden: Literal["fecha", "descripcion", "monto"] = "fecha"
    direccion: Literal["asc", "desc"] = "desc"
    pagina: int = Field(default=1, ge=1)
    por_pagina: int = Field(default=50, ge=1, le=500)


# --------------------------------------------------------------------------- ingresos


class IngresoCrear(ModeloEntrada):
    fecha: date
    tipo: TipoIngreso
    monto_centavos: MontoCentavos
    descripcion: str = Field(default="", max_length=200)
    # Al editar, omitirla deja la que tenía; un nulo la quita.
    cuenta_id: int | None = None

    @model_validator(mode="after")
    def validar_cuenta_segun_tipo(self):
        """Un rendimiento ya entra a su cuenta por su movimiento: ligarlo lo contaría dos veces."""
        if self.tipo == "rendimiento" and self.cuenta_id is not None:
            raise ValueError("Un ingreso de rendimiento no se liga a una cuenta.")
        return self


class IngresoActualizar(IngresoCrear):
    pass


class IngresoLeer(ModeloBase):
    id: int
    fecha: date
    tipo: str
    monto_centavos: int
    descripcion: str
    cuenta_id: int | None = None
    ingreso_recurrente_id: int | None = None


class FiltrosIngresos(ModeloEntrada):
    """Filtros admitidos en el listado de ingresos.

    Mismos campos y mismos límites que los de gastos: las dos pantallas hacen lo
    mismo y divergir en cuántos caben por página o en qué rango se puede pedir solo
    genera sorpresas.
    """

    tipo: TipoIngreso | None = None
    desde: date | None = None
    hasta: date | None = None
    texto: str | None = Field(default=None, max_length=100)
    orden: Literal["fecha", "descripcion", "monto"] = "fecha"
    direccion: Literal["asc", "desc"] = "desc"
    pagina: int = Field(default=1, ge=1)
    por_pagina: int = Field(default=50, ge=1, le=500)


class DescripcionReciente(ModeloBase):
    """Una descripción ya usada, con los datos de su gasto más reciente."""

    descripcion: str
    metodo_pago: str
    tarjeta_id: int | None
    etiquetas: list[int] = Field(default_factory=list)
    monto_centavos: int


class PaginaGastos(ModeloBase):
    """Una página de gastos con el total de dinero de **todo** el filtro.

    Igual que en ingresos: la suma de la página cambiaba al pasar de página y no
    respondía «cuánto gasté en esto», que es para lo que se mira.
    """

    total: int
    pagina: int
    por_pagina: int
    elementos: list[GastoLeer] = Field(default_factory=list)
    total_centavos: int


class PaginaIngresos(ModeloBase):
    """Una página de ingresos con el total de dinero de **todo** el filtro.

    ``total_centavos`` no es la suma de la página: si lo fuera, cambiar de página
    cambiaría el total y la cifra dejaría de responder «cuánto entró en este
    periodo», que es para lo que se mira.
    """

    total: int
    pagina: int
    por_pagina: int
    elementos: list[IngresoLeer] = Field(default_factory=list)
    total_centavos: int
