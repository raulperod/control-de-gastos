"""Entorno de ejecución de las migraciones de Alembic."""

from __future__ import annotations

from logging.config import fileConfig

from alembic import context
from sqlalchemy import text

from app import config as configuracion_app
from app.base_datos import crear_motor
from app.modelos import Base
from app.modelos.base import ESQUEMA

# Objeto de configuración de Alembic (lee alembic.ini).
config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Metadatos contra los que Alembic compara para autogenerar migraciones.
target_metadata = Base.metadata


def _solo_finanzas(nombre, tipo, _padre) -> bool:
    """Limita la comparación al esquema propio.

    Con ``include_schemas`` Alembic revisaría también ``auth``, ``storage`` y los
    demás esquemas de Supabase, y propondría borrarlos por no estar en los modelos.
    """
    if tipo == "schema":
        return nombre == ESQUEMA
    return True


def _sin_tablas_ajenas(objeto, nombre, tipo, _reflejado, _comparado) -> bool:
    """Excluye ``auth.users``: está en los metadatos solo para resolver referencias."""
    if tipo == "table":
        return objeto.schema == ESQUEMA
    return True


def _url() -> str:
    if not configuracion_app.URL_MIGRACIONES:
        raise RuntimeError("Falta FINANZAS_URL_MIGRACIONES: la cadena de conexión para migrar.")
    return configuracion_app.URL_MIGRACIONES


def _opciones() -> dict:
    return {
        "target_metadata": target_metadata,
        "include_schemas": True,
        "include_name": _solo_finanzas,
        "include_object": _sin_tablas_ajenas,
        "version_table_schema": ESQUEMA,
        "compare_type": True,
    }


def ejecutar_migraciones_sin_conexion() -> None:
    """Genera el SQL de las migraciones sin conectarse a la base."""
    context.configure(
        url=_url(),
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        **_opciones(),
    )
    with context.begin_transaction():
        context.run_migrations()


def ejecutar_migraciones_con_conexion() -> None:
    """Aplica las migraciones sobre la base de datos real."""
    motor = crear_motor(_url())
    with motor.connect() as conexion:
        # La tabla de versiones vive en el esquema propio: el esquema debe existir
        # antes de que Alembic intente crearla.
        conexion.execute(text(f"create schema if not exists {ESQUEMA}"))
        conexion.commit()
        context.configure(connection=conexion, **_opciones())
        with context.begin_transaction():
            context.run_migrations()
    motor.dispose()


if context.is_offline_mode():
    ejecutar_migraciones_sin_conexion()
else:
    ejecutar_migraciones_con_conexion()
