"""Comprueba que el Postgres de Supabase local está encendido y es el esperado."""
import os

import psycopg
import pytest
from sqlalchemy import text

import app.base_datos as base_datos
from app.base_datos import SesionLocal, sesion_de
from pruebas.conftest import UUID_A

# La variable trae la URL de SQLAlchemy (`postgresql+psycopg://`); libpq no entiende
# el sufijo del driver.
URL = os.environ.get(
    "FINANZAS_URL_MIGRACIONES",
    "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
).replace("postgresql+psycopg://", "postgresql://")


def test_supabase_local_responde():
    try:
        conexion = psycopg.connect(URL, connect_timeout=5)
    except psycopg.OperationalError:
        pytest.fail("Supabase local no responde: ejecuta «npx supabase start» con Docker encendido.")
    with conexion:
        funcion = conexion.execute("select to_regprocedure('auth.uid()')").fetchone()[0]
        version = conexion.execute("select current_setting('server_version_num')::int").fetchone()[0]
    assert funcion is not None
    assert version >= 150000


# Lo mismo que lee `auth.uid()`. `api_finanzas` no puede nombrar el esquema `auth`: es
# de `supabase_admin` y `postgres` no puede ceder su uso. Las políticas y los valores
# por omisión sí llaman a `auth.uid()`, porque guardan la función ya resuelta.
IDENTIDAD = text(
    "select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid"
)

# Las demás se conectan como `api_finanzas`, que solo tiene acceso tras preparar la base.
con_base = pytest.mark.usefixtures("motor_postgres")


@con_base
def test_la_sesion_fija_la_identidad():
    with sesion_de(UUID_A) as sesion:
        assert sesion.scalar(IDENTIDAD) == UUID_A


@con_base
def test_identidad_sobrevive_al_commit():
    with sesion_de(UUID_A) as sesion:
        sesion.scalar(text("select 1"))
        sesion.commit()
        assert sesion.scalar(IDENTIDAD) == UUID_A


@con_base
def test_identidad_sobrevive_al_rollback():
    with sesion_de(UUID_A) as sesion:
        sesion.scalar(text("select 1"))
        sesion.rollback()
        assert sesion.scalar(IDENTIDAD) == UUID_A


@con_base
def test_sin_usuario_no_hay_identidad():
    with SesionLocal() as sesion:
        assert sesion.scalar(IDENTIDAD) is None


@con_base
def test_la_identidad_no_se_queda_en_la_conexion_reciclada():
    # Con el grupo vacío, la segunda sesión recibe la misma conexión que la primera.
    base_datos.motor.dispose()
    with sesion_de(UUID_A) as sesion:
        proceso = sesion.scalar(text("select pg_backend_pid()"))
        assert sesion.scalar(IDENTIDAD) == UUID_A
    with SesionLocal() as sesion:
        assert sesion.scalar(text("select pg_backend_pid()")) == proceso
        assert sesion.scalar(IDENTIDAD) is None
