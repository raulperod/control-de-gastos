"""Pruebas de la API de presupuestos, metas de ahorro y panel principal."""

from __future__ import annotations

from datetime import date

import pytest


def _registrar_gasto(cliente, fecha: str, monto: int, etiqueta_id: int) -> None:
    respuesta = cliente.post(
        "/api/gastos",
        json={
            "fecha": fecha,
            "descripcion": "Comercio Ejemplo",
            "monto_centavos": monto,
            "metodo_pago": "efectivo",
            "etiquetas": [etiqueta_id],
        },
    )
    assert respuesta.status_code == 201, respuesta.text


class TestPresupuestos:
    def test_guardar_y_consultar_el_presupuesto_del_mes(self, cliente, etiqueta_despensa):
        respuesta = cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )
        assert respuesta.status_code == 200
        resumen = respuesta.json()
        assert resumen["total_presupuestado_centavos"] == 600_000
        assert resumen["presupuestos"][0]["etiqueta_nombre"] == "Despensa"

    def test_alerta_al_ochenta_por_ciento(self, cliente, etiqueta_despensa):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )
        _registrar_gasto(cliente, "2026-03-10", 500_000, etiqueta_despensa["id"])

        resumen = cliente.get(
            "/api/presupuestos", params={"anio": 2026, "mes": 3}
        ).json()
        renglon = resumen["presupuestos"][0]
        assert renglon["gastado_centavos"] == 500_000
        assert renglon["porcentaje"] == 83.33
        assert renglon["nivel_alerta"] == "alerta"
        assert renglon["disponible_centavos"] == 100_000

    def test_el_total_del_mes_trae_su_propio_avance_y_nivel(
        self, cliente, etiqueta_despensa, etiqueta_transporte
    ):
        """El total se clasifica en el servidor, con los mismos umbrales."""
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000},
                    {"etiqueta_id": etiqueta_transporte["id"], "monto_centavos": 400_000},
                ],
            },
        )
        # 850,000 de 1,000,000 = 85 %: por encima del umbral de alerta (80).
        _registrar_gasto(cliente, "2026-03-10", 500_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-03-11", 350_000, etiqueta_transporte["id"])

        resumen = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 3}).json()

        assert resumen["porcentaje_total"] == 85.0
        assert resumen["nivel_alerta"] == "alerta"

    def test_el_nivel_del_total_respeta_el_umbral_configurado(
        self, cliente, etiqueta_despensa
    ):
        """Subir el umbral en Ajustes tiene que mover también la barra del total.

        Antes la pantalla clasificaba el total con 80/100 fijos, así que avisaba en
        un punto distinto del que el usuario había configurado para sus etiquetas.
        """
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 100_000}
                ],
            },
        )
        _registrar_gasto(cliente, "2026-03-10", 85_000, etiqueta_despensa["id"])

        con_umbral_por_omision = cliente.get(
            "/api/presupuestos", params={"anio": 2026, "mes": 3}
        ).json()
        assert con_umbral_por_omision["nivel_alerta"] == "alerta"

        cliente.put("/api/configuracion", json={"umbral_presupuesto_alerta": 90})
        con_umbral_subido = cliente.get(
            "/api/presupuestos", params={"anio": 2026, "mes": 3}
        ).json()

        assert con_umbral_subido["porcentaje_total"] == 85.0
        assert con_umbral_subido["nivel_alerta"] == "normal"
        # Y el renglón y el total coinciden: es la misma regla aplicada dos veces.
        assert (
            con_umbral_subido["presupuestos"][0]["nivel_alerta"]
            == con_umbral_subido["nivel_alerta"]
        )

    def test_presupuesto_excedido(self, cliente, etiqueta_despensa):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )
        _registrar_gasto(cliente, "2026-03-10", 700_000, etiqueta_despensa["id"])

        renglon = cliente.get(
            "/api/presupuestos", params={"anio": 2026, "mes": 3}
        ).json()["presupuestos"][0]
        assert renglon["nivel_alerta"] == "excedido"
        assert renglon["disponible_centavos"] == 0

    def test_un_gasto_con_dos_etiquetas_reparte_su_monto(self, cliente):
        etiquetas = cliente.get("/api/etiquetas").json()
        despensa = next(e for e in etiquetas if e["nombre"] == "Despensa")
        hogar = next(e for e in etiquetas if e["nombre"] == "Hogar")

        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": despensa["id"], "monto_centavos": 100_000},
                    {"etiqueta_id": hogar["id"], "monto_centavos": 100_000},
                ],
            },
        )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Compra mixta",
                "monto_centavos": 50_001,
                "metodo_pago": "efectivo",
                "etiquetas": [despensa["id"], hogar["id"]],
            },
        )

        resumen = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 3}).json()
        gastado = {r["etiqueta_nombre"]: r["gastado_centavos"] for r in resumen["presupuestos"]}
        # El residuo de un centavo se asigna a la primera etiqueta y la suma cuadra.
        assert gastado == {"Despensa": 25_001, "Hogar": 25_000}
        assert gastado["Despensa"] + gastado["Hogar"] == 50_001

    def test_consultar_un_mes_vacio_no_crea_presupuestos(self, cliente, etiqueta_despensa):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )

        # Consultar abril no debe escribir nada: heredar es una decisión del usuario.
        abril = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 4}).json()
        assert abril["total_presupuestado_centavos"] == 0
        assert abril["presupuestos"] == []
        assert abril["hay_mes_anterior"] is True

    def test_copiar_los_presupuestos_del_mes_anterior(self, cliente, etiqueta_despensa):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )

        copiado = cliente.post(
            "/api/presupuestos/copiar-mes-anterior", json={"anio": 2026, "mes": 4}
        )
        assert copiado.status_code == 201
        assert copiado.json()["total_presupuestado_centavos"] == 600_000

    def test_no_se_copia_sobre_un_mes_que_ya_tiene_presupuestos(
        self, cliente, etiqueta_despensa
    ):
        for mes in (3, 4):
            cliente.put(
                "/api/presupuestos",
                json={
                    "anio": 2026,
                    "mes": mes,
                    "presupuestos": [
                        {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                    ],
                },
            )
        respuesta = cliente.post(
            "/api/presupuestos/copiar-mes-anterior", json={"anio": 2026, "mes": 4}
        )
        assert respuesta.status_code == 409

    def test_borrar_los_presupuestos_de_un_mes_es_definitivo(
        self, cliente, etiqueta_despensa
    ):
        cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 600_000}
                ],
            },
        )
        cliente.post("/api/presupuestos/copiar-mes-anterior", json={"anio": 2026, "mes": 4})

        # Al vaciarlos, no deben reaparecer en la siguiente consulta.
        cliente.put("/api/presupuestos", json={"anio": 2026, "mes": 4, "presupuestos": []})
        abril = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 4}).json()
        assert abril["total_presupuestado_centavos"] == 0

    def test_etiquetas_repetidas_son_rechazadas(self, cliente, etiqueta_despensa):
        respuesta = cliente.put(
            "/api/presupuestos",
            json={
                "anio": 2026,
                "mes": 3,
                "presupuestos": [
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 100_000},
                    {"etiqueta_id": etiqueta_despensa["id"], "monto_centavos": 200_000},
                ],
            },
        )
        assert respuesta.status_code == 400


class TestGastoPorEtiqueta:
    """«El mes pasado» del editor: el desglose del panel sin pedir el panel entero."""

    RUTA = "/api/presupuestos/gasto-por-etiqueta"

    def test_coincide_con_el_desglose_del_panel(
        self, cliente, etiqueta_despensa, etiqueta_transporte
    ):
        _registrar_gasto(cliente, "2026-03-10", 120_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-03-15", 30_000, etiqueta_transporte["id"])
        _registrar_gasto(cliente, "2026-03-31", 50_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-04-01", 999_999, etiqueta_despensa["id"])

        respuesta = cliente.get(self.RUTA, params={"anio": 2026, "mes": 3})

        assert respuesta.status_code == 200, respuesta.text
        panel = cliente.get(
            "/api/dashboard", params={"hoy": "2026-04-05", "anio": 2026, "mes": 3}
        ).json()
        assert respuesta.json() == panel["gastos_por_etiqueta"]
        assert [(g["etiqueta_id"], g["total_centavos"]) for g in respuesta.json()] == [
            (etiqueta_despensa["id"], 170_000),
            (etiqueta_transporte["id"], 30_000),
        ]

    def test_un_mes_sin_gastos_responde_una_lista_vacia(self, cliente):
        respuesta = cliente.get(self.RUTA, params={"anio": 2026, "mes": 3})
        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json() == []

    def test_cuenta_las_compras_a_credito_en_el_mes_en_que_se_pagan(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Supermercado Ejemplo",
                "monto_centavos": 80_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        assert respuesta.status_code == 201, respuesta.text

        meses = {
            mes: cliente.get(self.RUTA, params={"anio": 2026, "mes": mes}).json()
            for mes in range(3, 6)
        }
        panel = {
            mes: cliente.get(
                "/api/dashboard", params={"hoy": "2026-06-01", "anio": 2026, "mes": mes}
            ).json()["gastos_por_etiqueta"]
            for mes in range(3, 6)
        }
        assert meses == panel
        assert sum(g["total_centavos"] for m in meses.values() for g in m) == 80_000
        assert meses[3] == []

    @pytest.mark.parametrize("mes", [0, 13])
    def test_rechaza_un_mes_fuera_de_rango(self, cliente, mes):
        respuesta = cliente.get(self.RUTA, params={"anio": 2026, "mes": mes})
        assert respuesta.status_code == 422


class TestMetas:
    def test_crear_meta_y_registrar_aportaciones(self, cliente):
        meta = cliente.post(
            "/api/metas",
            json={
                "nombre": "Fondo de emergencia",
                "monto_objetivo_centavos": 10_000_000,
                "fecha_objetivo": "2027-01-31",
            },
        ).json()
        assert meta["porcentaje"] == 0.0

        con_aportacion = cliente.post(
            f"/api/metas/{meta['id']}/aportaciones",
            json={"fecha": "2026-08-01", "monto_centavos": 2_500_000},
        ).json()
        assert con_aportacion["total_aportado_centavos"] == 2_500_000
        assert con_aportacion["porcentaje"] == 25.0
        assert con_aportacion["restante_centavos"] == 7_500_000
        # El valor exacto del ritmo se comprueba en test_reparto_y_ritmos.py, donde
        # la fecha de referencia se inyecta y el resultado es determinista.
        assert con_aportacion["ritmo_mensual_sugerido_centavos"] > 0

    def test_alcanzar_el_objetivo_completa_la_meta(self, cliente):
        meta = cliente.post(
            "/api/metas",
            json={"nombre": "Viaje", "monto_objetivo_centavos": 100_000},
        ).json()
        completada = cliente.post(
            f"/api/metas/{meta['id']}/aportaciones",
            json={"fecha": "2026-08-01", "monto_centavos": 100_000},
        ).json()
        assert completada["estado"] == "completada"
        assert completada["restante_centavos"] == 0

    def test_eliminar_una_aportacion_reactiva_la_meta(self, cliente):
        meta = cliente.post(
            "/api/metas",
            json={"nombre": "Viaje", "monto_objetivo_centavos": 100_000},
        ).json()
        completada = cliente.post(
            f"/api/metas/{meta['id']}/aportaciones",
            json={"fecha": "2026-08-01", "monto_centavos": 100_000},
        ).json()

        revertida = cliente.delete(
            f"/api/metas/aportaciones/{completada['aportaciones'][0]['id']}"
        ).json()
        assert revertida["estado"] == "activa"
        assert revertida["total_aportado_centavos"] == 0

    def test_fecha_objetivo_en_el_pasado_es_rechazada(self, cliente):
        respuesta = cliente.post(
            "/api/metas",
            json={
                "nombre": "Meta vencida",
                "monto_objetivo_centavos": 100_000,
                "fecha_objetivo": "2020-01-01",
            },
        )
        assert respuesta.status_code == 400


class TestDashboard:
    def test_el_panel_responde_con_la_estructura_completa(self, cliente):
        panel = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()
        assert panel["hoy"] == "2026-03-15"
        assert panel["resumen"]["etiqueta_periodo"] == "mar 2026"
        assert len(panel["evolucion"]) == 12
        assert panel["evolucion"][-1]["etiqueta_periodo"] == "mar 2026"
        assert panel["evolucion"][0]["etiqueta_periodo"] == "abr 2025"

    def test_la_evolucion_coincide_con_los_agregados_mes_por_mes(
        self, cliente, sesion, etiqueta_despensa
    ):
        """La gráfica se calcula agrupando en la base; debe dar lo mismo que antes."""
        from app.servicios.consultas import (
            total_gastos_del_mes,
            total_ingresos_del_mes,
        )

        _registrar_gasto(cliente, "2026-01-10", 100_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-02-10", 250_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-03-10", 90_000, etiqueta_despensa["id"])
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-02-15", "tipo": "nomina", "monto_centavos": 500_000},
        )
        # Un crédito por descuento de nómina no debe contar en ningún mes, y uno
        # propio sí: la exclusión tiene que sobrevivir al agrupado.
        cliente.post(
            "/api/creditos",
            json={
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
            },
        )

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()
        for punto in panel["evolucion"]:
            anio, mes = punto["anio"], punto["mes"]
            assert punto["ingresos_centavos"] == total_ingresos_del_mes(
                sesion, anio, mes
            ), f"ingresos de {anio}-{mes}"
            assert punto["gastos_centavos"] == total_gastos_del_mes(
                sesion, anio, mes
            ), f"gastos de {anio}-{mes}"

    def test_la_evolucion_no_lanza_una_consulta_por_mes(self, sesion):
        """El costo de la gráfica no debe crecer con el número de meses dibujados.

        Se compara un rango de doce meses contra uno de veinticuatro: si el número
        de consultas cambiara, es que se está preguntando mes por mes.
        """
        from sqlalchemy import event

        from app.base_datos import motor
        from app.servicios.consultas import totales_por_mes

        def contar(desde: date, hasta: date) -> int:
            sentencias: list[str] = []

            def registrar(conexion, cursor, sentencia, *argumentos):  # noqa: ARG001
                sentencias.append(sentencia)

            event.listen(motor, "before_cursor_execute", registrar)
            try:
                totales_por_mes(sesion, desde, hasta)
            finally:
                event.remove(motor, "before_cursor_execute", registrar)
            return len(sentencias)

        # Abrir la transacción antes de contar: al empezar, la sesión fija la
        # identidad del usuario con una sentencia más, y solo la vería el primer
        # conteo.
        sesion.connection()
        doce = contar(date(2025, 4, 1), date(2026, 3, 31))
        veinticuatro = contar(date(2024, 4, 1), date(2026, 3, 31))
        assert doce == veinticuatro, (
            f"doblar el rango pasó de {doce} a {veinticuatro} consultas: "
            "la evolución está preguntando mes por mes"
        )

    def test_el_gasto_del_mes_viene_desglosado(
        self, cliente, tarjeta_que_paga_el_mismo_mes, etiqueta_despensa
    ):
        """Sin el desglose, el total no cuadra con lo que se ve en /gastos.

        El gasto del mes incluye las mensualidades MSI y los pagos de crédito
        propios, que no aparecen en la pantalla de gastos.
        """
        _registrar_gasto(cliente, "2026-09-10", 120_000, etiqueta_despensa["id"])
        # Corte el 5 de septiembre y pago el 20: la mensualidad se cobra en el
        # mismo mes, así que los tres componentes conviven en septiembre.
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_que_paga_el_mismo_mes["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-09-05",
            },
        )
        cliente.post(
            "/api/creditos",
            json={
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
            },
        )

        resumen = cliente.get(
            "/api/dashboard", params={"hoy": "2026-09-20"}
        ).json()["resumen"]

        assert resumen["gastos_directos_centavos"] == 120_000
        assert resumen["mensualidades_msi_centavos"] == 100_000
        assert resumen["pagos_credito_centavos"] == 758_137
        # La invariante: el desglose suma exactamente el total que se muestra.
        assert (
            resumen["gastos_directos_centavos"]
            + resumen["mensualidades_msi_centavos"]
            + resumen["pagos_credito_centavos"]
        ) == resumen["gastos_centavos"]

    def test_el_detalle_lista_uno_por_uno_los_movimientos_del_mes(
        self, cliente, tarjeta_que_paga_el_mismo_mes, etiqueta_despensa
    ):
        """Saber cuánto suma cada origen no basta: hay que poder ver qué lo compone."""
        _registrar_gasto(cliente, "2026-09-10", 120_000, etiqueta_despensa["id"])
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_que_paga_el_mismo_mes["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-09-05",
            },
        )
        cliente.post(
            "/api/creditos",
            json={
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
            },
        )

        detalle = cliente.get(
            "/api/dashboard/gasto-del-mes", params={"hoy": "2026-09-20"}
        ).json()
        resumen = cliente.get(
            "/api/dashboard", params={"hoy": "2026-09-20"}
        ).json()["resumen"]

        # La invariante que hace útil al detalle: renglón por renglón suma el total.
        assert detalle["total_centavos"] == resumen["gastos_centavos"]
        assert sum(m["monto_centavos"] for m in detalle["movimientos"]) == (
            resumen["gastos_centavos"]
        )

        por_origen = {m["origen"]: m for m in detalle["movimientos"]}
        assert set(por_origen) == {"gasto", "msi", "credito"}
        assert por_origen["msi"]["descripcion"] == "Compra Ejemplo"
        assert por_origen["msi"]["detalle"].startswith("Mensualidad 1 de 6")
        assert por_origen["credito"]["detalle"].startswith("Pago 1 de 48")
        # La mensualidad se fecha en su corte, no en el día de la compra.
        assert por_origen["msi"]["fecha"] == "2026-09-05"
        # Y trae la fecha en que se cobra, que es lo que la sitúa en este mes.
        assert por_origen["msi"]["fecha_pago"] == "2026-09-20"

    def test_el_detalle_situa_cada_movimiento_en_el_mes_en_que_se_paga(
        self, cliente, tarjeta_ejemplo
    ):
        """Corte el 31 y pago el 20: la mensualidad de septiembre se cobra en octubre."""
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-08-20",
            },
        )

        septiembre = cliente.get(
            "/api/dashboard/gasto-del-mes", params={"anio": 2026, "mes": 9}
        ).json()
        octubre = cliente.get(
            "/api/dashboard/gasto-del-mes", params={"anio": 2026, "mes": 10}
        ).json()

        # El corte cae el 30 de septiembre, pero el dinero no sale hasta el 20 de
        # octubre: contarlo en septiembre inflaba el mes que aún no se paga.
        assert [m["fecha"] for m in septiembre["movimientos"]] == ["2026-08-31"]
        assert septiembre["movimientos"][0]["fecha_pago"] == "2026-09-20"
        assert [m["fecha"] for m in octubre["movimientos"]] == ["2026-09-30"]
        assert octubre["movimientos"][0]["fecha_pago"] == "2026-10-20"
        assert octubre["total_centavos"] == 100_000

    def test_el_detalle_de_ingresos_lista_uno_por_uno(self, cliente):
        for fecha, tipo, monto, descripcion in (
            ("2026-09-15", "nomina", 1_200_000, ""),
            ("2026-09-30", "nomina", 1_450_000, ""),
            ("2026-09-20", "trabajo_extra", 300_000, "Proyecto Ejemplo"),
            ("2026-10-15", "nomina", 1_200_000, ""),
        ):
            cliente.post(
                "/api/ingresos",
                json={
                    "fecha": fecha,
                    "tipo": tipo,
                    "monto_centavos": monto,
                    "descripcion": descripcion,
                },
            )

        detalle = cliente.get(
            "/api/dashboard/ingresos-del-mes", params={"hoy": "2026-09-25"}
        ).json()
        resumen = cliente.get(
            "/api/dashboard", params={"hoy": "2026-09-25"}
        ).json()["resumen"]

        assert detalle["total_centavos"] == resumen["ingresos_centavos"]
        assert sum(m["monto_centavos"] for m in detalle["movimientos"]) == 2_950_000
        # Del más reciente al más antiguo, y sin arrastrar el ingreso de octubre.
        assert [m["fecha"] for m in detalle["movimientos"]] == [
            "2026-09-30",
            "2026-09-20",
            "2026-09-15",
        ]

    def test_una_nomina_sin_descripcion_se_identifica_por_su_tipo(self, cliente):
        """Dejar el renglón en blanco haría inútil la lista justo en la nómina."""
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-09-15", "tipo": "nomina", "monto_centavos": 1_200_000},
        )

        detalle = cliente.get(
            "/api/dashboard/ingresos-del-mes", params={"hoy": "2026-09-25"}
        ).json()

        assert detalle["movimientos"][0]["descripcion"] == "Nómina"
        assert detalle["movimientos"][0]["detalle"] == "Nómina"

    def test_el_detalle_excluye_el_descuento_de_nomina(self, cliente):
        cliente.post(
            "/api/creditos",
            json={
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
            },
        )

        detalle = cliente.get(
            "/api/dashboard/gasto-del-mes", params={"hoy": "2026-01-20"}
        ).json()

        assert detalle["movimientos"] == []
        assert detalle["total_centavos"] == 0

    def test_el_desglose_excluye_el_descuento_de_nomina(self, cliente):
        cliente.post(
            "/api/creditos",
            json={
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
            },
        )

        resumen = cliente.get(
            "/api/dashboard", params={"hoy": "2026-01-20"}
        ).json()["resumen"]

        assert resumen["pagos_credito_centavos"] == 0
        assert resumen["gastos_centavos"] == 0

    def test_el_resumen_compara_contra_el_mes_anterior(self, cliente, etiqueta_despensa):
        _registrar_gasto(cliente, "2026-02-10", 100_000, etiqueta_despensa["id"])
        _registrar_gasto(cliente, "2026-03-10", 150_000, etiqueta_despensa["id"])
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-03-15", "tipo": "nomina", "monto_centavos": 500_000},
        )

        resumen = cliente.get(
            "/api/dashboard", params={"hoy": "2026-03-20"}
        ).json()["resumen"]
        assert resumen["gastos_centavos"] == 150_000
        assert resumen["gastos_mes_anterior_centavos"] == 100_000
        assert resumen["variacion_gastos_porcentaje"] == 50.0
        assert resumen["balance_centavos"] == 350_000

    def test_las_mensualidades_msi_cuentan_en_el_mes_en_que_se_pagan(
        self, cliente, tarjeta_ejemplo
    ):
        """Corte el 31 de marzo, pago el 20 de abril: la mensualidad es de abril."""
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-03-10",
            },
        )

        marzo = cliente.get("/api/dashboard", params={"hoy": "2026-03-20"}).json()
        abril = cliente.get("/api/dashboard", params={"hoy": "2026-04-20"}).json()

        assert marzo["resumen"]["gastos_centavos"] == 0
        assert abril["resumen"]["gastos_centavos"] == 100_000
        assert abril["resumen"]["mensualidades_msi_centavos"] == 100_000

    def test_un_gasto_a_credito_cuenta_en_el_mes_en_que_se_paga(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """Comprar con la tarjeta no saca el dinero ese día, sino en la fecha límite."""
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Supermercado Ejemplo",
                "monto_centavos": 250_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )

        marzo = cliente.get("/api/dashboard", params={"hoy": "2026-03-20"}).json()
        abril = cliente.get("/api/dashboard", params={"hoy": "2026-04-25"}).json()

        assert marzo["resumen"]["gastos_centavos"] == 0
        assert abril["resumen"]["gastos_directos_centavos"] == 250_000
        # El desglose por etiqueta tiene que moverse con él, o la dona del panel
        # sumaría un mes distinto del que muestra la cifra de arriba.
        assert [e["total_centavos"] for e in abril["gastos_por_etiqueta"]] == [250_000]
        assert marzo["gastos_por_etiqueta"] == []

    def test_un_gasto_en_efectivo_cuenta_el_dia_de_su_fecha(
        self, cliente, etiqueta_despensa
    ):
        """En efectivo el dinero sale en el acto: no hay nada que desplazar."""
        _registrar_gasto(cliente, "2026-03-10", 250_000, etiqueta_despensa["id"])

        marzo = cliente.get("/api/dashboard", params={"hoy": "2026-03-20"}).json()
        abril = cliente.get("/api/dashboard", params={"hoy": "2026-04-25"}).json()

        assert marzo["resumen"]["gastos_centavos"] == 250_000
        assert abril["resumen"]["gastos_centavos"] == 0

    def test_el_presupuesto_se_consume_en_el_mes_en_que_se_paga(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """El presupuesto tiene que contar lo mismo que el panel, o vuelven a discrepar."""
        for mes in (3, 4):
            cliente.put(
                "/api/presupuestos",
                json={
                    "anio": 2026,
                    "mes": mes,
                    "presupuestos": [
                        {
                            "etiqueta_id": etiqueta_despensa["id"],
                            "monto_centavos": 500_000,
                        }
                    ],
                },
            )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Supermercado Ejemplo",
                "monto_centavos": 250_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )

        marzo = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 3}).json()
        abril = cliente.get("/api/presupuestos", params={"anio": 2026, "mes": 4}).json()

        assert marzo["presupuestos"][0]["gastado_centavos"] == 0
        assert abril["presupuestos"][0]["gastado_centavos"] == 250_000

    def test_una_tarjeta_con_dos_deudas_aparece_dos_veces_en_los_pagos(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """El corte cerrado sin pagar y el corte en curso vencen en meses distintos.

        Antes solo se mostraba el más urgente, así que el pago del mes siguiente
        desaparecía del panel justo cuando había que apartar el dinero.
        """
        # Corte el 31, pago el 20. Una compra de febrero vence el 20 de marzo y otra
        # de marzo vence el 20 de abril: dos deudas vivas a la vez.
        for fecha, monto in (("2026-02-10", 300_000), ("2026-03-10", 450_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Supermercado Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "credito",
                    "tarjeta_id": tarjeta_ejemplo["id"],
                    "etiquetas": [etiqueta_despensa["id"]],
                },
            )

        pagos = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()[
            "pagos_proximos"
        ]

        assert [(p["fecha_limite_pago"], p["monto_centavos"]) for p in pagos] == [
            ("2026-03-20", 300_000),
            ("2026-04-20", 450_000),
        ]
        assert [p["es_saldo_anterior"] for p in pagos] == [True, False]

    def test_cada_corte_cerrado_sin_pagar_es_su_propio_renglon(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """Dos cortes vencidos no pueden esconderse tras la fecha del último.

        Sumados en un solo pago con la fecha límite del corte más reciente,
        quedaban en «el mes que viene» y sin marca de vencido.
        """
        # Corte el 31, pago el 20. Enero vence el 20 de febrero; febrero, el 20
        # de marzo. El 15 de marzo, enero ya venció y febrero todavía no.
        for fecha, monto in (("2026-01-10", 100_000), ("2026-02-10", 250_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Supermercado Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "credito",
                    "tarjeta_id": tarjeta_ejemplo["id"],
                    "etiquetas": [etiqueta_despensa["id"]],
                },
            )

        panel = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()

        assert [
            (p["fecha_limite_pago"], p["monto_centavos"], p["vencido"])
            for p in panel["pagos_proximos"]
        ] == [
            ("2026-02-20", 100_000, True),
            ("2026-03-20", 250_000, False),
        ]
        # La tarjeta se marca vencida aunque el último corte vaya al corriente.
        assert panel["tarjetas"][0]["saldo_anterior_vencido"] is True

    def test_el_pago_de_dentro_de_dos_meses_no_entra_en_el_mes_que_viene(self, cliente):
        """El panel solo reparte «este mes» y «el mes que viene».

        Con el día límite antes que el de corte, el corte en curso se paga dos
        meses después: el 27 de septiembre, lo comprado tras el corte del 20 cierra
        el 20 de octubre y se paga el 10 de noviembre. Ese pago aparecía en la
        columna del mes que viene, que es octubre.
        """
        tarjeta = cliente.post(
            "/api/tarjetas",
            json={
                "alias": "Tarjeta Ejemplo",
                "banco": "Banco Ficticio",
                "dia_corte": 20,
                "dia_limite_pago": 10,
                "limite_credito_centavos": 5_000_000,
            },
        ).json()
        for fecha, monto in (("2026-09-15", 300_000), ("2026-09-25", 450_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Supermercado Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "credito",
                    "tarjeta_id": tarjeta["id"],
                },
            )

        pagos = cliente.get("/api/dashboard", params={"hoy": "2026-09-27"}).json()[
            "pagos_proximos"
        ]

        # La compra del 15 cerró el 20 de septiembre y se paga el 10 de octubre;
        # la del 25 se paga el 10 de noviembre y todavía no le toca al panel.
        assert [(p["fecha_limite_pago"], p["monto_centavos"]) for p in pagos] == [
            ("2026-10-10", 300_000),
        ]

    def test_las_tarjetas_se_ordenan_por_urgencia_de_pago(self, cliente):
        for alias, dia_corte, dia_limite in (
            ("Lejana", 28, 25),
            ("Urgente", 5, 2),
        ):
            cliente.post(
                "/api/tarjetas",
                json={
                    "alias": alias,
                    "banco": "Banco Ficticio",
                    "dia_corte": dia_corte,
                    "dia_limite_pago": dia_limite,
                    "limite_credito_centavos": 1_000_000,
                },
            )
        panel = cliente.get("/api/dashboard", params={"hoy": "2026-03-01"}).json()
        assert [t["tarjeta"]["alias"] for t in panel["tarjetas"]] == ["Urgente", "Lejana"]


class TestConfiguracion:
    def test_leer_umbrales_por_omision(self, cliente):
        configuracion = cliente.get("/api/configuracion").json()
        assert configuracion["umbral_utilizacion_medio"] == 30
        assert configuracion["umbral_utilizacion_alto"] == 70

    def test_actualizar_umbrales(self, cliente):
        respuesta = cliente.put(
            "/api/configuracion",
            json={"umbral_utilizacion_medio": 25, "umbral_utilizacion_alto": 60},
        )
        assert respuesta.status_code == 200
        assert respuesta.json()["umbral_utilizacion_medio"] == 25

    def test_umbral_medio_mayor_al_alto_es_rechazado(self, cliente):
        respuesta = cliente.put(
            "/api/configuracion",
            json={"umbral_utilizacion_medio": 80, "umbral_utilizacion_alto": 60},
        )
        assert respuesta.status_code == 400


class TestPanelDeOtroMes:
    """Consultar otro mes cambia el resumen, no lo que se debe hoy."""

    def test_el_resumen_es_del_mes_pedido_y_los_pagos_siguen_siendo_de_hoy(
        self, cliente, tarjeta_ejemplo
    ):
        for fecha, monto in (("2026-02-10", 30_000), ("2026-03-10", 70_000)):
            cliente.post(
                "/api/gastos",
                json={"fecha": fecha, "descripcion": "Tienda Ejemplo", "monto_centavos": monto, "metodo_pago": "debito"},
            )
        cliente.post(
            "/api/gastos",
            json={"fecha": "2026-03-12", "descripcion": "Tienda Ejemplo", "monto_centavos": 40_000, "metodo_pago": "credito", "tarjeta_id": tarjeta_ejemplo["id"]},
        )

        hoy = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()
        febrero = cliente.get(
            "/api/dashboard", params={"hoy": "2026-03-15", "anio": 2026, "mes": 2}
        ).json()

        assert (hoy["resumen"]["anio"], hoy["resumen"]["mes"]) == (2026, 3)
        assert (febrero["resumen"]["anio"], febrero["resumen"]["mes"]) == (2026, 2)
        assert febrero["resumen"]["gastos_centavos"] == 30_000
        assert febrero["pagos_proximos"] == hoy["pagos_proximos"]

    def test_rechaza_un_mes_invalido(self, cliente):
        respuesta = cliente.get("/api/dashboard", params={"anio": 2026, "mes": 13})
        assert respuesta.status_code == 422


class TestProximoPagoDeTarjeta:
    """Cada tarjeta dice qué pagar y para cuándo, separado de lo ya vencido."""

    def _comprar(self, cliente, tarjeta, fecha, monto):
        cliente.post(
            "/api/gastos",
            json={"fecha": fecha, "descripcion": "Supermercado Ejemplo", "monto_centavos": monto, "metodo_pago": "credito", "tarjeta_id": tarjeta["id"]},
        )

    def test_separa_lo_vencido_del_proximo_pago(self, cliente, tarjeta_ejemplo):
        # Corte el 31, pago el 20. El 15 de marzo, el corte de enero ya venció
        # y el de febrero vence el 20 de marzo.
        self._comprar(cliente, tarjeta_ejemplo, "2026-01-10", 100_000)
        self._comprar(cliente, tarjeta_ejemplo, "2026-02-10", 250_000)
        self._comprar(cliente, tarjeta_ejemplo, "2026-03-10", 40_000)

        tarjeta = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()["tarjetas"][0]

        assert tarjeta["saldo_vencido_centavos"] == 100_000
        # El próximo es el de febrero, no el del corte en curso que vence en abril.
        assert tarjeta["proximo_pago_centavos"] == 250_000
        assert tarjeta["proximo_pago_fecha"] == "2026-03-20"
        assert tarjeta["proximo_pago_es_corte_en_curso"] is False
        assert tarjeta["pago_para_no_generar_intereses_centavos"] == 40_000

    def test_sin_cortes_pendientes_el_proximo_es_el_corte_en_curso(self, cliente, tarjeta_ejemplo):
        self._comprar(cliente, tarjeta_ejemplo, "2026-03-10", 40_000)

        tarjeta = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()["tarjetas"][0]

        assert tarjeta["saldo_vencido_centavos"] == 0
        assert tarjeta["proximo_pago_centavos"] == 40_000
        assert tarjeta["proximo_pago_fecha"] == "2026-04-20"
        assert tarjeta["proximo_pago_es_corte_en_curso"] is True

    def test_sin_deuda_no_hay_proximo_pago(self, cliente, tarjeta_ejemplo):
        tarjeta = cliente.get("/api/dashboard", params={"hoy": "2026-03-15"}).json()["tarjetas"][0]
        assert tarjeta["proximo_pago_centavos"] is None


class TestEditarMeta:
    def test_editar_nombre_objetivo_y_quitar_la_fecha(self, cliente):
        meta = cliente.post(
            "/api/metas",
            json={"nombre": "Viaje de ejemplo", "monto_objetivo_centavos": 1_000_000, "fecha_objetivo": "2027-01-01"},
        ).json()

        editada = cliente.put(
            f"/api/metas/{meta['id']}",
            json={"nombre": "Viaje ficticio", "monto_objetivo_centavos": 2_000_000, "fecha_objetivo": None},
        ).json()

        assert editada["nombre"] == "Viaje ficticio"
        assert editada["monto_objetivo_centavos"] == 2_000_000
        assert editada["fecha_objetivo"] is None

    def test_un_nulo_en_un_campo_obligatorio_no_lo_borra(self, cliente):
        meta = cliente.post(
            "/api/metas", json={"nombre": "Viaje de ejemplo", "monto_objetivo_centavos": 1_000_000}
        ).json()
        editada = cliente.put(f"/api/metas/{meta['id']}", json={"nombre": None}).json()
        assert editada["nombre"] == "Viaje de ejemplo"
