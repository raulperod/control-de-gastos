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


# --- La lista cerrada, entrada por entrada, contra la aplicación real ---------------------------

_VERBO = {"gastos:leer": "leer", "gastos:escribir": "escribir", "gastos:borrar": "borrar"}
_VALORES_DE_RUTA = {"fecha_corte": "2026-08-20"}
# Sin identidad: no pasan por ``usuario_actual`` y responden igual a cualquiera.
RUTAS_PUBLICAS = {("GET", "/api/estado")}
MENSAJE_NO_DISPONIBLE = "Esta acción no está disponible para apps conectadas."


def _concreta(plantilla: str) -> str:
    """La ruta con cada parámetro sustituido por un valor de su tipo (un id, o una fecha)."""
    partes = []
    for parte in plantilla.split("/"):
        if parte.startswith("{") and parte.endswith("}"):
            parte = _VALORES_DE_RUTA.get(parte[1:-1], "1")
        partes.append(parte)
    return "/".join(partes)


def _cuerpo(metodo: str) -> dict | None:
    return {} if metodo in ("POST", "PUT") else None


ENTRADAS = sorted(RUTAS_MCP)


@pytest.mark.parametrize(("metodo", "ruta"), ENTRADAS, ids=[f"{m} {r}" for m, r in ENTRADAS])
def test_cada_ruta_de_la_lista_exige_el_permiso_de_su_metodo(cliente_mcp, metodo, ruta):
    permiso = permiso_para(metodo)
    respuesta = cliente_mcp(TODOS - {permiso}).request(metodo, _concreta(ruta), json=_cuerpo(metodo))
    assert respuesta.status_code == 403, respuesta.text
    assert respuesta.json()["detail"] == f"Esta conexión no tiene permiso para {_VERBO[permiso]}."


@pytest.mark.parametrize(("metodo", "ruta"), ENTRADAS, ids=[f"{m} {r}" for m, r in ENTRADAS])
def test_cada_ruta_de_la_lista_pasa_con_el_permiso_de_su_metodo(cliente_mcp, metodo, ruta):
    respuesta = cliente_mcp({permiso_para(metodo)}).request(metodo, _concreta(ruta), json=_cuerpo(metodo))
    # Puede ser 200, 404 o 422 según los datos; nunca un rechazo de identidad ni una falla.
    assert respuesta.status_code not in (401, 403, 500), respuesta.text


def _fuera_de_la_lista() -> list[tuple[str, str]]:
    return sorted(
        (metodo.upper(), ruta)
        for ruta, metodos in aplicacion.openapi()["paths"].items()
        for metodo in metodos
        if (metodo.upper(), ruta) not in RUTAS_MCP and (metodo.upper(), ruta) not in RUTAS_PUBLICAS
    )


FUERA = _fuera_de_la_lista()


def test_hay_rutas_fuera_de_la_lista():
    # Respaldo, exportación, conexiones y la caja de ahorro nueva, por lo menos.
    assert len(FUERA) >= 9


@pytest.mark.parametrize(("metodo", "ruta"), FUERA, ids=[f"{m} {r}" for m, r in FUERA])
def test_toda_ruta_fuera_de_la_lista_da_403(cliente_mcp, metodo, ruta):
    respuesta = cliente_mcp(TODOS).request(metodo, _concreta(ruta), json=_cuerpo(metodo))
    assert respuesta.status_code == 403, respuesta.text
    assert respuesta.json()["detail"] == MENSAJE_NO_DISPONIBLE


def test_las_rutas_publicas_no_piden_identidad(cliente_mcp):
    for metodo, ruta in RUTAS_PUBLICAS:
        assert cliente_mcp(TODOS).request(metodo, ruta).status_code == 200


@pytest.mark.parametrize("metodo", ["PATCH", "HEAD", "OPTIONS", "TRACE"])
@pytest.mark.parametrize("ruta", ["/api/gastos", "/api/gastos/1", "/api/respaldo", "/api/no-existe"])
def test_metodos_sin_permiso_nunca_dan_500(cliente_mcp, metodo, ruta):
    respuesta = cliente_mcp(TODOS).request(metodo, ruta)
    assert respuesta.status_code < 500, respuesta.text
    assert respuesta.status_code not in (200, 201, 204)


def test_escribir_y_borrar_con_permiso(cliente_mcp):
    cliente = cliente_mcp(TODOS)
    creado = cliente.post("/api/gastos", json=GASTO)
    assert creado.status_code == 201, creado.text
    gasto_id = creado.json()["id"]
    editado = cliente.put(f"/api/gastos/{gasto_id}", json={**GASTO, "descripcion": "Farmacia Ejemplo"})
    assert editado.status_code == 200, editado.text
    assert editado.json()["descripcion"] == "Farmacia Ejemplo"
    borrado = cliente.delete(f"/api/gastos/{gasto_id}")
    assert borrado.status_code in (200, 204), borrado.text
    assert cliente.get(f"/api/gastos/{gasto_id}").status_code == 404
