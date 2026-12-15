"""Cajas de ahorro: saldo que genera rendimiento.

Una caja de ahorro es una cuenta de un banco donde el dinero está guardado y paga
intereses. A diferencia de un crédito, aquí el saldo **sube**, y lo que genera no es
una deuda sino un ingreso pasivo.

Reglas del sistema:

1. Todos los montos son enteros de **centavos**.
2. La tasa se guarda en **puntos base** (``450`` = 4.50 % anual), igual que en los
   créditos. ``Decimal`` solo se usa de forma intermedia y el resultado se redondea
   a centavos enteros.
3. El rendimiento de un mes se calcula sobre el saldo con la tasa anual entre doce,
   que es como lo presentan los bancos en México. No se capitaliza dentro del mes.
4. **El ISR se retiene sobre el capital, no sobre el interés.** Es la regla real en
   México: el banco retiene una tasa anual sobre el saldo promedio, la ganes o no.
   Por eso una caja con tasa baja puede rendir **neto negativo**, y el sistema lo
   dice en vez de esconderlo en un cero: es información que cambia la decisión de
   dónde tener el dinero.
5. El rendimiento calculado es una **estimación**. El importe que cuenta como
   ingreso es el que el usuario confirma, porque el banco redondea, retiene y
   deposita en fechas que no siempre coinciden con el fin de mes.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

PUNTOS_BASE_POR_UNIDAD = Decimal(10_000)
MESES_POR_ANIO = Decimal(12)
# Los bancos mexicanos calculan el interés diario dividiendo la tasa anual entre
# 365, también en año bisiesto. No es una aproximación nuestra: es la convención
# con la que publican el rendimiento.
DIAS_POR_ANIO = Decimal(365)

# Cada cuánto abona la caja. Muchas cuentas de ahorro digitales pagan **todos los
# días**, y ahí el interés compone: lo de ayer ya genera hoy. Una que abona una vez
# al mes rinde algo menos sobre el mismo saldo y la misma tasa.
ABONO_MENSUAL = "mensual"
ABONO_DIARIO = "diario"
PERIODICIDADES_ABONO = (ABONO_MENSUAL, ABONO_DIARIO)

# Tope de tasa anual en puntos base (100 %). Una caja de ahorro que prometa más que
# eso no existe; el tope descarta capturar 450 pensando en 4.5.
TASA_MAXIMA_BPS = 10_000

# Tope de la retención de ISR. La tasa oficial mexicana ronda los 50 puntos base
# anuales sobre el capital; el margen deja espacio a que cambie sin tocar código.
TASA_ISR_MAXIMA_BPS = 2_000

TIPO_APORTACION = "aportacion"
TIPO_RETIRO = "retiro"
TIPO_RENDIMIENTO = "rendimiento"
TIPOS_MOVIMIENTO = (TIPO_APORTACION, TIPO_RETIRO, TIPO_RENDIMIENTO)


@dataclass(frozen=True)
class RendimientoEstimado:
    """Lo que rendiría un saldo en un mes, antes y después de la retención."""

    bruto_centavos: int
    isr_centavos: int

    @property
    def neto_centavos(self) -> int:
        """Lo que de verdad llega. Puede ser negativo si el ISR supera al interés."""
        return self.bruto_centavos - self.isr_centavos


def _centavos(valor: Decimal) -> int:
    """Redondea a centavos enteros con la regla del medio hacia arriba."""
    return int(valor.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def validar_tasa(
    tasa_anual_bps: int,
    nombre: str = "La tasa anual",
    tope_bps: int = TASA_MAXIMA_BPS,
) -> None:
    """Valida una tasa en puntos base contra su propio tope.

    El tope se pasa porque no es el mismo para las dos tasas: una caja puede pagar
    hasta 100 %, pero una retención de ISR de esa magnitud sería una captura
    equivocada. Que el dominio imponga su límite lo hace autosuficiente: sin esto,
    lo único que frenaba un ISR absurdo era el esquema de la configuración, y
    cualquier otro llamador —una migración, un script— lo habría aceptado.
    """
    if not isinstance(tasa_anual_bps, int) or isinstance(tasa_anual_bps, bool):
        raise TypeError(f"{nombre} debe ser un entero en puntos base.")
    if tasa_anual_bps < 0 or tasa_anual_bps > tope_bps:
        raise ValueError(f"{nombre} debe estar entre 0 % y {tope_bps // 100} %.")


def validar_saldo(saldo_centavos: int) -> None:
    """El saldo de una caja de ahorro nunca puede ser negativo."""
    if not isinstance(saldo_centavos, int) or isinstance(saldo_centavos, bool):
        raise TypeError("El saldo debe ser un entero de centavos.")
    if saldo_centavos < 0:
        raise ValueError("El saldo de una caja de ahorro no puede ser negativo.")


def rendimiento_del_mes(
    saldo_centavos: int, tasa_anual_bps: int, tasa_isr_anual_bps: int = 0
) -> RendimientoEstimado:
    """Rendimiento estimado de un mes sobre un saldo.

    El interés se calcula sobre el saldo con la tasa anual entre doce. El ISR se
    calcula igual pero **sobre el capital**, que es como lo retiene el banco: no es
    un porcentaje del interés ganado.
    """
    validar_saldo(saldo_centavos)
    validar_tasa(tasa_anual_bps)
    validar_tasa(tasa_isr_anual_bps, "La tasa de retención", TASA_ISR_MAXIMA_BPS)

    saldo = Decimal(saldo_centavos)
    bruto = saldo * Decimal(tasa_anual_bps) / PUNTOS_BASE_POR_UNIDAD / MESES_POR_ANIO
    isr = saldo * Decimal(tasa_isr_anual_bps) / PUNTOS_BASE_POR_UNIDAD / MESES_POR_ANIO
    return RendimientoEstimado(bruto_centavos=_centavos(bruto), isr_centavos=_centavos(isr))


def rendimiento_diario(
    saldos_por_dia: list[int],
    tasa_anual_bps: int,
    tasa_isr_anual_bps: int = 0,
) -> RendimientoEstimado:
    """Rendimiento de un periodo en una caja que abona **todos los días**.

    ``saldos_por_dia`` trae el saldo con el que amanece cada día del periodo, en
    orden. Se recorre día a día porque el saldo cambia con las aportaciones y los
    retiros, y aplicar la tasa al saldo final trataría un depósito del día 28 como
    si hubiera estado el mes entero.

    El interés **compone**: lo abonado un día genera al siguiente, que es lo que
    distingue a estas cuentas de una que paga una vez al mes. El ISR se retiene
    sobre el capital, igual que en el abono mensual, pero prorrateado por día.

    Se acumula en ``Decimal`` y se redondea **una sola vez** al final. Redondear
    cada día arrastraría el error treinta veces, y el banco tampoco redondea a
    diario: lleva la cuenta con decimales y liquida al cierre.
    """
    validar_tasa(tasa_anual_bps)
    validar_tasa(tasa_isr_anual_bps, "La tasa de retención", TASA_ISR_MAXIMA_BPS)

    tasa_dia = Decimal(tasa_anual_bps) / PUNTOS_BASE_POR_UNIDAD / DIAS_POR_ANIO
    isr_dia = Decimal(tasa_isr_anual_bps) / PUNTOS_BASE_POR_UNIDAD / DIAS_POR_ANIO

    interes_acumulado = Decimal(0)
    isr_acumulado = Decimal(0)
    for saldo_del_dia in saldos_por_dia:
        validar_saldo(saldo_del_dia)
        # Lo que ya se ganó en el periodo también genera: eso es componer.
        base = Decimal(saldo_del_dia) + interes_acumulado
        interes_acumulado += base * tasa_dia
        # La retención va sobre el capital, no sobre lo ganado.
        isr_acumulado += Decimal(saldo_del_dia) * isr_dia

    return RendimientoEstimado(
        bruto_centavos=_centavos(interes_acumulado),
        isr_centavos=_centavos(isr_acumulado),
    )


def validar_periodicidad_abono(periodicidad: str) -> str:
    """Valida cada cuánto abona la caja."""
    if periodicidad not in PERIODICIDADES_ABONO:
        raise ValueError("La periodicidad del abono debe ser mensual o diaria.")
    return periodicidad


def proyectar_saldo(
    saldo_inicial_centavos: int,
    tasa_anual_bps: int,
    meses: int,
    tasa_isr_anual_bps: int = 0,
    aportacion_mensual_centavos: int = 0,
) -> list[RendimientoEstimado]:
    """Rendimiento estimado de cada uno de los próximos ``meses``.

    El saldo crece con el rendimiento neto del mes anterior: lo que la caja genera se
    queda dentro y vuelve a generar. Si además se aporta cada mes, esa aportación
    entra al final del periodo y empieza a rendir el mes siguiente, que es el
    supuesto conservador.

    Un saldo no puede volverse negativo por la retención: si el ISR se comiera el
    capital, el banco cobraría hasta dejarlo en cero, no en deuda.
    """
    if not isinstance(meses, int) or isinstance(meses, bool):
        raise TypeError("Los meses deben ser un entero.")
    if meses < 0:
        raise ValueError("Los meses no pueden ser negativos.")
    validar_saldo(aportacion_mensual_centavos)

    saldo = saldo_inicial_centavos
    proyeccion: list[RendimientoEstimado] = []
    for _ in range(meses):
        estimado = rendimiento_del_mes(saldo, tasa_anual_bps, tasa_isr_anual_bps)
        proyeccion.append(estimado)
        saldo = max(0, saldo + estimado.neto_centavos + aportacion_mensual_centavos)
    return proyeccion


def saldo_desde_movimientos(movimientos: list[tuple[str, int]]) -> int:
    """Saldo resultante de una lista de ``(tipo, monto)``.

    El saldo **no se almacena**: se calcula, igual que el periodo de un gasto. Así
    corregir una aportación mal capturada no deja la caja descuadrada.
    """
    saldo = 0
    for tipo, monto in movimientos:
        if tipo not in TIPOS_MOVIMIENTO:
            raise ValueError(f"Tipo de movimiento desconocido: {tipo}")
        if monto < 0:
            raise ValueError("El monto de un movimiento no puede ser negativo.")
        saldo += -monto if tipo == TIPO_RETIRO else monto
    return saldo
