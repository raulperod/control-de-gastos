"""Identidad del MCP en las rutas: permisos por método, lista cerrada y aislamiento."""

from __future__ import annotations

import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import HTTPException
from starlette.requests import Request

from app.main import aplicacion
from app.permisos_mcp import RUTAS_MCP, permiso_para
from app.rutas.dependencias import usuario_actual
from pruebas.conftest import ENCABEZADO_MCP, UUID_A, UUID_B, firmar_token_mcp

LEER = {"gastos:leer"}
TODOS = {"gastos:leer", "gastos:escribir", "gastos:borrar"}

GASTO = {
    "fecha": "2026-08-14",
    "monto_centavos": 35_000,
    "descripcion": "Supermercado Ejemplo",
    "metodo_pago": "efectivo",
    "etiquetas": [],
}


def test_lectura_con_permiso_de_leer(cliente_mcp):
    assert cliente_mcp(LEER).get("/api/gastos").status_code == 200


def test_escribir_sin_permiso(cliente_mcp):
    respuesta = cliente_mcp(LEER).post("/api/gastos", json=GASTO)
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"] == "Esta conexión no tiene permiso para escribir."


def test_borrar_sin_permiso(cliente_mcp):
    respuesta = cliente_mcp(LEER | {"gastos:escribir"}).delete("/api/gastos/1")
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"] == "Esta conexión no tiene permiso para borrar."


def test_leer_sin_permiso(cliente_mcp):
    respuesta = cliente_mcp({"gastos:escribir"}).get("/api/gastos")
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"] == "Esta conexión no tiene permiso para leer."


@pytest.mark.parametrize(
    ("metodo", "ruta"),
    [
        ("POST", "/api/respaldo/restaurar"),
        ("GET", "/api/exportar/mis-datos"),
        ("GET", "/api/exportar/movimientos"),
        ("GET", "/api/respaldo"),
        ("POST", "/api/ahorro"),
        ("POST", "/api/respaldo/registrar"),
    ],
)
def test_ruta_fuera_de_la_lista(cliente_mcp, metodo, ruta):
    respuesta = cliente_mcp(TODOS).request(metodo, ruta)
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"] == "Esta acción no está disponible para apps conectadas."


def test_aislamiento(cliente_mcp, cliente_b):
    creado = cliente_b.post("/api/gastos", json=GASTO)
    assert creado.status_code == 201, creado.text
    id_de_b = creado.json()["id"]

    cliente_a = cliente_mcp(TODOS, UUID_A)
    assert cliente_a.get(f"/api/gastos/{id_de_b}").status_code == 404
    assert cliente_a.put(f"/api/gastos/{id_de_b}", json=GASTO).status_code == 404
    lista = cliente_a.get("/api/gastos").json()["elementos"]
    assert id_de_b not in [g["id"] for g in lista]


def test_el_token_de_b_ve_lo_de_b(cliente_mcp, cliente_b):
    creado = cliente_b.post("/api/gastos", json=GASTO)
    id_de_b = creado.json()["id"]
    assert cliente_mcp(LEER, UUID_B).get(f"/api/gastos/{id_de_b}").status_code == 200


def test_los_dos_encabezados_a_la_vez(cliente_mcp):
    cliente = cliente_mcp(TODOS)
    respuesta = cliente.get("/api/gastos", headers={"Authorization": "Bearer cualquiera"})
    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "La conexión ya no es válida."


def _peticion(encabezados: dict[str, str]) -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/gastos",
            "headers": [(k.lower().encode(), v.encode()) for k, v in encabezados.items()],
        }
    )


def test_usuario_actual_rechaza_los_dos_encabezados(cliente_mcp):
    cliente_mcp(TODOS)  # fija la llave pública
    peticion = _peticion(
        {ENCABEZADO_MCP: firmar_token_mcp(TODOS, UUID_A), "Authorization": "Bearer x"}
    )
    with pytest.raises(HTTPException) as error:
        usuario_actual(peticion, llaves=None)
    assert error.value.status_code == 401


def test_usuario_actual_con_solo_el_encabezado_mcp(cliente_mcp):
    cliente_mcp(TODOS)  # fija la llave pública
    ruta = type("RutaFalsa", (), {"path": "/api/gastos"})()
    peticion = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/gastos",
            "route": ruta,
            "headers": [(b"x-gastos-mcp", firmar_token_mcp(TODOS, UUID_A).encode())],
        }
    )
    assert usuario_actual(peticion, llaves=None) == UUID_A


@pytest.mark.parametrize("token", ["no-es-un-jwt", "a.b.c", ""])
def test_token_mcp_invalido(cliente_mcp, token):
    cliente = cliente_mcp(TODOS)
    cliente.headers[ENCABEZADO_MCP] = token
    respuesta = cliente.get("/api/gastos")
    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "La conexión ya no es válida."


def test_token_de_otro_firmante(cliente_mcp):
    cliente = cliente_mcp(TODOS)
    ahora = int(time.time())
    ajeno = jwt.encode(
        {"iss": "gastos-mcp", "aud": "gastos-api", "sub": str(UUID_A), "permisos": ["gastos:leer"],
         "grant": "g", "cliente": "c", "herramienta": "h", "iat": ahora, "exp": ahora + 60},
        Ed25519PrivateKey.generate(), algorithm="EdDSA", headers={"typ": "gastos-mcp+jwt"},
    )
    cliente.headers[ENCABEZADO_MCP] = ajeno
    assert cliente.get("/api/gastos").status_code == 401


def test_la_lista_cerrada_coincide_con_la_aplicacion():
    reales = {
        (metodo.upper(), ruta)
        for ruta, metodos in aplicacion.openapi()["paths"].items()
        for metodo in metodos
    }
    assert set(RUTAS_MCP) <= reales


def test_ninguna_ruta_de_la_lista_es_de_respaldo_ni_exportacion():
    for _, ruta in RUTAS_MCP:
        assert not ruta.startswith(("/api/respaldo", "/api/exportar", "/api/conexiones"))


def test_permiso_para():
    assert permiso_para("GET") == "gastos:leer"
    assert permiso_para("POST") == "gastos:escribir"
    assert permiso_para("PUT") == "gastos:escribir"
    assert permiso_para("DELETE") == "gastos:borrar"
