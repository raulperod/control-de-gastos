"""Respaldo desde la aplicación: aviso semanal y restauración de los datos propios."""

from __future__ import annotations

import copy
import json

import pytest

from app.modelos.base import Base
from app.rutas import sistema
from app.servicios.servicio_respaldo import MENSAJE_NO_ES_RESPALDO, MENSAJE_RECHAZADO

HOY = "2026-12-14"


def _estado(cliente, hoy: str = HOY) -> dict:
    respuesta = cliente.get("/api/respaldo", params={"hoy": hoy})
    assert respuesta.status_code == 200, respuesta.text
    return respuesta.json()


def _copia(cliente) -> dict:
    respuesta = cliente.get("/api/exportar/mis-datos")
    assert respuesta.status_code == 200, respuesta.text
    return respuesta.json()


def _restaurar(cliente, copia) -> object:
    cuerpo = copia if isinstance(copia, (bytes, str)) else json.dumps(copia)
    return cliente.post(
        "/api/respaldo/restaurar",
        content=cuerpo,
        headers={"Content-Type": "application/json"},
    )


def _gasto(cliente, descripcion: str, **cambios) -> dict:
    datos = {
        "fecha": "2026-03-10",
        "descripcion": descripcion,
        "monto_centavos": 12_345,
        "metodo_pago": "efectivo",
    }
    datos.update(cambios)
    respuesta = cliente.post("/api/gastos", json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _sembrar(cliente, tarjeta: dict, etiqueta: dict) -> None:
    """Datos ficticios que cruzan casi todas las referencias entre tablas."""
    _gasto(cliente, "Supermercado Ejemplo", etiquetas=[etiqueta["id"]])
    _gasto(
        cliente,
        "Farmacia Ejemplo",
        metodo_pago="credito",
        tarjeta_id=tarjeta["id"],
        etiquetas=[etiqueta["id"]],
    )
    respuesta = cliente.post(
        "/api/msi",
        json={
            "tarjeta_id": tarjeta["id"],
            "descripcion": "Electrodoméstico Ejemplo",
            "monto_total_centavos": 1_200_000,
            "num_meses": 12,
            "fecha_compra": "2026-01-15",
            "meses_pagados": 2,
            "etiquetas": [etiqueta["id"]],
        },
    )
    assert respuesta.status_code == 201, respuesta.text


def _referencias() -> dict[str, dict[str, str]]:
    return {
        tabla.name: {
            c.name: next(iter(c.foreign_keys)).column.table.name
            for c in tabla.c
            if c.foreign_keys and c.name != "usuario_id"
        }
        for tabla in Base.metadata.sorted_tables
    }


def _normalizar(copia: dict) -> dict:
    """La copia sin ids ni marcas de auditoría: cada id pasa a su posición en la tabla.

    Restaurar renumera los ids, pero conserva el orden; así dos copias de los mismos
    datos quedan idénticas y se comparan completas, referencias incluidas.
    """
    referencias = _referencias()
    posiciones = {
        nombre: {fila["id"]: i for i, fila in enumerate(filas)}
        for nombre, filas in copia["tablas"].items()
        if filas and "id" in filas[0]
    }
    resultado = {}
    for nombre, filas in copia["tablas"].items():
        normales = []
        for fila in filas:
            nueva = {}
            for columna, valor in fila.items():
                if columna in ("creada_en", "actualizada_en"):
                    continue
                if columna == "id":
                    valor = posiciones[nombre][valor]
                elif columna in referencias[nombre] and valor is not None:
                    valor = posiciones[referencias[nombre][columna]][valor]
                nueva[columna] = valor
            normales.append(nueva)
        resultado[nombre] = sorted(normales, key=lambda f: json.dumps(f, sort_keys=True))
    return resultado


# ------------------------------------------------------------------ aviso semanal


class TestAvisoSemanal:
    def test_sin_respaldo_previo_toca_recordar(self, cliente):
        estado = _estado(cliente)
        assert estado == {
            "ultimo_respaldo": None,
            "dias_desde_el_ultimo": None,
            "aviso_activo": True,
            "pospuesto_hasta": None,
            "toca_recordar": True,
        }

    def test_registrar_un_respaldo_calla_el_aviso_una_semana(self, cliente):
        respuesta = cliente.post("/api/respaldo/registrar", params={"hoy": HOY})
        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json()["ultimo_respaldo"] == HOY
        assert respuesta.json()["toca_recordar"] is False

        assert _estado(cliente, "2026-12-20")["toca_recordar"] is False
        siete_dias = _estado(cliente, "2026-12-21")
        assert siete_dias["toca_recordar"] is True
        assert siete_dias["dias_desde_el_ultimo"] == 7

    def test_ahora_no_esconde_el_aviso_una_semana(self, cliente):
        respuesta = cliente.post("/api/respaldo/posponer", params={"hoy": HOY})
        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json()["pospuesto_hasta"] == "2026-12-21"
        assert respuesta.json()["toca_recordar"] is False
        assert _estado(cliente, "2026-12-21")["toca_recordar"] is True

    def test_registrar_quita_la_pausa(self, cliente):
        cliente.post("/api/respaldo/posponer", params={"hoy": HOY})
        estado = cliente.post("/api/respaldo/registrar", params={"hoy": HOY}).json()
        assert estado["pospuesto_hasta"] is None

    def test_el_aviso_se_puede_desactivar_y_volver_a_activar(self, cliente):
        respuesta = cliente.put("/api/respaldo/aviso", json={"activo": False}, params={"hoy": HOY})
        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json()["aviso_activo"] is False
        assert respuesta.json()["toca_recordar"] is False

        estado = cliente.put("/api/respaldo/aviso", json={"activo": True}, params={"hoy": HOY}).json()
        assert estado["aviso_activo"] is True
        assert estado["toca_recordar"] is True

    def test_el_aviso_rechaza_campos_de_mas(self, cliente):
        respuesta = cliente.put("/api/respaldo/aviso", json={"activo": True, "otro": 1})
        assert respuesta.status_code == 422

    def test_el_panel_trae_el_estado_del_aviso(self, cliente):
        cliente.post("/api/respaldo/registrar", params={"hoy": "2026-12-01"})
        panel = cliente.get("/api/dashboard", params={"hoy": HOY}).json()
        assert panel["aviso_respaldo"]["ultimo_respaldo"] == "2026-12-01"
        assert panel["aviso_respaldo"]["dias_desde_el_ultimo"] == 13
        assert panel["aviso_respaldo"]["toca_recordar"] is True

    def test_cada_persona_tiene_su_propio_aviso(self, cliente, cliente_b):
        cliente.post("/api/respaldo/registrar", params={"hoy": HOY})
        assert _estado(cliente_b)["ultimo_respaldo"] is None


# ------------------------------------------------------------------ restauración


class TestRestaurar:
    def test_ida_y_vuelta_deja_los_mismos_datos(self, cliente, tarjeta_ejemplo, etiqueta_despensa):
        _sembrar(cliente, tarjeta_ejemplo, etiqueta_despensa)
        original = _copia(cliente)

        # Se cambia todo después del respaldo: lo nuevo debe desaparecer.
        for gasto in cliente.get("/api/gastos").json()["elementos"]:
            assert cliente.delete(f"/api/gastos/{gasto['id']}").status_code == 204
        _gasto(cliente, "Compra posterior al respaldo")

        respuesta = _restaurar(cliente, original)
        assert respuesta.status_code == 200, respuesta.text
        cuerpo = respuesta.json()
        assert cuerpo["generado_el"] == original["generado_el"]
        assert cuerpo["tablas"]["gastos"] == 2
        assert cuerpo["tablas"]["mensualidades_msi"] == 12

        restaurada = _copia(cliente)
        assert _normalizar(restaurada) == _normalizar(original)

    def test_restaurar_dos_veces_da_lo_mismo(self, cliente, tarjeta_ejemplo, etiqueta_despensa):
        _sembrar(cliente, tarjeta_ejemplo, etiqueta_despensa)
        original = _copia(cliente)
        assert _restaurar(cliente, original).status_code == 200
        assert _restaurar(cliente, original).status_code == 200
        assert _normalizar(_copia(cliente)) == _normalizar(original)

    def test_no_toca_los_datos_de_otra_persona(self, cliente, cliente_b, tarjeta_ejemplo, etiqueta_despensa):
        _sembrar(cliente, tarjeta_ejemplo, etiqueta_despensa)
        _gasto(cliente_b, "Supermercado Ejemplo B")
        antes_b = _copia(cliente_b)

        assert _restaurar(cliente, _copia(cliente)).status_code == 200

        assert _copia(cliente_b) == antes_b

    def test_un_respaldo_ajeno_se_escribe_a_nombre_de_quien_restaura(self, cliente, cliente_b):
        _gasto(cliente_b, "Supermercado Ejemplo B")
        copia_b = _copia(cliente_b)

        assert _restaurar(cliente, copia_b).status_code == 200

        descripciones = [g["descripcion"] for g in _copia(cliente)["tablas"]["gastos"]]
        assert descripciones == ["Supermercado Ejemplo B"]
        assert len(_copia(cliente_b)["tablas"]["gastos"]) == 1

    def test_conserva_la_fecha_de_respaldo_y_el_aviso_de_hoy(self, cliente):
        viejo = _copia(cliente)
        cliente.post("/api/respaldo/registrar", params={"hoy": HOY})
        cliente.put("/api/respaldo/aviso", json={"activo": False})

        assert _restaurar(cliente, viejo).status_code == 200

        estado = _estado(cliente)
        assert estado["ultimo_respaldo"] == HOY
        assert estado["aviso_activo"] is False

    def test_ignora_las_claves_de_respaldo_que_trae_el_archivo(self, cliente):
        cliente.post("/api/respaldo/registrar", params={"hoy": "2026-01-01"})
        con_fecha_vieja = _copia(cliente)
        cliente.post("/api/respaldo/registrar", params={"hoy": HOY})

        assert _restaurar(cliente, con_fecha_vieja).status_code == 200

        assert _estado(cliente)["ultimo_respaldo"] == HOY


class TestEsquemaQueCambia:
    def test_una_tabla_que_no_trae_el_respaldo_queda_vacia(
        self, cliente, tarjeta_ejemplo, etiqueta_despensa
    ):
        # Un respaldo hecho antes de que existiera una tabla no la trae.
        _sembrar(cliente, tarjeta_ejemplo, etiqueta_despensa)
        copia = _copia(cliente)
        del copia["tablas"]["gasto_etiqueta"]

        respuesta = _restaurar(cliente, copia)

        assert respuesta.status_code == 200, respuesta.text
        assert respuesta.json()["tablas"]["gasto_etiqueta"] == 0
        restaurada = _copia(cliente)
        assert restaurada["tablas"]["gasto_etiqueta"] == []
        assert len(restaurada["tablas"]["gastos"]) == 2


def test_la_copia_en_claro_no_se_guarda_en_caches(cliente):
    respuesta = cliente.get("/api/exportar/mis-datos")
    assert respuesta.headers["cache-control"] == "no-store"


def _alterada(cliente, cambio) -> dict:
    copia = _copia(cliente)
    cambio(copia)
    return copia


class TestRestaurarRechaza:
    """Todo archivo rechazado deja los datos exactamente como estaban."""

    @pytest.fixture
    def con_datos(self, cliente, tarjeta_ejemplo, etiqueta_despensa):
        _sembrar(cliente, tarjeta_ejemplo, etiqueta_despensa)
        return _copia(cliente)

    @pytest.mark.parametrize(
        "cambio",
        [
            pytest.param(lambda c: c.update(version=2), id="version"),
            pytest.param(lambda c: c.update(generado_el="ayer"), id="fecha"),
            pytest.param(lambda c: c["tablas"].update(usuarios=[]), id="tabla-desconocida"),
            pytest.param(lambda c: c["tablas"].update(gastos={}), id="tabla-no-lista"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(extra=1), id="columna-desconocida"),
            pytest.param(
                lambda c: c["tablas"]["gastos"][0].update(usuario_id="00000000-0000-0000-0000-000000000000"),
                id="trae-usuario-id",
            ),
            pytest.param(lambda c: c["tablas"]["gastos"][0].pop("id"), id="sin-id"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(monto_centavos=123.45), id="monto-flotante"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(monto_centavos=True), id="monto-booleano"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(fecha="10/03/2026"), id="fecha-no-iso"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(fecha="2026-02-30"), id="fecha-imposible"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(descripcion=None), id="nulo-obligatorio"),
            pytest.param(lambda c: c["tablas"]["gastos"][0].update(descripcion="x" * 5000), id="texto-largo"),
            pytest.param(
                lambda c: c["tablas"]["gasto_etiqueta"][0].update(etiqueta_id=999_999),
                id="referencia-rota",
            ),
            pytest.param(
                lambda c: c["tablas"]["gastos"].append(copy.deepcopy(c["tablas"]["gastos"][0])),
                id="id-repetido",
            ),
            pytest.param(
                lambda c: c["tablas"]["configuracion"].append({"clave": "otra_cosa", "valor": "1"}),
                id="preferencia-desconocida",
            ),
            pytest.param(
                lambda c: c["tablas"]["configuracion"][0].update(valor="abc"),
                id="preferencia-no-numerica",
            ),
            pytest.param(
                lambda c: c["tablas"]["configuracion"][0].update(valor="٣٠"),
                id="preferencia-con-digitos-de-otra-escritura",
            ),
            pytest.param(
                lambda c: [
                    f.update(valor="90")
                    for f in c["tablas"]["configuracion"]
                    if f["clave"] == "umbral_utilizacion_medio"
                ],
                id="umbrales-incoherentes",
            ),
            pytest.param(lambda c: c.update(version=True), id="version-booleana"),
            pytest.param(lambda c: c["tablas"].update({"x" * 5000: []}), id="nombre-enorme"),
        ],
    )
    def test_archivo_invalido(self, cliente, con_datos, cambio):
        respuesta = _restaurar(cliente, _alterada(cliente, cambio))
        assert respuesta.status_code == 400, respuesta.text
        assert respuesta.json()["detail"].startswith(MENSAJE_NO_ES_RESPALDO)
        assert _copia(cliente) == con_datos

    def test_lo_que_rechaza_la_base_deshace_todo(self, cliente, con_datos):
        # La forma es correcta; la regla de montos positivos la aplica la base.
        copia = _alterada(cliente, lambda c: c["tablas"]["gastos"][-1].update(monto_centavos=-5))
        respuesta = _restaurar(cliente, copia)
        assert respuesta.status_code == 400, respuesta.text
        assert respuesta.json()["detail"] == MENSAJE_RECHAZADO
        assert _copia(cliente) == con_datos

    @pytest.mark.parametrize(
        "cuerpo",
        [b"no es json", b"[1, 2]", b"\xff\xfe", b"[" * 100_000 + b"]" * 100_000],
        ids=["texto", "lista", "binario", "anidado-profundo"],
    )
    def test_cuerpo_que_no_es_un_respaldo(self, cliente, con_datos, cuerpo):
        respuesta = _restaurar(cliente, cuerpo)
        assert respuesta.status_code == 400
        assert respuesta.json()["detail"].startswith(MENSAJE_NO_ES_RESPALDO)
        assert _copia(cliente) == con_datos

    def test_cuerpo_demasiado_grande(self, cliente, con_datos, monkeypatch):
        monkeypatch.setattr(sistema, "TAMANO_MAXIMO_DE_RESPALDO", 100)
        respuesta = _restaurar(cliente, con_datos)
        assert respuesta.status_code == 413
        assert _copia(cliente) == con_datos

    def test_sin_sesion_401(self, cliente):
        from pruebas.conftest import ENCABEZADO_USUARIO

        respuesta = cliente.post(
            "/api/respaldo/restaurar", content=b"{}", headers={ENCABEZADO_USUARIO: ""}
        )
        assert respuesta.status_code == 401
