"""Pruebas de la API de etiquetas, gastos e ingresos.

Todos los comercios y montos son ficticios.
"""

from __future__ import annotations

from datetime import date, timedelta

from pruebas.consultas_util import sentencias_de


class TestEtiquetas:
    def test_el_catalogo_inicial_trae_las_diez_etiquetas_base(self, cliente):
        respuesta = cliente.get("/api/etiquetas")
        assert respuesta.status_code == 200
        etiquetas = respuesta.json()
        assert [e["nombre"] for e in etiquetas] == [
            "Despensa",
            "Educación",
            "Entretenimiento",
            "Gasolina",
            "Hogar",
            "Restaurantes",
            "Ropa",
            "Salud",
            "Servicios",
            "Transporte",
        ]
        assert all(e["activa"] for e in etiquetas)

    def test_crear_etiqueta(self, cliente):
        respuesta = cliente.post(
            "/api/etiquetas", json={"nombre": "Mascotas", "color": "#ff8800"}
        )
        assert respuesta.status_code == 201
        assert respuesta.json()["nombre"] == "Mascotas"

    def test_no_se_permiten_nombres_repetidos(self, cliente):
        cliente.post("/api/etiquetas", json={"nombre": "Mascotas", "color": "#ff8800"})
        respuesta = cliente.post(
            "/api/etiquetas", json={"nombre": "Mascotas", "color": "#00ff00"}
        )
        assert respuesta.status_code == 400
        assert "Ya existe" in respuesta.json()["detail"]

    def test_color_invalido_es_rechazado(self, cliente):
        respuesta = cliente.post("/api/etiquetas", json={"nombre": "X", "color": "rojo"})
        assert respuesta.status_code == 422

    def test_desactivar_una_etiqueta_la_saca_del_listado_normal(
        self, cliente, etiqueta_despensa
    ):
        cliente.put(f"/api/etiquetas/{etiqueta_despensa['id']}", json={"activa": False})

        activas = cliente.get("/api/etiquetas").json()
        assert all(e["id"] != etiqueta_despensa["id"] for e in activas)

        todas = cliente.get("/api/etiquetas?incluir_inactivas=true").json()
        assert any(e["id"] == etiqueta_despensa["id"] for e in todas)


class TestGastos:
    def test_registrar_gasto_en_efectivo_con_etiqueta(self, cliente, etiqueta_despensa):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Supermercado Ejemplo",
                "monto_centavos": 85_050,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        gasto = respuesta.json()
        assert gasto["monto_centavos"] == 85_050
        assert [e["nombre"] for e in gasto["etiquetas"]] == ["Despensa"]

    def test_gasto_a_credito_sin_tarjeta_es_rechazado(self, cliente):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Tienda Ejemplo",
                "monto_centavos": 50_000,
                "metodo_pago": "credito",
            },
        )
        assert respuesta.status_code == 422

    def test_gasto_en_efectivo_con_tarjeta_es_rechazado(self, cliente, tarjeta_ejemplo):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Tienda Ejemplo",
                "monto_centavos": 50_000,
                "metodo_pago": "efectivo",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        assert respuesta.status_code == 422

    def test_monto_cero_es_rechazado(self, cliente):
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

    def test_gasto_a_credito_incluye_el_alias_de_la_tarjeta(
        self, cliente, tarjeta_ejemplo
    ):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Tienda Ejemplo",
                "monto_centavos": 120_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        assert respuesta.status_code == 201
        assert respuesta.json()["tarjeta_alias"] == "Tarjeta Ejemplo"

    def test_filtrar_por_rango_de_fechas_y_monto(self, cliente):
        for fecha, monto in (("2026-01-05", 10_000), ("2026-02-05", 50_000), ("2026-03-05", 90_000)):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": "Comercio Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "debito",
                },
            )

        pagina = cliente.get(
            "/api/gastos",
            params={"desde": "2026-02-01", "hasta": "2026-03-31", "monto_min_centavos": 60_000},
        ).json()
        assert pagina["total"] == 1
        assert pagina["elementos"][0]["monto_centavos"] == 90_000

    def _registrar_para_ordenar(self, cliente):
        for fecha, descripcion, monto in (
            ("2026-03-05", "Farmacia Ejemplo", 30_000),
            ("2026-01-05", "abarrotes Ejemplo", 90_000),
            ("2026-02-05", "Cafetería Ejemplo", 10_000),
        ):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": fecha,
                    "descripcion": descripcion,
                    "monto_centavos": monto,
                    "metodo_pago": "debito",
                },
            )

    def test_por_omision_ordena_del_mas_reciente_al_mas_antiguo(self, cliente):
        self._registrar_para_ordenar(cliente)
        fechas = [g["fecha"] for g in cliente.get("/api/gastos").json()["elementos"]]
        assert fechas == ["2026-03-05", "2026-02-05", "2026-01-05"]

    def test_ordenar_por_monto_en_ambas_direcciones(self, cliente):
        self._registrar_para_ordenar(cliente)
        mayor_primero = cliente.get(
            "/api/gastos", params={"orden": "monto", "direccion": "desc"}
        ).json()["elementos"]
        assert [g["monto_centavos"] for g in mayor_primero] == [90_000, 30_000, 10_000]

        menor_primero = cliente.get(
            "/api/gastos", params={"orden": "monto", "direccion": "asc"}
        ).json()["elementos"]
        assert [g["monto_centavos"] for g in menor_primero] == [10_000, 30_000, 90_000]

    def test_ordenar_por_descripcion_no_distingue_mayusculas(self, cliente):
        self._registrar_para_ordenar(cliente)
        elementos = cliente.get(
            "/api/gastos", params={"orden": "descripcion", "direccion": "asc"}
        ).json()["elementos"]
        # «abarrotes» en minúscula va primero por la A. Una comparación de bytes
        # lo mandaría al final, detrás de todas las mayúsculas.
        assert [g["descripcion"] for g in elementos] == [
            "abarrotes Ejemplo",
            "Cafetería Ejemplo",
            "Farmacia Ejemplo",
        ]

    def test_el_orden_se_aplica_antes_de_paginar(self, cliente):
        # Ordenar solo la página visible dejaría fuera el gasto más caro si
        # estuviera en otra página.
        self._registrar_para_ordenar(cliente)
        primera = cliente.get(
            "/api/gastos",
            params={"orden": "monto", "direccion": "desc", "por_pagina": 1},
        ).json()
        assert primera["elementos"][0]["monto_centavos"] == 90_000

    def test_rechaza_un_orden_desconocido(self, cliente):
        respuesta = cliente.get("/api/gastos", params={"orden": "id; DROP TABLE"})
        assert respuesta.status_code == 422

    def test_filtrar_por_rango_de_monto_acotado_por_ambos_extremos(self, cliente):
        for monto in (10_000, 50_000, 90_000):
            cliente.post(
                "/api/gastos",
                json={
                    "fecha": "2026-03-05",
                    "descripcion": "Comercio Ejemplo",
                    "monto_centavos": monto,
                    "metodo_pago": "debito",
                },
            )

        pagina = cliente.get(
            "/api/gastos",
            params={"monto_min_centavos": 20_000, "monto_max_centavos": 80_000},
        ).json()
        assert pagina["total"] == 1
        assert pagina["elementos"][0]["monto_centavos"] == 50_000

    def test_filtrar_por_tarjeta(self, cliente, tarjeta_ejemplo):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Cargado a la tarjeta",
                "monto_centavos": 30_000,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta_ejemplo["id"],
            },
        )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-11",
                "descripcion": "Pagado en efectivo",
                "monto_centavos": 40_000,
                "metodo_pago": "efectivo",
            },
        )

        pagina = cliente.get(
            "/api/gastos", params={"tarjeta_id": tarjeta_ejemplo["id"]}
        ).json()
        assert pagina["total"] == 1
        assert pagina["elementos"][0]["descripcion"] == "Cargado a la tarjeta"

    def test_filtrar_por_etiqueta(self, cliente, etiqueta_despensa):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Con etiqueta",
                "monto_centavos": 10_000,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-11",
                "descripcion": "Sin etiqueta",
                "monto_centavos": 20_000,
                "metodo_pago": "efectivo",
            },
        )

        pagina = cliente.get(
            "/api/gastos", params={"etiquetas": [etiqueta_despensa["id"]]}
        ).json()
        assert pagina["total"] == 1
        assert pagina["elementos"][0]["descripcion"] == "Con etiqueta"

    def test_buscar_por_texto_de_la_descripcion(self, cliente):
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Farmacia Ejemplo",
                "monto_centavos": 30_000,
                "metodo_pago": "efectivo",
            },
        )
        pagina = cliente.get("/api/gastos", params={"texto": "farmacia"}).json()
        assert pagina["total"] == 1

    def test_editar_un_gasto_actualiza_todos_sus_campos(self, cliente):
        creado = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Original",
                "monto_centavos": 10_000,
                "metodo_pago": "efectivo",
            },
        ).json()

        editado = cliente.put(
            f"/api/gastos/{creado['id']}",
            json={
                "fecha": "2026-03-15",
                "descripcion": "Corregido",
                "monto_centavos": 12_500,
                "metodo_pago": "debito",
            },
        )
        assert editado.status_code == 200
        assert editado.json() == {
            **editado.json(),
            "id": creado["id"],
            "fecha": "2026-03-15",
            "descripcion": "Corregido",
            "monto_centavos": 12_500,
            "metodo_pago": "debito",
            "tarjeta_id": None,
        }

        # El cambio quedó persistido, no solo en la respuesta.
        guardado = cliente.get(f"/api/gastos/{creado['id']}").json()
        assert guardado["monto_centavos"] == 12_500
        assert guardado["fecha"] == "2026-03-15"

    def test_eliminar_un_gasto(self, cliente):
        creado = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Para eliminar",
                "monto_centavos": 10_000,
                "metodo_pago": "efectivo",
            },
        ).json()

        assert cliente.delete(f"/api/gastos/{creado['id']}").status_code == 204
        assert cliente.get(f"/api/gastos/{creado['id']}").status_code == 404
        assert cliente.get("/api/gastos").json()["total"] == 0

    def test_no_se_puede_usar_una_etiqueta_desactivada_en_un_gasto_nuevo(
        self, cliente, etiqueta_despensa
    ):
        cliente.put(f"/api/etiquetas/{etiqueta_despensa['id']}", json={"activa": False})
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Comercio Ejemplo",
                "monto_centavos": 10_000,
                "metodo_pago": "efectivo",
                "etiquetas": [etiqueta_despensa["id"]],
            },
        )
        assert respuesta.status_code == 400
        assert "desactivadas" in respuesta.json()["detail"]


class TestIngresos:
    def test_registrar_y_filtrar_ingresos(self, cliente):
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
            "/api/ingresos",
            json={
                "fecha": "2026-03-20",
                "tipo": "bono",
                "monto_centavos": 300_000,
                "descripcion": "Bono ficticio",
            },
        )

        todos = cliente.get("/api/ingresos").json()
        assert todos["total"] == 2
        assert len(todos["elementos"]) == 2

        solo_bonos = cliente.get("/api/ingresos", params={"tipo": "bono"}).json()
        assert solo_bonos["total"] == 1
        assert solo_bonos["elementos"][0]["monto_centavos"] == 300_000
        # La suma corresponde al filtro, no a todos los ingresos.
        assert solo_bonos["total_centavos"] == 300_000

    def test_la_suma_no_cambia_al_pasar_de_pagina(self, cliente):
        """El total responde «cuánto entró», no «cuánto hay en esta página»."""
        for dia in range(1, 6):
            cliente.post(
                "/api/ingresos",
                json={
                    "fecha": f"2026-03-{dia:02d}",
                    "tipo": "trabajo_extra",
                    "monto_centavos": 100_000,
                },
            )

        primera = cliente.get("/api/ingresos", params={"por_pagina": 2}).json()
        segunda = cliente.get(
            "/api/ingresos", params={"por_pagina": 2, "pagina": 2}
        ).json()

        assert len(primera["elementos"]) == 2
        assert len(segunda["elementos"]) == 2
        assert primera["total"] == segunda["total"] == 5
        assert primera["total_centavos"] == segunda["total_centavos"] == 500_000
        # Y las páginas no repiten ingresos.
        assert not {i["id"] for i in primera["elementos"]} & {
            i["id"] for i in segunda["elementos"]
        }

    def test_el_rango_de_fechas_acota_la_lista_y_la_suma(self, cliente):
        for fecha in ("2026-02-10", "2026-03-10", "2026-04-10"):
            cliente.post(
                "/api/ingresos",
                json={"fecha": fecha, "tipo": "bono", "monto_centavos": 100_000},
            )

        marzo = cliente.get(
            "/api/ingresos", params={"desde": "2026-03-01", "hasta": "2026-03-31"}
        ).json()

        assert marzo["total"] == 1
        assert marzo["total_centavos"] == 100_000

    def test_un_rango_invertido_es_rechazado(self, cliente):
        respuesta = cliente.get(
            "/api/ingresos", params={"desde": "2026-04-01", "hasta": "2026-03-01"}
        )
        assert respuesta.status_code == 400
        assert "posterior" in respuesta.json()["detail"]

    def test_tipo_invalido_es_rechazado(self, cliente):
        respuesta = cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-03-15", "tipo": "herencia", "monto_centavos": 100},
        )
        assert respuesta.status_code == 422


class TestTotalesYOrdenDeListados:
    def test_el_total_de_gastos_es_de_todo_el_filtro_y_no_de_la_pagina(self, cliente):
        for monto in (10_000, 20_000, 30_000):
            cliente.post(
                "/api/gastos",
                json={"fecha": "2026-03-05", "descripcion": "Comercio Ejemplo", "monto_centavos": monto, "metodo_pago": "debito"},
            )
        pagina = cliente.get("/api/gastos", params={"por_pagina": 1}).json()
        assert len(pagina["elementos"]) == 1
        assert pagina["total_centavos"] == 60_000

    def test_ingresos_se_ordenan_por_monto(self, cliente):
        for monto in (50_000, 10_000, 90_000):
            cliente.post(
                "/api/ingresos",
                json={"fecha": "2026-03-05", "tipo": "bono", "monto_centavos": monto},
            )
        elementos = cliente.get(
            "/api/ingresos", params={"orden": "monto", "direccion": "asc"}
        ).json()["elementos"]
        assert [i["monto_centavos"] for i in elementos] == [10_000, 50_000, 90_000]

    def test_ingresos_se_buscan_por_descripcion(self, cliente):
        for descripcion in ("Proyecto Ejemplo", "Bono ficticio", "Venta 50% ejemplo"):
            cliente.post(
                "/api/ingresos",
                json={"fecha": "2026-03-05", "tipo": "trabajo_extra", "monto_centavos": 10_000, "descripcion": descripcion},
            )
        encontrados = cliente.get("/api/ingresos", params={"texto": "proyecto"}).json()["elementos"]
        assert [i["descripcion"] for i in encontrados] == ["Proyecto Ejemplo"]
        # El «%» se busca literal, no como comodín.
        literal = cliente.get("/api/ingresos", params={"texto": "50%"}).json()["elementos"]
        assert [i["descripcion"] for i in literal] == ["Venta 50% ejemplo"]


class TestDescripcionesRecientes:
    @staticmethod
    def _gasto(cliente, fecha, descripcion, monto=10_000, **resto):
        respuesta = cliente.post(
            "/api/gastos",
            json={
                "fecha": fecha,
                "descripcion": descripcion,
                "monto_centavos": monto,
                "metodo_pago": "efectivo",
                **resto,
            },
        )
        assert respuesta.status_code == 201, respuesta.text
        return respuesta.json()

    def test_una_descripcion_repetida_sale_una_vez_con_los_datos_del_mas_reciente(
        self, cliente
    ):
        self._gasto(cliente, "2026-03-01", "Supermercado Ejemplo", 5_000)
        self._gasto(cliente, "2026-03-10", "  supermercado ejemplo ", 7_000)
        respuesta = cliente.get("/api/gastos/descripciones-recientes")
        assert respuesta.status_code == 200
        datos = respuesta.json()
        assert len(datos) == 1
        assert datos[0]["monto_centavos"] == 7_000
        assert datos[0]["descripcion"].strip() == "supermercado ejemplo"
        assert set(datos[0]) == {
            "descripcion",
            "metodo_pago",
            "tarjeta_id",
            "etiquetas",
            "monto_centavos",
        }

    def test_el_desempate_es_por_id_descendente(self, cliente):
        self._gasto(cliente, "2026-03-10", "Tienda Ejemplo", 1_000)
        self._gasto(cliente, "2026-03-10", "TIENDA EJEMPLO", 2_000)
        datos = cliente.get("/api/gastos/descripciones-recientes").json()
        assert [d["monto_centavos"] for d in datos] == [2_000]

    def test_vienen_las_etiquetas_y_la_tarjeta(
        self, cliente, etiqueta_despensa, etiqueta_transporte, tarjeta_ejemplo
    ):
        self._gasto(
            cliente,
            "2026-03-10",
            "Compra Ejemplo",
            metodo_pago="credito",
            tarjeta_id=tarjeta_ejemplo["id"],
            etiquetas=[etiqueta_transporte["id"], etiqueta_despensa["id"]],
        )
        (dato,) = cliente.get("/api/gastos/descripciones-recientes").json()
        assert sorted(dato["etiquetas"]) == sorted(
            [etiqueta_despensa["id"], etiqueta_transporte["id"]]
        )
        assert dato["tarjeta_id"] == tarjeta_ejemplo["id"]
        assert dato["metodo_pago"] == "credito"

    def test_devuelve_a_lo_mas_200_las_mas_recientes(self, cliente):
        inicio = date(2026, 1, 1)
        for numero in range(201):
            self._gasto(
                cliente,
                (inicio + timedelta(days=numero)).isoformat(),
                f"Comercio Ejemplo {numero}",
            )
        nombres = [
            d["descripcion"]
            for d in cliente.get("/api/gastos/descripciones-recientes").json()
        ]
        assert len(nombres) == 200
        assert nombres[0] == "Comercio Ejemplo 200"
        assert "Comercio Ejemplo 0" not in nombres

    def test_sin_gastos_devuelve_lista_vacia(self, cliente):
        assert cliente.get("/api/gastos/descripciones-recientes").json() == []

    def test_otro_usuario_no_ve_las_descripciones(self, cliente, cliente_b):
        self._gasto(cliente, "2026-03-10", "Supermercado Ejemplo")
        assert cliente_b.get("/api/gastos/descripciones-recientes").json() == []

    def test_a_lo_mas_dos_consultas(self, cliente, etiqueta_despensa):
        for numero in range(3):
            self._gasto(
                cliente,
                "2026-03-10",
                f"Comercio Ejemplo {numero}",
                etiquetas=[etiqueta_despensa["id"]],
            )
        # Se descuenta el `set_config` con que cada transacción fija al usuario.
        sentencias = [
            s
            for s in sentencias_de(cliente, "/api/gastos/descripciones-recientes")
            if "set_config" not in s
        ]
        assert len(sentencias) <= 2, sentencias
