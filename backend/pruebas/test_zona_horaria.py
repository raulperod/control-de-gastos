"""Pruebas de la fecha «hoy» en la zona horaria de México y de las marcas con zona."""

from datetime import UTC, date, datetime

from app.servicios.comunes import ahora, hoy_local


def test_a_las_11_de_la_noche_en_mexico_sigue_siendo_hoy():
    assert hoy_local(datetime(2026, 11, 5, 5, 0, tzinfo=UTC)) == date(2026, 11, 4)


def test_despues_de_medianoche_en_mexico_cambia_el_dia():
    assert hoy_local(datetime(2026, 11, 5, 6, 30, tzinfo=UTC)) == date(2026, 11, 5)


def test_ahora_tiene_zona():
    assert ahora().tzinfo is not None
