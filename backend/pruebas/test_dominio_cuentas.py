"""Pruebas del dominio del saldo de las cuentas (lógica pura, sin base de datos)."""

from datetime import date

import pytest

from app.dominio.cuentas import (
    SENTIDO_POR_TIPO,
    TIPOS_CUENTA,
    TIPOS_MOVIMIENTO_CUENTA,
    MovimientoDeSaldo,
    ajuste_para,
    saldo_de_cuenta,
    validar_saldo_inicial,
    validar_tipo_cuenta,
)

HOY = date(2026, 11, 14)


def _mov(fecha: date, monto: int, sentido: str) -> MovimientoDeSaldo:
    return MovimientoDeSaldo(fecha=fecha, monto_centavos=monto, sentido=sentido)


def test_sin_fecha_cuenta_todo_hasta_hoy():
    movimientos = [
        _mov(date(2026, 1, 5), 100_000, "entrada"),
        _mov(date(2026, 2, 10), 30_000, "salida"),
        _mov(HOY, 5_000, "entrada"),
    ]
    assert saldo_de_cuenta(0, None, movimientos, HOY) == 75_000


def test_el_saldo_inicial_se_suma():
    assert saldo_de_cuenta(50_000, None, [_mov(HOY, 1_000, "salida")], HOY) == 49_000


def test_mismo_dia_del_saldo_inicial_no_cuenta():
    movimientos = [_mov(date(2026, 11, 14), 9_999, "entrada")]
    assert saldo_de_cuenta(10_000, date(2026, 11, 14), movimientos, HOY) == 10_000


def test_dia_anterior_al_saldo_inicial_no_cuenta():
    movimientos = [_mov(date(2026, 11, 13), 9_999, "salida")]
    assert saldo_de_cuenta(10_000, date(2026, 11, 14), movimientos, HOY) == 10_000


def test_dia_siguiente_si_cuenta():
    movimientos = [_mov(date(2026, 11, 15), 2_500, "entrada")]
    assert saldo_de_cuenta(10_000, date(2026, 11, 14), movimientos, date(2026, 11, 15)) == 12_500


def test_fecha_futura_no_cuenta_hasta_su_dia():
    movimientos = [_mov(date(2026, 11, 15), 2_500, "salida")]
    assert saldo_de_cuenta(10_000, None, movimientos, date(2026, 11, 14)) == 10_000
    assert saldo_de_cuenta(10_000, None, movimientos, date(2026, 11, 15)) == 7_500


def test_cruce_de_anio():
    movimientos = [
        _mov(date(2026, 12, 31), 700, "salida"),
        _mov(date(2027, 1, 1), 300, "entrada"),
    ]
    assert saldo_de_cuenta(1_000, date(2026, 12, 31), movimientos, date(2027, 1, 1)) == 1_300


def test_saldo_puede_ser_negativo():
    assert saldo_de_cuenta(0, None, [_mov(HOY, 4_000, "salida")], HOY) == -4_000


def test_sin_movimientos_devuelve_el_saldo_inicial():
    assert saldo_de_cuenta(1_234, date(2026, 1, 1), [], HOY) == 1_234


def test_acepta_cualquier_iterable():
    generador = (_mov(HOY, 100, "entrada") for _ in range(3))
    assert saldo_de_cuenta(0, None, generador, HOY) == 300


def test_sentido_desconocido_se_rechaza():
    with pytest.raises(ValueError, match="Sentido"):
        saldo_de_cuenta(0, None, [_mov(HOY, 100, "otro")], HOY)


def test_saldo_inicial_negativo_solo_en_debito():
    assert validar_saldo_inicial("debito", -5_000) == -5_000
    with pytest.raises(ValueError, match="negativo"):
        validar_saldo_inicial("ahorro", -1)
    with pytest.raises(ValueError, match="negativo"):
        validar_saldo_inicial("efectivo", -1)


def test_saldo_inicial_no_negativo_en_cualquier_tipo():
    for tipo in TIPOS_CUENTA:
        assert validar_saldo_inicial(tipo, 0) == 0
        assert validar_saldo_inicial(tipo, 12_345) == 12_345


def test_saldo_inicial_exige_entero():
    with pytest.raises(TypeError):
        validar_saldo_inicial("debito", 10.5)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        validar_saldo_inicial("debito", True)  # type: ignore[arg-type]


def test_saldo_inicial_valida_el_tipo():
    with pytest.raises(ValueError, match="tipo"):
        validar_saldo_inicial("inversion", 0)


def test_ajuste_para():
    assert ajuste_para(100, 150) == ("ajuste_a_favor", 50)
    assert ajuste_para(150, 100) == ("ajuste_en_contra", 50)
    assert ajuste_para(100, 100) is None


def test_ajuste_para_con_saldos_negativos():
    assert ajuste_para(-100, 50) == ("ajuste_a_favor", 150)
    assert ajuste_para(50, -100) == ("ajuste_en_contra", 150)


def test_tipo_invalido():
    assert validar_tipo_cuenta("debito") == "debito"
    with pytest.raises(ValueError, match="tipo"):
        validar_tipo_cuenta("credito")


def test_constantes():
    assert TIPOS_CUENTA == ("debito", "ahorro", "efectivo")
    assert TIPOS_MOVIMIENTO_CUENTA == (
        "entrada",
        "salida",
        "rendimiento",
        "ajuste_a_favor",
        "ajuste_en_contra",
    )
    assert SENTIDO_POR_TIPO == {
        "entrada": "entrada",
        "salida": "salida",
        "rendimiento": "entrada",
        "ajuste_a_favor": "entrada",
        "ajuste_en_contra": "salida",
    }
