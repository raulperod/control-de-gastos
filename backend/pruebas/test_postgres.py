"""Comportamientos que cambian al pasar de SQLite a Postgres.

En Postgres ``sum`` sobre ``bigint`` devuelve ``numeric`` y llega a Python como
``Decimal``; ``strftime`` no existe. Estas pruebas fijan que nada de eso se asome
a la API. Montos y comercios ficticios.
"""

from __future__ import annotations

from sqlalchemy import select

from app.modelos import Ingreso


def _alta_de_gasto(cliente, etiqueta_id: int, fecha: str, monto: int) -> None:
    respuesta = cliente.post(
        "/api/gastos",
        json={
            "fecha": fecha,
            "descripcion": "Supermercado Ejemplo",
            "monto_centavos": monto,
            "metodo_pago": "efectivo",
            "etiquetas": [etiqueta_id],
        },
    )
    assert respuesta.status_code == 201, respuesta.text


def _alta_de_ingreso(cliente, fecha: str, monto: int) -> None:
    respuesta = cliente.post(
        "/api/ingresos",
        json={"fecha": fecha, "tipo": "nomina", "monto_centavos": monto},
    )
    assert respuesta.status_code == 201, respuesta.text


def test_totales_son_enteros(cliente, sesion, etiqueta_despensa):
    _alta_de_gasto(cliente, etiqueta_despensa["id"], "2026-08-10", 12_345)
    _alta_de_ingreso(cliente, "2026-08-15", 1_000_000)

    resumen = cliente.get("/api/dashboard", params={"hoy": "2026-08-20"}).json()["resumen"]
    for campo in ("ingresos_centavos", "gastos_centavos", "balance_centavos"):
        assert type(resumen[campo]) is int, campo
    assert resumen["ingresos_centavos"] == 1_000_000
    assert resumen["gastos_centavos"] == 12_345
    assert resumen["balance_centavos"] == 1_000_000 - 12_345

    total = cliente.get("/api/gastos").json()["total_centavos"]
    assert type(total) is int
    assert total == 12_345

    # En la base misma: la suma no debe llegar como `Decimal`.
    from app.servicios.consultas import suma_centavos

    suma = sesion.scalar(select(suma_centavos(Ingreso.monto_centavos)))
    assert type(suma) is int
    assert suma == 1_000_000
    sin_filas = sesion.scalar(
        select(suma_centavos(Ingreso.monto_centavos)).where(Ingreso.monto_centavos < 0)
    )
    assert type(sin_filas) is int
    assert sin_filas == 0


def test_evolucion_agrupa_por_mes_en_postgres(cliente):
    _alta_de_ingreso(cliente, "2026-08-31", 300_000)
    _alta_de_ingreso(cliente, "2026-09-01", 500_000)

    evolucion = cliente.get("/api/dashboard", params={"hoy": "2026-09-15"}).json()[
        "evolucion"
    ]
    por_mes = {(p["anio"], p["mes"]): p["ingresos_centavos"] for p in evolucion}
    assert por_mes[(2026, 8)] == 300_000
    assert por_mes[(2026, 9)] == 500_000
    assert sum(por_mes.values()) == 800_000


def test_alta_duplicada_se_detecta_en_postgres(cliente):
    credito = {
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
    }
    primera = cliente.post("/api/creditos", json=credito)
    segunda = cliente.post("/api/creditos", json=credito)

    assert primera.status_code == 201, primera.text
    assert segunda.status_code == primera.status_code
    assert segunda.json()["id"] == primera.json()["id"]
    assert len(cliente.get("/api/creditos").json()) == 1
