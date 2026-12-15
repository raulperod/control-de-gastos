"""Esquemas de cuentas (débito, ahorro, efectivo), transferencias y ajustes."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from pydantic import Field

from .ahorro import PeriodicidadAbono
from .comunes import ColorHexadecimal, DiaDelMes, ModeloBase, ModeloEntrada, MontoCentavos

TipoCuenta = Literal["debito", "ahorro", "efectivo"]
OrigenMovimiento = Literal[
    "ingreso",
    "gasto",
    "pago_tarjeta",
    "pago_credito",
    "abono_credito",
    "entrada",
    "salida",
    "rendimiento",
    "ajuste_a_favor",
    "ajuste_en_contra",
]
Sentido = Literal["entrada", "salida"]

# Estricto para que `true` no llegue como 1: un saldo es un entero de centavos y
# nada más. Admite negativos porque el débito puede estar sobregirado; el tipo de
# cuenta decide en el servicio.
SaldoCentavos = Annotated[
    int, Field(strict=True, ge=-99_999_999_99, le=99_999_999_99)
]
TasaAnualBps = Annotated[int, Field(ge=0, le=10_000)]


class CuentaCrear(ModeloEntrada):
    nombre: str = Field(min_length=1, max_length=60)
    # El efectivo no tiene banco.
    banco: str = Field(default="", max_length=60)
    tipo: TipoCuenta = "debito"
    color: ColorHexadecimal = "#007aff"
    # Saldo al **cierre** de `fecha_saldo_inicial`. Sin fecha cuenta todo el historial.
    saldo_inicial_centavos: SaldoCentavos = 0
    fecha_saldo_inicial: date | None = None
    principal: bool = False
    # Solo aplican a las de ahorro.
    tasa_anual_bps: TasaAnualBps = 0
    periodicidad_abono: PeriodicidadAbono = "mensual"
    dia_rendimiento: DiaDelMes = 1


class CuentaEditar(ModeloEntrada):
    """Lo que no venga no cambia. El tipo no se edita: cambiaría qué saldo admite."""

    nombre: str | None = Field(default=None, min_length=1, max_length=60)
    banco: str | None = Field(default=None, max_length=60)
    color: ColorHexadecimal | None = None
    saldo_inicial_centavos: SaldoCentavos | None = None
    # Mandarla en nulo es válido: hace contar todo el historial.
    fecha_saldo_inicial: date | None = None
    principal: bool | None = None
    activa: bool | None = None
    tasa_anual_bps: TasaAnualBps | None = None
    periodicidad_abono: PeriodicidadAbono | None = None
    dia_rendimiento: DiaDelMes | None = None


class CuentaLeer(ModeloBase):
    id: int
    nombre: str
    banco: str
    tipo: str
    color: str
    activa: bool
    principal: bool
    saldo_inicial_centavos: int
    fecha_saldo_inicial: date | None = None
    # Calculado con todos sus movimientos al cierre de hoy; nunca se guarda.
    saldo_centavos: int
    # Presentes solo en las de ahorro.
    tasa_anual_bps: int | None = None
    periodicidad_abono: str | None = None
    dia_rendimiento: int | None = None


class MovimientoHistorial(ModeloBase):
    """Un renglón del historial de una cuenta, venga de la tabla que venga."""

    # Identificador dentro de su origen: dos orígenes pueden repetir número.
    id: int
    origen: OrigenMovimiento
    fecha: date
    descripcion: str
    sentido: Sentido
    monto_centavos: int
    transferencia: str | None = None
    # La otra cuenta de una transferencia, o «Fuera de mis cuentas».
    contraparte: str = ""


class TransferenciaCrear(ModeloEntrada):
    """Nulo en un extremo significa «Fuera de mis cuentas»."""

    origen_id: int | None = None
    destino_id: int | None = None
    fecha: date
    monto_centavos: MontoCentavos
    nota: str = Field(default="", max_length=200)


class EliminacionCuenta(ModeloBase):
    """Lo que haría eliminar la cuenta, para decirlo antes de confirmar."""

    accion: Literal["borrar", "desactivar"]


class AjusteCrear(ModeloEntrada):
    saldo_banco_centavos: SaldoCentavos
    # Sin fecha, el ajuste es de hoy.
    fecha: date | None = None
