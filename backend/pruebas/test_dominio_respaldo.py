"""Cuándo toca el aviso semanal de respaldo."""

from __future__ import annotations

from datetime import date

import pytest

from app.dominio.respaldo import (
    DIAS_ENTRE_AVISOS,
    dias_desde_el_respaldo,
    posponer_hasta,
    toca_recordar,
)


def _toca(ultimo=None, pospuesto=None, hoy=date(2026, 12, 14), activo=True) -> bool:
    return toca_recordar(
        activo=activo, ultimo_respaldo=ultimo, pospuesto_hasta=pospuesto, hoy=hoy
    )


def test_son_siete_dias():
    assert DIAS_ENTRE_AVISOS == 7


def test_sin_respaldo_previo_avisa_de_inmediato():
    assert _toca(ultimo=None)


def test_desactivado_nunca_avisa():
    assert not _toca(ultimo=None, activo=False)
    assert not _toca(ultimo=date(2020, 1, 1), activo=False)


@pytest.mark.parametrize(
    ("ultimo", "hoy", "esperado"),
    [
        (date(2026, 12, 8), date(2026, 12, 14), False),  # seis días
        (date(2026, 12, 7), date(2026, 12, 14), True),  # siete días justos
        (date(2026, 12, 27), date(2027, 1, 3), True),  # cruce de año
        (date(2026, 12, 28), date(2027, 1, 3), False),
        (date(2028, 2, 23), date(2028, 3, 1), True),  # febrero bisiesto: 29 días
        (date(2027, 2, 22), date(2027, 3, 1), True),  # febrero de 28 días
        (date(2027, 2, 23), date(2027, 3, 1), False),
    ],
)
def test_avisa_a_partir_del_septimo_dia(ultimo, hoy, esperado):
    assert _toca(ultimo=ultimo, hoy=hoy) is esperado


def test_un_respaldo_con_fecha_futura_cuenta_como_reciente():
    assert not _toca(ultimo=date(2026, 12, 20), hoy=date(2026, 12, 14))


def test_posponer_esconde_el_aviso_hasta_la_fecha_indicada():
    hoy = date(2026, 12, 14)
    assert not _toca(ultimo=None, pospuesto=date(2026, 12, 21), hoy=hoy)
    assert not _toca(ultimo=None, pospuesto=date(2026, 12, 21), hoy=date(2026, 12, 20))
    assert _toca(ultimo=None, pospuesto=date(2026, 12, 21), hoy=date(2026, 12, 21))


def test_posponer_no_adelanta_un_aviso_que_aun_no_toca():
    # El aviso vuelve por la regla de siete días, no por haber vencido la pausa.
    assert not _toca(ultimo=date(2026, 12, 12), pospuesto=date(2026, 12, 10))


def test_posponer_es_una_semana_aun_al_cruzar_el_anio():
    assert posponer_hasta(date(2026, 12, 28)) == date(2027, 1, 4)
    assert posponer_hasta(date(2028, 2, 25)) == date(2028, 3, 3)


def test_dias_desde_el_respaldo():
    assert dias_desde_el_respaldo(None, date(2026, 12, 14)) is None
    assert dias_desde_el_respaldo(date(2026, 11, 30), date(2026, 12, 14)) == 14
    assert dias_desde_el_respaldo(date(2026, 12, 20), date(2026, 12, 14)) == 0
