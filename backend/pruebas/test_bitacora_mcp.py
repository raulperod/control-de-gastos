"""Bitácora de lo que escriben las apps conectadas: qué se hizo, nunca el contenido."""

from __future__ import annotations

import pytest
from sqlalchemy import text
from starlette.requests import Request

from app.rutas.dependencias import _registro_id_de
from app.servicios.servicio_bitacora import FILAS_POR_USUARIO
from pruebas.conftest import UUID_A, UUID_B, firmar_token_mcp

TODOS = {"gastos:leer", "gastos:escribir", "gastos:borrar"}

GASTO = {
    "fecha": "2026-08-14",
    "monto_centavos": 35_012,
    "descripcion": "Supermercado Ejemplo",
    "metodo_pago": "efectivo",
    "etiquetas": [],
}


def _filas(motor, usuario=UUID_A) -> list[dict]:
    with motor.connect() as conexion:
        return [
            dict(f)
            for f in conexion.execute(
                text(
                    "select * from finanzas.bitacora_mcp where usuario_id = :u order by id"
                ),
                {"u": usuario},
            ).mappings()
        ]


def test_escribir_registra_una_fila(cliente_mcp, motor_postgres):
    respuesta = cliente_mcp(TODOS).post("/api/gastos", json=GASTO)
    assert respuesta.status_code == 201, respuesta.text
    (fila,) = _filas(motor_postgres)
    assert fila["metodo"] == "POST"
    assert fila["tipo"] == "gasto"
    assert fila["registro_id"] is None
    assert fila["herramienta"] == "herramienta_ejemplo"
    assert fila["cliente"] == "Cliente Ejemplo"
    assert fila["grant_id"] == "grant-ejemplo"
    assert fila["creada_en"] is not None


def test_borrar_registra_el_id(cliente_mcp, motor_postgres):
    gasto = cliente_mcp(TODOS).post("/api/gastos", json=GASTO).json()
    assert cliente_mcp(TODOS).delete(f"/api/gastos/{gasto['id']}").status_code == 204
    fila = _filas(motor_postgres)[-1]
    assert fila["metodo"] == "DELETE"
    assert fila["registro_id"] == gasto["id"]


def test_editar_registra_el_id(cliente_mcp, motor_postgres):
    gasto = cliente_mcp(TODOS).post("/api/gastos", json=GASTO).json()
    respuesta = cliente_mcp(TODOS).put(f"/api/gastos/{gasto['id']}", json=GASTO)
    assert respuesta.status_code == 200, respuesta.text
    fila = _filas(motor_postgres)[-1]
    assert (fila["metodo"], fila["registro_id"]) == ("PUT", gasto["id"])


@pytest.mark.parametrize(
    ("parametros", "esperado"),
    [
        ({"gasto_id": "7"}, 7),
        ({"transferencia": "a1b2-c3", "movimiento_id": "12"}, 12),
        ({"fecha_corte": "2026-08-14"}, None),
        ({"transferencia": "5f3a-9c"}, None),
        ({"gasto_id": "-3"}, None),
        ({"gasto_id": "99999999999"}, None),
        ({}, None),
    ],
)
def test_registro_id_es_el_primer_parametro_entero(parametros, esperado):
    peticion = Request({"type": "http", "method": "DELETE", "headers": [], "path_params": parametros})
    assert _registro_id_de(peticion) == esperado


def test_leer_no_registra(cliente_mcp, motor_postgres):
    assert cliente_mcp(TODOS).get("/api/gastos").status_code == 200
    assert _filas(motor_postgres) == []


def test_si_la_escritura_falla_no_queda_fila(cliente_mcp, motor_postgres):
    respuesta = cliente_mcp(TODOS).post("/api/gastos", json={**GASTO, "monto_centavos": -5})
    assert respuesta.status_code in (400, 422)
    assert _filas(motor_postgres) == []


def test_sin_contenidos(cliente_mcp, motor_postgres):
    cliente_mcp(TODOS).post("/api/gastos", json=GASTO)
    (fila,) = _filas(motor_postgres)
    for valor in fila.values():
        assert "Supermercado" not in str(valor)
        assert "35012" not in str(valor)


def test_se_conservan_500(cliente_mcp, motor_postgres):
    with motor_postgres.begin() as conexion:
        conexion.execute(
            text(
                "insert into finanzas.bitacora_mcp (usuario_id, creada_en, cliente, grant_id, "
                "herramienta, metodo, tipo) "
                "select :u, now(), 'Previa ' || n, 'g', 'h', 'POST', 'gasto' "
                "from generate_series(1, :n) n"
            ),
            {"u": UUID_A, "n": FILAS_POR_USUARIO},
        )
        conexion.execute(
            text(
                "insert into finanzas.bitacora_mcp (usuario_id, creada_en, cliente, grant_id, "
                "herramienta, metodo, tipo) values (:u, now(), 'De B', 'g', 'h', 'POST', 'gasto')"
            ),
            {"u": UUID_B},
        )
    mas_antigua = _filas(motor_postgres)[0]["id"]
    assert cliente_mcp(TODOS).post("/api/gastos", json=GASTO).status_code == 201
    filas = _filas(motor_postgres)
    assert len(filas) == FILAS_POR_USUARIO
    assert filas[0]["id"] != mas_antigua
    assert filas[-1]["cliente"] == "Cliente Ejemplo"
    assert len(_filas(motor_postgres, UUID_B)) == 1


def test_los_textos_largos_se_recortan(cliente_mcp, motor_postgres):
    cliente = cliente_mcp(TODOS)
    cliente.headers["X-Gastos-Mcp"] = firmar_token_mcp(
        TODOS, UUID_A, cliente="C" * 500, grant="G" * 500, herramienta="H" * 500
    )
    assert cliente.post("/api/gastos", json=GASTO).status_code == 201
    (fila,) = _filas(motor_postgres)
    assert (len(fila["cliente"]), len(fila["grant_id"]), len(fila["herramienta"])) == (200, 128, 60)


def test_actividad_no_esta_disponible_para_apps_conectadas(cliente_mcp):
    respuesta = cliente_mcp(TODOS).get("/api/conexiones/actividad")
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"] == "Esta acción no está disponible para apps conectadas."


def test_actividad_solo_las_mias(cliente_mcp, cliente, cliente_b):
    cliente_mcp(TODOS, UUID_A).post("/api/gastos", json=GASTO)
    cliente_mcp(TODOS, UUID_B).post("/api/gastos", json=GASTO)
    de_a = cliente.get("/api/conexiones/actividad")
    assert de_a.status_code == 200
    (fila,) = de_a.json()
    # `id` es la clave estable de la fila en la interfaz; `grant_id` no sale.
    assert set(fila) == {"id", "creada_en", "cliente", "herramienta", "metodo", "tipo", "registro_id"}
    assert isinstance(fila["id"], int)
    assert fila["tipo"] == "gasto"
    assert len(cliente_b.get("/api/conexiones/actividad").json()) == 1


def test_actividad_limita_a_50_y_va_de_la_mas_reciente(cliente, motor_postgres):
    with motor_postgres.begin() as conexion:
        conexion.execute(
            text(
                "insert into finanzas.bitacora_mcp (usuario_id, creada_en, cliente, grant_id, "
                "herramienta, metodo, tipo) "
                "select :u, now() + n * interval '1 second', 'App ' || n, 'g', 'h', 'POST', 'gasto' "
                "from generate_series(1, 120) n"
            ),
            {"u": UUID_A},
        )
    filas = cliente.get("/api/conexiones/actividad").json()
    assert len(filas) == 50
    assert filas[0]["cliente"] == "App 120"
    assert filas[-1]["cliente"] == "App 71"
