"""Esquemas de cajas de ahorro y su rendimiento."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from .comunes import ColorHexadecimal, DiaDelMes, ModeloBase, ModeloEntrada

# Los mismos tipos que guarda la cuenta: entrar y salir de una caja se hace con
# una transferencia desde o hacia «Fuera de mis cuentas».
TipoMovimientoAhorro = Literal[
    "entrada", "salida", "rendimiento", "ajuste_a_favor", "ajuste_en_contra"
]
PeriodicidadAbono = Literal["mensual", "diario"]

class CajaAhorroCrear(ModeloEntrada):
    nombre: str = Field(min_length=1, max_length=60)
    banco: str = Field(min_length=1, max_length=60)
    # Puntos base: 450 = 4.50 % anual. El tope de 10,000 (100 %) descarta capturar
    # 450 pensando en 4.5, que es el error de captura más probable. Cero es válido:
    # una caja sin rendimiento sigue sirviendo para llevar el saldo.
    tasa_anual_bps: int = Field(default=0, ge=0, le=10_000)
    # Con abono diario el periodo cierra el último día del mes y `dia_rendimiento`
    # se ignora: no hay «un día», el interés cae todos.
    periodicidad_abono: PeriodicidadAbono = "mensual"
    dia_rendimiento: DiaDelMes = 1
    color: ColorHexadecimal = "#007aff"


class CajaAhorroActualizar(ModeloEntrada):
    nombre: str | None = Field(default=None, min_length=1, max_length=60)
    banco: str | None = Field(default=None, min_length=1, max_length=60)
    tasa_anual_bps: int | None = Field(default=None, ge=0, le=10_000)
    periodicidad_abono: PeriodicidadAbono | None = None
    dia_rendimiento: DiaDelMes | None = None
    color: ColorHexadecimal | None = None
    activa: bool | None = None


class MovimientoAhorroLeer(ModeloBase):
    id: int
    fecha: date
    tipo: TipoMovimientoAhorro
    monto_centavos: int
    nota: str
    # Presente solo en los rendimientos confirmados: el ingreso que se creó con él.
    ingreso_id: int | None = None


class RendimientoPendiente(ModeloBase):
    """Un abono de rendimiento que ya tocaba y aún no se confirma."""

    caja_ahorro_id: int
    caja_nombre: str
    fecha: date
    saldo_base_centavos: int
    bruto_centavos: int
    isr_centavos: int
    neto_centavos: int


class CajaAhorroLeer(ModeloBase):
    id: int
    nombre: str
    banco: str
    tasa_anual_bps: int
    periodicidad_abono: str
    dia_rendimiento: int
    color: str
    activa: bool
    ultimo_rendimiento: date | None = None
    # Suma de sus movimientos. No se guarda en la tabla: se calcula, igual que el
    # periodo de un gasto, para que corregir un movimiento no descuadre la caja.
    saldo_centavos: int
    total_aportado_centavos: int
    total_retirado_centavos: int
    total_rendimiento_centavos: int
    # Lo que rendiría el saldo actual el próximo mes, con la retención ya aplicada.
    rendimiento_mensual_estimado_centavos: int
    # Lo generado desde el último cierre y todavía sin confirmar. Solo lo traen las
    # cajas de abono diario: son las que crecen cada día, y sin esto la pantalla se
    # veía inmóvil entre un cierre de mes y el siguiente.
    rendimiento_en_curso_centavos: int = 0
    rendimiento_en_curso_desde: date | None = None
    # Lo registrado más lo que el banco ya abonó y todavía no se captura. Es la
    # cifra que debería coincidir con la que enseña la aplicación del banco, y por
    # eso existe: sin ella, la caja siempre se ve por debajo de la realidad.
    saldo_estimado_centavos: int = 0
    movimientos: list[MovimientoAhorroLeer] = Field(default_factory=list)


class ResumenAhorro(ModeloBase):
    """Todas las cajas y lo que suman."""

    cajas: list[CajaAhorroLeer] = Field(default_factory=list)
    saldo_total_centavos: int
    rendimiento_mensual_estimado_centavos: int
    rendimiento_en_curso_total_centavos: int = 0
    saldo_estimado_total_centavos: int = 0
    pendientes: list[RendimientoPendiente] = Field(default_factory=list)
    # Tasa de retención aplicada, para que la pantalla pueda decir de dónde sale.
    tasa_isr_bps: int
