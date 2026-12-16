"""Pruebas de la API de movimientos recurrentes (nómina y gastos fijos)."""

from __future__ import annotations

import pytest


@pytest.fixture
def nomina_quincenal(cliente) -> dict:
    """Nómina ficticia de $15,000.00 por quincena, los días 15 y último."""
    respuesta = cliente.post(
        "/api/ingresos-recurrentes",
        json={
            "descripcion": "Nómina",
            "tipo": "nomina",
            "monto_centavos": 1_500_000,
            "periodicidad": "quincenal",
            "dia_pago_1": 15,
            "dia_pago_2": 31,
            "fecha_inicio": "2026-01-01",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


@pytest.fixture
def servicio_luz(cliente, etiqueta_despensa) -> dict:
    """Servicio bimestral ficticio con monto variable."""
    etiquetas = cliente.get("/api/etiquetas").json()
    servicios = next(e for e in etiquetas if e["nombre"] == "Servicios")
    respuesta = cliente.post(
        "/api/gastos-recurrentes",
        json={
            "descripcion": "Servicio de luz",
            "monto_centavos": 80_000,
            "periodicidad": "bimestral",
            "dia_cobro": 10,
            "mes_ancla": 1,
            "metodo_pago": "debito",
            "etiqueta_id": servicios["id"],
            "fecha_inicio": "2026-01-01",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


class TestNomina:
    def test_las_quincenas_vencidas_aparecen_como_pendientes(
        self, cliente, nomina_quincenal
    ):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()

        fechas = [o["fecha"] for o in pendientes["ingresos"]]
        assert fechas == ["2026-01-15", "2026-01-31", "2026-02-15"]
        assert pendientes["ingresos"][0]["monto_sugerido_centavos"] == 1_500_000

    def test_febrero_sugiere_el_ultimo_dia_del_mes(self, cliente, nomina_quincenal):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-03-01"}
        ).json()
        fechas = [o["fecha"] for o in pendientes["ingresos"]]
        assert "2026-02-28" in fechas

    def test_confirmar_registra_el_ingreso_y_avanza_la_lista(
        self, cliente, nomina_quincenal
    ):
        respuesta = cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/confirmar",
            json={"fecha": "2026-01-15", "monto_centavos": 1_512_340},
        )
        assert respuesta.status_code == 201
        assert respuesta.json()["monto_centavos"] == 1_512_340
        assert respuesta.json()["tipo"] == "nomina"

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()
        fechas = [o["fecha"] for o in pendientes["ingresos"]]
        assert fechas == ["2026-01-31", "2026-02-15"]

    def test_no_se_puede_confirmar_dos_veces_la_misma_quincena(
        self, cliente, nomina_quincenal
    ):
        cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/confirmar",
            json={"fecha": "2026-01-15", "monto_centavos": 1_500_000},
        )
        repetida = cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/confirmar",
            json={"fecha": "2026-01-15", "monto_centavos": 1_500_000},
        )
        assert repetida.status_code == 400
        assert "ya se había confirmado" in repetida.json()["detail"]

    def test_consultar_pendientes_no_crea_nada(self, cliente, nomina_quincenal):
        for _ in range(3):
            cliente.get("/api/recurrentes/pendientes", params={"hoy": "2026-02-20"})
        assert cliente.get("/api/ingresos").json()["total"] == 0

    def test_una_plantilla_mensual_no_admite_dos_dias_de_pago(self, cliente):
        respuesta = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina mensual",
                "monto_centavos": 3_000_000,
                "periodicidad": "mensual",
                "dia_pago_1": 30,
                "dia_pago_2": 15,
                "fecha_inicio": "2026-01-01",
            },
        )
        assert respuesta.status_code == 422


class TestQuincenasConMontoDistinto:
    """Muchas nóminas no pagan lo mismo las dos quincenas."""

    @pytest.fixture
    def nomina_desigual(self, cliente) -> dict:
        """Primera quincena $15,000.00; la segunda $18,450.00 con los ajustes."""
        respuesta = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina",
                "tipo": "nomina",
                "monto_centavos": 1_500_000,
                "monto_centavos_2": 1_845_000,
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": "2026-01-01",
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_cada_quincena_sugiere_su_propio_monto(self, cliente, nomina_desigual):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()["ingresos"]

        por_fecha = {o["fecha"]: o["monto_sugerido_centavos"] for o in pendientes}
        assert por_fecha["2026-01-15"] == 1_500_000
        assert por_fecha["2026-01-31"] == 1_845_000
        assert por_fecha["2026-02-15"] == 1_500_000

    def test_en_febrero_la_segunda_quincena_se_reconoce_aunque_caiga_el_28(
        self, cliente, nomina_desigual
    ):
        # El día de pago configurado es 31, pero en febrero cae el 28. Comparar
        # `fecha.day` contra 31 fallaría justo aquí.
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-03-05"}
        ).json()["ingresos"]

        por_fecha = {o["fecha"]: o["monto_sugerido_centavos"] for o in pendientes}
        assert por_fecha["2026-02-28"] == 1_845_000

    def test_sin_segundo_monto_ambas_quincenas_proponen_el_mismo(
        self, cliente, nomina_quincenal
    ):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()["ingresos"]

        assert {o["monto_sugerido_centavos"] for o in pendientes} == {1_500_000}

    def test_el_total_de_pendientes_suma_los_montos_de_cada_quincena(
        self, cliente, nomina_desigual
    ):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-01-31"}
        ).json()

        assert pendientes["total_ingresos_centavos"] == 1_500_000 + 1_845_000

    def test_se_puede_igualar_las_quincenas_enviando_nulo(self, cliente, nomina_desigual):
        editada = cliente.put(
            f"/api/ingresos-recurrentes/{nomina_desigual['id']}",
            json={"monto_centavos_2": None},
        ).json()
        assert editada["monto_centavos_2"] is None

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()["ingresos"]
        assert {o["monto_sugerido_centavos"] for o in pendientes} == {1_500_000}

    def test_omitirlo_al_editar_no_lo_borra(self, cliente, nomina_desigual):
        editada = cliente.put(
            f"/api/ingresos-recurrentes/{nomina_desigual['id']}",
            json={"descripcion": "Nómina de la empresa"},
        ).json()
        assert editada["monto_centavos_2"] == 1_845_000

    def test_un_ingreso_mensual_no_admite_segundo_monto(self, cliente):
        respuesta = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina mensual",
                "tipo": "nomina",
                "monto_centavos": 3_000_000,
                "monto_centavos_2": 1_000_000,
                "periodicidad": "mensual",
                "dia_pago_1": 30,
                "dia_pago_2": None,
                "fecha_inicio": "2026-01-01",
            },
        )
        assert respuesta.status_code == 422


class TestBajaDePlantillas:
    """Dar de baja una plantilla la calla sin borrar lo ya confirmado."""

    def test_una_nomina_dada_de_baja_deja_de_sugerir_y_se_oculta(
        self, cliente, nomina_quincenal
    ):
        cliente.put(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}", json={"activa": False}
        )

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()
        assert pendientes["ingresos"] == []

        assert cliente.get("/api/ingresos-recurrentes").json() == []
        ocultas = cliente.get(
            "/api/ingresos-recurrentes", params={"incluir_inactivas": True}
        ).json()
        assert len(ocultas) == 1
        assert ocultas[0]["activa"] is False

    def test_reactivar_una_nomina_la_vuelve_a_sugerir(self, cliente, nomina_quincenal):
        cliente.put(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}", json={"activa": False}
        )
        cliente.put(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}", json={"activa": True}
        )

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
        ).json()
        assert len(pendientes["ingresos"]) == 3

    def test_un_gasto_fijo_dado_de_baja_conserva_lo_ya_confirmado(
        self, cliente, servicio_luz
    ):
        cliente.post(
            f"/api/gastos-recurrentes/{servicio_luz['id']}/confirmar",
            json={"fecha": "2026-01-10", "monto_centavos": 93_450},
        )
        cliente.put(
            f"/api/gastos-recurrentes/{servicio_luz['id']}", json={"activa": False}
        )

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-04-15"}
        ).json()
        assert pendientes["gastos"] == []

        # El gasto real que se confirmó antes de la baja sigue en su sitio.
        gastos = cliente.get("/api/gastos").json()
        assert gastos["total"] == 1
        assert gastos["elementos"][0]["monto_centavos"] == 93_450


class TestGastosFijos:
    def test_el_bimestral_solo_vence_en_sus_meses(self, cliente, servicio_luz):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-04-15"}
        ).json()
        fechas = [o["fecha"] for o in pendientes["gastos"]]
        assert fechas == ["2026-01-10", "2026-03-10"]

    def test_confirmar_con_monto_real_ajustado(self, cliente, servicio_luz):
        respuesta = cliente.post(
            f"/api/gastos-recurrentes/{servicio_luz['id']}/confirmar",
            json={"fecha": "2026-01-10", "monto_centavos": 93_450},
        )
        assert respuesta.status_code == 201
        gasto = respuesta.json()
        assert gasto["monto_centavos"] == 93_450
        assert gasto["descripcion"] == "Servicio de luz"
        assert [e["nombre"] for e in gasto["etiquetas"]] == ["Servicios"]

        # El gasto confirmado ya aparece en el listado general.
        pagina = cliente.get("/api/gastos").json()
        assert pagina["total"] == 1

    def test_total_mensual_comprometido(self, cliente, servicio_luz):
        enero = cliente.get(
            "/api/recurrentes/comprometido", params={"anio": 2026, "mes": 1}
        ).json()
        febrero = cliente.get(
            "/api/recurrentes/comprometido", params={"anio": 2026, "mes": 2}
        ).json()
        assert enero["total_centavos"] == 80_000
        assert febrero["total_centavos"] == 0

    def test_periodicidad_bimestral_sin_mes_ancla_es_rechazada(self, cliente):
        respuesta = cliente.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Servicio Ejemplo",
                "monto_centavos": 50_000,
                "periodicidad": "bimestral",
                "dia_cobro": 10,
                "metodo_pago": "debito",
                "fecha_inicio": "2026-01-01",
            },
        )
        assert respuesta.status_code == 422

    def test_una_etiqueta_nula_la_quita_y_omitirla_la_conserva(
        self, cliente, servicio_luz
    ):
        ruta = f"/api/gastos-recurrentes/{servicio_luz['id']}"
        assert servicio_luz["etiqueta_id"] is not None
        conservada = cliente.put(ruta, json={"monto_centavos": 90_000})
        assert conservada.json()["etiqueta_id"] == servicio_luz["etiqueta_id"]
        quitada = cliente.put(ruta, json={"etiqueta_id": None})
        assert quitada.status_code == 200, quitada.text
        assert quitada.json()["etiqueta_id"] is None

    def test_desactivar_una_plantilla_la_saca_de_los_pendientes(
        self, cliente, servicio_luz
    ):
        cliente.put(f"/api/gastos-recurrentes/{servicio_luz['id']}", json={"activa": False})
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-04-15"}
        ).json()
        assert pendientes["gastos"] == []


class TestLoQueYaSeCapturoAMano:
    """Una nómina capturada a mano no debe contarse otra vez por la plantilla.

    Antes, lo único que se podía hacer con un pendiente era confirmarlo, que
    duplicaba el ingreso; y dejarlo sin confirmar lo sumaba otra vez en el
    Simulador como quincena proyectada.
    """

    def _capturar_a_mano(self, cliente, fecha="2026-01-15", monto=1_500_000):
        respuesta = cliente.post(
            "/api/ingresos",
            json={"fecha": fecha, "tipo": "nomina", "monto_centavos": monto, "descripcion": "Pago de la empresa"},
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_el_pendiente_senala_el_movimiento_parecido(self, cliente, nomina_quincenal):
        manual = self._capturar_a_mano(cliente, fecha="2026-01-16")

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-01-20"}
        ).json()["ingresos"]

        assert pendientes[0]["parecido"]["id"] == manual["id"]
        assert pendientes[0]["parecido"]["monto_centavos"] == 1_500_000

    def test_sin_nada_parecido_no_senala_nada(self, cliente, nomina_quincenal):
        # Otro monto, otra descripción y fuera de la tolerancia de días.
        self._capturar_a_mano(cliente, fecha="2026-01-25", monto=99_900)

        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-01-20"}
        ).json()["ingresos"]

        assert pendientes[0]["parecido"] is None

    def test_omitir_avanza_sin_registrar_nada(self, cliente, nomina_quincenal):
        self._capturar_a_mano(cliente)

        respuesta = cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/omitir",
            params={"hoy": "2026-02-20"},
            json={"fecha": "2026-01-15"},
        )
        assert respuesta.status_code == 204

        fechas = [
            o["fecha"]
            for o in cliente.get(
                "/api/recurrentes/pendientes", params={"hoy": "2026-02-20"}
            ).json()["ingresos"]
        ]
        assert fechas == ["2026-01-31", "2026-02-15"]
        # Solo existe el que se capturó a mano.
        assert cliente.get("/api/ingresos").json()["total"] == 1

    def test_omitir_respeta_el_orden_de_mas_antiguo_a_mas_reciente(
        self, cliente, nomina_quincenal
    ):
        respuesta = cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/omitir",
            params={"hoy": "2026-02-20"},
            json={"fecha": "2026-01-31"},
        )
        assert respuesta.status_code == 400
        assert "15/01/2026" in respuesta.json()["detail"]

    def test_no_se_puede_omitir_dos_veces(self, cliente, nomina_quincenal):
        ruta = f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/omitir"
        cliente.post(ruta, params={"hoy": "2026-02-20"}, json={"fecha": "2026-01-15"})
        repetida = cliente.post(ruta, params={"hoy": "2026-02-20"}, json={"fecha": "2026-01-15"})
        assert repetida.status_code == 400

    def test_omitir_un_cobro_fijo(self, cliente, servicio_luz):
        respuesta = cliente.post(
            f"/api/gastos-recurrentes/{servicio_luz['id']}/omitir",
            params={"hoy": "2026-04-15"},
            json={"fecha": "2026-01-10"},
        )
        assert respuesta.status_code == 204
        fechas = [
            o["fecha"]
            for o in cliente.get(
                "/api/recurrentes/pendientes", params={"hoy": "2026-04-15"}
            ).json()["gastos"]
        ]
        assert fechas == ["2026-03-10"]
        assert cliente.get("/api/gastos").json()["total"] == 0

    def entra_en_enero(self, cliente):
        meses = cliente.get(
            "/api/simulador", params={"meses": 1, "hoy": "2026-01-20"}
        ).json()["meses"]
        return meses[0]["total_entra_centavos"]

    def test_el_simulador_no_cuenta_dos_veces_lo_ya_capturado(
        self, cliente, nomina_quincenal
    ):
        """Aunque el pendiente siga sin resolverse, no se proyecta encima.

        Antes, mientras no se pulsara «Ya lo registré», el Simulador sumaba lo
        capturado a mano y además la quincena proyectada: tres quincenas en
        enero, una de ellas inexistente.
        """
        self._capturar_a_mano(cliente)

        # Lo capturado a mano (15) más la quincena del 31, todavía por llegar.
        assert self.entra_en_enero(cliente) == 1_500_000 * 2

    def test_tras_omitir_la_cuenta_sigue_igual(self, cliente, nomina_quincenal):
        self._capturar_a_mano(cliente)
        cliente.post(
            f"/api/ingresos-recurrentes/{nomina_quincenal['id']}/omitir",
            params={"hoy": "2026-01-20"},
            json={"fecha": "2026-01-15"},
        )
        assert self.entra_en_enero(cliente) == 1_500_000 * 2

    def test_sin_captura_a_mano_la_quincena_vencida_si_se_proyecta(
        self, cliente, nomina_quincenal
    ):
        # Nada parecido capturado: la del 15 sigue siendo dinero por confirmar.
        assert self.entra_en_enero(cliente) == 1_500_000 * 2
