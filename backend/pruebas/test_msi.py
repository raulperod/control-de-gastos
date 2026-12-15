"""Pruebas del cálculo de compras a Meses Sin Intereses.

Todos los montos y comercios son ficticios.
"""

from datetime import date

import pytest

from app.dominio.msi import (
    MensualidadCalculada,
    calcular_montos,
    fecha_liquidacion,
    generar_calendario,
    mensualidades_pagadas,
    proyeccion_mensual,
    recalcular_fechas_corte,
    saldo_pendiente,
    total_pagado,
    validar_parametros,
)


class TestRepartoDeMontos:
    def test_monto_no_divisible_deja_el_residuo_en_la_primera_mensualidad(self):
        # $10,000.00 a 3 meses: 1,000,000 centavos entre 3.
        montos = calcular_montos(1_000_000, 3)
        assert montos == [333_334, 333_333, 333_333]

    def test_la_suma_siempre_es_exactamente_el_monto_total(self):
        for total in (100, 999, 1_000_000, 123_457, 7_777_777):
            for meses in (2, 3, 6, 9, 12, 18, 24, 60):
                montos = calcular_montos(total, meses)
                assert sum(montos) == total, f"Falló con {total} centavos a {meses} meses"
                assert len(montos) == meses

    def test_reparto_de_centavos_minimo(self):
        assert calcular_montos(100, 3) == [34, 33, 33]

    def test_monto_divisible_exacto_reparte_mensualidades_iguales(self):
        assert calcular_montos(1_200_000, 12) == [100_000] * 12

    def test_ninguna_mensualidad_usa_flotantes(self):
        for monto in calcular_montos(1_000_000, 7):
            assert isinstance(monto, int)


class TestValidaciones:
    def test_plazo_minimo_y_maximo_son_aceptados(self):
        validar_parametros(100_000, 2)
        validar_parametros(100_000, 60)

    def test_plazo_menor_al_minimo_es_rechazado(self):
        with pytest.raises(ValueError, match="entre 2 y 60"):
            validar_parametros(100_000, 1)

    def test_plazo_mayor_al_maximo_es_rechazado(self):
        with pytest.raises(ValueError, match="entre 2 y 60"):
            validar_parametros(100_000, 61)

    def test_monto_cero_o_negativo_es_rechazado(self):
        with pytest.raises(ValueError, match="mayor a cero"):
            validar_parametros(0, 12)
        with pytest.raises(ValueError, match="mayor a cero"):
            validar_parametros(-5_000, 12)

    def test_meses_pagados_negativos_son_rechazados(self):
        with pytest.raises(ValueError, match="negativos"):
            validar_parametros(100_000, 12, meses_pagados=-1)

    def test_meses_pagados_iguales_al_plazo_son_rechazados(self):
        with pytest.raises(ValueError, match="liquidada"):
            validar_parametros(100_000, 12, meses_pagados=12)

    def test_monto_flotante_es_rechazado(self):
        with pytest.raises(TypeError):
            validar_parametros(1000.50, 12)


class TestCalendario:
    def test_primera_mensualidad_cae_en_el_corte_que_cubre_la_compra(self):
        calendario = generar_calendario(
            monto_total_centavos=1_200_000,
            num_meses=12,
            fecha_compra=date(2026, 3, 10),
            dia_corte=15,
        )
        assert calendario[0].fecha_corte == date(2026, 3, 15)
        assert calendario[0].numero == 1

    def test_compra_despues_del_corte_arranca_en_el_corte_siguiente(self):
        calendario = generar_calendario(
            monto_total_centavos=600_000,
            num_meses=6,
            fecha_compra=date(2026, 3, 20),
            dia_corte=15,
        )
        assert calendario[0].fecha_corte == date(2026, 4, 15)
        assert calendario[-1].fecha_corte == date(2026, 9, 15)

    def test_calendario_con_corte_31_no_deriva_a_lo_largo_del_anio(self):
        # Caso crítico: comprar el 31 de enero con corte el 31.
        calendario = generar_calendario(
            monto_total_centavos=1_200_000,
            num_meses=12,
            fecha_compra=date(2026, 1, 31),
            dia_corte=31,
        )
        fechas = [m.fecha_corte for m in calendario]
        assert fechas == [
            date(2026, 1, 31),
            date(2026, 2, 28),
            date(2026, 3, 31),
            date(2026, 4, 30),
            date(2026, 5, 31),
            date(2026, 6, 30),
            date(2026, 7, 31),
            date(2026, 8, 31),
            date(2026, 9, 30),
            date(2026, 10, 31),
            date(2026, 11, 30),
            date(2026, 12, 31),
        ]

    def test_calendario_cruza_de_anio_correctamente(self):
        calendario = generar_calendario(
            monto_total_centavos=300_000,
            num_meses=6,
            fecha_compra=date(2026, 11, 5),
            dia_corte=10,
        )
        fechas = [m.fecha_corte for m in calendario]
        assert fechas[0] == date(2026, 11, 10)
        assert fechas[-1] == date(2027, 4, 10)

    def test_calendario_incluye_29_de_febrero_en_anio_bisiesto(self):
        calendario = generar_calendario(
            monto_total_centavos=300_000,
            num_meses=3,
            fecha_compra=date(2028, 1, 31),
            dia_corte=31,
        )
        assert calendario[1].fecha_corte == date(2028, 2, 29)

    def test_la_suma_del_calendario_es_el_monto_total(self):
        calendario = generar_calendario(
            monto_total_centavos=999_999,
            num_meses=18,
            fecha_compra=date(2026, 5, 3),
            dia_corte=5,
        )
        assert sum(m.monto_centavos for m in calendario) == 999_999


class TestComprasEnCurso:
    """Alta de compras a MSI que ya venían corriendo (migración desde Excel)."""

    def test_las_primeras_mensualidades_nacen_pagadas(self):
        calendario = generar_calendario(
            monto_total_centavos=1_200_000,
            num_meses=12,
            fecha_compra=date(2026, 1, 10),
            dia_corte=15,
            meses_pagados=5,
        )
        assert mensualidades_pagadas(calendario) == 5
        assert all(m.pagada for m in calendario[:5])
        assert not any(m.pagada for m in calendario[5:])

    def test_saldo_pendiente_de_una_compra_en_curso(self):
        # 12 mensualidades de $1,000.00; 5 pagadas dejan 7 pendientes.
        calendario = generar_calendario(
            monto_total_centavos=1_200_000,
            num_meses=12,
            fecha_compra=date(2026, 1, 10),
            dia_corte=15,
            meses_pagados=5,
        )
        assert saldo_pendiente(calendario) == 700_000
        assert total_pagado(calendario) == 500_000
        assert saldo_pendiente(calendario) + total_pagado(calendario) == 1_200_000

    def test_saldo_pendiente_cuando_el_residuo_quedo_en_una_mensualidad_pagada(self):
        # 1,000,000 a 3 meses: [333_334, 333_333, 333_333]. Con 1 pagada quedan 666_666.
        calendario = generar_calendario(
            monto_total_centavos=1_000_000,
            num_meses=3,
            fecha_compra=date(2026, 2, 10),
            dia_corte=20,
            meses_pagados=1,
        )
        assert saldo_pendiente(calendario) == 666_666
        assert total_pagado(calendario) == 333_334

    def test_sin_meses_pagados_todo_esta_pendiente(self):
        calendario = generar_calendario(500_000, 5, date(2026, 6, 1), 15)
        assert saldo_pendiente(calendario) == 500_000
        assert mensualidades_pagadas(calendario) == 0


class TestFechaLiquidacion:
    def test_fecha_de_liquidacion_es_el_ultimo_corte(self):
        calendario = generar_calendario(600_000, 6, date(2026, 3, 1), 15)
        assert fecha_liquidacion(calendario) == date(2026, 8, 15)

    def test_calendario_vacio_no_tiene_fecha_de_liquidacion(self):
        assert fecha_liquidacion([]) is None


class TestProyeccionMensual:
    def test_agrupa_las_mensualidades_pendientes_por_mes(self):
        calendario = generar_calendario(
            monto_total_centavos=300_000,
            num_meses=3,
            fecha_compra=date(2026, 3, 1),
            dia_corte=15,
        )
        proyeccion = proyeccion_mensual(calendario)
        assert proyeccion == {
            (2026, 3): 100_000,
            (2026, 4): 100_000,
            (2026, 5): 100_000,
        }

    def test_excluye_las_mensualidades_ya_pagadas(self):
        calendario = generar_calendario(
            monto_total_centavos=300_000,
            num_meses=3,
            fecha_compra=date(2026, 3, 1),
            dia_corte=15,
            meses_pagados=2,
        )
        assert proyeccion_mensual(calendario) == {(2026, 5): 100_000}

    def test_una_compra_liquidada_no_aporta_compromisos(self):
        calendario = generar_calendario(300_000, 3, date(2026, 3, 1), 15)
        liquidada = [
            MensualidadCalculada(m.numero, m.monto_centavos, m.fecha_corte, pagada=True)
            for m in calendario
        ]
        assert proyeccion_mensual(liquidada) == {}
        assert saldo_pendiente(liquidada) == 0

    def test_suma_las_mensualidades_de_dos_compras_en_el_mismo_mes(self):
        primera = generar_calendario(300_000, 3, date(2026, 3, 1), 15)
        segunda = generar_calendario(600_000, 3, date(2026, 3, 2), 15)
        proyeccion = proyeccion_mensual(primera + segunda)
        assert proyeccion[(2026, 3)] == 100_000 + 200_000


class TestRecalculoPorCambioDeDiaDeCorte:
    def test_las_pagadas_conservan_su_fecha_historica(self):
        calendario = generar_calendario(
            monto_total_centavos=600_000,
            num_meses=6,
            fecha_compra=date(2026, 1, 5),
            dia_corte=10,
            meses_pagados=2,
        )
        recalculado = recalcular_fechas_corte(calendario, dia_corte=25)

        assert recalculado[0].fecha_corte == date(2026, 1, 10)
        assert recalculado[1].fecha_corte == date(2026, 2, 10)
        assert recalculado[2].fecha_corte == date(2026, 3, 25)
        assert recalculado[-1].fecha_corte == date(2026, 6, 25)

    def test_los_montos_no_cambian_al_recalcular(self):
        calendario = generar_calendario(999_999, 7, date(2026, 1, 5), 10, meses_pagados=3)
        recalculado = recalcular_fechas_corte(calendario, dia_corte=28)
        assert [m.monto_centavos for m in recalculado] == [
            m.monto_centavos for m in calendario
        ]
        assert sum(m.monto_centavos for m in recalculado) == 999_999

    def test_una_compra_totalmente_pagada_no_se_modifica(self):
        calendario = [
            MensualidadCalculada(1, 50_000, date(2026, 1, 10), pagada=True),
            MensualidadCalculada(2, 50_000, date(2026, 2, 10), pagada=True),
        ]
        assert recalcular_fechas_corte(calendario, dia_corte=25) == calendario
