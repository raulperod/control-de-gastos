"""Cálculos de saldo, utilización y alertas de una tarjeta de crédito.

Este módulo es lógica pura: recibe montos ya sumados y devuelve resultados.
No consulta la base de datos.
"""

from __future__ import annotations

from datetime import date

NIVEL_NORMAL = "normal"
NIVEL_MEDIO = "medio"
NIVEL_ALTO = "alto"

# Umbrales por omisión del porcentaje de utilización de la línea de crédito.
# Son configurables por el usuario en Ajustes.
UMBRAL_MEDIO_POR_OMISION = 30
UMBRAL_ALTO_POR_OMISION = 70


def pago_para_no_generar_intereses(
    gastos_del_periodo_centavos: int,
    mensualidades_del_corte_centavos: int,
    pagos_disponibles_centavos: int,
) -> int:
    """Cuánto hay que pagar en este corte para no generar intereses.

    Es la suma de los gastos del periodo más las mensualidades MSI que se cargan a
    ese corte, menos lo que quede de los pagos. Nunca es negativo: si se pagó de
    más, el resultado es cero (el excedente queda como saldo a favor, que este
    sistema no modela).

    El tercer argumento **no** son los pagos del periodo, sino los que sobran tras
    saldar los cortes ya cerrados (``pagos_sobrantes_de_cortes_cerrados``). Un abono
    hecho dentro de este periodo casi siempre está pagando el estado de cuenta
    anterior, y descontarlo aquí además de allá gastaba el mismo dinero dos veces:
    una tarjeta con deuda vieja sin saldar aparecía sin nada que pagar en el corte
    en curso y desaparecía de los pagos por venir.
    """
    total = (
        gastos_del_periodo_centavos
        + mensualidades_del_corte_centavos
        - pagos_disponibles_centavos
    )
    return max(0, total)


def pagos_sobrantes_de_cortes_cerrados(
    cargos_facturados_centavos: int, pagos_totales_centavos: int
) -> int:
    """Lo que queda de los pagos después de saldar todos los cortes ya cerrados.

    Es la cara complementaria de ``saldo_facturado_pendiente``: sobre los mismos
    datos, uno de los dos es cero. Si aún se debe algo de cortes cerrados no hay
    nada que abonar al corte en curso, y si se pagó de más ese excedente sí lo
    adelanta.
    """
    return max(0, pagos_totales_centavos - cargos_facturados_centavos)


def repartir_pagos_entre_cortes(
    cargos_por_corte: list[tuple[date, int]], pagos_totales_centavos: int
) -> list[tuple[date, int]]:
    """Cuánto sigue debiendo cada corte cerrado, del más viejo al más nuevo.

    Los pagos saldan **primero el corte más antiguo**, que es como funciona una
    tarjeta: lo que abonas se aplica al estado de cuenta que lleva más tiempo
    esperando. El sistema no pide al usuario que diga qué corte está pagando, así
    que hay que elegir un criterio, y este es el único que no deja deuda vieja
    viva mientras se saldan cortes recientes.

    Devuelve solo los cortes que quedan con saldo; la suma de esos saldos coincide
    con ``saldo_facturado_pendiente`` sobre los mismos datos.
    """
    restante = pagos_totales_centavos
    pendientes: list[tuple[date, int]] = []
    for fecha_corte, cargos in sorted(cargos_por_corte):
        abonado = min(restante, cargos)
        restante -= abonado
        if cargos - abonado > 0:
            pendientes.append((fecha_corte, cargos - abonado))
    return pendientes


def saldo_facturado_pendiente(
    cargos_facturados_centavos: int, pagos_totales_centavos: int
) -> int:
    """Lo que ya se facturó en cortes cerrados y sigue sin pagarse.

    Es dinero que se debe **ahora**, no en el corte que viene: el estado de cuenta
    ya se emitió. Se distingue del pago del corte en curso porque son dos plazos
    distintos, y mezclarlos hacía que al cruzar el corte la tarjeta dijera «no hay
    nada que pagar» mientras se arrastraba el estado de cuenta anterior entero.

    Los pagos entran completos, sin separar los que saldaron mensualidades: aquí
    los cargos también incluyen esas mensualidades, así que ambos lados se
    cancelan sin contarse dos veces.
    """
    return max(0, cargos_facturados_centavos - pagos_totales_centavos)


def deuda_utilizada(
    gastos_a_credito_centavos: int,
    saldo_msi_pendiente_centavos: int,
    pagos_aplicados_a_gastos_centavos: int,
) -> int:
    """Monto de la línea de crédito que se considera ocupado.

    **No se acota al periodo en curso**: lo que se compró y no se ha pagado se
    sigue debiendo aunque haya pasado el corte. Acotarlo hacía que un gasto sin
    pagar desapareciera de la línea al cruzar el corte, y la tarjeta se veía como
    si no se debiera nada.

    El saldo MSI insoluto entra completo porque, aunque se pague en mensualidades,
    el banco mantiene ocupada esa parte de la línea. Por eso los pagos que llegan
    aquí son solo los aplicados a gastos: descontar además los que saldaron
    mensualidades las restaría dos veces, una al bajar el saldo MSI y otra aquí.
    """
    return max(
        0,
        gastos_a_credito_centavos
        + saldo_msi_pendiente_centavos
        - pagos_aplicados_a_gastos_centavos,
    )


def porcentaje_utilizacion(deuda_centavos: int, limite_centavos: int) -> float:
    """Porcentaje de la línea de crédito utilizado (0 a 100 o más si se excedió)."""
    if limite_centavos <= 0:
        return 0.0
    return round(deuda_centavos * 100 / limite_centavos, 2)


def nivel_alerta(
    porcentaje: float,
    umbral_medio: int = UMBRAL_MEDIO_POR_OMISION,
    umbral_alto: int = UMBRAL_ALTO_POR_OMISION,
) -> str:
    """Clasifica la utilización en normal, medio o alto según los umbrales configurados."""
    if porcentaje >= umbral_alto:
        return NIVEL_ALTO
    if porcentaje >= umbral_medio:
        return NIVEL_MEDIO
    return NIVEL_NORMAL


def credito_disponible(limite_centavos: int, deuda_centavos: int) -> int:
    """Cuánto queda disponible de la línea de crédito. Nunca negativo."""
    return max(0, limite_centavos - deuda_centavos)
