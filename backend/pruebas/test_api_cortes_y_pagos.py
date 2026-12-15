"""Pruebas de los escenarios donde un error se traduce en un saldo mal mostrado.

Cubren la reubicación de gastos entre periodos, los pagos que marcan mensualidades
de varias compras, el aislamiento entre tarjetas y las aristas de la fecha del corte
que se salda. Todos los datos son ficticios.
"""

from __future__ import annotations

import pytest


@pytest.fixture
def segunda_tarjeta(cliente) -> dict:
    """Otra tarjeta ficticia con el mismo día de corte que la del fixture base."""
    respuesta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Secundaria",
            "banco": "Banco Imaginario",
            "dia_corte": 31,
            "dia_limite_pago": 20,
            "limite_credito_centavos": 3_000_000,
            "color": "#ea580c",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _crear_compra(cliente, tarjeta_id: int, descripcion: str, monto: int, meses: int, fecha: str):
    respuesta = cliente.post(
        "/api/msi",
        json={
            "tarjeta_id": tarjeta_id,
            "descripcion": descripcion,
            "monto_total_centavos": monto,
            "num_meses": meses,
            "fecha_compra": fecha,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


class TestDesglosePorEtiquetaDelPeriodo:
    """En qué se fue lo que carga a un corte, para la dona de la tarjeta."""

    def _gasto(self, cliente, tarjeta_id, monto, etiquetas, fecha="2026-03-10"):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": fecha,
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": monto,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_id,
                "etiquetas": etiquetas,
            },
        )
        assert respuesta.status_code == 201, respuesta.text

    def test_reparte_el_corte_entre_sus_etiquetas_con_porcentajes(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa, etiqueta_transporte
    ):
        self._gasto(cliente, tarjeta_ejemplo["id"], 300_000, [etiqueta_despensa["id"]])
        self._gasto(cliente, tarjeta_ejemplo["id"], 100_000, [etiqueta_transporte["id"]])

        periodo = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        ).json()

        por_etiqueta = periodo["por_etiqueta"]
        assert [(e["nombre"], e["total_centavos"], e["porcentaje"]) for e in por_etiqueta] == [
            ("Despensa", 300_000, 75.0),
            ("Transporte", 100_000, 25.0),
        ]
        # La dona no puede sumar más ni menos que lo que carga al corte.
        assert sum(e["total_centavos"] for e in por_etiqueta) == (
            periodo["total_gastos_centavos"] + periodo["total_mensualidades_centavos"]
        )

    def test_las_mensualidades_msi_heredan_las_etiquetas_de_su_compra(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        respuesta = cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 600_000,
                "num_meses": 6,
                "fecha_compra": "2026-03-10",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        assert respuesta.status_code == 201, respuesta.text

        periodo = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        ).json()

        assert [(e["nombre"], e["total_centavos"]) for e in periodo["por_etiqueta"]] == [
            ("Despensa", 100_000)
        ]

    def test_un_pago_a_la_tarjeta_no_entra_en_el_reparto(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """Un abono baja la deuda; no es gasto y contarlo falsearía la dona."""
        self._gasto(cliente, tarjeta_ejemplo["id"], 300_000, [etiqueta_despensa["id"]])
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-03-15", "monto_centavos": 200_000},
        )

        periodo = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        ).json()

        assert periodo["total_pagos_centavos"] == 200_000
        assert [e["total_centavos"] for e in periodo["por_etiqueta"]] == [300_000]

    def test_un_gasto_sin_etiqueta_se_agrupa_en_vez_de_desaparecer(
        self, cliente, tarjeta_ejemplo
    ):
        self._gasto(cliente, tarjeta_ejemplo["id"], 250_000, [])

        periodo = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        ).json()

        assert [(e["nombre"], e["etiqueta_id"]) for e in periodo["por_etiqueta"]] == [
            ("Sin etiqueta", None)
        ]

    def test_un_gasto_con_dos_etiquetas_reparte_sin_perder_centavos(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa, etiqueta_transporte
    ):
        # Impar a propósito: el residuo tiene que sumarse a la primera etiqueta.
        self._gasto(
            cliente,
            tarjeta_ejemplo["id"],
            100_001,
            [etiqueta_despensa["id"], etiqueta_transporte["id"]],
        )

        periodo = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        ).json()

        assert sum(e["total_centavos"] for e in periodo["por_etiqueta"]) == 100_001


class TestGastoQueCambiaDePeriodo:
    """El periodo de un gasto se calcula, no se almacena: editarlo debe reubicarlo."""

    def test_editar_la_fecha_mueve_el_gasto_al_periodo_siguiente(
        self, cliente, tarjeta_ejemplo
    ):
        creado = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-31",
                "descripcion": "Compra del último día del corte",
                "monto_centavos": 150_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        ).json()

        marzo = f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-03-31"
        abril = f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-04-30"

        assert cliente.get(marzo).json()["total_gastos_centavos"] == 150_000
        assert cliente.get(abril).json()["total_gastos_centavos"] == 0

        # Un solo día después: el gasto pertenece al siguiente periodo de corte.
        cliente.put(
            f"/api/gastos/{creado['id']}",
            json={
                "fecha": "2026-04-01",
                "descripcion": "Compra del último día del corte",
                "monto_centavos": 150_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )

        assert cliente.get(marzo).json()["total_gastos_centavos"] == 0
        assert cliente.get(abril).json()["total_gastos_centavos"] == 150_000

    def test_el_resumen_refleja_el_cambio_de_periodo(self, cliente, tarjeta_ejemplo):
        creado = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-31",
                "descripcion": "Compra a reubicar",
                "monto_centavos": 150_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        ).json()

        resumen = f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen"
        antes = cliente.get(resumen, params={"hoy": "2026-03-20"}).json()
        assert antes["gastos_periodo_centavos"] == 150_000

        cliente.put(
            f"/api/gastos/{creado['id']}",
            json={
                "fecha": "2026-04-01",
                "descripcion": "Compra a reubicar",
                "monto_centavos": 150_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )

        assert (
            cliente.get(resumen, params={"hoy": "2026-03-20"}).json()[
                "gastos_periodo_centavos"
            ]
            == 0
        )
        assert (
            cliente.get(resumen, params={"hoy": "2026-04-20"}).json()[
                "gastos_periodo_centavos"
            ]
            == 150_000
        )


class TestPagoConVariasCompras:
    def test_el_pago_cubre_las_mensualidades_de_todas_las_compras_del_corte(
        self, cliente, tarjeta_ejemplo
    ):
        primera = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra A (ejemplo)", 600_000, 6, "2026-06-10"
        )
        segunda = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra B (ejemplo)", 300_000, 3, "2026-06-20"
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-06-15"}
        ).json()
        assert resumen["mensualidades_periodo_centavos"] == 200_000
        assert resumen["pago_para_no_generar_intereses_centavos"] == 200_000

        pago = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 200_000,
                "marcar_mensualidades_del_corte": True,
            },
        ).json()
        assert pago["mensualidades_cubiertas"] == 2

        assert cliente.get(f"/api/msi/{primera['id']}").json()[
            "saldo_pendiente_centavos"
        ] == 500_000
        assert cliente.get(f"/api/msi/{segunda['id']}").json()[
            "saldo_pendiente_centavos"
        ] == 200_000

    def test_el_pago_de_una_tarjeta_no_toca_las_mensualidades_de_otra(
        self, cliente, tarjeta_ejemplo, segunda_tarjeta
    ):
        propia = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra propia", 600_000, 6, "2026-06-10"
        )
        ajena = _crear_compra(
            cliente, segunda_tarjeta["id"], "Compra ajena", 600_000, 6, "2026-06-10"
        )

        pago = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
            },
        ).json()
        assert pago["mensualidades_cubiertas"] == 1

        assert cliente.get(f"/api/msi/{propia['id']}").json()[
            "saldo_pendiente_centavos"
        ] == 500_000
        # La compra de la otra tarjeta queda intacta.
        assert cliente.get(f"/api/msi/{ajena['id']}").json()[
            "saldo_pendiente_centavos"
        ] == 600_000


class TestPagoSinMarcarMensualidades:
    def test_no_marca_nada_cuando_no_se_pide(self, cliente, tarjeta_ejemplo):
        compra = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )

        pago = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-05", "monto_centavos": 100_000},
        ).json()
        assert pago["mensualidades_cubiertas"] == 0

        detalle = cliente.get(f"/api/msi/{compra['id']}").json()
        assert detalle["mensualidades_pagadas"] == 0
        assert detalle["saldo_pendiente_centavos"] == 600_000
        assert detalle["estado"] == "activa"

    def test_el_pago_salda_el_corte_anterior_y_no_el_que_esta_abierto(
        self, cliente, tarjeta_ejemplo
    ):
        """Pagar en julio salda el estado de cuenta de junio, no el de julio.

        Es lo normal: el corte cierra y se paga durante el periodo siguiente. Antes
        el abono se descontaba además del corte en curso, así que el mismo dinero
        saldaba dos cortes.
        """
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-05", "monto_centavos": 100_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-07-15"}
        ).json()
        assert resumen["pagos_periodo_centavos"] == 100_000
        assert resumen["mensualidades_periodo_centavos"] == 100_000
        # El corte de junio queda saldado...
        assert resumen["saldo_corte_anterior_centavos"] == 0
        # ...y la mensualidad de julio sigue debiéndose entera.
        assert resumen["pago_para_no_generar_intereses_centavos"] == 100_000

    def test_un_pago_que_no_cubre_la_deuda_vieja_no_abona_al_corte_nuevo(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """El mismo dinero no puede saldar la deuda vieja y además el corte nuevo.

        Con deuda anterior sin cubrir, la tarjeta aparecía sin nada que pagar en el
        corte en curso y se caía de los pagos por venir del panel.
        """
        # Corte 31, pago 20. Un gasto grande en junio queda facturado el 30/06.
        for fecha, monto in (("2026-06-10", 500_000), ("2026-07-10", 300_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Comercio Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "credito",
                    "tarjeta_id": tarjeta_ejemplo["id"],
                    "etiquetas": [etiqueta_despensa["id"]],
                },
            )
        # Se abona menos de lo que debía el corte de junio.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-15", "monto_centavos": 200_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-07-20"}
        ).json()

        assert resumen["saldo_corte_anterior_centavos"] == 300_000
        # El gasto de julio se debe entero: el abono se fue en el corte de junio.
        assert resumen["pago_para_no_generar_intereses_centavos"] == 300_000

    def test_lo_pagado_de_mas_si_adelanta_el_corte_en_curso(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        """Saldada la deuda vieja, el excedente sí baja lo que cierra el corte."""
        for fecha, monto in (("2026-06-10", 500_000), ("2026-07-10", 300_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Comercio Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "credito",
                    "tarjeta_id": tarjeta_ejemplo["id"],
                    "etiquetas": [etiqueta_despensa["id"]],
                },
            )
        # Se paga junio entero y 120,000 de más.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-15", "monto_centavos": 620_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-07-20"}
        ).json()

        assert resumen["saldo_corte_anterior_centavos"] == 0
        assert resumen["pago_para_no_generar_intereses_centavos"] == 180_000


class TestCorteQueSeSalda:
    def test_un_pago_el_dia_del_corte_salda_ese_corte_y_no_el_anterior(
        self, cliente, tarjeta_ejemplo
    ):
        # Regla inclusiva: pagar el 31 de julio salda el corte del 31 de julio.
        compra = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-31",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
            },
        )

        detalle = cliente.get(f"/api/msi/{compra['id']}").json()
        por_numero = {m["numero"]: m for m in detalle["mensualidades"]}
        assert por_numero[1]["pagada"] is False  # corte del 30 de junio
        assert por_numero[2]["pagada"] is True  # corte del 31 de julio

    def test_se_puede_indicar_el_corte_a_saldar_de_forma_explicita(
        self, cliente, tarjeta_ejemplo
    ):
        compra = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-07-31",
            },
        )

        detalle = cliente.get(f"/api/msi/{compra['id']}").json()
        por_numero = {m["numero"]: m for m in detalle["mensualidades"]}
        assert por_numero[1]["pagada"] is False
        assert por_numero[2]["pagada"] is True


class TestDeudaQueSobreviveAlCorte:
    """Lo que se compró y no se pagó sigue debiéndose, aunque pase el corte.

    La deuda utilizada se calculaba solo con los gastos del periodo en curso, así
    que al cruzar el corte un gasto sin pagar desaparecía de la línea de crédito y
    la tarjeta se veía como si no se debiera nada.
    """

    def _gasto(self, cliente, tarjeta_id, fecha, monto):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": fecha,
                "descripcion": "Compra Ejemplo",
                "monto_centavos": monto,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_id,
            },
        )
        assert respuesta.status_code == 201, respuesta.text

    def test_un_gasto_sin_pagar_sigue_contando_tras_el_corte(
        self, cliente, tarjeta_ejemplo
    ):
        # La tarjeta del fixture corta el 31. El gasto cae en el corte de agosto.
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)

        antes = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-20"}
        ).json()
        assert antes["deuda_utilizada_centavos"] == 500_000

        # Pasa el corte sin haber pagado nada: se sigue debiendo lo mismo.
        despues = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-09-05"}
        ).json()
        assert despues["gastos_periodo_centavos"] == 0
        assert despues["deuda_utilizada_centavos"] == 500_000
        assert despues["credito_disponible_centavos"] == 5_000_000 - 500_000

    def test_pagar_baja_la_deuda_aunque_el_gasto_sea_de_otro_periodo(
        self, cliente, tarjeta_ejemplo
    ):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-09-03", "monto_centavos": 500_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-09-05"}
        ).json()
        assert resumen["deuda_utilizada_centavos"] == 0

    def test_la_deuda_cuadra_con_la_suma_de_movimientos(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-09-18", 300_000)
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-09-19", "monto_centavos": 300_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-09-20"}
        ).json()
        assert resumen["deuda_utilizada_centavos"] == 800_000 - 300_000

    def test_un_pago_que_cubre_mensualidades_no_se_descuenta_dos_veces(
        self, cliente, tarjeta_ejemplo
    ):
        # Compra a 6 meses de $6,000.00: mensualidades de $1,000.00.
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        antes = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-07-05"}
        ).json()
        assert antes["deuda_utilizada_centavos"] == 600_000

        # Pagar la mensualidad del corte la marca como pagada: el saldo MSI baja
        # $1,000.00. Restar además el pago completo la descontaría dos veces.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-15",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-06-30",
            },
        )

        despues = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-07-20"}
        ).json()
        assert despues["saldo_msi_pendiente_centavos"] == 500_000
        assert despues["deuda_utilizada_centavos"] == 500_000


class TestDetalleDeDosCortes:
    """El detalle debe dejar ver qué compone cada corte, el cerrado y el abierto."""

    def test_el_detalle_separa_los_tres_origenes_en_su_corte(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        # Un gasto suelto, una mensualidad MSI y un gasto fijo confirmado, todos
        # a la misma tarjeta. La tarjeta corta el 31.
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-06-12",
                "descripcion": "Compra suelta",
                "monto_centavos": 40_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra a meses", 600_000, 6, "2026-06-10"
        )
        plantilla = cliente.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Servicio de internet",
                "monto_centavos": 70_000,
                "periodicidad": "mensual",
                "dia_cobro": 20,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
                "etiqueta_id": etiqueta_despensa["id"],
                "fecha_inicio": "2026-06-01",
            },
        ).json()
        cliente.post(
            f"/api/gastos-recurrentes/{plantilla['id']}/confirmar",
            json={"fecha": "2026-06-20", "monto_centavos": 70_000},
        )

        detalle = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/2026-06-30"
        ).json()

        descripciones = {g["descripcion"] for g in detalle["gastos"]}
        assert descripciones == {"Compra suelta", "Servicio de internet"}
        # El gasto fijo se distingue, aunque cuente igual que cualquier otro.
        por_descripcion = {g["descripcion"]: g for g in detalle["gastos"]}
        assert por_descripcion["Servicio de internet"]["es_recurrente"] is True
        assert por_descripcion["Compra suelta"]["es_recurrente"] is False

        assert len(detalle["mensualidades"]) == 1
        assert detalle["total_gastos_centavos"] == 110_000
        assert detalle["total_mensualidades_centavos"] == 100_000
        # El pie tiene que ser la suma de los renglones que el propio detalle lista.
        assert detalle["total_cargado_centavos"] == 210_000

    def test_el_resumen_dice_cual_es_el_corte_anterior(self, cliente, tarjeta_ejemplo):
        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        assert resumen["fecha_corte_actual"] == "2026-08-31"
        assert resumen["fecha_corte_anterior"] == "2026-07-31"
        # Y ese corte se puede pedir con la misma ruta de detalle.
        anterior = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/periodos/"
            f"{resumen['fecha_corte_anterior']}"
        )
        assert anterior.status_code == 200


class TestDesgloseDeCortesPendientes:
    """El saldo arrastrado abarca todos los cortes cerrados, no solo el último.

    Sin desglosarlo, el aviso de la tarjeta no cuadraba con el detalle del corte
    anterior y no había forma de saber de dónde salía la diferencia.
    """

    def _gasto(self, cliente, tarjeta_id, fecha, monto, descripcion):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": fecha,
                "descripcion": descripcion,
                "monto_centavos": monto,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_id,
            },
        )

    def test_desglosa_cada_corte_que_sigue_debiendo(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-05-12", 30_000, "Mayo")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-06-12", 45_000, "Junio")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-07-12", 70_000, "Julio")

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        cortes = resumen["cortes_pendientes"]
        assert [(c["fecha_corte"], c["saldo_centavos"]) for c in cortes] == [
            ("2026-05-31", 30_000),
            ("2026-06-30", 45_000),
            ("2026-07-31", 70_000),
        ]

    def test_el_desglose_suma_exactamente_el_saldo(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-05-12", 30_000, "Mayo")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-06-12", 45_000, "Junio")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-07-12", 70_000, "Julio")

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        suma = sum(c["saldo_centavos"] for c in resumen["cortes_pendientes"])
        assert suma == resumen["saldo_corte_anterior_centavos"]

    def test_los_pagos_saldan_primero_el_corte_mas_viejo(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-05-12", 30_000, "Mayo")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-06-12", 45_000, "Junio")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-07-12", 70_000, "Julio")
        # Alcanza para mayo entero y una parte de junio.
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-08-05", "monto_centavos": 50_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        cortes = resumen["cortes_pendientes"]
        assert [(c["fecha_corte"], c["saldo_centavos"]) for c in cortes] == [
            ("2026-06-30", 25_000),
            ("2026-07-31", 70_000),
        ]
        assert sum(c["saldo_centavos"] for c in cortes) == (
            resumen["saldo_corte_anterior_centavos"]
        )

    def test_sin_deuda_el_desglose_va_vacio(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-05-12", 30_000, "Mayo")
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-06-05", "monto_centavos": 30_000},
        )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        assert resumen["cortes_pendientes"] == []
        assert resumen["saldo_corte_anterior_centavos"] == 0

    def test_marca_como_vencidos_los_que_ya_pasaron_su_fecha_limite(
        self, cliente, tarjeta_ejemplo
    ):
        # Corte 31/05 con límite el 20/06; corte 31/07 con límite el 20/08.
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-05-12", 30_000, "Mayo")
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-07-12", 70_000, "Julio")

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2026-08-10"}
        ).json()

        por_corte = {c["fecha_corte"]: c for c in resumen["cortes_pendientes"]}
        assert por_corte["2026-05-31"]["vencido"] is True
        assert por_corte["2026-07-31"]["vencido"] is False


class TestPagoQueNoCubreLasMensualidades:
    """Marcar mensualidades exige que el pago las cubra.

    La deuda de la línea confía en la marca `pagada`, así que permitir marcarlas
    con un abono simbólico borraba deuda real: con once pagos de un peso, una
    compra de $12,000.00 llegaba a reportar $1,000.00 de deuda, y el saldo del
    corte anterior salía mayor que la deuda total, que es imposible.
    """

    def test_un_pago_menor_a_las_mensualidades_es_rechazado(
        self, cliente, tarjeta_ejemplo
    ):
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-15",
                "monto_centavos": 100,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-06-30",
            },
        )

        assert respuesta.status_code == 400
        assert "no alcanza a cubrir" in respuesta.json()["detail"]
        assert "$1,000.00" in respuesta.json()["detail"]

    def test_ese_pago_si_se_registra_sin_marcar(self, cliente, tarjeta_ejemplo):
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-15", "monto_centavos": 100},
        )

        assert respuesta.status_code == 201
        assert respuesta.json()["mensualidades_cubiertas"] == 0

    def test_un_pago_que_cubre_de_sobra_si_marca(self, cliente, tarjeta_ejemplo):
        # El pago incluye la mensualidad y además algo de gastos del periodo.
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-15",
                "monto_centavos": 150_000,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-06-30",
            },
        )

        assert respuesta.status_code == 201
        assert respuesta.json()["mensualidades_cubiertas"] == 1

    def test_la_deuda_nunca_queda_por_debajo_del_saldo_ya_facturado(
        self, cliente, tarjeta_ejemplo
    ):
        # La contradicción que destapó la auditoría: el saldo de cortes cerrados
        # no puede superar a la deuda total, porque es una parte de ella.
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 1_200_000, 12, "2026-01-10"
        )
        compra = cliente.get("/api/msi").json()[0]
        for mensualidad in compra["mensualidades"][:6]:
            cliente.post(
                f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
                json={
                    "fecha": mensualidad["fecha_corte"],
                    "monto_centavos": 100,
                    "marcar_mensualidades_del_corte": True,
                    "fecha_corte": mensualidad["fecha_corte"],
                },
            )

        resumen = cliente.get(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen", params={"hoy": "2027-01-15"}
        ).json()
        assert (
            resumen["saldo_corte_anterior_centavos"]
            <= resumen["deuda_utilizada_centavos"]
        )


class TestSaldoDelCorteAnterior:
    """Lo ya facturado en cortes pasados y todavía sin pagar.

    Es dinero que se debe **ahora**, no en el corte que viene. Sin distinguirlo, al
    pasar el corte la tarjeta decía «no tienes nada que pagar» aunque se arrastrara
    el estado de cuenta anterior completo.
    """

    def _gasto(self, cliente, tarjeta_id, fecha, monto):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": fecha,
                "descripcion": "Compra Ejemplo",
                "monto_centavos": monto,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_id,
            },
        )

    def _resumen(self, cliente, tarjeta_id, hoy):
        return cliente.get(
            f"/api/tarjetas/{tarjeta_id}/resumen", params={"hoy": hoy}
        ).json()

    def test_antes_del_corte_no_hay_saldo_anterior(self, cliente, tarjeta_ejemplo):
        # La tarjeta corta el 31. Este gasto pertenece al corte que aún no cierra.
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-08-20")
        assert resumen["saldo_corte_anterior_centavos"] == 0
        assert resumen["pago_para_no_generar_intereses_centavos"] == 500_000

    def test_tras_el_corte_sin_pagar_aparece_como_saldo_anterior(
        self, cliente, tarjeta_ejemplo
    ):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-09-10")
        # El corte del 31/08 ya cerró y nadie pagó.
        assert resumen["saldo_corte_anterior_centavos"] == 500_000
        # El corte nuevo no tiene cargos propios todavía.
        assert resumen["pago_para_no_generar_intereses_centavos"] == 0

    def test_pagarlo_lo_deja_en_cero(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-09-05", "monto_centavos": 500_000},
        )

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-09-10")
        assert resumen["saldo_corte_anterior_centavos"] == 0

    def test_un_pago_parcial_deja_el_resto(self, cliente, tarjeta_ejemplo):
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-09-05", "monto_centavos": 200_000},
        )

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-09-10")
        assert resumen["saldo_corte_anterior_centavos"] == 300_000

    def test_avisa_cuando_ya_paso_la_fecha_limite(self, cliente, tarjeta_ejemplo):
        # Corte 31/08, límite de pago el 20/09.
        self._gasto(cliente, tarjeta_ejemplo["id"], "2026-08-10", 500_000)

        antes = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-09-10")
        assert antes["saldo_anterior_vencido"] is False
        assert antes["fecha_limite_pago_anterior"] == "2026-09-20"

        despues = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-09-25")
        assert despues["saldo_anterior_vencido"] is True

    def test_las_mensualidades_ya_facturadas_cuentan_en_el_saldo_anterior(
        self, cliente, tarjeta_ejemplo
    ):
        # Compra a 6 meses el 10/06: la primera mensualidad se carga al corte 30/06.
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-07-10")
        # Solo la mensualidad de junio está facturada; las otras cinco no.
        assert resumen["saldo_corte_anterior_centavos"] == 100_000

    def test_pagar_la_mensualidad_facturada_salda_el_corte_anterior(
        self, cliente, tarjeta_ejemplo
    ):
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-15",
                "monto_centavos": 100_000,
                "marcar_mensualidades_del_corte": True,
                "fecha_corte": "2026-06-30",
            },
        )

        resumen = self._resumen(cliente, tarjeta_ejemplo["id"], "2026-07-20")
        assert resumen["saldo_corte_anterior_centavos"] == 0


class TestListadoDePagos:
    def test_incluye_cuantas_mensualidades_cubrio_cada_pago(self, cliente, tarjeta_ejemplo):
        _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-07-05",
                "monto_centavos": 100_000,
                "nota": "Pago del corte de junio",
                "marcar_mensualidades_del_corte": True,
            },
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-08-05", "monto_centavos": 50_000, "nota": "Abono suelto"},
        )

        pagos = cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json()
        assert [p["fecha"] for p in pagos] == ["2026-08-05", "2026-07-05"]
        assert pagos[0]["mensualidades_cubiertas"] == 0
        assert pagos[0]["nota"] == "Abono suelto"
        assert pagos[1]["mensualidades_cubiertas"] == 1

    def test_una_tarjeta_sin_pagos_devuelve_una_lista_vacia(self, cliente, tarjeta_ejemplo):
        assert cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json() == []


class TestPagoQueSaldaVariosCortes:
    """«Registrar pagos atrasados»: un solo pago que marca las mensualidades de
    todos los cortes hasta una fecha, para no registrarlas corte por corte."""

    def _compras(self, cliente, tarjeta_id) -> tuple[dict, dict]:
        # Cortes del 30 de junio y del 31 de julio: A carga en los dos y B solo en
        # el de julio. Los dos cortes suman $3,000.00 de mensualidades.
        primera = _crear_compra(
            cliente, tarjeta_id, "Compra A (ejemplo)", 600_000, 6, "2026-06-10"
        )
        segunda = _crear_compra(
            cliente, tarjeta_id, "Compra B (ejemplo)", 300_000, 3, "2026-07-10"
        )
        return primera, segunda

    def test_marca_las_mensualidades_de_todos_los_cortes_hasta_la_fecha(
        self, cliente, tarjeta_ejemplo
    ):
        primera, segunda = self._compras(cliente, tarjeta_ejemplo["id"])

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-08-20",
                "monto_centavos": 300_000,
                "marcar_mensualidades_hasta": "2026-07-31",
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        pago = respuesta.json()
        assert pago["mensualidades_cubiertas"] == 3

        def por_numero(compra):
            detalle = cliente.get(f"/api/msi/{compra['id']}").json()
            return {m["numero"]: m for m in detalle["mensualidades"]}

        a, b = por_numero(primera), por_numero(segunda)
        assert a[1]["pago_tarjeta_id"] == pago["id"]  # corte del 30 de junio
        assert a[2]["pago_tarjeta_id"] == pago["id"]  # corte del 31 de julio
        assert b[1]["pago_tarjeta_id"] == pago["id"]  # corte del 31 de julio
        assert all(m["pagada"] for m in (a[1], a[2], b[1]))
        # Lo que cae después de la fecha límite queda intacto.
        assert a[3]["pagada"] is False and a[3]["pago_tarjeta_id"] is None
        assert b[2]["pagada"] is False and b[2]["pago_tarjeta_id"] is None

    def test_un_monto_menor_a_lo_pendiente_se_rechaza_sin_guardar_nada(
        self, cliente, tarjeta_ejemplo
    ):
        primera, segunda = self._compras(cliente, tarjeta_ejemplo["id"])
        # Una compra normal en el corte de julio: lo pendiente de los dos cortes
        # ya no son solo las mensualidades, sino $3,500.00.
        gasto = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-07-20",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 50_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        assert gasto.status_code == 201, gasto.text

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-08-20",
                "monto_centavos": 349_999,
                "marcar_mensualidades_hasta": "2026-07-31",
            },
        )

        assert respuesta.status_code == 422
        detalle = respuesta.json()["detail"]
        assert "no alcanza a cubrir" in detalle
        assert "$3,500.00" in detalle
        assert cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json() == []
        for compra in (primera, segunda):
            mensualidades = cliente.get(f"/api/msi/{compra['id']}").json()["mensualidades"]
            assert not any(m["pagada"] for m in mensualidades)

    def test_un_monto_igual_a_lo_pendiente_se_acepta(self, cliente, tarjeta_ejemplo):
        self._compras(cliente, tarjeta_ejemplo["id"])
        gasto = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-07-20",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 50_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        assert gasto.status_code == 201, gasto.text

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-08-20",
                "monto_centavos": 350_000,
                "marcar_mensualidades_hasta": "2026-07-31",
            },
        )

        assert respuesta.status_code == 201, respuesta.text
        assert respuesta.json()["mensualidades_cubiertas"] == 3

    def test_un_corte_ya_pagado_sin_marcar_no_se_exige_otra_vez(
        self, cliente, tarjeta_ejemplo
    ):
        # Corte A (30 de junio) y corte B (31 de julio), $1,000.00 cada uno.
        compra = _crear_compra(
            cliente, tarjeta_ejemplo["id"], "Compra Ejemplo", 600_000, 6, "2026-06-10"
        )
        # A se pagó completo, pero sin marcar su mensualidad.
        sin_marcar = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-15", "monto_centavos": 100_000},
        )
        assert sin_marcar.status_code == 201, sin_marcar.text

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-08-20",
                "monto_centavos": 100_000,
                "marcar_mensualidades_hasta": "2026-07-31",
            },
        )

        assert respuesta.status_code == 201, respuesta.text
        pago = respuesta.json()
        assert pago["mensualidades_cubiertas"] == 2
        mensualidades = {
            m["numero"]: m
            for m in cliente.get(f"/api/msi/{compra['id']}").json()["mensualidades"]
        }
        assert mensualidades[1]["pagada"] and mensualidades[1]["pago_tarjeta_id"] == pago["id"]
        assert mensualidades[2]["pagada"] and mensualidades[2]["pago_tarjeta_id"] == pago["id"]
        assert mensualidades[3]["pagada"] is False

    @pytest.mark.parametrize(
        "excluyente",
        [{"fecha_corte": "2026-07-31"}, {"marcar_mensualidades_del_corte": True}],
    )
    def test_no_admite_un_corte_y_una_fecha_limite_a_la_vez(
        self, cliente, tarjeta_ejemplo, excluyente
    ):
        self._compras(cliente, tarjeta_ejemplo["id"])

        respuesta = cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={
                "fecha": "2026-08-20",
                "monto_centavos": 300_000,
                "marcar_mensualidades_hasta": "2026-07-31",
                **excluyente,
            },
        )

        assert respuesta.status_code == 422
        assert respuesta.json()["detail"] == "Elige un corte o una fecha límite, no ambos."
        assert cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json() == []
