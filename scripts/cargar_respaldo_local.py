"""Carga un respaldo DESCIFRADO en una base aparte de Supabase local.

Es el paso previo de ``restaurar_usuario.py``: deja el esquema ``finanzas`` del respaldo
en una base propia (por omisión ``respaldo_cargado``) para usarla como ``--origen``.

Primero descifra tú el respaldo con tu llave privada ``age`` (este script nunca la toca)::

    age -d -i llave.txt -o respaldo.dump respaldo-AAAA-MM-DD.dump.age

Uso desde la raíz del proyecto::

    set FINANZAS_URL_LOCAL=<conexión del rol postgres de tu Supabase local>
    backend\\.venv\\Scripts\\python.exe scripts\\cargar_respaldo_local.py respaldo.dump [--base NOMBRE] [--reemplazar]

Solo trabaja con 127.0.0.1 o localhost. ``pg_restore`` sale del ``PATH`` o, si no está,
del contenedor de Docker que publica el puerto de la conexión local.

Cómo se resuelven las claves foráneas hacia ``auth.users`` (que el respaldo no trae, porque
solo se volcó ``finanzas``): la base nueva recibe un ``auth`` mínimo; ``pg_restore`` corre en
dos pasadas, ``pre-data`` + ``data`` (las claves foráneas viven en ``post-data``, así que los
datos entran sin usuarios), luego se insertan usuarios de relleno con los ``usuario_id``
distintos que hay en los datos y, por último, ``post-data`` crea claves, índices, políticas
y disparadores. Cada pasada es una transacción; si algo falla, la base nueva se elimina.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from copia_de_datos import ESQUEMA, nombres_del_respaldo, tablas_del_respaldo
from copia_de_datos import exigir_servidor_local as _exigir_local

VARIABLE_CONEXION = "FINANZAS_URL_LOCAL"
BASE_POR_OMISION = "respaldo_cargado"
BASES_RESERVADAS = frozenset({"postgres", "template0", "template1"})
ROLES_QUE_EL_RESPALDO_NOMBRA = ("api_finanzas", "respaldo_finanzas")

# El ``auth`` de Supabase, reducido a lo que necesita ``finanzas``: la tabla a la que
# apuntan las claves foráneas y ``uid()``, que usan las políticas.
PREPARAR_AUTH_SQL = """
create schema if not exists auth;
create table if not exists auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    aud text,
    role text
);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
"""


class ErrorDeCarga(Exception):
    """Falla que se explica a la persona sin traza."""


def exigir_servidor_local(url: str) -> dict:
    """Devuelve los parámetros de la conexión, o se niega si no es de esta máquina."""
    return _exigir_local(url, ErrorDeCarga)


def _url_de_base(datos: dict, base: str) -> str:
    return make_conninfo(**{**datos, "dbname": base})


class Herramientas:
    """Ejecuta ``pg_restore``: en el equipo si está en el ``PATH``; si no, en el contenedor."""

    def __init__(self, datos: dict) -> None:
        self._datos = datos
        self._contenedor: str | None = None
        if shutil.which("pg_restore") is None:
            self._contenedor = self._buscar_contenedor(str(datos.get("port", "5432")))

    @staticmethod
    def _buscar_contenedor(puerto: str) -> str:
        if shutil.which("docker") is None:
            raise ErrorDeCarga("No se encontró pg_restore en el PATH ni Docker para usar el del contenedor.")
        try:
            salida = subprocess.run(
                ["docker", "ps", "--filter", f"publish={puerto}", "--format", "{{.Names}}"],
                capture_output=True, text=True, check=True,
            ).stdout.split()
        except (subprocess.CalledProcessError, OSError):
            raise ErrorDeCarga("No se pudo consultar a Docker para encontrar pg_restore.") from None
        if len(salida) != 1:
            raise ErrorDeCarga(f"No hay un único contenedor de Docker que publique el puerto {puerto}.")
        return salida[0]

    def restaurar(self, archivo: Path, base: str, seccion: list[str]) -> None:
        usuario = self._datos.get("user", "postgres")
        entorno = dict(os.environ)
        if "password" in self._datos:
            entorno["PGPASSWORD"] = self._datos["password"]
        banderas = ["--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges"]
        for una in seccion:
            banderas += ["--section", una]
        if self._contenedor is None:
            comando = [
                "pg_restore", *banderas, "-h", self._datos["host"], "-p", str(self._datos.get("port", 5432)),
                "-U", usuario, "-d", base, str(archivo),
            ]
            self._correr(comando, entorno)
            return
        destino = "/tmp/respaldo_a_cargar.dump"
        self._correr(["docker", "cp", str(archivo), f"{self._contenedor}:{destino}"], entorno)
        try:
            # El puerto 5432 es el interno del contenedor, no el publicado.
            self._correr(
                ["docker", "exec", "-e", "PGPASSWORD", self._contenedor, "pg_restore", *banderas,
                 "-h", "127.0.0.1", "-p", "5432", "-U", usuario, "-d", base, destino],
                entorno,
            )
        finally:
            subprocess.run(["docker", "exec", self._contenedor, "rm", "-f", destino], capture_output=True)

    @staticmethod
    def _correr(comando: list[str], entorno: dict) -> None:
        try:
            resultado = subprocess.run(comando, env=entorno, capture_output=True, text=True)
        except OSError:
            raise ErrorDeCarga("No se pudo ejecutar una herramienta de PostgreSQL.") from None
        if resultado.returncode != 0:
            # Se filtra el detalle: los mensajes de COPY pueden traer valores de filas.
            lineas = [
                l for l in resultado.stderr.splitlines()
                if l.startswith(("pg_restore: error:", "ERROR:")) and "COPY" not in l
            ]
            motivo = f" {lineas[-1][:200]}" if lineas else ""
            raise ErrorDeCarga(f"pg_restore terminó con error (código {resultado.returncode}).{motivo}")


def _preparar_base(servidor: str, base: str, reemplazar: bool) -> None:
    with psycopg.connect(servidor, autocommit=True) as conexion:
        existe = conexion.execute("select 1 from pg_database where datname = %s", (base,)).fetchone()
        if existe and not reemplazar:
            raise ErrorDeCarga(f"La base «{base}» ya existe; usa --reemplazar para borrarla y cargarla de nuevo.")
        if existe:
            conexion.execute(sql.SQL("drop database {} with (force)").format(sql.Identifier(base)))
        conexion.execute(sql.SQL("create database {}").format(sql.Identifier(base)))
        for rol in ROLES_QUE_EL_RESPALDO_NOMBRA:
            if not conexion.execute("select 1 from pg_roles where rolname = %s", (rol,)).fetchone():
                conexion.execute(sql.SQL("create role {} nologin").format(sql.Identifier(rol)))


def _eliminar_base(servidor: str, base: str) -> None:
    with psycopg.connect(servidor, autocommit=True) as conexion:
        conexion.execute(sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(base)))


def _insertar_usuarios_de_relleno(url_base: str) -> int:
    with psycopg.connect(url_base) as conexion:
        conexion.execute(PREPARAR_AUTH_SQL)
        consultas = [
            sql.SQL("select usuario_id from {}.{}").format(sql.Identifier(ESQUEMA), sql.Identifier(nombre))
            for nombre in nombres_del_respaldo(conexion, ErrorDeCarga).values()
        ]
        cuerpo = sql.SQL(" union ").join(consultas)
        total = conexion.execute(
            sql.SQL(
                "insert into auth.users (id, email, aud, role) "
                "select usuario_id, 'respaldo-' || usuario_id || '@respaldo.invalid', 'authenticated', 'authenticated' "
                "from ({}) as ids on conflict do nothing"
            ).format(cuerpo)
        ).rowcount
        conexion.commit()
        return total


def cargar(archivo: Path, servidor: str, base: str = BASE_POR_OMISION, reemplazar: bool = False) -> str:
    """Carga el respaldo en ``base`` y devuelve la conexión sin contraseña, para ``--origen``."""
    datos = exigir_servidor_local(servidor)
    if base in BASES_RESERVADAS or base == datos.get("dbname"):
        raise ErrorDeCarga(f"«{base}» es un nombre reservado o la base de la conexión; elige otro con --base.")
    if not archivo.is_file():
        raise ErrorDeCarga("No existe el archivo del respaldo.")
    herramientas = Herramientas(datos)
    _preparar_base(servidor, base, reemplazar)
    url_base = _url_de_base(datos, base)
    try:
        with psycopg.connect(url_base, autocommit=True) as conexion:
            conexion.execute(PREPARAR_AUTH_SQL)
        herramientas.restaurar(archivo, base, ["pre-data", "data"])
        # Un respaldo incompleto se rechaza aquí, antes de que alguien lo restaure.
        with psycopg.connect(url_base) as conexion:
            _, faltantes = tablas_del_respaldo(conexion, ErrorDeCarga)
        for tabla in faltantes:
            print(f"Aviso: el respaldo no trae la tabla {tabla}; al restaurar quedará vacía.")
        _insertar_usuarios_de_relleno(url_base)
        herramientas.restaurar(archivo, base, ["post-data"])
    except BaseException:
        _eliminar_base(servidor, base)
        raise
    usuario = quote(str(datos.get("user", "postgres")), safe="")
    return f"postgresql://{usuario}@{datos['host']}:{datos.get('port', 5432)}/{quote(base, safe='')}"


def resumir_usuarios(url_base: str) -> dict[UUID, dict[str, int]]:
    """Filas por tabla de cada ``usuario_id`` del respaldo; solo conteos, nunca contenido."""
    resumen: dict[UUID, dict[str, int]] = {}
    with psycopg.connect(url_base) as conexion:
        for tabla, nombre in nombres_del_respaldo(conexion, ErrorDeCarga).items():
            consulta = sql.SQL("select usuario_id, count(*) from {}.{} group by usuario_id").format(
                sql.Identifier(ESQUEMA), sql.Identifier(nombre)
            )
            for usuario, cantidad in conexion.execute(consulta):
                resumen.setdefault(usuario, {})[tabla] = cantidad
    return resumen


class _AnalizadorEnEspanol(argparse.ArgumentParser):
    def error(self, message: str):  # noqa: A002
        self.print_usage(sys.stderr)
        print("Error: argumentos incompletos o no válidos.", file=sys.stderr)
        raise SystemExit(2)


def main(argv: list[str] | None = None) -> int:
    # Redirigida a un archivo, la salida en Windows es cp1252: un símbolo que no tenga
    # (→, ≠) no debe tumbar el script a media operación.
    for flujo in (sys.stdout, sys.stderr):
        flujo.reconfigure(errors="replace")
    analizador = _AnalizadorEnEspanol(description="Carga un respaldo descifrado en una base aparte de Supabase local.")
    analizador.add_argument("archivo", type=Path, help="Respaldo descifrado (.dump)")
    analizador.add_argument("--base", default=BASE_POR_OMISION, help="Nombre de la base nueva")
    analizador.add_argument("--reemplazar", action="store_true", help="Borra la base si ya existe")
    argumentos = analizador.parse_args(argv)
    try:
        servidor = os.environ.get(VARIABLE_CONEXION, "").strip()
        if not servidor:
            raise ErrorDeCarga(f"Falta la variable {VARIABLE_CONEXION} con la conexión del Supabase local.")
        origen = cargar(argumentos.archivo, servidor, argumentos.base, argumentos.reemplazar)
        origen_con_clave = _url_de_base(exigir_servidor_local(servidor), argumentos.base)
    except ErrorDeCarga as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    except psycopg.Error as error:
        motivo = error.diag.message_primary or "error de la base"
        print(f"Error: la base local rechazó la operación: {motivo}.", file=sys.stderr)
        return 1
    print("Respaldo cargado. Cuentas que trae (identificador y filas por tabla):")
    for usuario, conteos in resumir_usuarios(origen_con_clave).items():
        detalle = ", ".join(f"{tabla}: {n}" for tabla, n in conteos.items())
        print(f"  {usuario}  ->  {detalle}")
    print("Úsalo como origen de restaurar_usuario.py; agrega tu contraseña local escribiendo")
    print("postgres:<contraseña>@ en lugar de postgres@, y el identificador de la cuenta en")
    print("--usuario-del-respaldo si en el destino tiene otro:")
    print(f"  --origen \"{origen}\"")
    return 0


if __name__ == "__main__":
    sys.exit(main())
