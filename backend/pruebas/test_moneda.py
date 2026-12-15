"""Pruebas de conversión y formato de montos en pesos mexicanos."""

from decimal import Decimal

import pytest

from app.dominio.moneda import (
    centavos_a_decimal,
    centavos_a_texto,
    texto_a_centavos,
    validar_monto_positivo,
)


class TestFormato:
    def test_formato_mexicano_con_separador_de_miles(self):
        assert centavos_a_texto(123_456) == "$1,234.56"

    def test_montos_pequenios_conservan_los_dos_decimales(self):
        assert centavos_a_texto(5) == "$0.05"
        assert centavos_a_texto(50) == "$0.50"

    def test_cero(self):
        assert centavos_a_texto(0) == "$0.00"

    def test_montos_negativos_llevan_el_signo_antes_del_simbolo(self):
        assert centavos_a_texto(-123_456) == "-$1,234.56"

    def test_montos_grandes(self):
        assert centavos_a_texto(123_456_789) == "$1,234,567.89"

    def test_sin_simbolo(self):
        assert centavos_a_texto(123_456, con_simbolo=False) == "1,234.56"


class TestInterpretacion:
    def test_texto_simple(self):
        assert texto_a_centavos("1234.56") == 123_456

    def test_texto_con_simbolo_y_separadores(self):
        assert texto_a_centavos("$1,234.56") == 123_456

    def test_texto_con_espacios(self):
        assert texto_a_centavos("  1234.56  ") == 123_456

    def test_un_solo_decimal_se_completa(self):
        assert texto_a_centavos("1234.5") == 123_450

    def test_sin_decimales(self):
        assert texto_a_centavos("1234") == 123_400

    def test_coma_como_separador_decimal(self):
        assert texto_a_centavos("1234,56") == 123_456

    def test_redondeo_comercial_de_tres_decimales(self):
        assert texto_a_centavos("10.005") == 1_001
        assert texto_a_centavos("10.004") == 1_000

    def test_texto_vacio_es_rechazado(self):
        with pytest.raises(ValueError, match="vacío"):
            texto_a_centavos("   ")

    def test_texto_no_numerico_es_rechazado(self):
        with pytest.raises(ValueError, match="no es un número válido"):
            texto_a_centavos("cien pesos")

    def test_ida_y_vuelta_conserva_el_valor(self):
        for centavos in (0, 5, 99, 100, 123_456, 999_999_99):
            assert texto_a_centavos(centavos_a_texto(centavos)) == centavos


class TestDecimalParaExportacion:
    def test_convierte_a_decimal_exacto(self):
        assert centavos_a_decimal(123_456) == Decimal("1234.56")

    def test_conserva_dos_posiciones(self):
        assert str(centavos_a_decimal(100)) == "1.00"


class TestValidacion:
    def test_monto_positivo_es_aceptado(self):
        assert validar_monto_positivo(1) == 1

    def test_cero_es_rechazado(self):
        with pytest.raises(ValueError, match="mayor a cero"):
            validar_monto_positivo(0)

    def test_negativo_es_rechazado(self):
        with pytest.raises(ValueError, match="mayor a cero"):
            validar_monto_positivo(-100)

    def test_flotante_es_rechazado(self):
        with pytest.raises(TypeError, match="entero de centavos"):
            validar_monto_positivo(10.5)

    def test_booleano_es_rechazado(self):
        with pytest.raises(TypeError):
            validar_monto_positivo(True)
