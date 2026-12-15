"""Pruebas de las cajas de ahorro y del simulador.

Todos los datos son ficticios. Lo que más se defiende aquí es que **nada se cuente
dos veces**: es el riesgo propio de un simulador que mezcla lo ya registrado con lo
proyectado, y el defecto que haría inútil la cifra.
"""

from __future__ import annotations

import pytest


@pytest.fixture
def caja(cliente) -> dict:
    """Caja ficticia al 9 % anual que abona el día 1."""
    respuesta = cliente.post(
        "/api/ahorro",
        json={
            "nombre": "Caja Ficticia",
            "banco": "Banco Ficticio",
            "tasa_anual_bps": 900,
            "dia_rendimiento": 1,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _mover(cliente, caja_id: int, fecha: str, monto: int, *, entra: bool):
    """Meter o sacar dinero de la caja: una transferencia desde o hacia fuera."""
    return cliente.post(
        "/api/cuentas/transferencias",
        json={
            "origen_id": None if entra else caja_id,
            "destino_id": caja_id if entra else None,
            "fecha": fecha,
            "monto_centavos": monto,
        },
    )


def _caja_leida(cliente, caja_id: int) -> dict:
    cajas = cliente.get("/api/ahorro").json()["cajas"]
    return next(caja for caja in cajas if caja["id"] == caja_id)


def _aportar(cliente, caja_id: int, fecha: str, monto: int) -> dict:
    respuesta = _mover(cliente, caja_id, fecha, monto, entra=True)
    assert respuesta.status_code == 204, respuesta.text
    return _caja_leida(cliente, caja_id)


def _retirar(cliente, caja_id: int, fecha: str, monto: int) -> dict:
    respuesta = _mover(cliente, caja_id, fecha, monto, entra=False)
    assert respuesta.status_code == 204, respuesta.text
    return _caja_leida(cliente, caja_id)


class TestCajaDeAhorro:
    def test_el_saldo_sale_de_los_movimientos(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 5_000_000)
        actualizada = _aportar(cliente, caja["id"], "2026-02-15", 1_000_000)
        assert actualizada["saldo_centavos"] == 6_000_000
        assert actualizada["total_aportado_centavos"] == 6_000_000

    def test_un_retiro_baja_el_saldo(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 5_000_000)
        assert _retirar(cliente, caja["id"], "2026-02-01", 2_000_000)["saldo_centavos"] == 3_000_000

    def test_no_se_puede_retirar_mas_de_lo_que_hay(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 100_000)
        respuesta = _mover(cliente, caja["id"], "2026-02-01", 200_000, entra=False)
        assert respuesta.status_code == 409
        assert "saldo" in respuesta.json()["detail"]

    def test_ya_no_hay_aportaciones_ni_retiros_sueltos(self, cliente, caja):
        """Meter o sacar dinero es una transferencia; el rendimiento, una confirmación.

        Si la ruta vieja siguiera, un rendimiento podría quedar sin su ingreso del
        mes y una aportación, sin la otra cuenta de la transferencia.
        """
        for tipo in ("aportacion", "retiro", "rendimiento"):
            respuesta = cliente.post(
                f"/api/ahorro/{caja['id']}/movimientos",
                json={"fecha": "2026-02-01", "tipo": tipo, "monto_centavos": 1_000},
            )
            assert respuesta.status_code in (404, 405)
        assert _caja_leida(cliente, caja["id"])["saldo_centavos"] == 0

    def test_el_rendimiento_estimado_descuenta_el_isr(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-01-20"}).json()
        # 9 % anual sobre 100,000 = 750.00 al mes; el ISR por omisión (0.50 %
        # anual sobre el capital) retiene 41.67.
        assert resumen["cajas"][0]["rendimiento_mensual_estimado_centavos"] == 70_833
        assert resumen["tasa_isr_bps"] == 50

    def test_nombres_repetidos_se_rechazan(self, cliente, caja):
        respuesta = cliente.post(
            "/api/ahorro",
            json={"nombre": caja["nombre"], "banco": "Otro Banco Ficticio"},
        )
        assert respuesta.status_code == 400


class TestConfirmarRendimiento:
    def test_confirmar_crea_el_ingreso_y_sube_el_saldo(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)

        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 70_000},
        )
        assert respuesta.status_code == 201, respuesta.text
        assert respuesta.json()["saldo_centavos"] == 10_070_000

        ingresos = cliente.get("/api/ingresos", params={"tipo": "rendimiento"}).json()
        assert ingresos["total"] == 1
        assert ingresos["elementos"][0]["monto_centavos"] == 70_000
        assert ingresos["total_centavos"] == 70_000

    def test_el_rendimiento_cuenta_como_ingreso_del_mes(self, cliente, caja):
        """Es el punto de la funcionalidad: ingreso pasivo que suma al mes."""
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 70_000},
        )

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-02-10"}).json()
        assert panel["resumen"]["ingresos_centavos"] == 70_000

    def test_se_confirman_del_mas_antiguo_al_mas_reciente(self, cliente, caja):
        """`ultimo_rendimiento` es una sola marca de agua, como en recurrentes."""
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-04-10"}).json()
        pendientes = resumen["pendientes"]
        assert [p["fecha"] for p in pendientes] == ["2026-02-01", "2026-03-01", "2026-04-01"]

        # Saltarse el primero borraría los anteriores sin que nada avisara.
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-04-01", "monto_centavos": 70_000},
        )
        assert respuesta.status_code == 400
        assert "01/02/2026" in respuesta.json()["detail"]

    def test_una_fecha_sin_pendiente_se_rechaza(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-15", "monto_centavos": 70_000},
        )
        assert respuesta.status_code == 400

    def test_consultar_los_pendientes_no_escribe_nada(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        for _ in range(3):
            cliente.get("/api/ahorro", params={"hoy": "2026-04-10"})
        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-04-10"}).json()
        assert len(resumen["pendientes"]) == 3
        assert resumen["cajas"][0]["saldo_centavos"] == 10_000_000
        assert cliente.get("/api/ingresos").json()["total"] == 0

    def test_borrar_el_rendimiento_borra_su_ingreso(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        actualizada = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 70_000},
        ).json()
        movimiento = next(
            m for m in actualizada["movimientos"] if m["tipo"] == "rendimiento"
        )

        cliente.delete(f"/api/ahorro/movimientos/{movimiento['id']}")

        # Ni el ingreso ni el saldo conservan rastro, y vuelve a ofrecerse.
        assert cliente.get("/api/ingresos").json()["total"] == 0
        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-10"}).json()
        assert resumen["cajas"][0]["saldo_centavos"] == 10_000_000
        assert [p["fecha"] for p in resumen["pendientes"]] == ["2026-02-01"]

    def test_el_rendimiento_se_calcula_sobre_el_saldo_de_su_fecha(self, cliente, caja):
        """Aportar en marzo no puede hacer que el abono de febrero rinda más."""
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        _aportar(cliente, caja["id"], "2026-03-15", 90_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-04-10"}).json()
        por_fecha = {p["fecha"]: p for p in resumen["pendientes"]}
        assert por_fecha["2026-02-01"]["saldo_base_centavos"] == 10_000_000
        assert por_fecha["2026-04-01"]["saldo_base_centavos"] == 100_000_000


class TestAbonoDiario:
    """Cajas que abonan todos los días, que es como funcionan las digitales."""

    def _caja_diaria(self, cliente, tasa=900):
        respuesta = cliente.post(
            "/api/ahorro",
            json={
                "nombre": "Caja Diaria",
                "banco": "Banco Ficticio",
                "tasa_anual_bps": tasa,
                "periodicidad_abono": "diario",
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_el_periodo_cierra_el_ultimo_dia_de_cada_mes(self, cliente):
        """Con abono diario no hay «un día»: se corta a fin de mes, como el banco."""
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-01-10", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-04-05"}).json()
        assert [p["fecha"] for p in resumen["pendientes"]] == [
            "2026-01-31",
            "2026-02-28",
            "2026-03-31",
        ]

    def test_un_mes_mas_largo_rinde_mas_que_uno_corto(self, cliente):
        """Enero paga 31 días y febrero 28: el abono diario lo nota."""
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2025-12-31", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-04-05"}).json()
        por_fecha = {p["fecha"]: p for p in resumen["pendientes"]}
        assert por_fecha["2026-01-31"]["bruto_centavos"] > por_fecha["2026-02-28"]["bruto_centavos"]
        assert por_fecha["2026-03-31"]["bruto_centavos"] > por_fecha["2026-02-28"]["bruto_centavos"]

    def test_solo_rinden_los_dias_que_el_dinero_estuvo(self, cliente):
        """Depositar el día 28 no puede rendir como si hubiera estado todo enero."""
        temprano = self._caja_diaria(cliente)
        _aportar(cliente, temprano["id"], "2026-01-01", 10_000_000)

        tarde = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Tardia", "banco": "Banco Ficticio",
                  "tasa_anual_bps": 900, "periodicidad_abono": "diario"},
        ).json()
        _aportar(cliente, tarde["id"], "2026-01-28", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-05"}).json()
        por_caja = {p["caja_ahorro_id"]: p for p in resumen["pendientes"]}
        assert por_caja[temprano["id"]]["bruto_centavos"] > (
            por_caja[tarde["id"]]["bruto_centavos"] * 5
        )

    def test_rinde_distinto_que_la_misma_caja_al_mes(self, cliente):
        """Misma tasa y mismo saldo, cálculo distinto: contar días no es dividir entre doce."""
        diaria = self._caja_diaria(cliente)
        _aportar(cliente, diaria["id"], "2025-12-31", 10_000_000)
        mensual = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Mensual", "banco": "Banco Ficticio",
                  "tasa_anual_bps": 900, "dia_rendimiento": 31},
        ).json()
        _aportar(cliente, mensual["id"], "2025-12-31", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-05"}).json()
        por_caja = {p["caja_ahorro_id"]: p for p in resumen["pendientes"] if p["fecha"] == "2026-01-31"}
        # Enero tiene 31 días, más que el doceavo de 30.42 que asume el mensual.
        assert por_caja[diaria["id"]]["bruto_centavos"] > por_caja[mensual["id"]]["bruto_centavos"]

    def test_confirmar_avanza_al_siguiente_cierre(self, cliente):
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-01-10", 10_000_000)

        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-01-31", "monto_centavos": 60_000},
        )
        assert respuesta.status_code == 201, respuesta.text

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-03-05"}).json()
        assert [p["fecha"] for p in resumen["pendientes"]] == ["2026-02-28"]

    def test_el_simulador_usa_el_calculo_diario(self, cliente):
        """La proyección y el listado de pendientes no pueden discrepar."""
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-01-10", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-03-05"}).json()
        del_listado = sum(
            p["neto_centavos"] for p in resumen["pendientes"] if p["fecha"].startswith("2026-02")
        )
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-02-01", "meses": 1}
        ).json()
        assert simulacion["meses"][0]["rendimientos_centavos"] == del_listado

    def test_ensena_lo_generado_antes_de_que_cierre_el_mes(self, cliente):
        """El saldo solo se mueve al confirmar, y el cierre es mensual.

        Sin esto la pantalla se quedaba inmóvil entre el día 1 y el 31 de una caja
        que en realidad crece todos los días, y parecía que no estaba rindiendo.
        """
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()
        leida = resumen["cajas"][0]

        assert resumen["pendientes"] == [], "aún no cierra el mes"
        assert leida["saldo_centavos"] == 2_500_000, "el saldo no se mueve solo"
        # …pero lo generado en esos días ya se ve.
        assert leida["rendimiento_en_curso_centavos"] > 0
        assert leida["rendimiento_en_curso_desde"] == "2026-08-15"
        assert resumen["rendimiento_en_curso_total_centavos"] == (
            leida["rendimiento_en_curso_centavos"]
        )

    def test_el_saldo_estimado_es_el_que_tiene_el_banco(self, cliente):
        """El banco abona a diario: su saldo de hoy ya trae ese interés dentro.

        El saldo registrado va por detrás a propósito, porque solo sube al
        confirmar. Sin esta cifra la caja siempre se veía por debajo de lo que
        muestra la aplicación del banco, y no habia forma de cotejarlas.
        """
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)

        leida = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()["cajas"][0]
        assert leida["saldo_centavos"] == 2_500_000
        assert leida["saldo_estimado_centavos"] == (
            leida["saldo_centavos"] + leida["rendimiento_en_curso_centavos"]
        )
        assert leida["saldo_estimado_centavos"] > leida["saldo_centavos"]

    def test_una_caja_mensual_estima_lo_mismo_que_tiene_registrado(self, cliente, caja):
        """Sin abono diario no hay nada acreditado de mas: las dos cifras coinciden."""
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)
        leida = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()["cajas"][0]
        assert leida["saldo_estimado_centavos"] == leida["saldo_centavos"]

    def test_lo_generado_crece_con_los_dias(self, cliente):
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)

        def en_curso(hoy):
            r = cliente.get("/api/ahorro", params={"hoy": hoy}).json()
            return r["cajas"][0]["rendimiento_en_curso_centavos"]

        assert en_curso("2026-08-18") < en_curso("2026-08-25") < en_curso("2026-08-30")

    def test_al_confirmar_el_cierre_lo_en_curso_se_reinicia(self, cliente):
        """Lo confirmado pasa al saldo; el contador arranca de nuevo."""
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-07-15", 2_500_000)

        antes = cliente.get("/api/ahorro", params={"hoy": "2026-08-05"}).json()["cajas"][0]
        assert antes["rendimiento_en_curso_centavos"] > 0

        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-07-31", "monto_centavos": 5_000},
        )

        despues = cliente.get("/api/ahorro", params={"hoy": "2026-08-05"}).json()["cajas"][0]
        assert despues["saldo_centavos"] == 2_505_000
        # El contador arranca el día siguiente al cierre confirmado, sin arrastrar
        # nada de julio…
        assert despues["rendimiento_en_curso_desde"] == "2026-08-01"
        # …y genera un poco más que antes, porque lo confirmado entró al saldo y
        # ahora también rinde. Eso es componer entre periodos.
        assert (
            despues["rendimiento_en_curso_centavos"]
            > antes["rendimiento_en_curso_centavos"]
        )

    def test_una_caja_mensual_no_ensena_nada_en_curso(self, cliente, caja):
        """No hay nada acreditado a media cuenta: mostrarlo inventaría precisión."""
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)
        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()
        assert resumen["cajas"][0]["rendimiento_en_curso_centavos"] == 0
        assert resumen["cajas"][0]["rendimiento_en_curso_desde"] is None

    def test_se_puede_cortar_cualquier_dia_sin_esperar_al_cierre(self, cliente):
        """Es el punto de la funcionalidad: cotejar con el banco cuando se quiera.

        El importe del banco rara vez coincide al centavo con el calculado, así que
        hay que poder ajustarlo el día que se revisa, no solo el 31.
        """
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)

        antes = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()["cajas"][0]
        assert antes["saldo_centavos"] == 2_500_000

        # Se registra un importe distinto del calculado: el que dice el banco.
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-08-18"},
            json={"fecha": "2026-08-18", "monto_centavos": 3_000},
        )
        assert respuesta.status_code == 201, respuesta.text
        assert respuesta.json()["saldo_centavos"] == 2_503_000

    def test_el_generado_se_puede_consultar_a_una_fecha(self, cliente):
        """La cifra propuesta tiene que seguir al día que se elija para el corte."""
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)

        al_18 = cliente.get(
            f"/api/ahorro/{caja['id']}/generado", params={"hasta": "2026-08-18"}
        ).json()
        al_25 = cliente.get(
            f"/api/ahorro/{caja['id']}/generado", params={"hasta": "2026-08-25"}
        ).json()

        assert al_18["neto_centavos"] < al_25["neto_centavos"]
        assert al_18["fecha"] == "2026-08-18"

    def test_no_se_puede_registrar_dos_veces_el_mismo_tramo(self, cliente):
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)
        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-08-18"},
            json={"fecha": "2026-08-18", "monto_centavos": 3_000},
        )

        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-08-20"},
            json={"fecha": "2026-08-18", "monto_centavos": 3_000},
        )
        assert respuesta.status_code == 400
        assert "18/08/2026" in respuesta.json()["detail"]

    def test_no_se_puede_registrar_una_fecha_futura(self, cliente):
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-08-18"},
            json={"fecha": "2026-08-25", "monto_centavos": 3_000},
        )
        assert respuesta.status_code == 400
        assert "futura" in respuesta.json()["detail"]

    def test_tras_cortar_el_generado_arranca_de_cero(self, cliente):
        caja = self._caja_diaria(cliente)
        _aportar(cliente, caja["id"], "2026-08-15", 2_500_000)
        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-08-18"},
            json={"fecha": "2026-08-18", "monto_centavos": 3_000},
        )

        # El mismo día del corte no queda nada corriendo: el tramo siguiente
        # empieza mañana, así que el estimado y el registrado coinciden.
        mismo_dia = cliente.get("/api/ahorro", params={"hoy": "2026-08-18"}).json()["cajas"][0]
        assert mismo_dia["rendimiento_en_curso_centavos"] == 0
        assert mismo_dia["saldo_estimado_centavos"] == mismo_dia["saldo_centavos"]

        # Y al día siguiente vuelve a correr, contando desde el 19.
        despues = cliente.get("/api/ahorro", params={"hoy": "2026-08-21"}).json()["cajas"][0]
        assert despues["rendimiento_en_curso_desde"] == "2026-08-19"
        assert despues["rendimiento_en_curso_centavos"] > 0

    def test_una_caja_mensual_sigue_exigiendo_sus_cierres(self, cliente, caja):
        """La libertad de cortar cualquier día es solo del abono diario."""
        _aportar(cliente, caja["id"], "2026-01-15", 2_500_000)
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-02-15"},
            json={"fecha": "2026-02-10", "monto_centavos": 3_000},
        )
        assert respuesta.status_code == 400
        assert "pendiente" in respuesta.json()["detail"]

    def test_se_puede_cambiar_de_mensual_a_diario(self, cliente, caja):
        respuesta = cliente.put(
            f"/api/ahorro/{caja['id']}", json={"periodicidad_abono": "diario"}
        )
        assert respuesta.status_code == 200
        assert respuesta.json()["periodicidad_abono"] == "diario"

    def test_una_periodicidad_desconocida_se_rechaza(self, cliente):
        respuesta = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Rara", "banco": "Banco Ficticio",
                  "periodicidad_abono": "quincenal"},
        )
        assert respuesta.status_code == 422


class TestBaseDelRendimiento:
    """Qué saldo se considera que generó el rendimiento de una fecha."""

    def test_lo_aportado_el_mismo_dia_del_abono_no_rinde(self, cliente, caja):
        """Ese dinero no estuvo en la cuenta durante el periodo que se paga.

        Contarlo triplicaba la base cuando se depositaba el día del corte, y el
        simulador arrastraba la cifra inflada a todos los meses siguientes.
        """
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        _aportar(cliente, caja["id"], "2026-02-01", 20_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-01"}).json()
        pendiente = next(
            p for p in resumen["pendientes"] if p["fecha"] == "2026-02-01"
        )
        assert pendiente["saldo_base_centavos"] == 10_000_000

    def test_lo_aportado_el_dia_anterior_si_rinde(self, cliente, caja):
        """La frontera es el día del abono, no un margen arbitrario."""
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        _aportar(cliente, caja["id"], "2026-01-31", 20_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-01"}).json()
        pendiente = next(
            p for p in resumen["pendientes"] if p["fecha"] == "2026-02-01"
        )
        assert pendiente["saldo_base_centavos"] == 30_000_000

    def test_un_retiro_el_mismo_dia_tampoco_baja_la_base(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        _retirar(cliente, caja["id"], "2026-02-01", 9_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2026-02-01"}).json()
        pendiente = next(
            p for p in resumen["pendientes"] if p["fecha"] == "2026-02-01"
        )
        assert pendiente["saldo_base_centavos"] == 10_000_000


class TestOrdenAlBorrarRendimientos:
    def test_no_se_puede_borrar_uno_de_en_medio(self, cliente, caja):
        """Se borran del más reciente al más antiguo.

        `ultimo_rendimiento` es una sola marca de agua: borrar uno de en medio la
        dejaba en el más nuevo que quedaba y el mes borrado desaparecía sin aviso,
        sin forma de volver a registrarlo.
        """
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        for fecha in ("2026-02-01", "2026-03-01", "2026-04-01"):
            cliente.post(
                f"/api/ahorro/{caja['id']}/rendimientos",
                json={"fecha": fecha, "monto_centavos": 70_000},
            )

        estado = cliente.get("/api/ahorro", params={"hoy": "2026-04-10"}).json()
        marzo = next(
            m
            for m in estado["cajas"][0]["movimientos"]
            if m["tipo"] == "rendimiento" and m["fecha"] == "2026-03-01"
        )

        respuesta = cliente.delete(f"/api/ahorro/movimientos/{marzo['id']}")
        assert respuesta.status_code == 400
        assert "01/04/2026" in respuesta.json()["detail"]

    def test_borrando_en_orden_cada_mes_vuelve_a_ofrecerse(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        for fecha in ("2026-02-01", "2026-03-01"):
            cliente.post(
                f"/api/ahorro/{caja['id']}/rendimientos",
                json={"fecha": fecha, "monto_centavos": 70_000},
            )

        estado = cliente.get("/api/ahorro", params={"hoy": "2026-03-10"}).json()
        marzo = next(
            m
            for m in estado["cajas"][0]["movimientos"]
            if m["tipo"] == "rendimiento" and m["fecha"] == "2026-03-01"
        )
        cliente.delete(f"/api/ahorro/movimientos/{marzo['id']}")

        tras = cliente.get("/api/ahorro", params={"hoy": "2026-03-10"}).json()
        assert [p["fecha"] for p in tras["pendientes"]] == ["2026-03-01"]


class TestCajaSinRendimientoNeto:
    def test_una_caja_sin_tasa_no_se_queda_atascada(self, cliente):
        """Con neto cero o negativo hay que poder cerrar el mes igual.

        Antes se rechazaba cualquier importe no positivo, así que una caja sin tasa
        acumulaba pendientes que nunca se podían confirmar.
        """
        caja = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Sin Tasa", "banco": "Banco Ficticio",
                  "tasa_anual_bps": 0, "dia_rendimiento": 1},
        ).json()
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)

        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 0},
        )
        assert respuesta.status_code == 201, respuesta.text

        # Avanza la marca de agua sin inventar un ingreso de cero pesos.
        assert cliente.get("/api/ingresos").json()["total"] == 0
        tras = cliente.get("/api/ahorro", params={"hoy": "2026-02-10"}).json()
        assert tras["pendientes"] == []
        assert tras["cajas"][0]["saldo_centavos"] == 10_000_000

    def test_un_importe_negativo_se_sigue_rechazando(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        respuesta = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": -100},
        )
        assert respuesta.status_code == 400


class TestFechasLimite:
    def test_el_dia_31_se_recorta_a_fin_de_mes(self, cliente):
        """Igual que los cortes de tarjeta: 31-ene → 28-feb → 31-mar."""
        caja = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Fin de Mes", "banco": "Banco Ficticio",
                  "tasa_anual_bps": 900, "dia_rendimiento": 31},
        ).json()
        _aportar(cliente, caja["id"], "2027-01-15", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2027-04-10"}).json()
        assert [p["fecha"] for p in resumen["pendientes"]] == [
            "2027-01-31",
            "2027-02-28",
            "2027-03-31",
        ]

    def test_febrero_bisiesto_da_el_dia_29(self, cliente):
        caja = cliente.post(
            "/api/ahorro",
            json={"nombre": "Caja Bisiesta", "banco": "Banco Ficticio",
                  "tasa_anual_bps": 900, "dia_rendimiento": 31},
        ).json()
        _aportar(cliente, caja["id"], "2028-01-15", 10_000_000)

        resumen = cliente.get("/api/ahorro", params={"hoy": "2028-03-10"}).json()
        assert "2028-02-29" in [p["fecha"] for p in resumen["pendientes"]]

    def test_el_calendario_cruza_el_fin_de_anio(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-11-15", 10_000_000)
        resumen = cliente.get("/api/ahorro", params={"hoy": "2027-01-10"}).json()
        assert [p["fecha"] for p in resumen["pendientes"]] == [
            "2026-12-01",
            "2027-01-01",
        ]


class TestBordesDelSaldo:
    def test_un_retiro_por_el_saldo_exacto_deja_la_caja_en_cero(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 500_000)
        leida = _retirar(cliente, caja["id"], "2026-02-01", 500_000)
        assert leida["saldo_centavos"] == 0
        assert leida["rendimiento_mensual_estimado_centavos"] == 0

    def test_eliminar_la_caja_la_desactiva_y_conserva_los_ingresos(self, cliente, caja):
        """Son ingresos como cualquier otro: borrarlos cambiaría meses cerrados.

        Se elimina por la ruta de cuentas, que con movimientos solo desactiva. La
        vieja de ahorro intentaba borrarla y respondía 500 si algo la usaba.
        """
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 70_000},
        )

        assert cliente.delete(f"/api/ahorro/{caja['id']}").status_code == 405
        assert cliente.get(f"/api/cuentas/{caja['id']}/eliminacion").json() == {
            "accion": "desactivar"
        }
        assert cliente.delete(f"/api/cuentas/{caja['id']}").status_code == 204
        assert _caja_leida(cliente, caja["id"])["activa"] is False

        assert cliente.get("/api/ingresos").json()["total"] == 1
        panel = cliente.get("/api/dashboard", params={"hoy": "2026-02-10"}).json()
        assert panel["resumen"]["ingresos_centavos"] == 70_000


class TestSimulador:
    def test_avisa_si_no_hay_ingresos_recurrentes(self, cliente):
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-15", "meses": 1}
        ).json()
        assert simulacion["tiene_ingresos_recurrentes"] is False

    def test_con_una_nomina_activa_hay_ingresos_recurrentes(self, cliente):
        plantilla = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina Ejemplo",
                "tipo": "nomina",
                "monto_centavos": 1_000_000,
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": "2026-03-01",
            },
        ).json()
        consulta = lambda: cliente.get(  # noqa: E731
            "/api/simulador", params={"hoy": "2026-03-15", "meses": 1}
        ).json()
        assert consulta()["tiene_ingresos_recurrentes"] is True

        cliente.put(f"/api/ingresos-recurrentes/{plantilla['id']}", json={"activa": False})
        assert consulta()["tiene_ingresos_recurrentes"] is False

    def test_un_mes_sin_nada_queda_en_cero(self, cliente):
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-15", "meses": 1}
        ).json()
        assert simulacion["meses"][0]["disponible_centavos"] == 0

    def test_suma_ingresos_y_resta_salidas(self, cliente, etiqueta_despensa):
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-03-05", "tipo": "nomina", "monto_centavos": 2_000_000},
        )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 500_000,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )

        mes = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-15", "meses": 1}
        ).json()["meses"][0]
        assert mes["total_entra_centavos"] == 2_000_000
        assert mes["total_sale_centavos"] == 500_000
        assert mes["disponible_centavos"] == 1_500_000

    def test_un_gasto_a_credito_no_se_cuenta_dos_veces(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """El riesgo central del simulador.

        Un gasto con tarjeta sale del bolsillo una sola vez, en la fecha límite de
        su corte. Si además se sumara el pago registrado a la tarjeta, el mismo
        dinero aparecería dos veces y el simulador diría que se debe el doble.
        """
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 300_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        # Y se paga la tarjeta: el pago no es un gasto nuevo.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-04-20", "monto_centavos": 300_000},
        )

        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 3}
        ).json()
        total = sum(m["total_sale_centavos"] for m in simulacion["meses"])
        assert total == 300_000, "el gasto a crédito se contó más de una vez"

        # Y sale en abril, que es cuando vence el corte del 31 de marzo.
        por_mes = {m["etiqueta_periodo"]: m for m in simulacion["meses"]}
        assert por_mes["mar 2026"]["total_sale_centavos"] == 0
        assert por_mes["abr 2026"]["total_sale_centavos"] == 300_000

    def test_una_nomina_confirmada_no_se_proyecta_ademas(self, cliente):
        """Lo confirmado existe como ingreso; proyectarlo también lo duplicaría."""
        plantilla = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina Ejemplo",
                "tipo": "nomina",
                "monto_centavos": 1_000_000,
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": "2026-03-01",
            },
        ).json()

        # Sin confirmar nada: las dos quincenas de marzo se proyectan.
        antes = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 1}
        ).json()["meses"][0]
        assert antes["ingresos_proyectados_centavos"] == 2_000_000
        assert antes["ingresos_registrados_centavos"] == 0

        respuesta = cliente.post(
            f"/api/ingresos-recurrentes/{plantilla['id']}/confirmar",
            json={"fecha": "2026-03-15", "monto_centavos": 1_000_000},
        )
        assert respuesta.status_code in (200, 201), respuesta.text

        despues = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 1}
        ).json()["meses"][0]
        assert despues["ingresos_registrados_centavos"] == 1_000_000
        assert despues["ingresos_proyectados_centavos"] == 1_000_000
        # El total no cambia: lo confirmado se movió de una columna a la otra.
        assert despues["total_entra_centavos"] == antes["total_entra_centavos"]

    def test_el_rendimiento_confirmado_no_se_proyecta_ademas(self, cliente, caja):
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)

        antes = cliente.get(
            "/api/simulador", params={"hoy": "2026-02-01", "meses": 1}
        ).json()["meses"][0]
        assert antes["rendimientos_centavos"] > 0
        assert antes["ingresos_registrados_centavos"] == 0

        cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            json={"fecha": "2026-02-01", "monto_centavos": 70_000},
        )

        despues = cliente.get(
            "/api/simulador", params={"hoy": "2026-02-01", "meses": 1}
        ).json()["meses"][0]
        assert despues["ingresos_registrados_centavos"] == 70_000
        assert despues["rendimientos_centavos"] == 0

    def test_el_acumulado_es_la_suma_corrida_de_los_meses(self, cliente):
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-03-05", "tipo": "bono", "monto_centavos": 1_000_000},
        )
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 3}
        ).json()

        corrido = 0
        for mes in simulacion["meses"]:
            corrido += mes["disponible_centavos"]
            assert mes["acumulado_centavos"] == corrido

    def test_un_gasto_fijo_a_credito_se_proyecta_cuando_se_paga(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """La proyección usa la misma regla que la realidad.

        Si proyectara el gasto en el mes del cobro y al confirmarlo se moviera al
        mes del pago, la simulación se contradiría sola.
        """
        cliente.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Servicio Ejemplo",
                "monto_centavos": 100_000,
                "periodicidad": "mensual",
                "dia_cobro": 10,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiqueta_id": etiqueta_despensa["id"],
                "fecha_inicio": "2026-03-01",
            },
        )

        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 2}
        ).json()
        por_mes = {m["etiqueta_periodo"]: m for m in simulacion["meses"]}
        # Corte el 31, pago el 20: el cobro del 10 de marzo se paga el 20 de abril.
        assert por_mes["mar 2026"]["salidas_proyectadas_centavos"] == 0
        assert por_mes["abr 2026"]["salidas_proyectadas_centavos"] == 100_000

    def test_avisa_cuantos_meses_cierran_en_negativo(self, cliente, etiqueta_despensa):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 500_000,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 2}
        ).json()
        assert simulacion["meses_en_negativo"] == 1
        assert simulacion["peor_mes"] == "mar 2026"

    def test_el_saldo_en_ahorro_va_aparte_del_flujo(self, cliente, caja):
        """Lo guardado es un colchón, no dinero que llegue este mes."""
        _aportar(cliente, caja["id"], "2026-01-15", 10_000_000)
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-03-01", "meses": 1}
        ).json()
        assert simulacion["saldo_en_ahorro_centavos"] == 10_000_000
        assert simulacion["meses"][0]["ingresos_registrados_centavos"] == 0

    def test_rechaza_un_horizonte_fuera_de_rango(self, cliente):
        assert cliente.get("/api/simulador", params={"meses": 0}).status_code == 422
        assert cliente.get("/api/simulador", params={"meses": 13}).status_code == 422

    def test_el_horizonte_maximo_cubre_un_anio_completo(self, cliente):
        """Doce meses cruzan el fin de año: es donde falla la aritmética floja."""
        simulacion = cliente.get(
            "/api/simulador", params={"hoy": "2026-08-15", "meses": 12}
        ).json()
        assert len(simulacion["meses"]) == 12
        assert simulacion["meses"][0]["etiqueta_periodo"] == "ago 2026"
        assert simulacion["meses"][-1]["etiqueta_periodo"] == "jul 2027"

    def test_sin_meses_proyecta_seis(self, cliente):
        assert len(cliente.get("/api/simulador").json()["meses"]) == 6
