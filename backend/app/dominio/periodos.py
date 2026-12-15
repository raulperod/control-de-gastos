"""Lógica de periodos de corte de tarjetas de crédito.

Reglas del sistema:

1. El día de corte efectivo de un mes es ``min(dia_corte, último día del mes)``.
   Una tarjeta que corta el 31 corta el 30 en abril y el 28 (o 29) en febrero.
2. Un movimiento hecho **el mismo día del corte** pertenece a ese corte (regla
   inclusiva, que es como operan los bancos en México).
3. El periodo que cierra en la fecha de corte ``C`` abarca desde el día siguiente
   al corte anterior hasta ``C`` inclusive. Así, periodos consecutivos nunca dejan
   huecos ni se traslapan, aun con recortes 31 → 28 → 31.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from datetime import date, timedelta

from .calendario import fecha_con_dia_recortado, sumar_meses, validar_dia_del_mes


def dia_corte_efectivo(dia_corte: int, anio: int, mes: int) -> date:
    """Fecha real del corte para un mes dado, recortando a fin de mes."""
    validar_dia_del_mes(dia_corte, "día de corte")
    return fecha_con_dia_recortado(anio, mes, dia_corte)


def corte_que_cubre(fecha: date, dia_corte: int) -> date:
    """Fecha de corte del periodo al que pertenece un movimiento.

    Si el movimiento ocurre en el día de corte o antes, cae en el corte de su
    propio mes; si ocurre después, se va al corte del mes siguiente.
    """
    corte_de_su_mes = dia_corte_efectivo(dia_corte, fecha.year, fecha.month)
    if fecha <= corte_de_su_mes:
        return corte_de_su_mes
    anio, mes = sumar_meses(fecha.year, fecha.month, 1)
    return dia_corte_efectivo(dia_corte, anio, mes)


def corte_anterior(fecha_corte: date, dia_corte: int) -> date:
    """Fecha de corte inmediatamente anterior a la indicada."""
    anio, mes = sumar_meses(fecha_corte.year, fecha_corte.month, -1)
    return dia_corte_efectivo(dia_corte, anio, mes)


def corte_siguiente(fecha_corte: date, dia_corte: int) -> date:
    """Fecha de corte inmediatamente posterior a la indicada."""
    anio, mes = sumar_meses(fecha_corte.year, fecha_corte.month, 1)
    return dia_corte_efectivo(dia_corte, anio, mes)


def rango_del_periodo(fecha_corte: date, dia_corte: int) -> tuple[date, date]:
    """Primer y último día del periodo que cierra en ``fecha_corte`` (ambos inclusive)."""
    inicio = corte_anterior(fecha_corte, dia_corte) + timedelta(days=1)
    return inicio, fecha_corte


def proximo_corte(hoy: date, dia_corte: int) -> date:
    """Siguiente fecha de corte a partir de hoy.

    Si hoy es justamente el día de corte, devuelve hoy: el periodo aún está abierto
    hasta el final del día, de forma consistente con la regla inclusiva.
    """
    return corte_que_cubre(hoy, dia_corte)


def ultimo_corte(fecha: date, dia_corte: int) -> date:
    """Fecha de corte más reciente que ya ocurrió en o antes de ``fecha``.

    Es el corte que se está pagando cuando se registra un abono a la tarjeta:
    un pago hecho el 5 de abril salda el corte de marzo, no el de abril.
    """
    corte = corte_que_cubre(fecha, dia_corte)
    if corte > fecha:
        return corte_anterior(corte, dia_corte)
    return corte


def cortes_en_rango(desde: date, hasta: date, dia_corte: int) -> list[date]:
    """Todas las fechas de corte comprendidas entre dos fechas (inclusive)."""
    if desde > hasta:
        return []
    fechas: list[date] = []
    actual = corte_que_cubre(desde, dia_corte)
    while actual <= hasta:
        fechas.append(actual)
        actual = corte_siguiente(actual, dia_corte)
    return fechas


def fecha_limite_pago(fecha_corte: date, dia_limite: int) -> date:
    """Fecha límite de pago correspondiente a un corte.

    Es la primera ocurrencia del día límite **estrictamente posterior** al corte,
    recortada a fin de mes. Cubre el cruce de mes y de año (corte el 28 de diciembre
    con límite el día 15 vence el 15 de enero del año siguiente).
    """
    validar_dia_del_mes(dia_limite, "día límite de pago")
    candidato = fecha_con_dia_recortado(fecha_corte.year, fecha_corte.month, dia_limite)
    if candidato > fecha_corte:
        return candidato
    anio, mes = sumar_meses(fecha_corte.year, fecha_corte.month, 1)
    return fecha_con_dia_recortado(anio, mes, dia_limite)


def salida_de_compra_a_credito(fecha_compra: date, dia_corte: int, dia_limite: int) -> date:
    """Día en que el dinero de una compra a crédito sale de verdad del bolsillo.

    Una compra a crédito no cuesta nada el día que se hace: entra a un corte y se
    liquida en la fecha límite de ese corte, que casi siempre cae en otro mes. Es la
    fecha que hay que usar para decir cuánto se gasta en un mes.
    """
    return fecha_limite_pago(corte_que_cubre(fecha_compra, dia_corte), dia_limite)


# Cota superior de cuánto puede tardar una compra en cobrarse, en meses. El corte
# que la cubre cae como mucho en el mes siguiente, y su límite de pago un mes más
# tarde. Quien busque los movimientos que se pagan en un mes tiene que mirar tantos
# meses hacia atrás como diga esta constante.
MESES_MAXIMOS_HASTA_EL_COBRO = 2


def dias_restantes(hoy: date, objetivo: date) -> int:
    """Días que faltan para una fecha. Negativo si ya pasó."""
    return (objetivo - hoy).days
