"""Pruebas de la API de créditos: alta, amortización, pagos y su efecto en reportes.

Instituciones y montos ficticios.
"""

from __future__ import annotations

import pytest


def _credito_automotriz(**cambios) -> dict:
    """Crédito automotriz ficticio: $280,000.00 a 48 meses, 13.5 % anual."""
    base = {
        "descripcion": "Automóvil (ejemplo)",
        "tipo": "automotriz",
        "institucion": "Financiera Ficticia",
        "monto_original_centavos": 28_000_000,
        "num_pagos": 48,
        "pago_centavos": 758_137,
        "tasa_anual_bps": 1_350,
        "periodicidad": "mensual",
        "fecha_primer_pago": "2026-09-10",
        "dia_pago_1": 10,
        "forma_pago": "debito",
    }
    base.update(cambios)
    return base


def _credito_nomina(**cambios) -> dict:
    """Crédito de nómina ficticio: $50,000.00 en 24 quincenas."""
    base = {
        "descripcion": "Crédito de nómina (ejemplo)",
        "tipo": "nomina",
        "institucion": "Banco Ficticio",
        "monto_original_centavos": 5_000_000,
        "num_pagos": 24,
        "pago_centavos": 250_000,
        "periodicidad": "quincenal",
        "fecha_primer_pago": "2026-01-15",
        "dia_pago_1": 15,
        "dia_pago_2": 31,
        "forma_pago": "descuento_nomina",
    }
    base.update(cambios)
    return base


class TestAltaDeCreditos:
    def test_alta_de_credito_automotriz_con_amortizacion(self, cliente):
        respuesta = cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        )
        assert respuesta.status_code == 201, respuesta.text
        credito = respuesta.json()

        assert len(credito["pagos"]) == 48
        assert credito["pagos_realizados"] == 0
        assert credito["estado"] == "activo"
        assert credito["descuenta_de_nomina"] is False
        assert credito["proximo_pago_fecha"] == "2026-09-10"
        assert credito["fecha_liquidacion"] == "2030-08-10"

        primero = credito["pagos"][0]
        assert primero["interes_centavos"] == 315_000
        assert primero["capital_centavos"] == 443_137
        assert primero["monto_centavos"] == 758_137

        # Los capitales amortizan exactamente lo prestado.
        assert sum(p["capital_centavos"] for p in credito["pagos"]) == 28_000_000
        assert credito["pagos"][-1]["saldo_despues_centavos"] == 0
        assert credito["capital_pendiente_centavos"] == 28_000_000

    def test_alta_de_credito_de_nomina_quincenal(self, cliente):
        credito = cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_nomina()
        ).json()

        assert credito["descuenta_de_nomina"] is True
        assert [p["fecha_programada"] for p in credito["pagos"][:4]] == [
            "2026-01-15",
            "2026-01-31",
            "2026-02-15",
            "2026-02-28",
        ]
        # Sin tasa capturada no se puede separar capital de interés.
        assert credito["capital_pendiente_centavos"] is None
        assert credito["interes_total_centavos"] == 1_000_000

    def test_alta_de_un_credito_ya_en_curso(self, cliente):
        credito = cliente.post(
            "/api/creditos",
            params={"hoy": "2026-08-14"},
            json=_credito_nomina(pagos_realizados=9),
        ).json()

        assert credito["pagos_realizados"] == 9
        assert credito["saldo_pendiente_centavos"] == 15 * 250_000
        assert credito["total_pagado_centavos"] == 9 * 250_000
        assert credito["porcentaje_avance"] == 37.5
        assert credito["proximo_pago_fecha"] == "2026-05-31"

    def test_un_credito_quincenal_exige_sus_dos_dias_de_pago(self, cliente):
        respuesta = cliente.post(
            "/api/creditos", json=_credito_nomina(dia_pago_2=None)
        )
        assert respuesta.status_code == 422
        assert "dos días de pago" in respuesta.json()["detail"]

    def test_un_credito_mensual_no_admite_segundo_dia(self, cliente):
        respuesta = cliente.post("/api/creditos", json=_credito_automotriz(dia_pago_2=20))
        assert respuesta.status_code == 422
        assert "solo tiene un día de pago" in respuesta.json()["detail"]

    def test_rechaza_un_pago_tan_alto_que_liquida_antes_del_plazo(self, cliente):
        respuesta = cliente.post(
            "/api/creditos", json=_credito_automotriz(monto_original_centavos=1_000_000)
        )
        assert respuesta.status_code == 400
        assert "antes de completar el plazo" in respuesta.json()["detail"]

    def test_rechaza_un_pago_que_no_cubre_los_intereses(self, cliente):
        respuesta = cliente.post(
            "/api/creditos", json=_credito_automotriz(pago_centavos=1_000)
        )
        assert respuesta.status_code == 400
        assert "no alcanza a cubrir los intereses" in respuesta.json()["detail"]

    def test_rechaza_haber_pagado_todo_el_plazo(self, cliente):
        respuesta = cliente.post(
            "/api/creditos", json=_credito_nomina(pagos_realizados=24)
        )
        assert respuesta.status_code == 400
        assert "liquidado" in respuesta.json()["detail"]

    @pytest.mark.parametrize("tasa", [-1, 20_001])
    def test_rechaza_tasas_fuera_de_rango(self, cliente, tasa):
        respuesta = cliente.post(
            "/api/creditos", json=_credito_automotriz(tasa_anual_bps=tasa)
        )
        assert respuesta.status_code == 422

    def test_dos_altas_identicas_no_duplican_el_credito(self, cliente):
        primera = cliente.post("/api/creditos", json=_credito_automotriz())
        segunda = cliente.post("/api/creditos", json=_credito_automotriz())
        assert segunda.json()["id"] == primera.json()["id"]
        assert len(cliente.get("/api/creditos").json()) == 1


class TestSimulador:
    def test_calcula_el_pago_que_amortiza_el_credito(self, cliente):
        respuesta = cliente.get(
            "/api/creditos/simular",
            params={
                "monto_original_centavos": 28_000_000,
                "num_pagos": 48,
                "tasa_anual_bps": 1_350,
                "periodicidad": "mensual",
            },
        )
        assert respuesta.status_code == 200
        simulacion = respuesta.json()
        assert simulacion["pago_sugerido_centavos"] == 758_137
        assert simulacion["total_a_pagar_centavos"] == 758_137 * 48
        assert simulacion["interes_total_centavos"] == 758_137 * 48 - 28_000_000

    def test_sin_intereses_reparte_en_partes_iguales(self, cliente):
        simulacion = cliente.get(
            "/api/creditos/simular",
            params={
                "monto_original_centavos": 1_200_000,
                "num_pagos": 12,
                "tasa_anual_bps": 0,
                "periodicidad": "mensual",
            },
        ).json()
        assert simulacion["pago_sugerido_centavos"] == 100_000
        assert simulacion["interes_total_centavos"] == 0


class TestPagosDelCredito:
    def test_marcar_y_desmarcar_un_pago(self, cliente):
        credito = cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        ).json()
        pago_id = credito["pagos"][0]["id"]

        marcado = cliente.post(
            f"/api/creditos/pagos/{pago_id}/pagar",
            params={"fecha": "2026-09-10", "hoy": "2026-09-15"},
        ).json()
        assert marcado["pagos_realizados"] == 1
        assert marcado["pagos"][0]["pagado"] is True
        assert marcado["pagos"][0]["fecha_pago"] == "2026-09-10"
        assert marcado["proximo_pago_fecha"] == "2026-10-10"

        deshecho = cliente.post(f"/api/creditos/pagos/{pago_id}/despagar").json()
        assert deshecho["pagos_realizados"] == 0
        assert deshecho["pagos"][0]["fecha_pago"] is None

    def test_marcar_el_ultimo_pago_liquida_el_credito_y_deshacerlo_lo_reactiva(
        self, cliente
    ):
        # La prueba de arriba usa 48 pagos y solo marca el primero, así que nunca
        # ejercita el recálculo del estado. Con dos pagos sí se cruza el umbral.
        credito = cliente.post(
            "/api/creditos",
            json=_credito_nomina(
                num_pagos=2,
                monto_original_centavos=500_000,
                pago_centavos=250_000,
                forma_pago="debito",
            ),
        ).json()
        assert credito["estado"] == "activo"
        primero, segundo = credito["pagos"][0]["id"], credito["pagos"][1]["id"]

        tras_el_primero = cliente.post(
            f"/api/creditos/pagos/{primero}/pagar", params={"fecha": "2026-01-15"}
        ).json()
        assert tras_el_primero["estado"] == "activo"

        tras_el_segundo = cliente.post(
            f"/api/creditos/pagos/{segundo}/pagar", params={"fecha": "2026-01-31"}
        ).json()
        assert tras_el_segundo["estado"] == "liquidado"

        reactivado = cliente.post(f"/api/creditos/pagos/{segundo}/despagar").json()
        assert reactivado["estado"] == "activo"
        assert reactivado["pagos_realizados"] == 1

    def test_liquidacion_anticipada(self, cliente):
        credito = cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        ).json()

        liquidado = cliente.post(
            f"/api/creditos/{credito['id']}/liquidar", json={"fecha": "2027-01-15"}
        ).json()
        assert liquidado["estado"] == "liquidado"
        assert liquidado["saldo_pendiente_centavos"] == 0
        assert liquidado["proximo_pago_fecha"] is None
        assert all(p["pagado"] for p in liquidado["pagos"])

        repetida = cliente.post(
            f"/api/creditos/{credito['id']}/liquidar", json={"fecha": "2027-01-15"}
        )
        assert repetida.status_code == 409

    def test_cuenta_los_pagos_vencidos(self, cliente):
        credito = cliente.post(
            "/api/creditos",
            params={"hoy": "2026-08-14"},
            json=_credito_automotriz(fecha_primer_pago="2026-05-10"),
        ).json()

        al_dia = cliente.get(
            f"/api/creditos/{credito['id']}", params={"hoy": "2026-05-09"}
        ).json()
        assert al_dia["pagos_vencidos"] == 0

        el_dia_del_pago = cliente.get(
            f"/api/creditos/{credito['id']}", params={"hoy": "2026-05-10"}
        ).json()
        assert el_dia_del_pago["pagos_vencidos"] == 0

        al_dia_siguiente = cliente.get(
            f"/api/creditos/{credito['id']}", params={"hoy": "2026-05-11"}
        ).json()
        assert al_dia_siguiente["pagos_vencidos"] == 1

        atrasado = cliente.get(
            f"/api/creditos/{credito['id']}", params={"hoy": "2026-08-14"}
        ).json()
        assert atrasado["pagos_vencidos"] == 4  # mayo, junio, julio y agosto


class TestListadoYProyeccion:
    def test_los_creditos_con_atraso_encabezan_la_lista(self, cliente):
        cliente.post(
            "/api/creditos",
            json=_credito_automotriz(descripcion="Al corriente", fecha_primer_pago="2027-01-10"),
        )
        cliente.post(
            "/api/creditos",
            json=_credito_automotriz(descripcion="Con atraso", fecha_primer_pago="2026-01-10"),
        )

        lista = cliente.get("/api/creditos", params={"hoy": "2026-08-14"}).json()
        assert [c["descripcion"] for c in lista] == ["Con atraso", "Al corriente"]

    def test_un_credito_liquidado_queda_al_final(self, cliente):
        activo = cliente.post(
            "/api/creditos", json=_credito_automotriz(descripcion="Activo")
        ).json()
        otro = cliente.post(
            "/api/creditos",
            json=_credito_nomina(descripcion="Liquidado", forma_pago="debito"),
        ).json()
        cliente.post(f"/api/creditos/{otro['id']}/liquidar", json={"fecha": "2026-08-14"})

        lista = cliente.get("/api/creditos", params={"hoy": "2026-08-14"}).json()
        assert [c["descripcion"] for c in lista] == ["Activo", "Liquidado"]
        assert lista[0]["id"] == activo["id"]

    def test_la_proyeccion_suma_las_dos_quincenas_del_mes(self, cliente):
        cliente.post("/api/creditos", json=_credito_nomina())

        proyeccion = cliente.get(
            "/api/creditos/proyeccion", params={"meses": 3, "hoy": "2026-01-01"}
        ).json()
        assert [m["total_centavos"] for m in proyeccion["meses"]] == [
            500_000,
            500_000,
            500_000,
        ]
        assert proyeccion["meses"][0]["cantidad_pagos"] == 2
        assert proyeccion["saldo_pendiente_total_centavos"] == 6_000_000

    def test_solo_los_creditos_con_tasa_aportan_capital_pendiente(self, cliente):
        cliente.post("/api/creditos", json=_credito_nomina())
        cliente.post("/api/creditos", json=_credito_automotriz())

        proyeccion = cliente.get(
            "/api/creditos/proyeccion", params={"hoy": "2026-01-01"}
        ).json()
        assert proyeccion["capital_pendiente_total_centavos"] == 28_000_000


class TestEfectoEnLosReportes:
    def test_el_pago_de_un_credito_propio_cuenta_como_gasto_del_mes(self, cliente):
        cliente.post("/api/creditos", json=_credito_automotriz())

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-09-15"}).json()
        assert panel["resumen"]["gastos_centavos"] == 758_137

    def test_el_descuento_de_nomina_no_cuenta_como_gasto_del_mes(self, cliente):
        cliente.post("/api/creditos", json=_credito_nomina())

        # Enero tiene dos quincenas descontadas, pero el sueldo ya llega neto.
        panel = cliente.get("/api/dashboard", params={"hoy": "2026-01-20"}).json()
        assert panel["resumen"]["gastos_centavos"] == 0

    def test_el_descuento_de_nomina_no_cuenta_en_la_grafica_por_etiqueta(
        self, cliente, etiqueta_despensa
    ):
        # La exclusión está implementada dos veces en consultas.py, una para el total
        # y otra para el desglose por etiqueta. Esta cubre la segunda, que alimenta
        # la gráfica del panel.
        cliente.post(
            "/api/creditos", json=_credito_nomina(etiqueta_id=etiqueta_despensa["id"])
        )

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-01-20"}).json()
        assert panel["gastos_por_etiqueta"] == []

    def test_el_descuento_de_nomina_no_consume_el_presupuesto_de_su_etiqueta(
        self, cliente, etiqueta_despensa
    ):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 1,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 1_000_000}
                ],
            },
        )
        cliente.post(
            "/api/creditos", json=_credito_nomina(etiqueta_id=etiqueta_despensa["id"])
        )

        resumen = cliente.get(
            "/api/presupuestos", params={"anio": 2026, "mes": 1}
        ).json()
        renglon = resumen["presupuestos"][0]
        assert renglon["etiqueta_nombre"] == etiqueta_despensa["nombre"]
        assert renglon["gastado_centavos"] == 0

    def test_el_credito_propio_consume_el_presupuesto_de_su_etiqueta(self, cliente):
        etiquetas = cliente.get("/api/etiquetas").json()
        transporte = next(e for e in etiquetas if e["nombre"] == "Transporte")

        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 9,
                "presupuestos": [
                    {"etiqueta_id": transporte["id"], "monto_centavos": 1_000_000}
                ],
            },
        )
        cliente.post("/api/creditos", json=_credito_automotriz(etiqueta_id=transporte["id"]))

        resumen = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 9}).json()
        renglon = resumen["presupuestos"][0]
        assert renglon["etiqueta_nombre"] == "Transporte"
        assert renglon["gastado_centavos"] == 758_137

    def test_el_panel_incluye_los_compromisos_de_credito(self, cliente):
        cliente.post("/api/creditos", json=_credito_automotriz())

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-09-15"}).json()
        assert len(panel["creditos"]) == 1
        assert panel["creditos"][0]["descripcion"] == "Automóvil (ejemplo)"
        assert panel["compromisos_creditos"][0]["total_centavos"] == 758_137


class TestEdicionYBorrado:
    def test_editar_los_datos_descriptivos(self, cliente):
        credito = cliente.post("/api/creditos", json=_credito_automotriz()).json()

        editado = cliente.put(
            f"/api/creditos/{credito['id']}",
            json={"descripcion": "Camioneta (ejemplo)", "institucion": "Otra Financiera"},
        ).json()
        assert editado["descripcion"] == "Camioneta (ejemplo)"
        assert editado["institucion"] == "Otra Financiera"
        # El calendario no se toca al editar la descripción.
        assert len(editado["pagos"]) == 48
        assert editado["pago_centavos"] == 758_137

    def test_quitar_la_etiqueta_de_un_credito(self, cliente, etiqueta_despensa):
        credito = cliente.post(
            "/api/creditos",
            json=_credito_automotriz(etiqueta_id=etiqueta_despensa["id"]),
        ).json()
        assert credito["etiqueta"]["id"] == etiqueta_despensa["id"]

        # Un nulo explícito quita la etiqueta; omitir el campo la deja como está.
        editado = cliente.put(
            f"/api/creditos/{credito['id']}", json={"etiqueta_id": None}
        ).json()
        assert editado["etiqueta"] is None

    def test_omitir_la_etiqueta_al_editar_no_la_borra(self, cliente, etiqueta_despensa):
        credito = cliente.post(
            "/api/creditos",
            json=_credito_automotriz(etiqueta_id=etiqueta_despensa["id"]),
        ).json()

        editado = cliente.put(
            f"/api/creditos/{credito['id']}", json={"descripcion": "Otro nombre"}
        ).json()
        assert editado["descripcion"] == "Otro nombre"
        assert editado["etiqueta"]["id"] == etiqueta_despensa["id"]

    def test_editar_con_una_etiqueta_inexistente_es_rechazado(self, cliente):
        credito = cliente.post("/api/creditos", json=_credito_automotriz()).json()

        respuesta = cliente.put(
            f"/api/creditos/{credito['id']}", json={"etiqueta_id": 9_999}
        )
        assert respuesta.status_code == 404

    def test_eliminar_un_credito_borra_su_calendario(self, cliente):
        credito = cliente.post("/api/creditos", json=_credito_automotriz()).json()

        assert cliente.delete(f"/api/creditos/{credito['id']}").status_code == 204
        assert cliente.get(f"/api/creditos/{credito['id']}").status_code == 404
        assert cliente.get("/api/creditos").json() == []


class TestPagosDeCreditoEnElPanel:
    """El panel reparte los pagos de crédito en «este mes» y «el mes que viene»."""

    def _pagos(self, cliente, hoy: str) -> list[dict]:
        return cliente.get("/api/dashboard", params={"hoy": hoy}).json()[
            "pagos_creditos_proximos"
        ]

    def test_trae_los_pagos_de_este_mes_y_del_siguiente(self, cliente):
        cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        )

        pagos = self._pagos(cliente, "2026-09-05")

        # El primer pago es el 10 de septiembre; el de noviembre queda fuera.
        assert [(p["fecha_programada"], p["numero"]) for p in pagos] == [
            ("2026-09-10", 1),
            ("2026-10-10", 2),
        ]
        assert pagos[0]["monto_centavos"] == 758_137
        assert pagos[0]["num_pagos"] == 48
        assert pagos[0]["dias_restantes"] == 5

    def test_un_pago_atrasado_sigue_apareciendo(self, cliente):
        cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        )

        pagos = self._pagos(cliente, "2026-10-02")

        assert pagos[0]["fecha_programada"] == "2026-09-10"
        assert pagos[0]["dias_restantes"] < 0

    def test_cruza_el_fin_de_anio(self, cliente):
        cliente.post(
            "/api/creditos",
            params={"hoy": "2026-08-14"},
            json=_credito_automotriz(fecha_primer_pago="2026-12-10"),
        )

        pagos = self._pagos(cliente, "2026-12-01")

        assert [p["fecha_programada"] for p in pagos] == ["2026-12-10", "2027-01-10"]

    def test_los_de_descuento_de_nomina_aparecen_marcados(self, cliente):
        # Se ven para saber que vienen, marcados para que el panel no los sume a
        # lo que hay que apartar: el sueldo ya llega sin ellos.
        cliente.post(
            "/api/creditos", params={"hoy": "2026-01-10"}, json=_credito_nomina()
        )

        pagos = self._pagos(cliente, "2026-01-10")

        # Quincenal: dos pagos por mes, enero y febrero (que cierra el 28).
        assert [p["fecha_programada"] for p in pagos] == [
            "2026-01-15",
            "2026-01-31",
            "2026-02-15",
            "2026-02-28",
        ]
        assert all(p["descuenta_de_nomina"] for p in pagos)

    def test_los_de_debito_no_van_marcados_como_nomina(self, cliente):
        cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        )

        assert not any(p["descuenta_de_nomina"] for p in self._pagos(cliente, "2026-09-05"))

    def test_un_pago_registrado_desaparece(self, cliente):
        credito = cliente.post(
            "/api/creditos", params={"hoy": "2026-08-14"}, json=_credito_automotriz()
        ).json()
        primero = credito["pagos"][0]

        respuesta = cliente.post(
            f"/api/creditos/pagos/{primero['id']}/pagar",
            params={"fecha": "2026-09-10", "hoy": "2026-09-10"},
        )
        assert respuesta.status_code == 200

        assert [p["numero"] for p in self._pagos(cliente, "2026-09-11")] == [2]


class TestPagosAtrasadosEnBloque:
    """«Marcar pagados los atrasados»: todo lo programado hasta una fecha, de una vez."""

    def _credito(self, cliente) -> dict:
        respuesta = cliente.post(
            "/api/creditos",
            params={"hoy": "2026-08-14"},
            json=_credito_automotriz(fecha_primer_pago="2026-09-15", dia_pago_1=15),
        )
        assert respuesta.status_code == 201, respuesta.text
        credito = respuesta.json()
        assert [p["fecha_programada"] for p in credito["pagos"][:3]] == [
            "2026-09-15",
            "2026-10-15",
            "2026-11-15",
        ]
        return credito

    def _marcar(self, cliente, credito_id: int, fecha: str):
        return cliente.post(
            f"/api/creditos/{credito_id}/pagos-atrasados", params={"fecha": fecha}
        )

    def test_no_marca_el_programado_ese_mismo_dia(self, cliente):
        credito = self._credito(cliente)

        respuesta = self._marcar(cliente, credito["id"], "2026-11-15")

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json() == {
            "marcados": 2,
            "total_centavos": sum(p["monto_centavos"] for p in credito["pagos"][:2]),
        }
        pagos = cliente.get(f"/api/creditos/{credito['id']}").json()["pagos"]
        assert [p["pagado"] for p in pagos[:3]] == [True, True, False]
        assert pagos[2]["fecha_pago"] is None

    def test_marca_el_programado_el_dia_anterior(self, cliente):
        credito = self._credito(cliente)

        respuesta = self._marcar(cliente, credito["id"], "2026-11-16")

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json() == {
            "marcados": 3,
            "total_centavos": sum(p["monto_centavos"] for p in credito["pagos"][:3]),
        }
        pagos = cliente.get(f"/api/creditos/{credito['id']}").json()["pagos"]
        for pago in pagos[:3]:
            assert pago["pagado"] is True
            assert pago["fecha_pago"] == pago["fecha_programada"]
        assert pagos[3]["pagado"] is False
        assert pagos[3]["fecha_pago"] is None

    def test_no_marca_lo_programado_despues_de_la_fecha(self, cliente):
        credito = self._credito(cliente)

        respuesta = self._marcar(cliente, credito["id"], "2026-11-14")

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json()["marcados"] == 2
        pagos = cliente.get(f"/api/creditos/{credito['id']}").json()["pagos"]
        assert [p["pagado"] for p in pagos[:3]] == [True, True, False]

    def test_un_segundo_llamado_no_marca_nada(self, cliente):
        credito = self._credito(cliente)
        self._marcar(cliente, credito["id"], "2026-11-16")

        respuesta = self._marcar(cliente, credito["id"], "2026-11-16")

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json() == {"marcados": 0, "total_centavos": 0}

    def test_sin_atrasados_responde_cero_sin_error(self, cliente):
        credito = self._credito(cliente)

        respuesta = self._marcar(cliente, credito["id"], "2026-09-14")

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json() == {"marcados": 0, "total_centavos": 0}

    def test_un_credito_inexistente_es_404(self, cliente):
        assert self._marcar(cliente, 999_999, "2026-11-15").status_code == 404


def _sin_ids(pagos: list[dict]) -> list[dict]:
    """Los pagos sin su identificador: al regenerarse el calendario los ids cambian."""
    return [{k: v for k, v in p.items() if k != "id"} for p in pagos]


def _abonar(cliente, credito_id: int, monto: int, modo: str, fecha: str, hoy: str):
    return cliente.post(
        f"/api/creditos/{credito_id}/abonos",
        params={"hoy": hoy},
        json={"monto_centavos": monto, "modo": modo, "fecha": fecha},
    )


class TestAbonosACapital:
    def _alta(self, cliente, **cambios) -> dict:
        respuesta = cliente.post(
            "/api/creditos",
            params={"hoy": "2026-08-14"},
            json=_credito_automotriz(**cambios),
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_reducir_plazo_adelanta_la_liquidacion_y_deshacerlo_la_restaura(
        self, cliente
    ):
        credito = self._alta(cliente)
        respuesta = _abonar(
            cliente, credito["id"], 5_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        )
        assert respuesta.status_code == 200, respuesta.text
        abonado = respuesta.json()

        assert abonado["fecha_liquidacion"] < credito["fecha_liquidacion"]
        assert abonado["pago_centavos"] == 758_137
        assert abonado["num_pagos"] == len(abonado["pagos"]) < 48
        assert [p["numero"] for p in abonado["pagos"]] == list(
            range(1, abonado["num_pagos"] + 1)
        )
        assert sum(p["capital_centavos"] for p in abonado["pagos"]) + 5_000_000 == (
            28_000_000
        )
        assert abonado["pagos"][-1]["saldo_despues_centavos"] == 0
        assert [
            {k: a[k] for k in ("fecha", "monto_centavos", "modo")}
            for a in abonado["abonos"]
        ] == [{"fecha": "2026-09-01", "monto_centavos": 5_000_000, "modo": "reducir_plazo"}]

        deshecho = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo")
        assert deshecho.status_code == 200, deshecho.text
        restaurado = deshecho.json()
        assert _sin_ids(restaurado["pagos"]) == _sin_ids(credito["pagos"])
        assert restaurado["num_pagos"] == 48
        assert restaurado["pago_centavos"] == 758_137
        assert restaurado["abonos"] == []

    def test_reducir_mensualidad_baja_el_pago_y_deshacerlo_lo_restaura(self, cliente):
        credito = self._alta(cliente)
        abonado = _abonar(
            cliente,
            credito["id"],
            5_000_000,
            "reducir_mensualidad",
            "2026-09-01",
            "2026-09-01",
        ).json()

        assert abonado["pago_centavos"] < 758_137
        assert abonado["num_pagos"] == 48
        assert abonado["fecha_liquidacion"] == credito["fecha_liquidacion"]
        assert sum(p["capital_centavos"] for p in abonado["pagos"]) + 5_000_000 == (
            28_000_000
        )
        assert abonado["pagos"][-1]["saldo_despues_centavos"] == 0

        restaurado = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert _sin_ids(restaurado["pagos"]) == _sin_ids(credito["pagos"])
        assert restaurado["pago_centavos"] == 758_137

    def test_con_pagos_hechos_renumera_y_deshacer_conserva_los_pagados(self, cliente):
        credito = self._alta(cliente)
        primero = credito["pagos"][0]["id"]
        antes = cliente.post(
            f"/api/creditos/pagos/{primero}/pagar", params={"fecha": "2026-09-10"}
        ).json()

        abonado = _abonar(
            cliente, credito["id"], 3_000_000, "reducir_plazo", "2026-09-15", "2026-09-15"
        ).json()
        assert abonado["pagos"][0]["id"] == primero
        assert abonado["pagos"][0]["pagado"] is True
        assert [p["numero"] for p in abonado["pagos"]] == list(
            range(1, abonado["num_pagos"] + 1)
        )

        restaurado = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert _sin_ids(restaurado["pagos"]) == _sin_ids(antes["pagos"])
        assert restaurado["pagos"][0]["id"] == primero

    def test_dos_abonos_se_deshacen_en_orden_inverso(self, cliente):
        credito = self._alta(cliente)
        uno = _abonar(
            cliente, credito["id"], 2_000_000, "reducir_mensualidad", "2026-09-01", "2026-09-05"
        ).json()
        dos = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-05", "2026-09-05"
        ).json()
        assert [a["fecha"] for a in dos["abonos"]] == ["2026-09-01", "2026-09-05"]
        assert sum(p["capital_centavos"] for p in dos["pagos"]) + 3_000_000 == 28_000_000

        tras_uno = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert _sin_ids(tras_uno["pagos"]) == _sin_ids(uno["pagos"])
        assert tras_uno["pago_centavos"] == uno["pago_centavos"]
        tras_dos = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert _sin_ids(tras_dos["pagos"]) == _sin_ids(credito["pagos"])

    def test_no_se_deshace_con_un_pago_marcado_despues_del_abono(self, cliente):
        credito = self._alta(cliente)
        abonado = _abonar(
            cliente, credito["id"], 3_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        ).json()
        cliente.post(
            f"/api/creditos/pagos/{abonado['pagos'][0]['id']}/pagar",
            params={"fecha": "2026-09-10"},
        )

        respuesta = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo")
        assert respuesta.status_code == 409
        assert respuesta.json()["detail"] == (
            "Desmarca primero los pagos registrados después del abono."
        )
        assert len(cliente.get(f"/api/creditos/{credito['id']}").json()["abonos"]) == 1

    def test_no_se_deshace_si_cambiaron_los_pagos_desde_el_abono(self, cliente):
        # Un pago adelantado con fecha del mismo día del abono también cambia el
        # capital que el abono tomó como base: restaurar desde ahí sería inexacto.
        credito = self._alta(cliente)
        abonado = _abonar(
            cliente, credito["id"], 3_000_000, "reducir_plazo", "2026-09-05", "2026-09-05"
        ).json()
        cliente.post(
            f"/api/creditos/pagos/{abonado['pagos'][0]['id']}/pagar",
            params={"fecha": "2026-09-05"},
        )

        respuesta = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo")
        assert respuesta.status_code == 409

    def test_reducir_el_plazo_por_debajo_de_los_pagos_del_alta_no_rompe(self, cliente):
        # Alta en curso con 46 de 48 pagos; se desmarcan dos y el abono deja uno
        # solo pendiente: el plazo nuevo (45) ya no supera los 46 del alta.
        credito = self._alta(cliente, pagos_realizados=46)
        for pago in credito["pagos"][44:46]:
            cliente.post(f"/api/creditos/pagos/{pago['id']}/despagar")
        antes = cliente.get(f"/api/creditos/{credito['id']}").json()
        assert antes["pagos_realizados"] == 44

        respuesta = _abonar(
            cliente,
            credito["id"],
            antes["capital_pendiente_centavos"] - 100_000,
            "reducir_plazo",
            "2030-05-01",
            "2030-05-01",
        )
        assert respuesta.status_code == 200, respuesta.text
        abonado = respuesta.json()
        assert abonado["num_pagos"] == 45
        assert abonado["pagos"][-1]["saldo_despues_centavos"] == 0

        restaurado = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert _sin_ids(restaurado["pagos"]) == _sin_ids(antes["pagos"])
        assert restaurado["num_pagos"] == 48

    def test_los_totales_cuentan_el_abono(self, cliente):
        credito = self._alta(cliente)
        abonado = _abonar(
            cliente, credito["id"], 10_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        ).json()

        # El interés es solo lo que cobra el calendario nuevo: $30,596.64.
        assert abonado["interes_total_centavos"] == 3_059_664
        assert abonado["interes_total_centavos"] == sum(
            p["interes_centavos"] for p in abonado["pagos"]
        )
        # Lo pagado y el total incluyen el abono; el pendiente, no.
        assert abonado["total_pagado_centavos"] == 10_000_000
        assert abonado["total_a_pagar_centavos"] == 28_000_000 + 3_059_664
        assert abonado["total_a_pagar_centavos"] == (
            abonado["total_pagado_centavos"] + abonado["saldo_pendiente_centavos"]
        )
        assert abonado["porcentaje_avance"] == 0

        restaurado = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo").json()
        assert restaurado["interes_total_centavos"] == credito["interes_total_centavos"]
        assert restaurado["total_a_pagar_centavos"] == credito["total_a_pagar_centavos"]

    def test_rechaza_un_abono_anterior_al_ultimo_abono(self, cliente):
        credito = self._alta(cliente)
        _abonar(cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-05", "2026-09-05")

        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-04", "2026-09-05"
        )
        assert respuesta.status_code == 400
        assert respuesta.json()["detail"] == (
            "La fecha del abono no puede ser anterior a la del último abono (05/09/2026)."
        )
        # El mismo día sí se admite, y quedan en orden por fecha.
        mismo_dia = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-05", "2026-09-05"
        ).json()
        assert [a["fecha"] for a in mismo_dia["abonos"]] == ["2026-09-05", "2026-09-05"]

    def test_rechaza_un_abono_anterior_al_ultimo_pago_registrado(self, cliente):
        # Caso del revisor: el pago del 10 de septiembre se registró el 12; un abono
        # del 11 quedaría antes de él y ya no se podría deshacer.
        credito = self._alta(cliente)
        cliente.post(
            f"/api/creditos/pagos/{credito['pagos'][0]['id']}/pagar",
            params={"fecha": "2026-09-12"},
        )
        for fecha, esperada in (("2026-09-09", "12/09/2026"), ("2026-09-11", "12/09/2026")):
            respuesta = _abonar(
                cliente, credito["id"], 1_000_000, "reducir_plazo", fecha, "2026-09-15"
            )
            assert respuesta.status_code == 400, fecha
            assert respuesta.json()["detail"] == (
                "La fecha del abono no puede ser anterior a tu último pago registrado "
                f"({esperada})."
            )

        valido = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-12", "2026-09-15"
        )
        assert valido.status_code == 200, valido.text
        deshecho = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo")
        assert deshecho.status_code == 200, deshecho.text

    def test_rechaza_un_abono_anterior_al_registro_mas_reciente_de_un_pago(self, cliente):
        # Caso del revisor: el pago 1 se registró el 20/10 y el 2, adelantado, el
        # 01/10 (programado el 10/10). Un abono del 15/10 queda antes del 20/10.
        credito = self._alta(cliente)
        for pago, fecha in zip(credito["pagos"][:2], ("2026-10-20", "2026-10-01"), strict=True):
            cliente.post(f"/api/creditos/pagos/{pago['id']}/pagar", params={"fecha": fecha})
        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-10-15", "2026-10-20"
        )
        assert respuesta.status_code == 400
        assert respuesta.json()["detail"] == (
            "La fecha del abono no puede ser anterior a tu último pago registrado (20/10/2026)."
        )

    def test_rechaza_un_abono_anterior_a_la_fecha_programada_del_ultimo_pago(self, cliente):
        # Pago del 10 de octubre registrado por adelantado el 1 de octubre.
        credito = self._alta(cliente)
        for pago, fecha in zip(credito["pagos"][:2], ("2026-09-10", "2026-10-01"), strict=True):
            cliente.post(f"/api/creditos/pagos/{pago['id']}/pagar", params={"fecha": fecha})
        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-10-05", "2026-10-05"
        )
        assert respuesta.status_code == 400
        assert respuesta.json()["detail"].endswith("(10/10/2026).")

    def test_sin_abonos_no_hay_nada_que_deshacer(self, cliente):
        credito = self._alta(cliente)
        respuesta = cliente.delete(f"/api/creditos/{credito['id']}/abonos/ultimo")
        assert respuesta.status_code == 404

    def test_rechaza_una_fecha_futura(self, cliente):
        credito = self._alta(cliente)
        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-02", "2026-09-01"
        )
        assert respuesta.status_code == 400
        assert cliente.get(f"/api/creditos/{credito['id']}").json()["abonos"] == []

    def test_los_errores_del_dominio_salen_como_400_en_espanol(self, cliente):
        credito = self._alta(cliente)
        respuesta = _abonar(
            cliente, credito["id"], 28_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        )
        assert respuesta.status_code == 400
        assert "menor que el capital pendiente" in respuesta.json()["detail"]

    def test_un_credito_sin_tasa_no_admite_abonos(self, cliente):
        credito = cliente.post("/api/creditos", json=_credito_nomina()).json()
        respuesta = _abonar(
            cliente, credito["id"], 100_000, "reducir_plazo", "2026-01-01", "2026-01-01"
        )
        assert respuesta.status_code == 400
        assert respuesta.json()["detail"] == "Sin tasa no se puede recalcular el calendario."

    def test_rechaza_pagos_registrados_fuera_de_orden(self, cliente):
        credito = self._alta(cliente)
        cliente.post(
            f"/api/creditos/pagos/{credito['pagos'][1]['id']}/pagar",
            params={"fecha": "2026-08-30"},
        )
        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        )
        assert respuesta.status_code == 409
        assert respuesta.json()["detail"] == (
            "Hay pagos registrados fuera de orden; revísalos antes de abonar."
        )

    def test_un_credito_liquidado_no_admite_abonos(self, cliente):
        credito = self._alta(cliente)
        cliente.post(f"/api/creditos/{credito['id']}/liquidar", json={"fecha": "2026-09-01"})
        respuesta = _abonar(
            cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-01", "2026-09-01"
        )
        assert respuesta.status_code == 409

    def test_simular_no_guarda_nada(self, cliente):
        credito = self._alta(cliente)
        respuesta = cliente.get(
            f"/api/creditos/{credito['id']}/simular-abono",
            params={
                "monto_centavos": 5_000_000,
                "modo": "reducir_mensualidad",
                "fecha": "2026-09-01",
                "hoy": "2026-09-01",
            },
        )
        assert respuesta.status_code == 200, respuesta.text
        simulacion = respuesta.json()
        assert simulacion["num_pagos_restantes"] == 48
        assert simulacion["pago_centavos"] < 758_137
        assert simulacion["fecha_liquidacion"] == credito["fecha_liquidacion"]
        assert simulacion["interes_ahorrado_centavos"] > 0
        assert cliente.get(f"/api/creditos/{credito['id']}").json()["abonos"] == []

        registrado = _abonar(
            cliente, credito["id"], 5_000_000, "reducir_mensualidad", "2026-09-01", "2026-09-01"
        ).json()
        assert registrado["pago_centavos"] == simulacion["pago_centavos"]

    def test_simular_con_fecha_futura_es_400(self, cliente):
        credito = self._alta(cliente)
        respuesta = cliente.get(
            f"/api/creditos/{credito['id']}/simular-abono",
            params={
                "monto_centavos": 5_000_000,
                "modo": "reducir_plazo",
                "fecha": "2026-09-02",
                "hoy": "2026-09-01",
            },
        )
        assert respuesta.status_code == 400


class TestAbonosEnElGastoDelMes:
    def test_el_abono_suma_en_el_mes_de_su_fecha(self, cliente):
        credito = cliente.post("/api/creditos", json=_credito_automotriz()).json()
        _abonar(cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-05", "2026-09-05")

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-09-15"}).json()
        assert panel["resumen"]["gastos_centavos"] == 758_137 + 1_000_000
        assert panel["resumen"]["pagos_credito_centavos"] == 758_137
        assert panel["resumen"]["abonos_credito_centavos"] == 1_000_000
        resumen = panel["resumen"]
        assert resumen["gastos_centavos"] == (
            resumen["gastos_directos_centavos"]
            + resumen["mensualidades_msi_centavos"]
            + resumen["pagos_credito_centavos"]
            + resumen["abonos_credito_centavos"]
        )
        agosto = cliente.get("/api/dashboard", params={"hoy": "2026-08-15"}).json()
        assert agosto["resumen"]["gastos_centavos"] == 0

        detalle = cliente.get(
            "/api/dashboard/gasto-del-mes", params={"anio": 2026, "mes": 9}
        ).json()
        abono = next(m for m in detalle["movimientos"] if m["origen"] == "abono_credito")
        assert abono["descripcion"] == "Abono a capital: Automóvil (ejemplo)"
        assert abono["fecha_pago"] == "2026-09-05"
        assert abono["monto_centavos"] == 1_000_000

    def test_en_un_credito_de_nomina_el_abono_suma_y_los_pagos_no(
        self, cliente, etiqueta_despensa
    ):
        credito = cliente.post(
            "/api/creditos",
            json=_credito_automotriz(
                forma_pago="descuento_nomina", etiqueta_id=etiqueta_despensa["id"]
            ),
        ).json()
        _abonar(cliente, credito["id"], 1_000_000, "reducir_plazo", "2026-09-05", "2026-09-05")

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-09-15"}).json()
        assert panel["resumen"]["gastos_centavos"] == 1_000_000
        assert [
            (e["nombre"], e["total_centavos"]) for e in panel["gastos_por_etiqueta"]
        ] == [(etiqueta_despensa["nombre"], 1_000_000)]

        octubre = cliente.get("/api/dashboard", params={"hoy": "2026-10-15"}).json()
        assert octubre["resumen"]["gastos_centavos"] == 0
