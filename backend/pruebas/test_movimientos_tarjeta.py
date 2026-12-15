"""Sumas de tarjeta sobre movimientos ya cargados en memoria (lógica pura)."""

from __future__ import annotations

from datetime import date

from app.dominio.movimientos_tarjeta import (
    CargoDeTarjeta,
    MensualidadDeTarjeta,
    MovimientosDeTarjeta,
    PagoDeTarjeta,
    cargos_facturados_hasta,
    cargos_por_corte_cerrado,
    pagos_aplicados_a_gastos,
    primer_movimiento,
    saldo_msi_pendiente,
    total_gastos_a_credito,
    total_gastos_periodo,
    total_mensualidades_corte,
    total_pagos,
    total_pagos_periodo,
)
from app.dominio.msi import generar_calendario

VACIA = MovimientosDeTarjeta(gastos=(), mensualidades=(), pagos=())


def cargo(fecha: date, monto: int) -> CargoDeTarjeta:
    return CargoDeTarjeta(fecha=fecha, monto_centavos=monto)


def pago(fecha: date, monto: int) -> PagoDeTarjeta:
    return PagoDeTarjeta(fecha=fecha, monto_centavos=monto)


def mensualidad(
    fecha_corte: date, monto: int, *, cubierta: bool = False, pagada: bool = False
) -> MensualidadDeTarjeta:
    return MensualidadDeTarjeta(
        fecha_corte=fecha_corte,
        monto_centavos=monto,
        cubierta_por_pago=cubierta,
        pagada=pagada,
    )


def test_tarjeta_sin_movimientos():
    assert total_gastos_periodo(VACIA, date(2027, 1, 1), date(2027, 1, 31)) == 0
    assert total_mensualidades_corte(VACIA, date(2027, 1, 31)) == 0
    assert total_gastos_a_credito(VACIA) == 0
    assert pagos_aplicados_a_gastos(VACIA) == 0
    assert cargos_facturados_hasta(VACIA, date(2027, 1, 31)) == 0
    assert primer_movimiento(VACIA) is None
    assert cargos_por_corte_cerrado(VACIA, 31, date(2027, 12, 31)) == []
    assert total_pagos(VACIA) == 0
    assert total_pagos_periodo(VACIA, date(2027, 1, 1), date(2027, 1, 31)) == 0
    assert saldo_msi_pendiente(VACIA) == 0


def test_periodo_incluye_ambos_extremos():
    m = MovimientosDeTarjeta(
        gastos=(
            cargo(date(2027, 1, 31), 100),
            cargo(date(2027, 2, 1), 200),
            cargo(date(2027, 2, 28), 400),
            cargo(date(2027, 3, 1), 800),
        ),
        mensualidades=(),
        pagos=(),
    )
    assert total_gastos_periodo(m, date(2027, 2, 1), date(2027, 2, 28)) == 600


def test_corte_31_en_febrero_no_bisiesto_y_bisiesto():
    m = MovimientosDeTarjeta(
        gastos=(
            cargo(date(2027, 2, 28), 10),  # corte efectivo de febrero 2027
            cargo(date(2027, 3, 1), 20),  # ya es del corte de marzo
            cargo(date(2028, 2, 28), 40),  # febrero bisiesto: aún del corte del 29
            cargo(date(2028, 2, 29), 80),
            cargo(date(2028, 3, 1), 160),
        ),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 31, date(2028, 3, 31)) == [
        (date(2027, 2, 28), 10),
        (date(2027, 3, 31), 20),
        (date(2028, 2, 29), 120),
        (date(2028, 3, 31), 160),
    ]


def test_corte_31_enero_y_primero_de_febrero():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 31), 100), cargo(date(2027, 2, 1), 200)),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 31, date(2027, 2, 28)) == [
        (date(2027, 1, 31), 100),
        (date(2027, 2, 28), 200),
    ]


def test_corte_29_en_febrero_no_bisiesto():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 2, 28), 100), cargo(date(2027, 3, 1), 200)),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 29, date(2027, 3, 29)) == [
        (date(2027, 2, 28), 100),
        (date(2027, 3, 29), 200),
    ]


def test_cruce_de_anio_con_corte_31():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2026, 12, 31), 100), cargo(date(2027, 1, 1), 200)),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 31, date(2027, 1, 31)) == [
        (date(2026, 12, 31), 100),
        (date(2027, 1, 31), 200),
    ]


def test_gasto_en_el_dia_del_corte_entra_y_el_siguiente_va_al_proximo():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 5, 20), 100), cargo(date(2027, 5, 21), 300)),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 20, date(2027, 6, 20)) == [
        (date(2027, 5, 20), 100),
        (date(2027, 6, 20), 300),
    ]
    assert cargos_por_corte_cerrado(m, 20, date(2027, 5, 20)) == [(date(2027, 5, 20), 100)]


def test_cruce_de_anio_corte_20_de_diciembre():
    m = MovimientosDeTarjeta(
        gastos=(
            cargo(date(2026, 12, 20), 5),
            cargo(date(2026, 12, 21), 7),
            cargo(date(2027, 1, 20), 11),
            cargo(date(2027, 1, 21), 13),
        ),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 20, date(2027, 2, 20)) == [
        (date(2026, 12, 20), 5),
        (date(2027, 1, 20), 18),
        (date(2027, 2, 20), 13),
    ]


def test_hasta_corte_que_no_es_un_corte_real_excluye_el_corte_siguiente():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 5, 10), 100), cargo(date(2027, 6, 10), 200)),
        mensualidades=(),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 20, date(2027, 6, 19)) == [(date(2027, 5, 20), 100)]


def test_residuo_de_msi_suma_el_total_por_cortes():
    calendario = generar_calendario(1_000_003, 12, date(2027, 1, 10), 31)
    assert calendario[0].monto_centavos == 83_340  # base 83 333 más residuo de 7
    assert {c.monto_centavos for c in calendario[1:]} == {83_333}
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=tuple(mensualidad(c.fecha_corte, c.monto_centavos) for c in calendario),
        pagos=(),
    )
    por_corte = cargos_por_corte_cerrado(m, 31, calendario[-1].fecha_corte)
    assert len(por_corte) == 12
    assert sum(monto for _, monto in por_corte) == 1_000_003


def test_monto_cero_no_produce_corte():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 10), 0), cargo(date(2027, 3, 10), 50)),
        mensualidades=(mensualidad(date(2027, 2, 28), 0),),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 31, date(2027, 3, 31)) == [(date(2027, 3, 31), 50)]


def test_mensualidades_suman_a_su_corte_exacto():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 10), 100),),
        mensualidades=(
            mensualidad(date(2027, 1, 31), 50),
            mensualidad(date(2027, 2, 28), 70),
        ),
        pagos=(),
    )
    assert total_mensualidades_corte(m, date(2027, 1, 31)) == 50
    assert total_mensualidades_corte(m, date(2027, 1, 30)) == 0
    assert cargos_por_corte_cerrado(m, 31, date(2027, 2, 28)) == [
        (date(2027, 1, 31), 150),
        (date(2027, 2, 28), 70),
    ]


def test_mensualidad_con_corte_que_no_coincide_no_cuenta():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 10), 100),),
        mensualidades=(mensualidad(date(2027, 2, 15), 999),),
        pagos=(),
    )
    assert cargos_por_corte_cerrado(m, 31, date(2027, 3, 31)) == [(date(2027, 1, 31), 100)]


def test_mensualidad_pagada_fuera_de_calendario_se_factura_pero_no_se_agrupa():
    # Paridad con el SQL: las dos consultas filtran distinto y se conserva a propósito.
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 10), 100),),
        mensualidades=(mensualidad(date(2027, 2, 15), 999, pagada=True),),
        pagos=(),
    )
    assert cargos_facturados_hasta(m, date(2027, 2, 28)) == 1099
    assert cargos_por_corte_cerrado(m, 31, date(2027, 2, 28)) == [(date(2027, 1, 31), 100)]


def test_primer_movimiento_considera_gastos_y_mensualidades():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 3, 4), 1),),
        mensualidades=(mensualidad(date(2027, 1, 31), 1),),
        pagos=(),
    )
    assert primer_movimiento(m) == date(2027, 1, 31)


def test_cargos_facturados_hasta_incluye_el_corte():
    m = MovimientosDeTarjeta(
        gastos=(cargo(date(2027, 1, 31), 100), cargo(date(2027, 2, 1), 200)),
        mensualidades=(
            mensualidad(date(2027, 1, 31), 10),
            mensualidad(date(2027, 2, 28), 20),
        ),
        pagos=(),
    )
    assert cargos_facturados_hasta(m, date(2027, 1, 31)) == 110
    assert cargos_facturados_hasta(m, date(2027, 2, 28)) == 330


def test_pagos_aplicados_a_gastos_descuenta_mensualidades_cubiertas():
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=(
            mensualidad(date(2027, 1, 31), 300, cubierta=True, pagada=True),
            mensualidad(date(2027, 2, 28), 500),
        ),
        pagos=(pago(date(2027, 2, 5), 1000),),
    )
    assert pagos_aplicados_a_gastos(m) == 700


def test_pagos_aplicados_a_gastos_distingue_cubierta_de_pagada():
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=(
            mensualidad(date(2027, 1, 31), 300, cubierta=True, pagada=True),
            mensualidad(date(2027, 2, 28), 500, cubierta=False, pagada=True),
        ),
        pagos=(pago(date(2027, 2, 5), 1000),),
    )
    assert pagos_aplicados_a_gastos(m) == 700


def test_pagos_aplicados_a_gastos_nunca_es_negativo():
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=(mensualidad(date(2027, 1, 31), 900, cubierta=True, pagada=True),),
        pagos=(pago(date(2027, 2, 5), 400),),
    )
    assert pagos_aplicados_a_gastos(m) == 0


def test_saldo_msi_pendiente_usa_la_marca_pagada_no_el_pago():
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=(
            mensualidad(date(2027, 1, 31), 100, cubierta=True, pagada=True),
            mensualidad(date(2027, 2, 28), 200, cubierta=False, pagada=True),
            mensualidad(date(2027, 3, 31), 400),
        ),
        pagos=(),
    )
    assert saldo_msi_pendiente(m) == 400


def test_pagos_totales_y_por_periodo():
    m = MovimientosDeTarjeta(
        gastos=(),
        mensualidades=(),
        pagos=(
            pago(date(2027, 1, 31), 10),
            pago(date(2027, 2, 1), 20),
            pago(date(2027, 2, 28), 40),
            pago(date(2027, 3, 1), 80),
        ),
    )
    assert total_pagos(m) == 150
    assert total_pagos_periodo(m, date(2027, 2, 1), date(2027, 2, 28)) == 60
