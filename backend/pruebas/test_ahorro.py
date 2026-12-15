"""Pruebas del rendimiento de las cajas de ahorro.

Todos los datos son ficticios. Lo que más se defiende aquí es que el ISR se retiene
sobre el capital y no sobre el interés: confundirlo hace que el rendimiento neto se
sobrestime justo en las cajas de tasa baja, que son donde la diferencia decide si
conviene tener ahí el dinero.
"""

import pytest

from app.dominio.ahorro import (
    ABONO_DIARIO,
    ABONO_MENSUAL,
    TASA_ISR_MAXIMA_BPS,
    TASA_MAXIMA_BPS,
    TIPO_APORTACION,
    TIPO_RENDIMIENTO,
    TIPO_RETIRO,
    proyectar_saldo,
    rendimiento_del_mes,
    rendimiento_diario,
    saldo_desde_movimientos,
    validar_periodicidad_abono,
    validar_saldo,
    validar_tasa,
)


class TestRendimientoDelMes:
    def test_calcula_el_interes_del_mes_sobre_el_saldo(self):
        # $100,000.00 al 12 % anual rinden el 1 % mensual: $1,000.00.
        estimado = rendimiento_del_mes(10_000_000, tasa_anual_bps=1_200)
        assert estimado.bruto_centavos == 100_000

    def test_sin_isr_el_neto_es_igual_al_bruto(self):
        estimado = rendimiento_del_mes(10_000_000, tasa_anual_bps=1_200)
        assert estimado.neto_centavos == estimado.bruto_centavos

    def test_el_isr_se_retiene_sobre_el_capital_no_sobre_el_interes(self):
        """La regla mexicana, y la que más se confunde.

        Con $100,000.00, 12 % de rendimiento y 0.50 % de ISR: el bruto es $1,000.00 y
        la retención $41.67, que es el 0.50 % anual del *capital* entre doce. Si se
        retuviera sobre el interés serían $5.00, ocho veces menos.
        """
        estimado = rendimiento_del_mes(
            10_000_000, tasa_anual_bps=1_200, tasa_isr_anual_bps=50
        )
        assert estimado.bruto_centavos == 100_000
        assert estimado.isr_centavos == 4_167
        assert estimado.neto_centavos == 95_833

    def test_una_tasa_baja_puede_rendir_neto_negativo(self):
        """Con 0.20 % de rendimiento y 0.50 % de ISR se pierde dinero.

        El sistema lo dice en vez de recortarlo a cero: es la información que hace
        ver que ese dinero está mejor en otro lado.
        """
        estimado = rendimiento_del_mes(
            10_000_000, tasa_anual_bps=20, tasa_isr_anual_bps=50
        )
        assert estimado.neto_centavos < 0

    def test_un_saldo_en_cero_no_rinde(self):
        estimado = rendimiento_del_mes(0, tasa_anual_bps=1_200, tasa_isr_anual_bps=50)
        assert estimado.bruto_centavos == 0
        assert estimado.isr_centavos == 0
        assert estimado.neto_centavos == 0

    def test_el_resultado_siempre_es_entero_de_centavos(self):
        # Un saldo y una tasa que no dividen exacto no pueden dejar fracciones.
        estimado = rendimiento_del_mes(3_333_333, tasa_anual_bps=737)
        assert isinstance(estimado.bruto_centavos, int)
        assert isinstance(estimado.neto_centavos, int)

    def test_rechaza_saldo_negativo(self):
        with pytest.raises(ValueError):
            rendimiento_del_mes(-1, tasa_anual_bps=1_200)

    def test_rechaza_tasa_fuera_de_rango(self):
        with pytest.raises(ValueError):
            rendimiento_del_mes(10_000, tasa_anual_bps=10_001)
        with pytest.raises(ValueError):
            rendimiento_del_mes(10_000, tasa_anual_bps=-1)

    def test_rechaza_un_booleano_como_tasa(self):
        # `True` es un entero en Python y pasaría los rangos sin este control.
        with pytest.raises(TypeError):
            rendimiento_del_mes(10_000, tasa_anual_bps=True)


class TestRendimientoDiario:
    """Cajas que abonan todos los días, donde el interés compone."""

    def test_treinta_dias_al_doce_por_ciento(self):
        # $100,000.00 al 12 % anual: la tasa diaria es 12/365, compuesta 30 veces.
        estimado = rendimiento_diario([10_000_000] * 30, tasa_anual_bps=1_200)
        assert estimado.bruto_centavos == 99_102

    def test_el_rendimiento_depende_de_los_dias_que_tenga_el_mes(self):
        """El abono diario cobra por día; el mensual reparte el año en doce.

        Un doceavo equivale a 30.42 días, así que un mes de 31 rinde algo más que
        el abono mensual y uno de 30 algo menos. No es un defecto de redondeo: es
        que contar días es más exacto que dividir entre doce.
        """
        mensual = rendimiento_del_mes(10_000_000, tasa_anual_bps=1_200).bruto_centavos
        assert rendimiento_diario([10_000_000] * 31, 1_200).bruto_centavos > mensual
        assert rendimiento_diario([10_000_000] * 30, 1_200).bruto_centavos < mensual
        assert rendimiento_diario([10_000_000] * 28, 1_200).bruto_centavos < mensual

    def test_el_interes_compone(self):
        """Dos periodos de quince días rinden menos que uno de treinta seguidos.

        Es la comprobación de que lo ganado se queda dentro y vuelve a generar: si
        no compusiera, partir el periodo daría exactamente lo mismo.
        """
        seguido = rendimiento_diario([10_000_000] * 30, tasa_anual_bps=1_200)
        partido = rendimiento_diario([10_000_000] * 15, tasa_anual_bps=1_200)
        assert seguido.bruto_centavos > partido.bruto_centavos * 2

    def test_un_deposito_tardio_rinde_solo_los_dias_que_estuvo(self):
        """Aplicar la tasa al saldo final trataría el depósito como si llevara el mes.

        Con 100,000 durante 28 días y 500,000 los dos últimos, el resultado tiene
        que parecerse mucho más al del saldo pequeño que al del grande.
        """
        entra_tarde = rendimiento_diario(
            [10_000_000] * 28 + [50_000_000] * 2, tasa_anual_bps=1_200
        )
        solo_el_pequenio = rendimiento_diario([10_000_000] * 30, tasa_anual_bps=1_200)
        estuvo_siempre = rendimiento_diario([50_000_000] * 30, tasa_anual_bps=1_200)

        assert solo_el_pequenio.bruto_centavos < entra_tarde.bruto_centavos
        # A medio camino estaría en 2.9 millones de centavos; está muy por debajo.
        assert entra_tarde.bruto_centavos < estuvo_siempre.bruto_centavos // 3

    def test_un_mes_mas_largo_rinde_mas(self):
        """Enero rinde más que febrero sobre el mismo saldo: tiene tres días más."""
        enero = rendimiento_diario([10_000_000] * 31, tasa_anual_bps=1_200)
        febrero = rendimiento_diario([10_000_000] * 28, tasa_anual_bps=1_200)
        assert enero.bruto_centavos > febrero.bruto_centavos

    def test_el_isr_se_retiene_sobre_el_capital_tambien_a_diario(self):
        estimado = rendimiento_diario(
            [10_000_000] * 30, tasa_anual_bps=1_200, tasa_isr_anual_bps=50
        )
        # 0.50 % anual sobre 100,000 por 30 días de 365.
        assert estimado.isr_centavos == 4_110
        assert estimado.neto_centavos == estimado.bruto_centavos - 4_110

    def test_un_periodo_vacio_no_rinde(self):
        estimado = rendimiento_diario([], tasa_anual_bps=1_200)
        assert estimado.bruto_centavos == 0
        assert estimado.neto_centavos == 0

    def test_saldo_en_cero_todos_los_dias_no_rinde(self):
        estimado = rendimiento_diario([0] * 30, tasa_anual_bps=1_200, tasa_isr_anual_bps=50)
        assert estimado.bruto_centavos == 0
        assert estimado.isr_centavos == 0

    def test_el_resultado_es_entero_de_centavos(self):
        estimado = rendimiento_diario([3_333_333] * 31, tasa_anual_bps=737)
        assert isinstance(estimado.bruto_centavos, int)
        assert isinstance(estimado.isr_centavos, int)

    def test_rechaza_una_retencion_absurda(self):
        with pytest.raises(ValueError, match="retención"):
            rendimiento_diario([10_000] * 30, tasa_anual_bps=100, tasa_isr_anual_bps=9_000)


class TestValidarPeriodicidadAbono:
    def test_admite_las_dos_formas(self):
        assert validar_periodicidad_abono(ABONO_MENSUAL) == ABONO_MENSUAL
        assert validar_periodicidad_abono(ABONO_DIARIO) == ABONO_DIARIO

    def test_rechaza_cualquier_otra(self):
        with pytest.raises(ValueError):
            validar_periodicidad_abono("quincenal")


class TestProyectarSaldo:
    def test_devuelve_un_rendimiento_por_mes(self):
        proyeccion = proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=6)
        assert len(proyeccion) == 6

    def test_el_rendimiento_crece_porque_se_reinvierte(self):
        proyeccion = proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=3)
        assert proyeccion[1].bruto_centavos > proyeccion[0].bruto_centavos
        assert proyeccion[2].bruto_centavos > proyeccion[1].bruto_centavos

    def test_aportar_cada_mes_acelera_el_rendimiento(self):
        sin_aportar = proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=6)
        aportando = proyectar_saldo(
            10_000_000, tasa_anual_bps=1_200, meses=6, aportacion_mensual_centavos=500_000
        )
        assert aportando[-1].bruto_centavos > sin_aportar[-1].bruto_centavos

    def test_el_primer_mes_no_cuenta_la_aportacion(self):
        """La aportación entra al final del periodo: rinde a partir del siguiente."""
        sin_aportar = proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=2)
        aportando = proyectar_saldo(
            10_000_000, tasa_anual_bps=1_200, meses=2, aportacion_mensual_centavos=500_000
        )
        assert aportando[0] == sin_aportar[0]
        assert aportando[1].bruto_centavos > sin_aportar[1].bruto_centavos

    def test_el_saldo_nunca_se_vuelve_negativo_por_la_retencion(self):
        """Con ISR y sin rendimiento el saldo baja, pero se detiene en cero.

        El banco cobra hasta agotar la cuenta, no deja al ahorrador debiendo.
        """
        proyeccion = proyectar_saldo(
            1_000, tasa_anual_bps=0, tasa_isr_anual_bps=2_000, meses=240
        )
        # Si el saldo hubiera pasado a negativo, la retención seguiría creciendo en
        # valor absoluto en vez de apagarse.
        assert proyeccion[-1].isr_centavos == 0

    def test_cero_meses_no_proyecta_nada(self):
        assert proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=0) == []

    def test_rechaza_meses_negativos(self):
        with pytest.raises(ValueError):
            proyectar_saldo(10_000_000, tasa_anual_bps=1_200, meses=-1)


class TestSaldoDesdeMovimientos:
    def test_suma_aportaciones_y_rendimientos_y_resta_retiros(self):
        saldo = saldo_desde_movimientos(
            [
                (TIPO_APORTACION, 500_000),
                (TIPO_RENDIMIENTO, 4_000),
                (TIPO_RETIRO, 100_000),
            ]
        )
        assert saldo == 404_000

    def test_sin_movimientos_el_saldo_es_cero(self):
        assert saldo_desde_movimientos([]) == 0

    def test_rechaza_un_tipo_desconocido(self):
        with pytest.raises(ValueError):
            saldo_desde_movimientos([("transferencia", 100)])

    def test_rechaza_montos_negativos(self):
        # Un retiro se expresa por su tipo, no por el signo del monto: admitir las
        # dos formas dejaría que un retiro negativo sumara al saldo.
        with pytest.raises(ValueError):
            saldo_desde_movimientos([(TIPO_RETIRO, -100)])


class TestValidaciones:
    def test_el_saldo_no_admite_negativos(self):
        with pytest.raises(ValueError):
            validar_saldo(-1)

    def test_la_tasa_de_retencion_tiene_su_propio_nombre_en_el_error(self):
        with pytest.raises(ValueError, match="retención"):
            validar_tasa(99_999, "La tasa de retención")

    def test_la_retencion_tiene_un_tope_mas_bajo_que_el_rendimiento(self):
        """Una caja puede pagar 30 %; una retención de ISR del 30 % es un error.

        Sin un tope propio, lo único que frenaba una captura así era el esquema de
        configuración, y cualquier otro llamador la habría aceptado.
        """
        assert TASA_ISR_MAXIMA_BPS < TASA_MAXIMA_BPS
        # Válida como rendimiento…
        validar_tasa(3_000)
        # …y rechazada como retención.
        with pytest.raises(ValueError):
            validar_tasa(3_000, "La tasa de retención", TASA_ISR_MAXIMA_BPS)

    def test_el_calculo_rechaza_una_retencion_absurda(self):
        with pytest.raises(ValueError, match="retención"):
            rendimiento_del_mes(10_000_000, tasa_anual_bps=1_200, tasa_isr_anual_bps=9_000)
