"""Encabezado `Server-Timing`: cuánto de cada petición pasa esperando a la base.

En la nube cada viaje a Supabase cuesta decenas de milisegundos; este desglose es lo
que permite separar la espera a la base del tiempo de Python y del trayecto del Worker.
"""

import re

PATRON = re.compile(
    r'^app;dur=(?P<app>\d+(\.\d+)?), bd;dur=(?P<bd>\d+(\.\d+)?);desc="(?P<n>\d+) consultas", '
    r"viaje;dur=(?P<viaje>\d+(\.\d+)?)$"
)


def _tiempos(respuesta) -> dict[str, float]:
    encabezado = respuesta.headers.get("Server-Timing", "")
    coincidencia = PATRON.match(encabezado)
    assert coincidencia, f"Server-Timing inesperado: {encabezado!r}"
    return {
        "app": float(coincidencia["app"]),
        "bd": float(coincidencia["bd"]),
        "consultas": int(coincidencia["n"]),
        "viaje": float(coincidencia["viaje"]),
    }


def test_la_api_informa_su_tiempo_y_la_espera_a_la_base(cliente, etiqueta_despensa):
    tiempos = _tiempos(cliente.get("/api/etiquetas"))

    assert tiempos["consultas"] >= 1
    assert 0 < tiempos["bd"] <= tiempos["app"]


def test_cada_peticion_cuenta_solo_sus_consultas(cliente, etiqueta_despensa):
    primera = _tiempos(cliente.get("/api/etiquetas"))
    segunda = _tiempos(cliente.get("/api/etiquetas"))

    assert segunda["consultas"] == primera["consultas"]


def test_una_ruta_sin_base_no_reporta_consultas(cliente):
    tiempos = _tiempos(cliente.get("/api/estado"))

    assert tiempos["consultas"] == 0
    assert tiempos["bd"] == 0
    assert tiempos["viaje"] == 0


def test_el_viaje_es_la_consulta_mas_rapida(cliente, etiqueta_despensa):
    tiempos = _tiempos(cliente.get("/api/dashboard"))

    assert tiempos["consultas"] > 1
    assert 0 < tiempos["viaje"] < tiempos["bd"]
    # Con un decimal, la más rápida no puede pasar del promedio.
    assert tiempos["viaje"] <= tiempos["bd"] / tiempos["consultas"] + 0.1
