"""Pruebas del dominio de créditos: amortización, calendario y casos límite.

Datos ficticios: instituciones y montos inventados.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from app.dominio.creditos import (
    MODOS_ABONO,
    PAGOS_MAXIMO,
    PAGOS_MINIMO,
    fecha_liquidacion,
    fechas_de_pago,
    generar_calendario,
    capital_pendiente,
    interes_total,
    pago_sugerido,
    pagos_realizados,
    pagos_vencidos,
    proximo_pago,
    proyeccion_mensual,
    recalcular_tras_abono,
    restaurar_pendientes,
    saldo_pendiente,
    simular_abono,
    tasa_por_periodo,
    total_a_pagar,
    total_pagado,
    validar_parametros,
)


class TestValidaciones:
    def test_acepta_los_extremos_del_plazo(self):
        validar_parametros(100_000, PAGOS_MINIMO, 50_000)
        validar_parametros(100_000, PAGOS_MAXIMO, 1_000)

    @pytest.mark.parametrize("num_pagos", [PAGOS_MINIMO - 1, PAGOS_MAXIMO + 1])
    def test_rechaza_plazos_fuera_de_rango(self, num_pagos):
        with pytest.raises(ValueError, match="número de pagos"):
            validar_parametros(100_000, num_pagos, 10_000)

    def test_rechaza_monto_no_positivo(self):
        with pytest.raises(ValueError, match="mayor a cero"):
            validar_parametros(0, 12, 10_000)

    def test_rechaza_pago_no_positivo(self):
        with pytest.raises(ValueError, match="pago debe ser mayor a cero"):
            validar_parametros(100_000, 12, 0)

    def test_rechaza_haber_pagado_todo_el_plazo(self):
        with pytest.raises(ValueError, match="liquidado"):
            validar_parametros(100_000, 12, 10_000, pagos_realizados=12)

    def test_rechaza_pagos_realizados_negativos(self):
        with pytest.raises(ValueError, match="negativos"):
            validar_parametros(100_000, 12, 10_000, pagos_realizados=-1)

    def test_rechaza_tasa_fuera_de_rango(self):
        with pytest.raises(ValueError, match="tasa anual"):
            validar_parametros(100_000, 12, 10_000, tasa_anual_bps=20_001)

    @pytest.mark.parametrize(
        "argumentos",
        [
            {"monto_original_centavos": "100000", "num_pagos": 12, "pago_centavos": 10_000},
            {"monto_original_centavos": 100_000, "num_pagos": "12", "pago_centavos": 10_000},
            {"monto_original_centavos": 100_000, "num_pagos": 12, "pago_centavos": 1.5},
            {
                "monto_original_centavos": 100_000,
                "num_pagos": 12,
                "pago_centavos": 10_000,
                "tasa_anual_bps": 12.5,
            },
        ],
    )
    def test_rechaza_tipos_incorrectos(self, argumentos):
        with pytest.raises(TypeError):
            validar_parametros(**argumentos)


class TestTasaPorPeriodo:
    def test_mensual_divide_entre_doce(self):
        assert tasa_por_periodo(1_200, "mensual") == Decimal("0.01")

    def test_quincenal_divide_entre_veinticuatro(self):
        assert tasa_por_periodo(2_400, "quincenal") == Decimal("0.01")

    def test_periodicidad_desconocida(self):
        with pytest.raises(ValueError, match="quincenal o mensual"):
            tasa_por_periodo(1_200, "semanal")


class TestPagoSugerido:
    def test_sin_intereses_reparte_en_partes_iguales(self):
        assert pago_sugerido(1_200_000, 12, 0, "mensual") == 100_000

    def test_anualidad_mensual(self):
        # $100,000.00 a 12 meses con 12 % anual: mensualidad ≈ $8,884.88.
        assert pago_sugerido(10_000_000, 12, 1_200, "mensual") == 888_488

    def test_credito_automotriz_tipico(self):
        # $280,000.00 a 48 meses con 13.5 % anual: mensualidad ≈ $7,581.37.
        assert pago_sugerido(28_000_000, 48, 1_350, "mensual") == 758_137

    def test_el_pago_sugerido_amortiza_el_credito_por_completo(self):
        sugerido = pago_sugerido(28_000_000, 48, 1_350, "mensual")
        calendario = generar_calendario(
            monto_original_centavos=28_000_000,
            num_pagos=48,
            pago_centavos=sugerido,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 10),
            dia_pago_1=10,
            tasa_anual_bps=1_350,
        )
        # El último pago no se dispara ni queda en casi nada: la anualidad cuadra.
        assert abs(calendario[-1].monto_centavos - sugerido) < 100
        assert calendario[-1].saldo_despues_centavos == 0


class TestFechasDePago:
    def test_mensual_recorta_a_fin_de_mes(self):
        fechas = fechas_de_pago("mensual", date(2026, 1, 31), 4, dia_pago_1=31)
        assert fechas == [
            date(2026, 1, 31),
            date(2026, 2, 28),
            date(2026, 3, 31),
            date(2026, 4, 30),
        ]

    def test_mensual_sin_deriva_al_cruzar_el_anio(self):
        fechas = fechas_de_pago("mensual", date(2026, 11, 15), 4, dia_pago_1=15)
        assert fechas == [
            date(2026, 11, 15),
            date(2026, 12, 15),
            date(2027, 1, 15),
            date(2027, 2, 15),
        ]

    def test_quincenal_usa_los_dos_dias_del_mes(self):
        fechas = fechas_de_pago(
            "quincenal", date(2026, 1, 15), 5, dia_pago_1=15, dia_pago_2=31
        )
        assert fechas == [
            date(2026, 1, 15),
            date(2026, 1, 31),
            date(2026, 2, 15),
            date(2026, 2, 28),
            date(2026, 3, 15),
        ]

    def test_quincenal_en_febrero_bisiesto(self):
        fechas = fechas_de_pago(
            "quincenal", date(2028, 2, 15), 2, dia_pago_1=15, dia_pago_2=31
        )
        assert fechas == [date(2028, 2, 15), date(2028, 2, 29)]

    def test_quincenal_arranca_en_la_segunda_quincena(self):
        fechas = fechas_de_pago(
            "quincenal", date(2026, 1, 31), 3, dia_pago_1=15, dia_pago_2=31
        )
        assert fechas == [date(2026, 1, 31), date(2026, 2, 15), date(2026, 2, 28)]

    def test_dos_dias_que_se_recortan_al_mismo_no_duplican_el_cobro(self):
        # Con días 30 y 31, febrero tiene un solo cobro: el 28.
        fechas = fechas_de_pago(
            "quincenal", date(2026, 2, 1), 3, dia_pago_1=30, dia_pago_2=31
        )
        assert fechas == [date(2026, 2, 28), date(2026, 3, 30), date(2026, 3, 31)]

    def test_quincenal_exige_el_segundo_dia(self):
        with pytest.raises(ValueError, match="dos días de pago"):
            fechas_de_pago("quincenal", date(2026, 1, 15), 2, dia_pago_1=15)

    def test_dia_de_pago_invalido(self):
        with pytest.raises(ValueError, match="día de pago"):
            fechas_de_pago("mensual", date(2026, 1, 15), 2, dia_pago_1=32)


class TestCalendarioSinTasa:
    def test_todos_los_pagos_valen_lo_mismo(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=110_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 5),
            dia_pago_1=5,
        )
        assert len(calendario) == 12
        assert {p.monto_centavos for p in calendario} == {110_000}
        assert all(p.capital_centavos is None for p in calendario)
        assert all(p.interes_centavos is None for p in calendario)

    def test_el_interes_total_es_lo_que_pagas_de_mas(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=110_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 5),
            dia_pago_1=5,
        )
        assert total_a_pagar(calendario) == 1_320_000
        assert interes_total(calendario, 1_200_000) == 120_000

    def test_sin_tasa_no_se_puede_saber_el_capital_pendiente(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=110_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 5),
            dia_pago_1=5,
        )
        assert capital_pendiente(calendario) is None


class TestCalendarioConTasa:
    """Crédito automotriz ficticio: $280,000.00 a 48 meses, 13.5 % anual."""

    CALENDARIO = generar_calendario(
        monto_original_centavos=28_000_000,
        num_pagos=48,
        pago_centavos=761_868,
        periodicidad="mensual",
        fecha_primer_pago=date(2026, 9, 10),
        dia_pago_1=10,
        tasa_anual_bps=1_350,
    )

    def test_los_capitales_suman_exactamente_el_monto_prestado(self):
        assert sum(p.capital_centavos for p in self.CALENDARIO) == 28_000_000

    def test_el_saldo_cierra_en_cero(self):
        assert self.CALENDARIO[-1].saldo_despues_centavos == 0

    def test_el_saldo_nunca_sube(self):
        saldos = [p.saldo_despues_centavos for p in self.CALENDARIO]
        assert saldos == sorted(saldos, reverse=True)

    def test_el_primer_pago_es_el_que_mas_interes_paga(self):
        intereses = [p.interes_centavos for p in self.CALENDARIO]
        assert intereses[0] == max(intereses)
        assert intereses[0] == 315_000  # 280,000.00 × 13.5 % / 12
        assert self.CALENDARIO[0].capital_centavos == 446_868

    def test_el_interes_disminuye_conforme_avanza_el_credito(self):
        intereses = [p.interes_centavos for p in self.CALENDARIO]
        assert intereses == sorted(intereses, reverse=True)

    def test_cada_pago_es_la_suma_de_capital_e_interes(self):
        for pago in self.CALENDARIO:
            assert pago.monto_centavos == pago.capital_centavos + pago.interes_centavos

    def test_el_interes_total_cuadra_con_lo_pagado_de_mas(self):
        assert interes_total(self.CALENDARIO, 28_000_000) == sum(
            p.interes_centavos for p in self.CALENDARIO
        )

    def test_una_tasa_de_cero_no_genera_intereses(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=100_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 5),
            dia_pago_1=5,
            tasa_anual_bps=0,
        )
        assert all(p.interes_centavos == 0 for p in calendario)
        assert sum(p.capital_centavos for p in calendario) == 1_200_000

    def test_rechaza_un_pago_que_no_cubre_ni_los_intereses(self):
        with pytest.raises(ValueError, match="no alcanza a cubrir los intereses"):
            generar_calendario(
                monto_original_centavos=10_000_000,
                num_pagos=24,
                pago_centavos=1_000,
                periodicidad="mensual",
                fecha_primer_pago=date(2026, 9, 5),
                dia_pago_1=5,
                tasa_anual_bps=1_200,
            )

    def test_rechaza_un_pago_tan_alto_que_liquida_antes_del_plazo(self):
        # $10,000.00 a 48 meses no se paga con abonos de $7,581.37: el saldo se
        # agotaría al tercer pago y el calendario dejaría de tener sentido.
        with pytest.raises(ValueError, match="antes de completar el plazo"):
            generar_calendario(
                monto_original_centavos=1_000_000,
                num_pagos=48,
                pago_centavos=758_137,
                periodicidad="mensual",
                fecha_primer_pago=date(2026, 9, 10),
                dia_pago_1=10,
                tasa_anual_bps=1_350,
            )

    def test_el_ultimo_pago_absorbe_el_ajuste_de_redondeo(self):
        # Con un pago ligeramente menor al sugerido, el último cierra la diferencia.
        calendario = generar_calendario(
            monto_original_centavos=10_000_000,
            num_pagos=12,
            pago_centavos=888_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 9, 5),
            dia_pago_1=5,
            tasa_anual_bps=1_200,
        )
        assert sum(p.capital_centavos for p in calendario) == 10_000_000
        assert calendario[-1].saldo_despues_centavos == 0
        assert calendario[-1].monto_centavos != 888_000


class TestCreditoEnCurso:
    """Alta de un crédito de nómina que ya viene pagándose (migración desde Excel)."""

    CALENDARIO = generar_calendario(
        monto_original_centavos=5_000_000,
        num_pagos=24,
        pago_centavos=250_000,
        periodicidad="quincenal",
        fecha_primer_pago=date(2026, 1, 15),
        dia_pago_1=15,
        dia_pago_2=31,
        pagos_realizados=9,
    )

    def test_marca_como_pagados_los_primeros(self):
        assert pagos_realizados(self.CALENDARIO) == 9
        assert all(p.pagado for p in self.CALENDARIO[:9])
        assert not any(p.pagado for p in self.CALENDARIO[9:])

    def test_el_saldo_refleja_solo_lo_que_falta(self):
        assert saldo_pendiente(self.CALENDARIO) == 15 * 250_000
        assert total_pagado(self.CALENDARIO) == 9 * 250_000

    def test_el_proximo_pago_es_el_decimo(self):
        siguiente = proximo_pago(self.CALENDARIO)
        assert siguiente is not None
        assert siguiente.numero == 10
        assert siguiente.fecha_programada == date(2026, 5, 31)

    def test_la_fecha_de_liquidacion_es_la_del_ultimo_pago(self):
        assert fecha_liquidacion(self.CALENDARIO) == date(2026, 12, 31)

    def test_un_credito_liquidado_no_tiene_proximo_pago(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=100_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 1, 5),
            dia_pago_1=5,
        )
        liquidado = [
            type(p)(**{**p.__dict__, "pagado": True}) for p in calendario
        ]
        assert proximo_pago(liquidado) is None
        assert saldo_pendiente(liquidado) == 0
        assert capital_pendiente(liquidado) == 0


class TestPagosVencidos:
    CALENDARIO = generar_calendario(
        monto_original_centavos=1_200_000,
        num_pagos=12,
        pago_centavos=100_000,
        periodicidad="mensual",
        fecha_primer_pago=date(2026, 1, 5),
        dia_pago_1=5,
    )

    def test_lista_los_pendientes_ya_vencidos_del_mas_antiguo_al_reciente(self):
        vencidos = pagos_vencidos(self.CALENDARIO, hoy=date(2026, 3, 20))
        assert [p.numero for p in vencidos] == [1, 2, 3]

    def test_el_pago_de_hoy_no_cuenta_como_vencido(self):
        assert pagos_vencidos(self.CALENDARIO, hoy=date(2026, 1, 5)) == []

    def test_el_pago_de_ayer_si_cuenta_como_vencido(self):
        vencidos = pagos_vencidos(self.CALENDARIO, hoy=date(2026, 1, 6))
        assert [p.numero for p in vencidos] == [1]

    def test_el_pago_del_ultimo_dia_del_mes_vence_al_dia_siguiente(self):
        calendario = generar_calendario(
            monto_original_centavos=300_000,
            num_pagos=3,
            pago_centavos=100_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 11, 30),
            dia_pago_1=30,
        )
        assert pagos_vencidos(calendario, hoy=date(2026, 11, 30)) == []
        vencidos = pagos_vencidos(calendario, hoy=date(2026, 12, 1))
        assert [p.fecha_programada for p in vencidos] == [date(2026, 11, 30)]

    def test_sin_vencidos_antes_del_primer_pago(self):
        assert pagos_vencidos(self.CALENDARIO, hoy=date(2025, 12, 31)) == []


class TestProyeccionMensual:
    def test_un_credito_quincenal_aporta_dos_pagos_al_mismo_mes(self):
        calendario = generar_calendario(
            monto_original_centavos=5_000_000,
            num_pagos=24,
            pago_centavos=250_000,
            periodicidad="quincenal",
            fecha_primer_pago=date(2026, 1, 15),
            dia_pago_1=15,
            dia_pago_2=31,
        )
        proyeccion = proyeccion_mensual(calendario)
        assert proyeccion[(2026, 1)] == 500_000
        assert proyeccion[(2026, 2)] == 500_000

    def test_los_pagos_hechos_no_cuentan_como_compromiso(self):
        calendario = generar_calendario(
            monto_original_centavos=1_200_000,
            num_pagos=12,
            pago_centavos=100_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 1, 5),
            dia_pago_1=5,
            pagos_realizados=3,
        )
        proyeccion = proyeccion_mensual(calendario)
        assert (2026, 1) not in proyeccion
        assert (2026, 2) not in proyeccion
        assert (2026, 3) not in proyeccion
        assert proyeccion[(2026, 4)] == 100_000


class TestAbonosACapital:
    """Préstamo personal ficticio de Banco Ficticio: $120,000.00 a 12 meses, 12 % anual."""

    MONTO = 12_000_000
    TASA = 1_200

    @classmethod
    def calendario(cls, pagados=3, num_pagos=12, periodicidad="mensual"):
        pago = pago_sugerido(cls.MONTO, num_pagos, cls.TASA, periodicidad)
        return generar_calendario(
            monto_original_centavos=cls.MONTO,
            num_pagos=num_pagos,
            pago_centavos=pago,
            periodicidad=periodicidad,
            fecha_primer_pago=date(2026, 1, 15),
            dia_pago_1=15,
            dia_pago_2=31 if periodicidad == "quincenal" else None,
            tasa_anual_bps=cls.TASA,
            pagos_realizados=pagados,
        )

    def recalcular(self, calendario, abono, modo, fecha=date(2026, 4, 1), periodicidad="mensual"):
        return recalcular_tras_abono(
            calendario, abono, modo, fecha, self.TASA, periodicidad
        )

    def assert_invariantes(self, original, nuevo, abono):
        assert sum(p.capital_centavos for p in nuevo) + abono == self.MONTO
        assert nuevo[-1].saldo_despues_centavos == 0
        for pago in nuevo:
            assert pago.monto_centavos == pago.capital_centavos + pago.interes_centavos
        assert [p for p in nuevo if p.pagado] == [p for p in original if p.pagado]
        assert [p.numero for p in nuevo] == list(range(1, len(nuevo) + 1))

    def test_los_modos_son_los_dos_esperados(self):
        assert MODOS_ABONO == ("reducir_plazo", "reducir_mensualidad")

    def test_reducir_plazo_deja_menos_pagos_con_el_mismo_pago(self):
        original = self.calendario()
        pago = original[3].monto_centavos
        nuevo = self.recalcular(original, 3_000_000, "reducir_plazo")

        self.assert_invariantes(original, nuevo, 3_000_000)
        assert len(nuevo) < 12
        no_pagados = [p for p in nuevo if not p.pagado]
        assert all(p.monto_centavos == pago for p in no_pagados[:-1])
        assert 0 < no_pagados[-1].monto_centavos <= pago

    def test_reducir_plazo_usa_las_primeras_fechas_no_pagadas(self):
        original = self.calendario()
        nuevo = self.recalcular(original, 3_000_000, "reducir_plazo")
        assert [p.fecha_programada for p in nuevo] == [
            p.fecha_programada for p in original[: len(nuevo)]
        ]

    def test_reducir_mensualidad_conserva_nueve_restantes_con_un_pago_menor(self):
        original = self.calendario()
        pago = original[3].monto_centavos
        nuevo = self.recalcular(original, 3_000_000, "reducir_mensualidad")

        self.assert_invariantes(original, nuevo, 3_000_000)
        no_pagados = [p for p in nuevo if not p.pagado]
        assert len(no_pagados) == 9
        assert no_pagados[0].monto_centavos < pago
        assert [p.fecha_programada for p in nuevo] == [
            p.fecha_programada for p in original
        ]

    def test_reducir_mensualidad_usa_el_pago_sugerido_sobre_el_capital_reducido(self):
        original = self.calendario()
        capital = capital_pendiente(original) - 3_000_000
        nuevo = self.recalcular(original, 3_000_000, "reducir_mensualidad")
        esperado = pago_sugerido(capital, 9, self.TASA, "mensual")
        assert all(p.monto_centavos == esperado for p in nuevo[3:-1])

    def test_el_interes_del_primer_periodo_es_sobre_el_saldo_reducido(self):
        original = self.calendario()
        assert original[2].saldo_despues_centavos - 3_000_000 == 6_132_965
        nuevo = self.recalcular(original, 3_000_000, "reducir_plazo")
        assert nuevo[3].interes_centavos == 61_330  # 1 % de 61,329.65, redondeado

    def test_sin_pagos_previos_parte_del_monto_original(self):
        original = self.calendario(pagados=0)
        nuevo = self.recalcular(
            original, 1_000_000, "reducir_mensualidad", fecha=date(2026, 1, 2)
        )
        self.assert_invariantes(original, nuevo, 1_000_000)
        assert nuevo[0].interes_centavos == 110_000  # 1 % de $110,000.00

    def test_dos_abonos_seguidos_acumulan_la_invariante(self):
        original = self.calendario()
        primero = self.recalcular(original, 2_000_000, "reducir_mensualidad")
        segundo = self.recalcular(primero, 1_000_000, "reducir_plazo")
        self.assert_invariantes(original, segundo, 3_000_000)

    def test_un_abono_que_deja_un_solo_pago_restante(self):
        original = self.calendario(pagados=10)
        abono = capital_pendiente(original) - 100_000
        nuevo = self.recalcular(original, abono, "reducir_plazo", fecha=date(2026, 11, 1))

        self.assert_invariantes(original, nuevo, abono)
        no_pagados = [p for p in nuevo if not p.pagado]
        assert len(no_pagados) == 1
        assert no_pagados[0].capital_centavos == 100_000
        assert no_pagados[0].interes_centavos == 1_000
        assert no_pagados[0].fecha_programada == date(2026, 11, 15)

    def test_con_un_solo_pago_restante_reducir_mensualidad_funciona(self):
        original = self.calendario(pagados=11)
        nuevo = self.recalcular(
            original, 500_000, "reducir_mensualidad", fecha=date(2026, 12, 1)
        )
        self.assert_invariantes(original, nuevo, 500_000)
        assert len(nuevo) == 12

    def test_rechaza_dejar_menos_de_dos_pagos_en_total(self):
        original = self.calendario(pagados=0, num_pagos=2)
        with pytest.raises(ValueError, match="al menos 2 pagos"):
            self.recalcular(original, 10_000_000, "reducir_plazo", fecha=date(2026, 1, 2))

    def test_rechaza_el_abono_en_la_fecha_de_un_pago_no_pagado(self):
        original = self.calendario()
        with pytest.raises(ValueError) as error:
            self.recalcular(original, 1_000_000, "reducir_plazo", fecha=date(2026, 4, 15))
        assert str(error.value) == "Registra primero los pagos con fecha hasta el 15/04/2026."

    def test_la_fecha_del_mensaje_es_la_del_ultimo_pago_atrasado(self):
        original = self.calendario()
        with pytest.raises(ValueError, match=r"hasta el 15/05/2026\.$"):
            self.recalcular(original, 1_000_000, "reducir_plazo", fecha=date(2026, 6, 1))

    @pytest.mark.parametrize("extra", [0, 1])
    def test_rechaza_un_abono_igual_o_mayor_al_capital(self, extra):
        original = self.calendario()
        abono = capital_pendiente(original) + extra
        with pytest.raises(ValueError) as error:
            self.recalcular(original, abono, "reducir_plazo")
        assert str(error.value) == (
            "El abono debe ser menor que el capital pendiente; para pagar todo usa "
            "Liquidar anticipadamente."
        )

    @pytest.mark.parametrize("abono", [0, -100])
    def test_rechaza_un_abono_que_no_es_positivo(self, abono):
        with pytest.raises(ValueError, match="mayor a cero"):
            self.recalcular(self.calendario(), abono, "reducir_plazo")

    def test_rechaza_un_credito_sin_tasa(self):
        sin_tasa = generar_calendario(
            monto_original_centavos=self.MONTO,
            num_pagos=12,
            pago_centavos=1_100_000,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 1, 15),
            dia_pago_1=15,
            pagos_realizados=3,
        )
        with pytest.raises(ValueError, match="Sin tasa"):
            recalcular_tras_abono(
                sin_tasa, 1_000_000, "reducir_plazo", date(2026, 4, 1), None, "mensual"
            )

    def test_rechaza_un_modo_desconocido(self):
        with pytest.raises(ValueError, match="modo"):
            self.recalcular(self.calendario(), 1_000_000, "reducir_todo")

    MENSAJE_SALDO_CHICO = (
        "El abono deja un saldo demasiado chico para repartirlo en los pagos "
        "restantes; abona un poco menos o usa Liquidar anticipadamente."
    )

    def test_rechaza_un_saldo_tan_chico_que_la_mensualidad_redondea_a_cero(self):
        # 5 centavos entre 12 pagos: el pago sugerido redondea a 0.
        original = self.calendario(pagados=0)
        with pytest.raises(ValueError) as error:
            self.recalcular(
                original, self.MONTO - 5, "reducir_mensualidad", fecha=date(2026, 1, 2)
            )
        assert str(error.value) == self.MENSAJE_SALDO_CHICO

    def test_rechaza_un_saldo_que_se_liquida_antes_del_ultimo_pago(self):
        # 20 centavos entre 12 pagos: el pago redondea a 2 y el saldo llega a cero
        # en el décimo, antes de usar los doce.
        original = self.calendario(pagados=0)
        with pytest.raises(ValueError) as error:
            self.recalcular(
                original, self.MONTO - 20, "reducir_mensualidad", fecha=date(2026, 1, 2)
            )
        assert str(error.value) == self.MENSAJE_SALDO_CHICO

    def test_acepta_el_abono_en_la_fecha_de_un_pago_ya_pagado(self):
        original = self.calendario(pagados=3)
        assert original[2].fecha_programada == date(2026, 3, 15)
        nuevo = self.recalcular(original, 1_000_000, "reducir_plazo", fecha=date(2026, 3, 15))
        self.assert_invariantes(original, nuevo, 1_000_000)

    @pytest.mark.parametrize("modo", ["reducir_plazo", "reducir_mensualidad"])
    def test_con_tasa_cero_no_hay_interes_ni_ahorro(self, modo):
        pago = pago_sugerido(self.MONTO, 12, 0, "mensual")
        original = generar_calendario(
            monto_original_centavos=self.MONTO,
            num_pagos=12,
            pago_centavos=pago,
            periodicidad="mensual",
            fecha_primer_pago=date(2026, 1, 15),
            dia_pago_1=15,
            tasa_anual_bps=0,
            pagos_realizados=3,
        )
        resultado = simular_abono(original, 3_000_000, modo, date(2026, 4, 1), 0, "mensual")
        self.assert_invariantes(original, resultado.calendario, 3_000_000)
        assert resultado.interes_ahorrado_centavos == 0
        assert all(p.interes_centavos == 0 for p in resultado.calendario)
        if modo == "reducir_plazo":
            assert len(resultado.calendario) < 12
            assert resultado.pago_centavos == pago
        else:
            assert len(resultado.calendario) == 12
            assert resultado.pago_centavos < pago

    @pytest.mark.parametrize("modo", ["reducir_plazo", "reducir_mensualidad"])
    def test_el_interes_ahorrado_es_positivo_y_cuadra(self, modo):
        original = self.calendario()
        resultado = simular_abono(
            original, 3_000_000, modo, date(2026, 4, 1), self.TASA, "mensual"
        )
        antes = sum(p.interes_centavos for p in original if not p.pagado)
        despues = sum(p.interes_centavos for p in resultado.calendario if not p.pagado)
        assert resultado.interes_ahorrado_centavos == antes - despues
        assert resultado.interes_ahorrado_centavos > 0
        assert resultado.num_pagos == len(resultado.calendario)
        assert resultado.fecha_liquidacion == resultado.calendario[-1].fecha_programada
        assert resultado.pago_centavos == resultado.calendario[3].monto_centavos

    def test_reducir_plazo_ahorra_mas_interes_que_reducir_mensualidad(self):
        original = self.calendario()
        plazo, mensualidad = (
            simular_abono(original, 3_000_000, modo, date(2026, 4, 1), self.TASA, "mensual")
            for modo in ("reducir_plazo", "reducir_mensualidad")
        )
        assert plazo.interes_ahorrado_centavos > mensualidad.interes_ahorrado_centavos
        assert plazo.fecha_liquidacion < mensualidad.fecha_liquidacion
        assert plazo.pago_centavos > mensualidad.pago_centavos

    @pytest.mark.parametrize("modo", ["reducir_plazo", "reducir_mensualidad"])
    def test_quincenal(self, modo):
        original = self.calendario(pagados=5, num_pagos=24, periodicidad="quincenal")
        assert original[4].fecha_programada == date(2026, 3, 15)
        assert original[5].fecha_programada == date(2026, 3, 31)
        nuevo = self.recalcular(
            original, 2_000_000, modo, fecha=date(2026, 3, 20), periodicidad="quincenal"
        )
        self.assert_invariantes(original, nuevo, 2_000_000)
        capital = original[4].saldo_despues_centavos - 2_000_000
        # 12 % anual entre 24 quincenas: 0.5 % por periodo.
        assert nuevo[5].interes_centavos == int(
            (Decimal(capital) * Decimal("0.005")).quantize(Decimal(1), rounding="ROUND_HALF_UP")
        )
        if modo == "reducir_plazo":
            assert len(nuevo) < 24
        else:
            assert len(nuevo) == 24
            assert nuevo[5].monto_centavos < original[5].monto_centavos


class TestRestaurarPendientes:
    """Deshacer un abono: los pendientes de antes, a partir del estado que se guardó."""

    MONTO = 12_000_000
    TASA = 1_200

    def calendario(self, pagados=3, num_pagos=12, periodicidad="mensual", pago=None):
        return generar_calendario(
            monto_original_centavos=self.MONTO,
            num_pagos=num_pagos,
            pago_centavos=pago or pago_sugerido(self.MONTO, num_pagos, self.TASA, periodicidad),
            periodicidad=periodicidad,
            fecha_primer_pago=date(2026, 1, 31),
            dia_pago_1=31,
            dia_pago_2=15 if periodicidad == "quincenal" else None,
            tasa_anual_bps=self.TASA,
            pagos_realizados=pagados,
        )

    def restaurar(self, calendario, pago, periodicidad="mensual"):
        pendientes = [p for p in calendario if not p.pagado]
        return restaurar_pendientes(
            capital_centavos=capital_pendiente(calendario),
            pago_centavos=pago,
            fechas=[p.fecha_programada for p in pendientes],
            primer_numero=pendientes[0].numero,
            tasa_anual_bps=self.TASA,
            periodicidad=periodicidad,
        )

    @pytest.mark.parametrize("periodicidad", ["mensual", "quincenal"])
    @pytest.mark.parametrize("modo", ["reducir_plazo", "reducir_mensualidad"])
    def test_deshace_un_abono_exacto(self, modo, periodicidad):
        num_pagos = 24 if periodicidad == "quincenal" else 12
        pago = pago_sugerido(self.MONTO, num_pagos, self.TASA, periodicidad)
        pagados = 5 if periodicidad == "quincenal" else 3
        original = self.calendario(
            pagados=pagados, num_pagos=num_pagos, periodicidad=periodicidad
        )
        assert self.restaurar(original, pago, periodicidad) == [
            p for p in original if not p.pagado
        ]
        # Tras un abono, el estado de antes del segundo también se recupera exacto.
        abonado = recalcular_tras_abono(
            original, 2_000_000, modo, date(2026, 4, 1), self.TASA, periodicidad
        )
        pendientes = [p for p in abonado if not p.pagado]
        assert self.restaurar(abonado, pendientes[0].monto_centavos, periodicidad) == (
            pendientes
        )

    def test_con_un_solo_pendiente_lo_liquida_entero(self):
        original = self.calendario(pagados=11)
        assert self.restaurar(original, 1) == [original[-1]]

    def test_conserva_un_pago_tecleado_distinto_del_sugerido(self):
        # El banco suele cobrar unos centavos más que la anualidad exacta.
        original = self.calendario(pago=1_066_200)
        assert self.restaurar(original, 1_066_200) == [p for p in original if not p.pagado]

    def test_cruza_febrero_bisiesto_y_el_fin_de_anio(self):
        original = generar_calendario(
            monto_original_centavos=self.MONTO,
            num_pagos=6,
            pago_centavos=pago_sugerido(self.MONTO, 6, self.TASA, "mensual"),
            periodicidad="mensual",
            fecha_primer_pago=date(2027, 11, 30),
            dia_pago_1=30,
            tasa_anual_bps=self.TASA,
            pagos_realizados=1,
        )
        assert original[3].fecha_programada == date(2028, 2, 29)
        assert self.restaurar(original, original[0].monto_centavos) == original[1:]

    def test_sin_tasa_no_hay_que_restaurar(self):
        with pytest.raises(ValueError, match="Sin tasa"):
            restaurar_pendientes(
                capital_centavos=100_000,
                pago_centavos=50_000,
                fechas=[date(2026, 1, 31), date(2026, 2, 28)],
                primer_numero=1,
                tasa_anual_bps=None,
                periodicidad="mensual",
            )

    def test_rechaza_un_estado_sin_fechas_o_sin_capital(self):
        with pytest.raises(ValueError):
            restaurar_pendientes(
                capital_centavos=100_000,
                pago_centavos=50_000,
                fechas=[],
                primer_numero=1,
                tasa_anual_bps=self.TASA,
                periodicidad="mensual",
            )
        with pytest.raises(ValueError):
            restaurar_pendientes(
                capital_centavos=0,
                pago_centavos=50_000,
                fechas=[date(2026, 1, 31)],
                primer_numero=1,
                tasa_anual_bps=self.TASA,
                periodicidad="mensual",
            )

    @pytest.mark.parametrize(
        "campo, valor",
        [
            ("capital_centavos", 100_000.0),
            ("capital_centavos", True),
            ("pago_centavos", 50_000.5),
            ("primer_numero", 1.0),
            ("primer_numero", True),
        ],
    )
    def test_rechaza_valores_que_no_son_enteros(self, campo, valor):
        argumentos = {
            "capital_centavos": 100_000,
            "pago_centavos": 50_000,
            "fechas": [date(2026, 1, 31), date(2026, 2, 28)],
            "primer_numero": 1,
            "tasa_anual_bps": self.TASA,
            "periodicidad": "mensual",
        }
        argumentos[campo] = valor
        with pytest.raises(TypeError):
            restaurar_pendientes(**argumentos)

    @pytest.mark.parametrize("primer_numero", [0, -1])
    def test_rechaza_un_primer_numero_menor_a_uno(self, primer_numero):
        with pytest.raises(ValueError, match="número del primer pago"):
            restaurar_pendientes(
                capital_centavos=100_000,
                pago_centavos=50_000,
                fechas=[date(2026, 1, 31), date(2026, 2, 28)],
                primer_numero=primer_numero,
                tasa_anual_bps=self.TASA,
                periodicidad="mensual",
            )
