"""Pruebas de la lógica de periodos de corte.

Todos los datos son ficticios. Estas pruebas son la red de seguridad de la parte
más delicada del sistema: si un corte se calcula mal, todos los saldos están mal.
"""

from datetime import date, timedelta

import pytest

from app.dominio.calendario import sumar_meses
from app.dominio.periodos import (
    MESES_MAXIMOS_HASTA_EL_COBRO,
    corte_anterior,
    corte_que_cubre,
    corte_siguiente,
    cortes_en_rango,
    dia_corte_efectivo,
    dias_restantes,
    fecha_limite_pago,
    proximo_corte,
    rango_del_periodo,
    salida_de_compra_a_credito,
    ultimo_corte,
)


class TestDiaCorteEfectivo:
    def test_dia_normal_no_se_recorta(self):
        assert dia_corte_efectivo(15, 2026, 3) == date(2026, 3, 15)

    def test_corte_31_en_mes_de_30_dias_se_recorta_a_30(self):
        assert dia_corte_efectivo(31, 2026, 4) == date(2026, 4, 30)

    def test_corte_31_en_febrero_de_anio_normal_se_recorta_a_28(self):
        assert dia_corte_efectivo(31, 2026, 2) == date(2026, 2, 28)

    def test_corte_31_en_febrero_bisiesto_se_recorta_a_29(self):
        assert dia_corte_efectivo(31, 2028, 2) == date(2028, 2, 29)

    def test_corte_30_en_febrero_se_recorta(self):
        assert dia_corte_efectivo(30, 2026, 2) == date(2026, 2, 28)

    def test_dia_de_corte_fuera_de_rango_es_rechazado(self):
        with pytest.raises(ValueError):
            dia_corte_efectivo(0, 2026, 1)
        with pytest.raises(ValueError):
            dia_corte_efectivo(32, 2026, 1)


class TestCorteQueCubre:
    def test_compra_el_mismo_dia_del_corte_pertenece_a_ese_corte(self):
        # Regla inclusiva: comprar el día del corte cae en el corte que cierra ese día.
        assert corte_que_cubre(date(2026, 3, 15), dia_corte=15) == date(2026, 3, 15)

    def test_compra_un_dia_despues_del_corte_pasa_al_corte_siguiente(self):
        assert corte_que_cubre(date(2026, 3, 16), dia_corte=15) == date(2026, 4, 15)

    def test_compra_antes_del_corte_cae_en_el_corte_de_su_mes(self):
        assert corte_que_cubre(date(2026, 3, 1), dia_corte=15) == date(2026, 3, 15)

    def test_corte_31_compra_el_30_de_abril_queda_en_el_corte_recortado(self):
        assert corte_que_cubre(date(2026, 4, 30), dia_corte=31) == date(2026, 4, 30)

    def test_corte_30_compra_el_31_de_enero_pasa_al_corte_de_febrero(self):
        # El corte de enero fue el 30; el 31 ya pertenece al periodo que cierra en febrero.
        assert corte_que_cubre(date(2026, 1, 31), dia_corte=30) == date(2026, 2, 28)

    def test_compra_en_diciembre_despues_del_corte_cruza_de_anio(self):
        assert corte_que_cubre(date(2026, 12, 20), dia_corte=15) == date(2027, 1, 15)


class TestRangoDelPeriodo:
    def test_periodo_normal(self):
        inicio, fin = rango_del_periodo(date(2026, 3, 15), dia_corte=15)
        assert inicio == date(2026, 2, 16)
        assert fin == date(2026, 3, 15)

    def test_periodo_de_febrero_con_corte_31(self):
        inicio, fin = rango_del_periodo(date(2026, 2, 28), dia_corte=31)
        assert inicio == date(2026, 2, 1)
        assert fin == date(2026, 2, 28)

    def test_periodos_consecutivos_no_dejan_huecos_ni_se_traslapan(self):
        # Secuencia crítica: 31-ene → 28-feb → 31-mar con día de corte 31.
        cortes = [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31)]
        rangos = [rango_del_periodo(c, dia_corte=31) for c in cortes]

        assert rangos[0] == (date(2026, 1, 1), date(2026, 1, 31))
        assert rangos[1] == (date(2026, 2, 1), date(2026, 2, 28))
        assert rangos[2] == (date(2026, 3, 1), date(2026, 3, 31))

        # El día siguiente al fin de un periodo es exactamente el inicio del siguiente.
        for anterior, siguiente in zip(rangos, rangos[1:]):
            assert (siguiente[0] - anterior[1]).days == 1

    def test_todo_dia_del_anio_pertenece_a_exactamente_un_periodo(self):
        # Barrido completo de 2026 con un día de corte problemático.
        dia_corte = 31
        dia = date(2026, 1, 1)
        while dia <= date(2026, 12, 31):
            corte = corte_que_cubre(dia, dia_corte)
            inicio, fin = rango_del_periodo(corte, dia_corte)
            assert inicio <= dia <= fin, f"El día {dia} quedó fuera de su propio periodo"
            dia = date.fromordinal(dia.toordinal() + 1)


class TestCortesVecinos:
    def test_corte_anterior_desde_marzo_con_corte_31(self):
        assert corte_anterior(date(2026, 3, 31), dia_corte=31) == date(2026, 2, 28)

    def test_corte_siguiente_desde_enero_con_corte_31(self):
        assert corte_siguiente(date(2026, 1, 31), dia_corte=31) == date(2026, 2, 28)

    def test_corte_anterior_cruza_de_anio(self):
        assert corte_anterior(date(2026, 1, 15), dia_corte=15) == date(2025, 12, 15)

    def test_cortes_en_rango_devuelve_la_secuencia_completa(self):
        cortes = cortes_en_rango(date(2026, 1, 1), date(2026, 4, 30), dia_corte=31)
        assert cortes == [
            date(2026, 1, 31),
            date(2026, 2, 28),
            date(2026, 3, 31),
            date(2026, 4, 30),
        ]

    def test_cortes_en_rango_con_rango_invertido_devuelve_vacio(self):
        assert cortes_en_rango(date(2026, 5, 1), date(2026, 1, 1), dia_corte=15) == []


class TestProximoCorte:
    def test_si_hoy_es_el_dia_de_corte_el_proximo_corte_es_hoy(self):
        assert proximo_corte(date(2026, 3, 15), dia_corte=15) == date(2026, 3, 15)

    def test_un_dia_despues_del_corte_apunta_al_mes_siguiente(self):
        assert proximo_corte(date(2026, 3, 16), dia_corte=15) == date(2026, 4, 15)


class TestUltimoCorte:
    def test_un_pago_a_principios_de_mes_salda_el_corte_anterior(self):
        # Se paga el 5 de abril: el corte que se salda es el del 31 de marzo.
        assert ultimo_corte(date(2026, 4, 5), dia_corte=31) == date(2026, 3, 31)

    def test_si_hoy_es_el_dia_del_corte_ese_es_el_ultimo_corte(self):
        assert ultimo_corte(date(2026, 3, 31), dia_corte=31) == date(2026, 3, 31)

    def test_un_pago_despues_del_corte_del_mismo_mes(self):
        assert ultimo_corte(date(2026, 3, 20), dia_corte=15) == date(2026, 3, 15)

    def test_cruce_de_anio(self):
        assert ultimo_corte(date(2026, 1, 5), dia_corte=28) == date(2025, 12, 28)


class TestFechaLimitePago:
    def test_limite_posterior_al_corte_en_el_mismo_mes(self):
        assert fecha_limite_pago(date(2026, 3, 15), dia_limite=31) == date(2026, 3, 31)

    def test_limite_anterior_al_corte_cae_en_el_mes_siguiente(self):
        assert fecha_limite_pago(date(2026, 3, 15), dia_limite=5) == date(2026, 4, 5)

    def test_limite_cruza_de_anio(self):
        # Corte el 28 de diciembre con día límite 15: se paga el 15 de enero.
        assert fecha_limite_pago(date(2026, 12, 28), dia_limite=15) == date(2027, 1, 15)

    def test_limite_31_desde_un_corte_de_enero_se_recorta_en_febrero(self):
        assert fecha_limite_pago(date(2026, 1, 31), dia_limite=31) == date(2026, 2, 28)

    def test_limite_igual_al_dia_del_corte_pasa_al_mes_siguiente(self):
        # Nunca se paga el mismo día del corte: siempre es estrictamente posterior.
        assert fecha_limite_pago(date(2026, 3, 15), dia_limite=15) == date(2026, 4, 15)

    def test_dia_limite_fuera_de_rango_es_rechazado(self):
        with pytest.raises(ValueError):
            fecha_limite_pago(date(2026, 3, 15), dia_limite=0)


class TestSalidaDeCompraACredito:
    """El día en que una compra a crédito se convierte en dinero que sale."""

    def test_compra_antes_del_corte_se_paga_en_el_limite_de_ese_corte(self):
        # Corte el 15, límite el 25: una compra del 10 se paga el 25 del mismo mes.
        assert salida_de_compra_a_credito(
            date(2026, 3, 10), dia_corte=15, dia_limite=25
        ) == date(2026, 3, 25)

    def test_compra_despues_del_corte_se_paga_un_mes_mas_tarde(self):
        # La misma tarjeta, comprando el 16: el corte se va a abril y el pago también.
        assert salida_de_compra_a_credito(
            date(2026, 3, 16), dia_corte=15, dia_limite=25
        ) == date(2026, 4, 25)

    def test_limite_anterior_al_corte_empuja_el_pago_al_mes_siguiente(self):
        # Corte el 24, límite el 13: comprar el 20 de agosto se paga el 13 de
        # septiembre, que es el caso que hacía parecer inflado el mes.
        assert salida_de_compra_a_credito(
            date(2026, 8, 20), dia_corte=24, dia_limite=13
        ) == date(2026, 9, 13)

    def test_el_cobro_cruza_el_fin_de_anio(self):
        # Compra del 27: alcanza el corte del 28 de diciembre y se paga en enero.
        assert salida_de_compra_a_credito(
            date(2026, 12, 27), dia_corte=28, dia_limite=15
        ) == date(2027, 1, 15)

    def test_comprar_justo_despues_del_corte_retrasa_el_cobro_dos_meses(self):
        # Comprar el 29 no alcanza el corte del 28: entra al corte de enero y se
        # paga el 15 de febrero. Es el peor caso, y el que fija la cota.
        assert salida_de_compra_a_credito(
            date(2026, 12, 29), dia_corte=28, dia_limite=15
        ) == date(2027, 2, 15)

    def test_nunca_tarda_mas_que_la_cota_declarada(self):
        """La cota es la que decide cuántos meses hay que mirar hacia atrás.

        Si alguna combinación la superara, los movimientos de ese mes se quedarían
        fuera del total sin que nada avisara: el peor defecto posible aquí.
        """
        for dia_corte in range(1, 32):
            for dia_limite in range(1, 32):
                for mes in range(1, 13):
                    for dia in (1, 15, 28):
                        compra = date(2026, mes, dia)
                        pago = salida_de_compra_a_credito(compra, dia_corte, dia_limite)
                        assert pago > compra
                        limite_anio, limite_mes = sumar_meses(
                            compra.year, compra.month, MESES_MAXIMOS_HASTA_EL_COBRO
                        )
                        _, ultimo_dia = rango_del_mes_para_prueba(limite_anio, limite_mes)
                        assert pago <= ultimo_dia


def rango_del_mes_para_prueba(anio: int, mes: int) -> tuple[date, date]:
    """Primer y último día de un mes, sin depender de la capa de servicios."""
    siguiente_anio, siguiente_mes = sumar_meses(anio, mes, 1)
    return date(anio, mes, 1), date(siguiente_anio, siguiente_mes, 1) - timedelta(days=1)


class TestDiasRestantes:
    def test_fecha_futura_devuelve_positivo(self):
        assert dias_restantes(date(2026, 3, 1), date(2026, 3, 15)) == 14

    def test_fecha_pasada_devuelve_negativo(self):
        assert dias_restantes(date(2026, 3, 20), date(2026, 3, 15)) == -5

    def test_misma_fecha_devuelve_cero(self):
        assert dias_restantes(date(2026, 3, 15), date(2026, 3, 15)) == 0
