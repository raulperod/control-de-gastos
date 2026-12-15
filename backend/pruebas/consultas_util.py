"""Medición de consultas SQL por petición, para las pruebas de las pantallas pesadas."""

from __future__ import annotations

import re

from fastapi.testclient import TestClient
from sqlalchemy import event

import app.base_datos as base_datos


def contar_consultas(cliente: TestClient, ruta: str) -> int:
    """Cuenta las sentencias que ejecuta una petición GET sobre el motor de la aplicación.

    La primera llamada es de calentamiento y no se cuenta: abre conexiones y llena
    cachés que no forman parte del costo de la pantalla.
    """
    cliente.get(ruta)
    cuenta = 0

    def _contar(*_argumentos) -> None:
        nonlocal cuenta
        cuenta += 1

    motor = base_datos.motor
    event.listen(motor, "before_cursor_execute", _contar)
    try:
        respuesta = cliente.get(ruta)
    finally:
        event.remove(motor, "before_cursor_execute", _contar)
    assert respuesta.status_code == 200, f"{ruta}: {respuesta.status_code} {respuesta.text}"
    return cuenta


# No tienen dueño propio: se unen con tablas que sí lo tienen y por esas se filtra.
TABLAS_DE_ASOCIACION = {"gasto_etiqueta", "compra_msi_etiqueta"}


def tablas_sin_filtro_por_dueno(sentencia: str) -> list[str]:
    """Las tablas de cada rama de un ``UNION ALL`` que no llevan ``usuario_id = …``.

    Una rama sin el filtro del ORM solo quedaría protegida por RLS. Se revisa rama
    por rama: que otra rama lo lleve no protege a esta.
    """
    faltantes = []
    for numero, rama in enumerate(sentencia.split(" UNION ALL "), start=1):
        # Una tabla con alias (`finanzas.cuentas AS cuentas_1`) lleva el filtro sobre
        # el alias, no sobre el nombre completo.
        apariciones = re.findall(r"(?:FROM|JOIN) finanzas\.(\w+)(?: AS (\w+))?", rama)
        for tabla, alias in sorted(set(apariciones)):
            if tabla in TABLAS_DE_ASOCIACION:
                continue
            calificada = alias or f"finanzas.{tabla}"
            if f"{calificada}.usuario_id = " not in rama:
                faltantes.append(f"rama {numero}: {alias or tabla}")
    return faltantes


def sentencias_de(cliente: TestClient, ruta: str) -> list[str]:
    """El SQL que emite una petición GET, en orden."""
    sentencias: list[str] = []

    def _registrar(_conexion, _cursor, sentencia, *_resto) -> None:
        sentencias.append(sentencia)

    motor = base_datos.motor
    event.listen(motor, "before_cursor_execute", _registrar)
    try:
        respuesta = cliente.get(ruta)
    finally:
        event.remove(motor, "before_cursor_execute", _registrar)
    assert respuesta.status_code == 200, f"{ruta}: {respuesta.status_code} {respuesta.text}"
    return sentencias
