"""Las sumas puras sobre una lista de salidas ya calculada."""

from __future__ import annotations

from datetime import date

from app.servicios.consultas import (
    ORIGEN_ABONO_CREDITO,
    ORIGEN_CREDITO,
    ORIGEN_GASTO,
    ORIGEN_MSI,
    EtiquetaSimple,
    SalidaDeDinero,
    gastos_por_mes_de,
    por_etiqueta_de,
    salidas_del_mes_de,
    sumar_salidas,
)


def _salida(
    origen: str, fecha_pago: date, monto: int, etiquetas=(), fecha: date | None = None
) -> SalidaDeDinero:
    return SalidaDeDinero(
        origen=origen,
        fecha_pago=fecha_pago,
        fecha=fecha or fecha_pago,
        descripcion="Supermercado Ejemplo",
        detalle="",
        monto_centavos=monto,
        etiquetas=list(etiquetas),
    )


def test_sumar_salidas_por_origen():
    salidas = [
        _salida(ORIGEN_GASTO, date(2026, 3, 5), 1_000),
        _salida(ORIGEN_GASTO, date(2026, 3, 6), 250),
        _salida(ORIGEN_MSI, date(2026, 3, 10), 4_000),
        _salida(ORIGEN_CREDITO, date(2026, 3, 15), 30_000),
    ]
    assert sumar_salidas(salidas, ORIGEN_GASTO) == 1_250
    assert sumar_salidas(salidas, ORIGEN_MSI) == 4_000
    assert sumar_salidas(salidas, ORIGEN_CREDITO) == 30_000
    assert sumar_salidas(salidas) == 35_250
    assert sumar_salidas([]) == 0


def test_salidas_del_mes_incluye_los_extremos_y_deja_fuera_los_vecinos():
    ultimo_de_febrero = _salida(ORIGEN_GASTO, date(2028, 2, 29), 100)
    primero_de_marzo = _salida(ORIGEN_GASTO, date(2028, 3, 1), 200)
    ultimo_de_marzo = _salida(ORIGEN_GASTO, date(2028, 3, 31), 300)
    primero_de_abril = _salida(ORIGEN_GASTO, date(2028, 4, 1), 400)
    salidas = [ultimo_de_febrero, primero_de_marzo, ultimo_de_marzo, primero_de_abril]

    assert salidas_del_mes_de(salidas, 2028, 2) == [ultimo_de_febrero]
    assert salidas_del_mes_de(salidas, 2028, 3) == [primero_de_marzo, ultimo_de_marzo]
    assert salidas_del_mes_de(salidas, 2028, 4) == [primero_de_abril]
    assert salidas_del_mes_de(salidas, 2028, 5) == []


def test_gastos_por_mes_cruza_el_anio():
    salidas = [
        _salida(ORIGEN_GASTO, date(2025, 12, 31), 100),
        _salida(ORIGEN_MSI, date(2025, 12, 15), 50),
        _salida(ORIGEN_GASTO, date(2026, 1, 1), 700),
        _salida(ORIGEN_CREDITO, date(2026, 1, 31), 30),
    ]
    assert gastos_por_mes_de(salidas) == {(2025, 12): 150, (2026, 1): 730}
    assert gastos_por_mes_de([]) == {}


def test_el_mes_es_el_del_pago_no_el_de_la_compra():
    compra_a_credito = _salida(
        ORIGEN_GASTO, date(2026, 2, 10), 900, fecha=date(2025, 12, 28)
    )
    assert gastos_por_mes_de([compra_a_credito]) == {(2026, 2): 900}
    assert salidas_del_mes_de([compra_a_credito], 2026, 2) == [compra_a_credito]
    assert salidas_del_mes_de([compra_a_credito], 2025, 12) == []


def test_por_etiqueta_reparte_con_residuo_y_agrupa_lo_sin_etiqueta():
    despensa = EtiquetaSimple(1, "Despensa", "#112233")
    hogar = EtiquetaSimple(2, "Hogar", "#445566")
    salidas = [
        _salida(ORIGEN_GASTO, date(2026, 3, 5), 101, [despensa, hogar]),
        _salida(ORIGEN_GASTO, date(2026, 3, 6), 99),
    ]
    totales = {t.etiqueta_id: t.total_centavos for t in por_etiqueta_de(salidas)}
    assert totales == {1: 51, 2: 50, None: 99}
    assert sum(totales.values()) == sumar_salidas(salidas)


def test_el_abono_a_capital_suma_en_el_mes_de_su_fecha_con_su_etiqueta():
    transporte = EtiquetaSimple(7, "Transporte", "#007aff")
    salidas = [
        _salida(ORIGEN_CREDITO, date(2026, 9, 10), 758_137, [transporte]),
        _salida(ORIGEN_ABONO_CREDITO, date(2026, 9, 5), 1_000_000, [transporte]),
        _salida(ORIGEN_ABONO_CREDITO, date(2026, 10, 1), 500_000),
    ]
    assert sumar_salidas(salidas, ORIGEN_ABONO_CREDITO) == 1_500_000
    assert gastos_por_mes_de(salidas) == {(2026, 9): 1_758_137, (2026, 10): 500_000}
    septiembre = por_etiqueta_de(salidas_del_mes_de(salidas, 2026, 9))
    assert [(t.nombre, t.total_centavos) for t in septiembre] == [("Transporte", 1_758_137)]
