"""Pruebas de la API de tarjetas y compras a Meses Sin Intereses.

Recorre el flujo completo de migración desde una hoja de cálculo: alta de tarjeta,
compra a MSI ya en curso, revisión del corte y pago del periodo.
Todos los datos son ficticios.
"""

from __future__ import annotations

import pytest


@pytest.fixture
def compra_en_curso(cliente, tarjeta_ejemplo) -> dict:
    """Compra ficticia de $12,000.00 a 12 meses con 5 mensualidades ya pagadas."""
    respuesta = cliente.post(
        "/api/msi",
        json={
            "tarjeta_id": tarjeta_ejemplo["id"],
            "descripcion": "Electrodoméstico Ejemplo",
            "monto_total_centavos": 1_200_000,
            "num_meses": 12,
            "fecha_compra": "2026-01-15",
            "meses_pagados": 5,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


class TestAltaDeTarjeta:
    def test_alta_y_listado(self, cliente, tarjeta_ejemplo):
        tarjetas = cliente.get("/api/tarjetas").json()
        assert len(tarjetas) == 1
        assert tarjetas[0]["alias"] == "Tarjeta Ejemplo"
        assert tarjetas[0]["dia_corte"] == 31

    def test_alias_repetido_es_rechazado(self, cliente, tarjeta_ejemplo):
        respuesta = cliente.post(
            "/api/tarjetas",
            json={
                "alias": "Tarjeta Ejemplo",
                "banco": "Otro Banco Ficticio",
                "dia_corte": 5,
                "dia_limite_pago": 25,
                "limite_credito_centavos": 1_000_000,
            },
        )
        assert respuesta.status_code == 400

    def test_dia_de_corte_fuera_de_rango_es_rechazado(self, cliente):
        respuesta = cliente.post(
            "/api/tarjetas",
            json={
                "alias": "Inválida",
                "banco": "Banco Ficticio",
                "dia_corte": 32,
                "dia_limite_pago": 20,
                "limite_credito_centavos": 1_000_000,
            },
        )
        assert respuesta.status_code == 422


class TestCompraEnCurso:
    def test_el_calendario_se_genera_completo(self, compra_en_curso):
        assert len(compra_en_curso["mensualidades"]) == 12
        assert compra_en_curso["mensualidad_centavos"] == 100_000

    def test_las_mensualidades_ya_pagadas_se_respetan(self, compra_en_curso):
        assert compra_en_curso["mensualidades_pagadas"] == 5
        assert compra_en_curso["saldo_pendiente_centavos"] == 700_000
        assert compra_en_curso["total_pagado_centavos"] == 500_000

    def test_las_fechas_de_corte_respetan_los_meses_cortos(self, compra_en_curso):
        fechas = [m["fecha_corte"] for m in compra_en_curso["mensualidades"]]
        assert fechas[0] == "2026-01-31"
        assert fechas[1] == "2026-02-28"
        assert fechas[3] == "2026-04-30"
        assert fechas[-1] == "2026-12-31"

    def test_fecha_estimada_de_liquidacion(self, compra_en_curso):
        assert compra_en_curso["fecha_liquidacion"] == "2026-12-31"

    def test_plazo_fuera_de_rango_es_rechazado(self, cliente, tarjeta_ejemplo):
        respuesta = cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 100_000,
                "num_meses": 1,
                "fecha_compra": "2026-01-15",
            },
        )
        assert respuesta.status_code == 422

    def test_meses_pagados_iguales_al_plazo_son_rechazados(self, cliente, tarjeta_ejemplo):
        respuesta = cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 120_000,
                "num_meses": 12,
                "fecha_compra": "2026-01-15",
                "meses_pagados": 12,
            },
        )
        assert respuesta.status_code == 400
        assert "liquidada" in respuesta.json()["detail"]

    def test_tarjeta_inexistente_es_rechazada(self, cliente):
        respuesta = cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": 999,
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 120_000,
                "num_meses": 12,
                "fecha_compra": "2026-01-15",
            },
        )
        assert respuesta.status_code == 404


class TestResumenDeTarjeta:
    def test_pago_para_no_generar_intereses_suma_gastos_y_mensualidades(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        # Gasto dentro del periodo que cierra el 30 de junio de 2026.
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-06-10",
                "descripcion": "Tienda Ejemplo",
                "monto_centavos": 200_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-06-15"}
        ).json()

        assert resumen["fecha_corte_actual"] == "2026-06-30"
        assert resumen["inicio_periodo"] == "2026-06-01"
        assert resumen["gastos_periodo_centavos"] == 200_000
        assert resumen["mensualidades_periodo_centavos"] == 100_000
        assert resumen["pago_para_no_generar_intereses_centavos"] == 300_000

    def test_la_fecha_limite_de_pago_es_posterior_al_corte(
        self, cliente, tarjeta_ejemplo
    ):
        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-06-15"}
        ).json()
        # Corte el 30 de junio, día límite 20: se paga el 20 de julio.
        assert resumen["fecha_limite_pago"] == "2026-07-20"
        assert resumen["dias_para_corte"] == 15

    def test_utilizacion_y_nivel_de_alerta(self, cliente, tarjeta_ejemplo, compra_en_curso):
        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-06-15"}
        ).json()
        # Saldo MSI pendiente de $7,000.00 sobre un límite de $50,000.00 = 14%.
        assert resumen["saldo_msi_pendiente_centavos"] == 700_000
        assert resumen["porcentaje_utilizacion"] == 14.0
        assert resumen["nivel_alerta"] == "normal"
        assert resumen["credito_disponible_centavos"] == 4_300_000

    def test_un_gasto_del_periodo_anterior_no_cuenta_en_este(
        self, cliente, tarjeta_ejemplo
    ):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-05-20",
                "descripcion": "Compra del mes pasado",
                "monto_centavos": 500_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-06-15"}
        ).json()
        assert resumen["gastos_periodo_centavos"] == 0

    def test_detalle_del_periodo_desglosa_los_movimientos(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-06-10",
                "descripcion": "Tienda Ejemplo",
                "monto_centavos": 200_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        detalle = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-06-30"
        ).json()

        assert len(detalle["gastos"]) == 1
        assert len(detalle["mensualidades"]) == 1
        assert "mensualidad 6 de 12" in detalle["mensualidades"][0]["descripcion"]
        assert detalle["total_cargado_centavos"] == 300_000


class TestPagosYMensualidades:
    def test_el_pago_del_corte_marca_solo_las_mensualidades_de_ese_corte(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 100_000,
                "nota": "Pago del corte de junio",
                "marcar_mensualidades_del_corte": True,
            },
        )
        assert respuesta.status_code == 201
        assert respuesta.json()["mensualidades_cubiertas"] == 1

        compra = cliente.get(f"/api/msi/{compra_en_curso['id']}").json()
        assert compra["mensualidades_pagadas"] == 6
        assert compra["saldo_pendiente_centavos"] == 600_000

        sexta = next(m for m in compra["mensualidades"] if m["numero"] == 6)
        septima = next(m for m in compra["mensualidades"] if m["numero"] == 7)
        assert sexta["pagada"] is True
        assert sexta["fecha_pago"] == "2026-07-05"
        assert septima["pagada"] is False

    def test_eliminar_el_pago_revierte_las_mensualidades(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        pago = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
            },
        ).json()

        assert cliente.delete(f"/api/tarjetas/pagos/{pago['id']}").status_code == 204

        compra = cliente.get(f"/api/msi/{compra_en_curso['id']}").json()
        assert compra["mensualidades_pagadas"] == 5
        assert compra["saldo_pendiente_centavos"] == 700_000

    def test_marcar_y_desmarcar_una_mensualidad_individual(self, cliente, compra_en_curso):
        sexta = next(m for m in compra_en_curso["mensualidades"] if m["numero"] == 6)

        pagada = cliente.post(
            f"/api/msi/mensualidades/{sexta['id']}/pagar", params={"fecha": "2026-06-30"}
        ).json()
        assert pagada["mensualidades_pagadas"] == 6

        revertida = cliente.post(f"/api/msi/mensualidades/{sexta['id']}/despagar").json()
        assert revertida["mensualidades_pagadas"] == 5

    def test_liquidacion_anticipada(self, cliente, compra_en_curso):
        liquidada = cliente.post(
            f"/api/msi/{compra_en_curso['id']}/liquidar", json={"fecha": "2026-06-15"}
        ).json()

        assert liquidada["estado"] == "liquidada"
        assert liquidada["saldo_pendiente_centavos"] == 0
        assert liquidada["mensualidades_pagadas"] == 12

    def test_no_se_puede_liquidar_dos_veces(self, cliente, compra_en_curso):
        cliente.post(f"/api/msi/{compra_en_curso['id']}/liquidar", json={"fecha": "2026-06-15"})
        respuesta = cliente.post(
            f"/api/msi/{compra_en_curso['id']}/liquidar", json={"fecha": "2026-06-20"}
        )
        assert respuesta.status_code == 409


class TestEdicionCompleta:
    """Corregir una compra mal capturada rehace el calendario."""

    def test_cambiar_solo_la_descripcion_no_toca_el_calendario(self, cliente, compra_en_curso):
        antes = [m["id"] for m in compra_en_curso["mensualidades"]]

        editada = cliente.put(
            f"/api/msi/{compra_en_curso['id']}",
            json={"descripcion": "Refrigerador (ejemplo)"},
        ).json()

        assert editada["descripcion"] == "Refrigerador (ejemplo)"
        assert [m["id"] for m in editada["mensualidades"]] == antes

    def test_reenviar_los_mismos_valores_no_rehace_nada(self, cliente, compra_en_curso):
        antes = [m["id"] for m in compra_en_curso["mensualidades"]]

        editada = cliente.put(
            f"/api/msi/{compra_en_curso['id']}",
            json={
                "monto_total_centavos": compra_en_curso["monto_total_centavos"],
                "num_meses": compra_en_curso["num_meses"],
                "fecha_compra": compra_en_curso["fecha_compra"],
            },
        ).json()

        assert [m["id"] for m in editada["mensualidades"]] == antes

    def test_cambiar_el_monto_reparte_de_nuevo_y_conserva_lo_pagado(
        self, cliente, compra_en_curso
    ):
        editada = cliente.put(
            f"/api/msi/{compra_en_curso['id']}",
            json={"monto_total_centavos": 1_500_007},
        ).json()

        assert editada["monto_total_centavos"] == 1_500_007
        montos = [m["monto_centavos"] for m in editada["mensualidades"]]
        # La invariante de siempre: el residuo va a la primera y la suma cuadra.
        assert sum(montos) == 1_500_007
        assert montos[0] == 125_007
        assert montos[1] == 125_000
        # Seguían cinco pagadas y siguen siendo cinco, las primeras.
        assert editada["mensualidades_pagadas"] == 5
        assert [m["pagada"] for m in editada["mensualidades"][:5]] == [True] * 5
        assert editada["mensualidades"][5]["pagada"] is False

    def test_alargar_el_plazo_regenera_las_fechas_de_corte(self, cliente, compra_en_curso):
        editada = cliente.put(
            f"/api/msi/{compra_en_curso['id']}", json={"num_meses": 18}
        ).json()

        assert len(editada["mensualidades"]) == 18
        fechas = [m["fecha_corte"] for m in editada["mensualidades"]]
        assert fechas[0] == "2026-01-31"
        assert fechas[1] == "2026-02-28"
        assert fechas[-1] == "2027-06-30"
        assert editada["fecha_liquidacion"] == "2027-06-30"

    def test_acortar_por_debajo_de_lo_pagado_es_rechazado(self, cliente, compra_en_curso):
        respuesta = cliente.put(
            f"/api/msi/{compra_en_curso['id']}", json={"num_meses": 4}
        )

        assert respuesta.status_code == 400
        assert "5 mensualidad" in respuesta.json()["detail"]

    def test_cambiar_de_tarjeta_recalcula_los_cortes(self, cliente, compra_en_curso):
        otra = cliente.post(
            "/api/tarjetas",
            json={
                "alias": "Segunda Ejemplo",
                "banco": "Banco Ficticio",
                "dia_corte": 5,
                "dia_limite_pago": 25,
                "limite_credito_centavos": 3_000_000,
                "color": "#a8503a",
            },
        ).json()

        editada = cliente.put(
            f"/api/msi/{compra_en_curso['id']}", json={"tarjeta_id": otra["id"]}
        ).json()

        assert editada["tarjeta_alias"] == "Segunda Ejemplo"
        # Comprada el 15 de enero, con corte el día 5, el primer corte que la cubre
        # es el de febrero.
        assert editada["mensualidades"][0]["fecha_corte"] == "2026-02-05"

    def test_no_se_rehace_si_hay_mensualidades_cubiertas_por_un_pago(
        self, cliente, compra_en_curso, tarjeta_ejemplo
    ):
        # Un pago a la tarjeta que marca las mensualidades de ese corte: ese dinero
        # ya salió y reescribir su monto descuadraría el periodo.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-06-20",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-06-30",
            },
        )

        respuesta = cliente.put(
            f"/api/msi/{compra_en_curso['id']}", json={"monto_total_centavos": 900_000}
        )

        assert respuesta.status_code == 400
        assert "pago a la tarjeta" in respuesta.json()["detail"]

    def test_una_tarjeta_inexistente_es_rechazada(self, cliente, compra_en_curso):
        respuesta = cliente.put(
            f"/api/msi/{compra_en_curso['id']}", json={"tarjeta_id": 9_999}
        )
        assert respuesta.status_code == 404


class TestSimulacion:
    """La interfaz pide el reparto en vez de recalcularlo por su cuenta."""

    def test_un_monto_divisible_reparte_parejo(self, cliente):
        simulacion = cliente.get(
            "/api/msi/simular",
            params={"monto_total_centavos": 1_200_000, "num_meses": 12},
        ).json()
        assert simulacion["primera_mensualidad_centavos"] == 100_000
        assert simulacion["demas_mensualidades_centavos"] == 100_000

    def test_el_residuo_se_carga_a_la_primera_mensualidad(self, cliente):
        # 100,000.07 entre 6 no da exacto: sobran 2 centavos.
        simulacion = cliente.get(
            "/api/msi/simular",
            params={"monto_total_centavos": 10_000_007, "num_meses": 6},
        ).json()
        assert simulacion["demas_mensualidades_centavos"] == 1_666_667
        assert simulacion["primera_mensualidad_centavos"] == 1_666_672
        total = simulacion["primera_mensualidad_centavos"] + 5 * (
            simulacion["demas_mensualidades_centavos"]
        )
        assert total == 10_000_007

    def test_un_plazo_invalido_es_rechazado(self, cliente):
        respuesta = cliente.get(
            "/api/msi/simular",
            params={"monto_total_centavos": 1_200_000, "num_meses": 1},
        )
        assert respuesta.status_code == 422


class TestProyeccion:
    def test_los_compromisos_futuros_se_agrupan_por_mes(self, cliente, compra_en_curso):
        proyeccion = cliente.get(
            "/api/msi/proyeccion", params={"meses": 12, "hoy": "2026-06-15"}
        ).json()

        por_mes = {(m["anio"], m["mes"]): m["total_centavos"] for m in proyeccion["meses"]}
        assert por_mes[(2026, 6)] == 100_000
        assert por_mes[(2026, 12)] == 100_000
        assert por_mes[(2027, 1)] == 0
        assert proyeccion["saldo_pendiente_total_centavos"] == 700_000

    def test_una_compra_liquidada_desaparece_de_la_proyeccion(
        self, cliente, compra_en_curso
    ):
        cliente.post(f"/api/msi/{compra_en_curso['id']}/liquidar", json={"fecha": "2026-06-15"})
        proyeccion = cliente.get(
            "/api/msi/proyeccion", params={"meses": 12, "hoy": "2026-06-15"}
        ).json()
        assert proyeccion["saldo_pendiente_total_centavos"] == 0
        assert all(m["total_centavos"] == 0 for m in proyeccion["meses"])

    def test_dos_compras_suman_su_compromiso_en_el_mismo_mes(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Otra compra ficticia",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-06-10",
            },
        )
        proyeccion = cliente.get(
            "/api/msi/proyeccion", params={"meses": 12, "hoy": "2026-06-15"}
        ).json()
        por_mes = {(m["anio"], m["mes"]): m["total_centavos"] for m in proyeccion["meses"]}
        assert por_mes[(2026, 6)] == 200_000


class TestCambioDeDiaDeCorte:
    def test_cambiar_el_dia_de_corte_con_msi_activos_exige_confirmacion(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        respuesta = cliente.put(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}", json={"dia_corte": 15}
        )
        assert respuesta.status_code == 400
        assert "reprogramación" in respuesta.json()["detail"]

    def test_al_confirmar_solo_se_reprograman_las_pendientes(
        self, cliente, tarjeta_ejemplo, compra_en_curso
    ):
        respuesta = cliente.put(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}",
            json={"dia_corte": 15, "reprogramar_mensualidades_pendientes": True},
        )
        assert respuesta.status_code == 200

        compra = cliente.get(f"/api/msi/{compra_en_curso['id']}").json()
        fechas = {m["numero"]: m["fecha_corte"] for m in compra["mensualidades"]}
        # Las cinco pagadas conservan su fecha histórica.
        assert fechas[1] == "2026-01-31"
        assert fechas[5] == "2026-05-31"
        # Las pendientes se recorren al nuevo día de corte.
        assert fechas[6] == "2026-06-15"
        assert fechas[12] == "2026-12-15"
        assert compra["saldo_pendiente_centavos"] == 700_000
