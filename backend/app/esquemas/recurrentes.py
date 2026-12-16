"""Esquemas de movimientos recurrentes: nómina y gastos fijos."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .comunes import DiaDelMes, Mes, ModeloBase, ModeloEntrada, MontoCentavos, TextoCorto
from .movimientos import MetodoPago, TipoIngresoRecurrente

PeriodicidadIngreso = Literal["quincenal", "mensual"]
PeriodicidadGasto = Literal["mensual", "bimestral", "anual"]


# ----------------------------------------------------------------- ingresos recurrentes


class IngresoRecurrenteCrear(ModeloEntrada):
    descripcion: TextoCorto
    tipo: TipoIngresoRecurrente = "nomina"
    monto_centavos: MontoCentavos
    # Cuando las dos quincenas se pagan distinto, este es el de la segunda. Si va
    # nulo, se sugiere `monto_centavos` para ambas.
    monto_centavos_2: MontoCentavos | None = None
    periodicidad: PeriodicidadIngreso = "quincenal"
    dia_pago_1: DiaDelMes = 15
    dia_pago_2: DiaDelMes | None = 31
    fecha_inicio: date
    cuenta_id: int | None = None

    @model_validator(mode="after")
    def validar_dias_segun_periodicidad(self):
        if self.periodicidad == "quincenal" and self.dia_pago_2 is None:
            raise ValueError("Un ingreso quincenal necesita dos días de pago.")
        if self.periodicidad == "mensual" and self.dia_pago_2 is not None:
            raise ValueError("Un ingreso mensual solo admite un día de pago.")
        if self.monto_centavos_2 is not None and self.periodicidad != "quincenal":
            raise ValueError(
                "El monto de la segunda quincena solo aplica a un ingreso quincenal."
            )
        return self


class IngresoRecurrenteActualizar(ModeloEntrada):
    descripcion: TextoCorto | None = None
    monto_centavos: MontoCentavos | None = None
    # Enviarlo en nulo iguala las dos quincenas; omitirlo lo deja como estaba.
    monto_centavos_2: MontoCentavos | None = None
    activa: bool | None = None
    # Como el monto de la segunda quincena: un nulo explícito la quita.
    cuenta_id: int | None = None


class IngresoRecurrenteLeer(ModeloBase):
    id: int
    descripcion: str
    tipo: str
    monto_centavos: int
    monto_centavos_2: int | None = None
    periodicidad: str
    dia_pago_1: int
    dia_pago_2: int | None
    fecha_inicio: date
    ultima_confirmacion: date | None
    activa: bool
    cuenta_id: int | None = None
    proxima_ocurrencia: date | None = None


# -------------------------------------------------------------------- gastos recurrentes


class GastoRecurrenteCrear(ModeloEntrada):
    descripcion: TextoCorto
    monto_centavos: MontoCentavos
    periodicidad: PeriodicidadGasto = "mensual"
    dia_cobro: DiaDelMes
    mes_ancla: Mes | None = None
    metodo_pago: MetodoPago = "debito"
    tarjeta_id: int | None = None
    etiqueta_id: int | None = None
    # Con crédito se ignora, igual que en un gasto.
    cuenta_id: int | None = None
    fecha_inicio: date

    @model_validator(mode="after")
    def validar_coherencia(self):
        if self.periodicidad in ("bimestral", "anual") and self.mes_ancla is None:
            raise ValueError(
                "Las periodicidades bimestral y anual necesitan un mes de referencia."
            )
        if self.periodicidad == "mensual" and self.mes_ancla is not None:
            raise ValueError("Un gasto mensual no lleva mes de referencia.")
        if self.metodo_pago == "credito" and self.tarjeta_id is None:
            raise ValueError("Un gasto fijo a crédito requiere elegir la tarjeta.")
        if self.metodo_pago != "credito" and self.tarjeta_id is not None:
            raise ValueError(
                "Solo los gastos con método 'credito' pueden tener tarjeta asociada."
            )
        return self


class GastoRecurrenteActualizar(ModeloEntrada):
    descripcion: TextoCorto | None = None
    monto_centavos: MontoCentavos | None = None
    # Un nulo explícito la quita; omitida se queda.
    etiqueta_id: int | None = None
    activa: bool | None = None
    # Un nulo explícito la quita; omitida se queda.
    cuenta_id: int | None = None


class GastoRecurrenteLeer(ModeloBase):
    id: int
    descripcion: str
    monto_centavos: int
    periodicidad: str
    dia_cobro: int
    mes_ancla: int | None
    metodo_pago: str
    tarjeta_id: int | None
    etiqueta_id: int | None
    etiqueta_nombre: str | None = None
    etiqueta_color: str | None = None
    fecha_inicio: date
    ultima_confirmacion: date | None
    activa: bool
    cuenta_id: int | None = None
    proxima_ocurrencia: date | None = None


# ------------------------------------------------------------------------- pendientes


class MovimientoParecido(ModeloBase):
    """Un movimiento capturado a mano que parece ser la misma ocurrencia."""

    id: int
    fecha: date
    descripcion: str
    monto_centavos: int


class OcurrenciaPendiente(ModeloBase):
    """Una ocurrencia vencida que espera confirmación del usuario."""

    recurrente_id: int
    descripcion: str
    fecha: date
    monto_sugerido_centavos: int
    dias_de_retraso: int
    # Si ya hay un movimiento capturado a mano que parece esta misma ocurrencia.
    # Confirmarla lo duplicaría; lo que toca es omitirla.
    parecido: MovimientoParecido | None = None


class PendientesRecurrentes(ModeloBase):
    ingresos: list[OcurrenciaPendiente] = Field(default_factory=list)
    gastos: list[OcurrenciaPendiente] = Field(default_factory=list)
    total_ingresos_centavos: int = 0
    total_gastos_centavos: int = 0


class OmitirOcurrencia(ModeloEntrada):
    """Dar por atendida una ocurrencia sin registrar nada: ya se capturó a mano."""

    fecha: date


class ConfirmarOcurrencia(ModeloEntrada):
    """Confirmación de una ocurrencia, con posibilidad de ajustar el monto real."""

    fecha: date
    monto_centavos: MontoCentavos
    # Omitida, se hereda la de la plantilla si sigue activa; nula, ninguna.
    cuenta_id: int | None = None
