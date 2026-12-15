"""Deja el Postgres de Supabase local listo para que el backend se conecte.

Aplica las migraciones pendientes y le da a ``api_finanzas`` la contraseña local
``pruebas-locales``. No borra ni vacía nada: se puede correr a mitad de un recorrido
sin perder lo capturado.

Uso desde la raíz del proyecto::

    backend\\.venv\\Scripts\\python.exe scripts\\preparar_base_local.py

Se conecta como ``postgres`` con ``FINANZAS_URL_MIGRACIONES`` (por omisión, la del
Supabase local) y se niega a seguir si esa dirección no es de esta máquina o si el puerto lo
publica la Supabase de otro proyecto: en la
nube la contraseña de ``api_finanzas`` la fija quien administra.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DIRECTORIO_BACKEND = RAIZ / "backend"
URL_POR_OMISION = "postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres"
ANFITRIONES_LOCALES = ("127.0.0.1", "localhost")
CONTRASENA_LOCAL = "pruebas-locales"
AYUDA_ARRANQUE = (
    "No se pudo conectar al Postgres local. Inicia Supabase desde la raíz del proyecto "
    "con `npx supabase start` (Docker Desktop debe estar abierto)."
)


class ErrorDelScript(Exception):
    """Falla que se explica a la persona sin traza."""


def exigir_base_local(url: str) -> None:
    from sqlalchemy.engine import make_url
    from sqlalchemy.exc import ArgumentError

    try:
        anfitrion = make_url(url).host
    except ArgumentError as error:
        raise ErrorDelScript("FINANZAS_URL_MIGRACIONES no es una dirección de base de datos.") from error
    if anfitrion not in ANFITRIONES_LOCALES:
        raise ErrorDelScript(
            f"Este script solo prepara la base local, no la de {anfitrion or 'otro equipo'}."
        )


def es_contenedor_de_este_proyecto(contenedor: str, id_proyecto: str) -> bool:
    return contenedor.strip() == f"supabase_db_{id_proyecto}"


def exigir_base_de_este_proyecto(url: str) -> None:
    """Se niega a migrar si el puerto lo publica la Supabase de otro proyecto."""
    from sqlalchemy.engine import make_url

    puerto = make_url(url).port
    with (RAIZ / "supabase" / "config.toml").open("rb") as archivo:
        id_proyecto = tomllib.load(archivo)["project_id"]
    arranque = f"Arranca la de este proyecto («{id_proyecto}») con `npx supabase start` desde {RAIZ}."
    entorno = dict(os.environ)
    carpeta_docker = os.environ.get("FINANZAS_DOCKER_BIN")
    if carpeta_docker:
        entorno["PATH"] = carpeta_docker + os.pathsep + entorno.get("PATH", "")
    docker = shutil.which("docker", path=entorno.get("PATH")) or "docker"
    try:
        resultado = subprocess.run(
            [docker, "ps", "--filter", f"publish={puerto}", "--format", "{{.Names}}"],
            env=entorno,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ErrorDelScript(
            f"No se pudo consultar Docker para verificar quién publica el puerto {puerto}. "
            f"Abre Docker Desktop o fija FINANZAS_DOCKER_BIN. {arranque}"
        ) from error
    contenedores = [linea.strip() for linea in resultado.stdout.splitlines() if linea.strip()]
    if any(es_contenedor_de_este_proyecto(nombre, id_proyecto) for nombre in contenedores):
        return
    if not contenedores:
        raise ErrorDelScript(f"Ningún contenedor de Docker publica el puerto {puerto}. {arranque}")
    ajenos = ", ".join(
        f"{nombre} (proyecto «{nombre.removeprefix('supabase_db_')}»)" for nombre in contenedores
    )
    raise ErrorDelScript(
        f"El puerto {puerto} lo publica {ajenos}, que no es de este proyecto; "
        f"el script se niega a migrar ahí. {arranque}"
    )


def _ejecutar(url: str, sentencia: str) -> None:
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import SQLAlchemyError

    # Sin tope, un puerto equivocado deja el script esperando sin decir nada.
    motor = create_engine(url, connect_args={"connect_timeout": 5})
    try:
        with motor.begin() as conexion:
            conexion.execute(text(sentencia))
    except SQLAlchemyError as error:
        raise ErrorDelScript(AYUDA_ARRANQUE) from error
    finally:
        motor.dispose()


def aplicar_migraciones(url: str) -> None:
    # En un proceso aparte, como en las pruebas: `env.py` lee la URL al importarse.
    try:
        resultado = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=DIRECTORIO_BACKEND,
            env={**os.environ, "FINANZAS_URL_MIGRACIONES": url},
            capture_output=True,
            text=True,
            timeout=300,
        )
    except subprocess.TimeoutExpired as error:
        raise ErrorDelScript("Las migraciones no terminaron en cinco minutos.") from error
    if resultado.returncode != 0:
        raise ErrorDelScript("No se pudieron aplicar las migraciones con alembic.")


def main() -> int:
    url = os.environ.get("FINANZAS_URL_MIGRACIONES", URL_POR_OMISION)
    try:
        exigir_base_local(url)
        exigir_base_de_este_proyecto(url)
        _ejecutar(url, "select 1")
        aplicar_migraciones(url)
        # Solo en esta base local: en la nube la contraseña la fija quien administra.
        _ejecutar(url, f"alter role api_finanzas login password '{CONTRASENA_LOCAL}'")
    except ErrorDelScript as error:
        print(error, file=sys.stderr)
        return 1
    print("Base local lista: migraciones al día y api_finanzas con la contraseña local.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
