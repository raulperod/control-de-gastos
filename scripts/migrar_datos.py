"""Mueve los datos de la base SQLite de un solo usuario a su cuenta en Postgres.

Uso desde la raíz del proyecto::

    set FINANZAS_URL_MIGRACION=<conexión de un rol que se salta RLS, p. ej. postgres>
    backend\\.venv\\Scripts\\python.exe scripts\\migrar_datos.py --origen RUTA --correo CORREO [--ensayar]

El origen se copia a una carpeta temporal con ``mode=ro`` y solo se lee la copia.
Con ``--ensayar`` se hace todo, se imprimen los conteos y se deshace la transacción.
Sin ello, pide escribir ``MIGRAR``. La cadena de conexión nunca se imprime.
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
import tempfile
from pathlib import Path
from uuid import UUID

import psycopg

from copia_de_datos import (
    ESQUEMA,
    TABLAS_EN_ORDEN,
    ErrorDeCopia,
    Lector,
    LectorSqlite,
    conectar,
    copiar_en_solo_lectura,
    copiar_usuario,
)

REVISION_SQLITE_ESPERADA = "216e917fa812"
VARIABLE_CONEXION = "FINANZAS_URL_MIGRACION"
FRASE_DE_CONFIRMACION = "MIGRAR"
# Las crea el disparador de ``auth.users`` en cada cuenta nueva.
TABLAS_DEL_DISPARADOR = ("etiquetas", "configuracion")


class ErrorDeMigracion(Exception):
    """Falla que se explica a la persona sin traza."""


def _exigir_que_salte_rls(conexion: psycopg.Connection) -> None:
    """Con RLS activo los conteos de abajo saldrían en cero sin avisar."""
    with conexion.cursor() as cursor:
        cursor.execute(
            "select r.rolsuper or r.rolbypassrls or exists ("
            "  select 1 from pg_class c where c.oid = to_regclass(%s) "
            "  and c.relowner = r.oid and not c.relforcerowsecurity) "
            "from pg_roles r where r.rolname = current_user",
            (f"{ESQUEMA}.etiquetas",),
        )
        if not cursor.fetchone()[0]:
            raise ErrorDeMigracion(
                "El rol de la conexión no se salta RLS; usa el rol postgres de la base."
            )


def buscar_usuario(conexion: psycopg.Connection, correo: str) -> UUID:
    with conexion.cursor() as cursor:
        cursor.execute("select id from auth.users where lower(email) = lower(%s)", (correo,))
        filas = cursor.fetchall()
    if not filas:
        raise ErrorDeMigracion("No existe una cuenta con ese correo. Crea la cuenta primero.")
    if len(filas) > 1:
        raise ErrorDeMigracion("Hay más de una cuenta con ese correo.")
    return filas[0][0]


def verificar_destino(conexion: psycopg.Connection, correo: str) -> UUID:
    """Devuelve el usuario si el destino admite la migración; si no, explica por qué.

    Los ids de SQLite se conservan y las claves primarias son globales: cualquier fila
    ajena podría chocar. Del usuario se toleran solo las etiquetas y la configuración
    que le puso el disparador.
    """
    _exigir_que_salte_rls(conexion)
    usuario = buscar_usuario(conexion, correo)
    with conexion.cursor() as cursor:
        for tabla in TABLAS_EN_ORDEN:
            cursor.execute(
                f'select count(*) filter (where usuario_id = %s), '
                f'count(*) filter (where usuario_id <> %s) from {ESQUEMA}."{tabla}"',
                (usuario, usuario),
            )
            propias, ajenas = cursor.fetchone()
            if ajenas:
                raise ErrorDeMigracion(
                    f"Otra cuenta ya tiene filas en «{tabla}»: los ids conservados podrían chocar."
                )
            if propias and tabla not in TABLAS_DEL_DISPARADOR:
                raise ErrorDeMigracion(f"La cuenta ya tiene datos en «{tabla}»; no se migra encima.")
    return usuario


def _contar_destino(conexion: psycopg.Connection, usuario: UUID) -> dict[str, int]:
    conteos: dict[str, int] = {}
    with conexion.cursor() as cursor:
        for tabla in TABLAS_EN_ORDEN:
            cursor.execute(f'select count(*) from {ESQUEMA}."{tabla}" where usuario_id = %s', (usuario,))
            conteos[tabla] = cursor.fetchone()[0]
    return conteos


def migrar(lector: Lector, conexion: psycopg.Connection, correo: str, ensayar: bool) -> dict[str, int]:
    """Copia todo en una sola transacción y devuelve las filas por tabla.

    Hace ``commit`` solo si los conteos del destino cuadran con los del origen y no
    es un ensayo; en cualquier otro caso, ``rollback``.
    """
    try:
        usuario = verificar_destino(conexion, correo)
        with conexion.cursor() as cursor:
            for tabla in TABLAS_DEL_DISPARADOR:
                cursor.execute(f'delete from {ESQUEMA}."{tabla}" where usuario_id = %s', (usuario,))
        copiadas = copiar_usuario(lector, conexion, usuario)
        esperadas = {tabla: sum(1 for _ in lector.filas(tabla)) for tabla in TABLAS_EN_ORDEN}
        if copiadas != esperadas or _contar_destino(conexion, usuario) != esperadas:
            raise ErrorDeMigracion("Los conteos del destino no cuadran con los del origen; se deshizo todo.")
    except BaseException:
        conexion.rollback()
        raise
    if ensayar:
        conexion.rollback()
    else:
        conexion.commit()
    return copiadas


def leer_revision(ruta: Path) -> str | None:
    conexion = sqlite3.connect(f"{ruta.resolve().as_uri()}?mode=ro", uri=True)
    try:
        fila = conexion.execute("select version_num from alembic_version").fetchone()
    except sqlite3.Error:
        return None
    finally:
        conexion.close()
    return fila[0] if fila else None


def imprimir_conteos(conteos: dict[str, int]) -> None:
    for tabla, cantidad in conteos.items():
        print(f"  {tabla}: {cantidad}")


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
    analizador = _AnalizadorEnEspanol(description="Migra la base SQLite a la cuenta del dueño en Postgres.")
    analizador.add_argument("--origen", required=True, type=Path, help="Ruta de la base SQLite")
    analizador.add_argument("--correo", required=True, help="Correo de la cuenta de destino")
    analizador.add_argument("--ensayar", action="store_true", help="Hace todo y deshace la transacción")
    argumentos = analizador.parse_args(argv)

    try:
        if not argumentos.origen.is_file():
            raise ErrorDeMigracion("No existe el archivo de origen.")
        url = os.environ.get(VARIABLE_CONEXION, "").strip()
        if not url:
            raise ErrorDeMigracion(f"Falta la variable {VARIABLE_CONEXION} con la conexión de destino.")

        with tempfile.TemporaryDirectory(prefix="migracion_") as carpeta:
            copia = Path(carpeta) / "copia.db"
            copiar_en_solo_lectura(argumentos.origen, copia)
            revision = leer_revision(copia)
            if revision != REVISION_SQLITE_ESPERADA:
                raise ErrorDeMigracion(
                    f"La base de origen está en otra revisión (se esperaba {REVISION_SQLITE_ESPERADA}); "
                    "actualiza la aplicación local antes de migrar."
                )
            try:
                conexion = conectar(url)
            except (psycopg.Error, RuntimeError):
                raise ErrorDeMigracion("No se pudo conectar a la base de destino.") from None
            try:
                verificar_destino(conexion, argumentos.correo)
                conexion.rollback()
                if not argumentos.ensayar:
                    print("Se copiarán los datos del origen a la cuenta indicada.")
                    if input(f"Escribe {FRASE_DE_CONFIRMACION} para continuar: ").strip() != FRASE_DE_CONFIRMACION:
                        print("Cancelado: no se escribió nada.")
                        return 1
                conteos = migrar(LectorSqlite(copia), conexion, argumentos.correo, argumentos.ensayar)
            finally:
                conexion.close()
    except (ErrorDeMigracion, ErrorDeCopia) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    except psycopg.Error as error:
        motivo = error.diag.message_primary or "error de la base"
        print(f"Error: la base de destino rechazó la operación: {motivo}.", file=sys.stderr)
        return 1

    print("Ensayo terminado; no se escribió nada." if argumentos.ensayar else "Migración terminada.")
    imprimir_conteos(conteos)
    return 0


if __name__ == "__main__":
    sys.exit(main())
