"""Pruebas del cálculo de movimientos recurrentes (nómina y gastos fijos)."""

from datetime import date

import pytest

from app.dominio.recurrencias import (
    ReglaRecurrencia,
    ocurrencias_entre,
    ocurrencias_por_mes,
    pendientes,
    proxima_ocurrencia,
)

# Reglas ficticias reutilizadas en varias pruebas.
NOMINA_QUINCENAL = ReglaRecurrencia(periodicidad="quincenal", dias=(15, 31))
SERVICIO_MENSUAL = ReglaRecurrencia(periodicidad="mensual", dias=(5,))
SERVICIO_BIMESTRAL = ReglaRecurrencia(periodicidad="bimestral", dias=(31,), mes_ancla=1)
SEGURO_ANUAL = ReglaRecurrencia(periodicidad="anual", dias=(15,), mes_ancla=3)


class TestValidacionDeReglas:
    def test_periodicidad_desconocida_es_rechazada(self):
        with pytest.raises(ValueError, match="Periodicidad no válida"):
            ReglaRecurrencia(periodicidad="semanal", dias=(1,))

    def test_quincenal_necesita_dos_dias(self):
        with pytest.raises(ValueError, match="dos días"):
            ReglaRecurrencia(periodicidad="quincenal", dias=(15,))

    def test_mensual_no_admite_dos_dias(self):
        with pytest.raises(ValueError, match="un solo día"):
            ReglaRecurrencia(periodicidad="mensual", dias=(5, 20))

    def test_bimestral_necesita_mes_de_referencia(self):
        with pytest.raises(ValueError, match="mes de referencia"):
            ReglaRecurrencia(periodicidad="bimestral", dias=(10,))

    def test_dia_fuera_de_rango_es_rechazado(self):
        with pytest.raises(ValueError):
            ReglaRecurrencia(periodicidad="mensual", dias=(32,))


class TestQuincenal:
    def test_en_febrero_no_bisiesto_paga_el_15_y_el_28(self):
        fechas = ocurrencias_entre(NOMINA_QUINCENAL, date(2026, 2, 1), date(2026, 2, 28))
        assert fechas == [date(2026, 2, 15), date(2026, 2, 28)]

    def test_en_febrero_bisiesto_paga_el_15_y_el_29(self):
        fechas = ocurrencias_entre(NOMINA_QUINCENAL, date(2028, 2, 1), date(2028, 2, 29))
        assert fechas == [date(2028, 2, 15), date(2028, 2, 29)]

    def test_en_abril_paga_el_15_y_el_30(self):
        fechas = ocurrencias_entre(NOMINA_QUINCENAL, date(2026, 4, 1), date(2026, 4, 30))
        assert fechas == [date(2026, 4, 15), date(2026, 4, 30)]

    def test_hay_dos_ocurrencias_por_mes(self):
        assert ocurrencias_por_mes(NOMINA_QUINCENAL, 2026, 2) == 2
        assert ocurrencias_por_mes(NOMINA_QUINCENAL, 2026, 7) == 2

    def test_el_rango_respeta_ambos_extremos(self):
        fechas = ocurrencias_entre(NOMINA_QUINCENAL, date(2026, 2, 15), date(2026, 3, 15))
        assert fechas == [date(2026, 2, 15), date(2026, 2, 28), date(2026, 3, 15)]


class TestBimestralYAnual:
    def test_bimestral_anclado_a_enero_ocurre_en_meses_impares(self):
        fechas = ocurrencias_entre(SERVICIO_BIMESTRAL, date(2026, 1, 1), date(2026, 12, 31))
        assert fechas == [
            date(2026, 1, 31),
            date(2026, 3, 31),
            date(2026, 5, 31),
            date(2026, 7, 31),
            date(2026, 9, 30),
            date(2026, 11, 30),
        ]

    def test_bimestral_no_ocurre_en_los_meses_intermedios(self):
        assert ocurrencias_por_mes(SERVICIO_BIMESTRAL, 2026, 2) == 0
        assert ocurrencias_por_mes(SERVICIO_BIMESTRAL, 2026, 1) == 1

    def test_anual_ocurre_una_vez_al_anio_en_su_mes(self):
        fechas = ocurrencias_entre(SEGURO_ANUAL, date(2026, 1, 1), date(2027, 12, 31))
        assert fechas == [date(2026, 3, 15), date(2027, 3, 15)]

    def test_anual_con_dia_31_en_un_mes_de_30_se_recorta(self):
        regla = ReglaRecurrencia(periodicidad="anual", dias=(31,), mes_ancla=6)
        fechas = ocurrencias_entre(regla, date(2026, 1, 1), date(2026, 12, 31))
        assert fechas == [date(2026, 6, 30)]


class TestPendientes:
    def test_sin_confirmaciones_previas_devuelve_todo_lo_vencido(self):
        vencidas = pendientes(
            NOMINA_QUINCENAL,
            hoy=date(2026, 2, 20),
            inicio=date(2026, 1, 1),
        )
        assert vencidas == [date(2026, 1, 15), date(2026, 1, 31), date(2026, 2, 15)]

    def test_lo_ya_confirmado_no_se_vuelve_a_sugerir(self):
        vencidas = pendientes(
            NOMINA_QUINCENAL,
            hoy=date(2026, 2, 20),
            inicio=date(2026, 1, 1),
            ultima_confirmacion=date(2026, 1, 31),
        )
        assert vencidas == [date(2026, 2, 15)]

    def test_es_idempotente_consultarlo_dos_veces_da_lo_mismo(self):
        argumentos = dict(hoy=date(2026, 3, 10), inicio=date(2026, 1, 1))
        esperadas = [date(2026, 1, 5), date(2026, 2, 5), date(2026, 3, 5)]
        primera = pendientes(SERVICIO_MENSUAL, **argumentos)
        segunda = pendientes(SERVICIO_MENSUAL, **argumentos)
        assert primera == esperadas
        assert segunda == esperadas

    def test_no_sugiere_ocurrencias_anteriores_al_alta(self):
        vencidas = pendientes(
            SERVICIO_MENSUAL,
            hoy=date(2026, 4, 10),
            inicio=date(2026, 3, 1),
        )
        assert vencidas == [date(2026, 3, 5), date(2026, 4, 5)]

    def test_no_sugiere_ocurrencias_futuras(self):
        vencidas = pendientes(
            SERVICIO_MENSUAL,
            hoy=date(2026, 3, 4),
            inicio=date(2026, 3, 1),
        )
        assert vencidas == []

    def test_la_ocurrencia_del_dia_de_hoy_si_se_sugiere(self):
        vencidas = pendientes(
            SERVICIO_MENSUAL,
            hoy=date(2026, 3, 5),
            inicio=date(2026, 3, 1),
        )
        assert vencidas == [date(2026, 3, 5)]

    def test_devuelve_las_mas_antiguas_primero(self):
        vencidas = pendientes(
            SERVICIO_MENSUAL,
            hoy=date(2026, 5, 10),
            inicio=date(2026, 1, 1),
        )
        assert vencidas == [
            date(2026, 1, 5),
            date(2026, 2, 5),
            date(2026, 3, 5),
            date(2026, 4, 5),
            date(2026, 5, 5),
        ]


class TestProximaOcurrencia:
    def test_devuelve_la_siguiente_fecha_futura(self):
        assert proxima_ocurrencia(SERVICIO_MENSUAL, hoy=date(2026, 3, 10)) == date(2026, 4, 5)

    def test_si_hoy_es_el_dia_de_cobro_devuelve_el_siguiente_periodo(self):
        assert proxima_ocurrencia(SERVICIO_MENSUAL, hoy=date(2026, 3, 5)) == date(2026, 4, 5)

    def test_funciona_con_periodicidad_anual(self):
        assert proxima_ocurrencia(SEGURO_ANUAL, hoy=date(2026, 4, 1)) == date(2027, 3, 15)
