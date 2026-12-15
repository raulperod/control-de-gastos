"""Viajes de ida y vuelta a la base por petición, contados en el cable.

En la nube cada viaje a Supabase cuesta decenas de milisegundos: lo que importa no
son las sentencias de SQLAlchemy sino lo que cruza la red, incluidos `BEGIN`,
`ROLLBACK` y la comprobación de la conexión.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

import app.base_datos as base_datos
from pruebas.escenario_referencia import HOY_REFERENCIA, sembrar
from pruebas.viajes_util import contar_envios

# `BEGIN` y `ROLLBACK`: lo único que se envía aparte de las sentencias.
ENVIOS_DE_LA_TRANSACCION = 2


def test_el_motor_no_comprueba_la_conexion_en_cada_prestamo():
    motor = base_datos.crear_motor()
    try:
        assert not motor.pool._pre_ping
        assert motor.pool._recycle == base_datos.RECICLAR_TRAS_SEGUNDOS
    finally:
        motor.dispose()


def test_una_conexion_medio_abierta_no_cuelga_la_peticion():
    motor = base_datos.crear_motor()
    try:
        with motor.connect() as conexion:
            parametros = conexion.connection.dbapi_connection.info.get_parameters()
        assert parametros.get("keepalives") == "1"
        assert int(parametros["keepalives_idle"]) <= 60
        assert int(parametros["tcp_user_timeout"]) <= 10_000
    finally:
        motor.dispose()


def test_una_peticion_en_caliente_no_gasta_viajes_en_comprobar(cliente, etiqueta_despensa):  # noqa: ARG001
    envios, sentencias = contar_envios(cliente, "/api/etiquetas")
    assert envios == sentencias + ENVIOS_DE_LA_TRANSACCION


def _cortar_conexiones_de_la_aplicacion(motor_postgres) -> None:
    with motor_postgres.begin() as conexion:
        cortadas = conexion.scalar(
            text(
                "select count(pg_terminate_backend(pid)) from pg_stat_activity "
                "where usename = 'api_finanzas' and pid <> pg_backend_pid()"
            )
        )
    assert cortadas >= 1


def test_una_conexion_ociosa_que_murio_se_reemplaza(
    cliente, motor_postgres, etiqueta_despensa, monkeypatch  # noqa: ARG001
):
    assert cliente.get("/api/etiquetas").status_code == 200
    _cortar_conexiones_de_la_aplicacion(motor_postgres)
    monkeypatch.setattr(base_datos, "OCIOSA_TRAS_SEGUNDOS", 0.0)

    try:
        respuesta = cliente.get("/api/etiquetas")
    finally:
        # La petición solo reemplaza la conexión que tomó; si el grupo tenía otra,
        # también está cortada y la heredaría la prueba siguiente.
        base_datos.motor.dispose()

    assert respuesta.status_code == 200, respuesta.text
    assert "Despensa" in respuesta.text


def test_sin_comprobar_la_ociosa_la_conexion_muerta_falla(
    cliente, motor_postgres, etiqueta_despensa, monkeypatch  # noqa: ARG001
):
    # Contraprueba de la anterior: sin la comprobación, la petición se encuentra la
    # conexión cortada. Así la anterior no pasa por casualidad.
    assert cliente.get("/api/etiquetas").status_code == 200
    _cortar_conexiones_de_la_aplicacion(motor_postgres)
    monkeypatch.setattr(base_datos, "OCIOSA_TRAS_SEGUNDOS", float("inf"))

    try:
        with pytest.raises(OperationalError):
            cliente.get("/api/etiquetas")
    finally:
        base_datos.motor.dispose()


# Medido en Cloudflare: cada viaje a Supabase cuesta unos 58 ms. Con 22 viajes el
# Panel tardaba 1.3 s; la meta era no pasar de 13; las cuentas del
# Panel agregan dos sentencias fijas (cuentas y saldos).
TOPE_DE_VIAJES_DEL_PANEL = 15
RUTAS_DEL_PANEL = [
    f"/api/dashboard?hoy={HOY_REFERENCIA.isoformat()}",
    f"/api/dashboard?hoy={HOY_REFERENCIA.isoformat()}&anio=2026&mes=6",
]


@pytest.mark.parametrize("ruta", RUTAS_DEL_PANEL)
def test_el_panel_no_pasa_de_su_tope_de_viajes(cliente, ruta):
    sembrar(cliente, 24)
    envios, sentencias = contar_envios(cliente, ruta)
    assert envios <= TOPE_DE_VIAJES_DEL_PANEL, f"{ruta}: {envios} envíos, {sentencias} sentencias"
    assert envios == sentencias + ENVIOS_DE_LA_TRANSACCION
