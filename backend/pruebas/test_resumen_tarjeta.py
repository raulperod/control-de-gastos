"""Pruebas de los cálculos de saldo, utilización y alertas de tarjetas."""

import pytest

from app.dominio.resumen_tarjeta import (
    NIVEL_ALTO,
    NIVEL_MEDIO,
    NIVEL_NORMAL,
    credito_disponible,
    deuda_utilizada,
    nivel_alerta,
    pago_para_no_generar_intereses,
    pagos_sobrantes_de_cortes_cerrados,
    porcentaje_utilizacion,
    saldo_facturado_pendiente,
)


class TestPagoParaNoGenerarIntereses:
    def test_suma_gastos_del_periodo_y_mensualidades_del_corte(self):
        # $3,500.00 de gastos + $1,000.00 de mensualidades MSI.
        assert pago_para_no_generar_intereses(350_000, 100_000, 0) == 450_000

    def test_descuenta_solo_los_pagos_que_sobraron_de_cortes_cerrados(self):
        assert pago_para_no_generar_intereses(350_000, 100_000, 200_000) == 250_000

    def test_nunca_es_negativo_aunque_se_haya_pagado_de_mas(self):
        assert pago_para_no_generar_intereses(100_000, 0, 150_000) == 0

    def test_sin_movimientos_el_pago_es_cero(self):
        assert pago_para_no_generar_intereses(0, 0, 0) == 0

    def test_solo_mensualidades_msi(self):
        # Un periodo sin compras nuevas pero con MSI en curso sí genera pago.
        assert pago_para_no_generar_intereses(0, 250_000, 0) == 250_000


class TestPagosSobrantesDeCortesCerrados:
    """Lo que queda de los abonos una vez saldado todo lo ya facturado."""

    def test_con_deuda_vieja_sin_cubrir_no_sobra_nada(self):
        assert pagos_sobrantes_de_cortes_cerrados(500_000, 200_000) == 0

    def test_pagado_de_mas_deja_el_excedente(self):
        assert pagos_sobrantes_de_cortes_cerrados(500_000, 620_000) == 120_000

    def test_justo_saldado_no_deja_nada(self):
        assert pagos_sobrantes_de_cortes_cerrados(500_000, 500_000) == 0

    def test_sin_cortes_cerrados_todo_el_abono_esta_disponible(self):
        assert pagos_sobrantes_de_cortes_cerrados(0, 300_000) == 300_000

    @pytest.mark.parametrize(
        ("facturado", "pagos"),
        [(0, 0), (0, 900), (900, 0), (500_000, 200_000), (500_000, 620_000), (7, 7)],
    )
    def test_nunca_hay_saldo_pendiente_y_sobrante_a_la_vez(self, facturado, pagos):
        """La invariante que impide contar el mismo dinero dos veces.

        Si quedara saldo por pagar de cortes cerrados y a la vez sobrante para el
        corte en curso, ese sobrante estaría saldando una deuda ya cubierta por
        otro lado, que es justo el defecto que se corrigió.
        """
        pendiente = saldo_facturado_pendiente(facturado, pagos)
        sobrante = pagos_sobrantes_de_cortes_cerrados(facturado, pagos)
        assert pendiente == 0 or sobrante == 0
        # Y entre los dos explican exactamente la diferencia entre cargos y abonos.
        assert pagos - facturado == sobrante - pendiente


class TestDeudaUtilizada:
    def test_incluye_el_saldo_msi_insoluto_completo(self):
        # $2,000.00 del periodo + $18,000.00 pendientes de MSI.
        assert deuda_utilizada(200_000, 1_800_000, 0) == 2_000_000

    def test_descuenta_pagos(self):
        assert deuda_utilizada(200_000, 1_800_000, 500_000) == 1_500_000

    def test_nunca_es_negativa(self):
        assert deuda_utilizada(100_000, 0, 500_000) == 0


class TestPorcentajeUtilizacion:
    def test_calculo_basico(self):
        # $15,000.00 de deuda sobre un límite de $50,000.00 = 30%.
        assert porcentaje_utilizacion(1_500_000, 5_000_000) == 30.0

    def test_limite_cero_no_divide_entre_cero(self):
        assert porcentaje_utilizacion(1_500_000, 0) == 0.0

    def test_puede_superar_el_cien_por_ciento(self):
        assert porcentaje_utilizacion(6_000_000, 5_000_000) == 120.0

    def test_redondea_a_dos_decimales(self):
        assert porcentaje_utilizacion(100_000, 300_000) == 33.33


class TestNivelAlerta:
    def test_por_debajo_del_umbral_medio_es_normal(self):
        assert nivel_alerta(29.9) == NIVEL_NORMAL

    def test_justo_en_el_umbral_medio_ya_es_medio(self):
        assert nivel_alerta(30.0) == NIVEL_MEDIO

    def test_entre_ambos_umbrales_es_medio(self):
        assert nivel_alerta(55.0) == NIVEL_MEDIO

    def test_justo_en_el_umbral_alto_ya_es_alto(self):
        assert nivel_alerta(70.0) == NIVEL_ALTO

    def test_por_encima_del_umbral_alto_es_alto(self):
        assert nivel_alerta(95.0) == NIVEL_ALTO

    def test_respeta_umbrales_personalizados(self):
        assert nivel_alerta(45.0, umbral_medio=50, umbral_alto=80) == NIVEL_NORMAL
        assert nivel_alerta(55.0, umbral_medio=50, umbral_alto=80) == NIVEL_MEDIO


class TestCreditoDisponible:
    def test_calculo_basico(self):
        assert credito_disponible(5_000_000, 1_500_000) == 3_500_000

    def test_no_devuelve_negativos_si_se_excedio_el_limite(self):
        assert credito_disponible(5_000_000, 6_000_000) == 0


@pytest.mark.parametrize(
    "deuda, limite, porcentaje_esperado, nivel_esperado",
    [
        (0, 5_000_000, 0.0, NIVEL_NORMAL),
        (1_000_000, 5_000_000, 20.0, NIVEL_NORMAL),
        (2_000_000, 5_000_000, 40.0, NIVEL_MEDIO),
        (4_000_000, 5_000_000, 80.0, NIVEL_ALTO),
    ],
)
def test_escenarios_completos_de_utilizacion(
    deuda, limite, porcentaje_esperado, nivel_esperado
):
    porcentaje = porcentaje_utilizacion(deuda, limite)
    assert porcentaje == porcentaje_esperado
    assert nivel_alerta(porcentaje) == nivel_esperado
