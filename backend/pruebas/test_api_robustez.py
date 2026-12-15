"""Pruebas de robustez: duplicados, orden de confirmación, exportación y rutas desconocidas.

Cubren los defectos que solo aparecen en el uso real: un doble clic, una hoja de
cálculo con texto que Excel interpretaría como fórmula. Todos los datos son ficticios.
"""

from __future__ import annotations

import io
import zipfile

import pytest



class TestSinDuplicadosPorDobleClic:
    def test_dos_pagos_identicos_seguidos_se_registran_una_sola_vez(
        self, cliente, tarjeta_ejemplo
    ):
        cuerpo = {
            "fecha": "2026-07-05",
            "monto_centavos": 100_000,
            "nota": "Pago del corte",
        }
        primero = cliente.post(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos", json=cuerpo)
        segundo = cliente.post(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos", json=cuerpo)

        assert primero.status_code == 201
        assert segundo.json()["id"] == primero.json()["id"]
        assert len(cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json()) == 1

    def test_dos_pagos_distintos_el_mismo_dia_si_se_registran_ambos(
        self, cliente, tarjeta_ejemplo
    ):
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-05", "monto_centavos": 100_000, "nota": "Primero"},
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-07-05", "monto_centavos": 50_000, "nota": "Segundo"},
        )
        assert len(cliente.get(f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos").json()) == 2

    def test_dos_altas_identicas_de_msi_no_duplican_el_calendario(
        self, cliente, tarjeta_ejemplo
    ):
        cuerpo = {
            "tarjeta_id": tarjeta_ejemplo["id"],
            "descripcion": "Compra Ejemplo",
            "monto_total_centavos": 1_200_000,
            "num_meses": 12,
            "fecha_compra": "2026-06-10",
        }
        primera = cliente.post("/api/msi", json=cuerpo)
        segunda = cliente.post("/api/msi", json=cuerpo)

        assert segunda.json()["id"] == primera.json()["id"]
        assert len(cliente.get("/api/msi").json()) == 1

        proyeccion = cliente.get(
            "/api/msi/proyeccion", params={"meses": 12, "hoy": "2026-06-15"}
        ).json()
        assert proyeccion["saldo_pendiente_total_centavos"] == 1_200_000


class TestOrdenDeConfirmacion:
    """Confirmar un periodo reciente no puede hacer desaparecer los anteriores."""

    @pytest.fixture
    def nomina(self, cliente) -> dict:
        respuesta = cliente.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina",
                "monto_centavos": 1_450_000,
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": "2026-06-01",
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_confirmar_una_quincena_reciente_es_rechazado(self, cliente, nomina):
        pendientes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-08-20"}
        ).json()["ingresos"]
        assert [o["fecha"] for o in pendientes] == [
            "2026-06-15",
            "2026-06-30",
            "2026-07-15",
            "2026-07-31",
            "2026-08-15",
        ]

        respuesta = cliente.post(
            f"/api/ingresos-recurrentes/{nomina['id']}/confirmar",
            params={"hoy": "2026-08-20"},
            json={"fecha": "2026-08-15", "monto_centavos": 1_450_000},
        )
        assert respuesta.status_code == 400
        assert "15/06/2026" in respuesta.json()["detail"]

        # Nada se registró y la lista sigue completa.
        assert cliente.get("/api/ingresos").json()["total"] == 0
        assert (
            len(
                cliente.get(
                    "/api/recurrentes/pendientes", params={"hoy": "2026-08-20"}
                ).json()["ingresos"]
            )
            == 5
        )

    def test_confirmando_de_la_mas_antigua_en_adelante_se_registran_todas(
        self, cliente, nomina
    ):
        for fecha in ("2026-06-15", "2026-06-30", "2026-07-15"):
            respuesta = cliente.post(
                f"/api/ingresos-recurrentes/{nomina['id']}/confirmar",
                params={"hoy": "2026-08-20"},
                json={"fecha": fecha, "monto_centavos": 1_450_000},
            )
            assert respuesta.status_code == 201, respuesta.text

        assert cliente.get("/api/ingresos").json()["total"] == 3
        restantes = cliente.get(
            "/api/recurrentes/pendientes", params={"hoy": "2026-08-20"}
        ).json()["ingresos"]
        assert [o["fecha"] for o in restantes] == ["2026-07-31", "2026-08-15"]

    def test_el_mismo_orden_aplica_a_los_gastos_fijos(self, cliente):
        plantilla = cliente.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Internet",
                "monto_centavos": 65_000,
                "periodicidad": "mensual",
                "dia_cobro": 8,
                "metodo_pago": "debito",
                "fecha_inicio": "2026-06-01",
            },
        ).json()

        rechazada = cliente.post(
            f"/api/gastos-recurrentes/{plantilla['id']}/confirmar",
            params={"hoy": "2026-08-20"},
            json={"fecha": "2026-08-08", "monto_centavos": 70_000},
        )
        assert rechazada.status_code == 400
        assert "08/06/2026" in rechazada.json()["detail"]


class TestExportacionCompleta:
    def test_el_csv_incluye_ingresos_mensualidades_y_pagos(self, cliente, tarjeta_ejemplo):
        cliente.post(
            "/api/ingresos",
            json={
                "fecha": "2026-03-15",
                "tipo": "nomina",
                "monto_centavos": 1_500_000,
                "descripcion": "Quincena",
            },
        )
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta_ejemplo["id"],
                "descripcion": "Compra Ejemplo",
                "monto_total_centavos": 300_000,
                "num_meses": 3,
                "fecha_compra": "2026-03-10",
            },
        )
        cliente.post(
            f"/api/tarjetas/{tarjeta_ejemplo['id']}/pagos",
            json={"fecha": "2026-03-20", "monto_centavos": 100_000, "nota": "Pago de prueba"},
        )

        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "csv"},
        )
        renglones = respuesta.content.decode("utf-8-sig").strip().splitlines()

        assert renglones[0] == (
            "Fecha,Tipo,Descripción,Monto,Método de pago,Tarjeta,Cuenta,Etiquetas"
        )
        assert renglones[1] == "15/03/2026,Ingreso,Quincena,15000.00,nomina,,,"
        assert renglones[2] == "20/03/2026,Pago a tarjeta,Pago de prueba,-1000.00,pago,,,"
        assert renglones[3] == (
            "31/03/2026,Mensualidad MSI,Compra Ejemplo — 1 de 3,-1000.00,credito,"
            "Tarjeta Ejemplo,,"
        )

    def test_un_periodo_sin_movimientos_exporta_solo_los_encabezados(self, cliente):
        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-09-01", "hasta": "2026-09-30", "formato": "csv"},
        )
        assert respuesta.status_code == 200
        assert (
            respuesta.content.decode("utf-8-sig")
            == "Fecha,Tipo,Descripción,Monto,Método de pago,Tarjeta,Cuenta,Etiquetas\r\n"
        )

    def test_el_excel_neutraliza_las_formulas_de_todas_las_columnas_de_texto(
        self, cliente
    ):
        # Un alias o una etiqueta que empiezan con "=" son texto legítimo aquí,
        # pero Excel los evaluaría al abrir el archivo.
        etiqueta = cliente.post(
            "/api/etiquetas", json={"nombre": "=1+1", "color": "#123456"}
        ).json()
        tarjeta = cliente.post(
            "/api/tarjetas",
            json={
                "alias": "=HIPERVINCULO",
                "banco": "Banco Ficticio",
                "dia_corte": 15,
                "dia_limite_pago": 5,
                "limite_credito_centavos": 1_000_000,
            },
        ).json()
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "=SUMA(A1:A9)",
                "monto_centavos": 50_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta["id"],
                "etiquetas": [etiqueta["id"]],
            },
        )

        respuesta = cliente.get(
            "/api/exportar/movimientos",
            params={"desde": "2026-03-01", "hasta": "2026-03-31", "formato": "xlsx"},
        )
        with zipfile.ZipFile(io.BytesIO(respuesta.content)) as libro:
            hoja = libro.read("xl/worksheets/sheet1.xml").decode("utf-8")

        # Ninguna celda debe haberse guardado como fórmula.
        assert "<f>" not in hoja


class TestRutasDesconocidas:
    def test_una_ruta_de_api_inexistente_devuelve_404(self, cliente):
        respuesta = cliente.get("/api/no-existe")
        assert respuesta.status_code == 404
        assert respuesta.json()["detail"] == "Recurso no encontrado."

    def test_los_mensajes_de_validacion_estan_en_espaniol(self, cliente):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Prueba",
                "monto_centavos": 0,
                "metodo_pago": "efectivo",
            },
        )
        assert respuesta.status_code == 422
        detalle = respuesta.json()["detail"]
        assert isinstance(detalle, str)
        assert "monto_centavos" in detalle
        assert "mínimo" in detalle


class TestBusquedaLiteral:
    def test_el_porcentaje_no_se_interpreta_como_comodin(self, cliente):
        for descripcion in ("Descuento 50% en tienda", "Compra normal"):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": "2026-03-10",
                    "descripcion": descripcion,
                    "monto_centavos": 10_000,
                    "metodo_pago": "efectivo",
                },
            )

        pagina = cliente.get("/api/gastos", params={"texto": "50%"}).json()
        assert pagina["total"] == 1
        assert pagina["elementos"][0]["descripcion"] == "Descuento 50% en tienda"


class TestHistoricoDePresupuestos:
    def test_marca_los_meses_cumplidos_y_los_excedidos(self, cliente, etiqueta_despensa):
        for mes, presupuesto, gasto in ((2, 100_000, 50_000), (3, 100_000, 150_000)):
            cliente.put(
                "/api/presupuestos",
                json={
                    "anio": 2026,
                    "mes": mes,
                    "presupuestos": [
                        {
                            "etiqueta_id": etiqueta_despensa["id"],
                            "monto_centavos": presupuesto,
                        }
                    ],
                },
            )
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": f"2026-{mes:02d}-10",
                    "descripcion": "Comercio Ejemplo",
                    "monto_centavos": gasto,
                    "metodo_pago": "efectivo",
                    "etiquetas": [etiqueta_despensa["id"]],
                },
            )

        historico = cliente.get(
            "/api/presupuestos/historico", params={"anio": 2026, "mes": 3, "meses": 3}
        ).json()

        assert [m["etiqueta_periodo"] for m in historico] == ["feb 2026", "mar 2026"]
        assert historico[0]["cumplido"] is True
        assert historico[0]["gastado_centavos"] == 50_000
        assert historico[1]["cumplido"] is False
        assert historico[1]["gastado_centavos"] == 150_000
