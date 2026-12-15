"""Restaura los datos de UNA cuenta desde un respaldo, sin tocar a las demás.

Preparación (en tu equipo): descifra el respaldo con tu llave privada ``age``
(``age -d -i llave.txt -o respaldo.dump respaldo-AAAA-MM-DD.dump.age``) y cárgalo con
``scripts/cargar_respaldo_local.py``, que lo restaura en una base aparte de Supabase local
y te da la conexión para ``--origen``.

Uso desde la raíz del proyecto::

    set FINANZAS_URL_MIGRACION=<conexión de un rol que se salta RLS en el destino>
    backend\\.venv\\Scripts\\python.exe scripts\\restaurar_usuario.py --origen URL_LOCAL --correo CORREO

El origen es el Supabase local con el respaldo cargado en el esquema ``finanzas``; el
destino es la base de producción. Se borran las filas de esa cuenta en el destino y se
copian las del origen, en una sola transacción y tras escribir ``RESTAURAR <correo>``.
Las cadenas de conexión nunca se imprimen.

Si la cuenta se borró y se volvió a invitar (o se perdió el proyecto y se recreó), su UUID
cambió y el respaldo conserva el anterior: ``--usuario-del-respaldo`` dice cuál UUID leer
del respaldo (``cargar_respaldo_local.py`` los lista); los datos se escriben a nombre de la
cuenta que tiene ``--correo`` en el destino. ``--ensayar`` hace todo y deshace al final,
para ver los conteos sin escribir nada. El origen debe estar en esta máquina.
"""

from __future__ import annotations

import argparse
import os
import sys
from uuid import UUID

import psycopg

from copia_de_datos import (
    ESQUEMA,
    TABLAS_DE_RESTAURACION,
    ErrorDeCopia,
    LectorPostgres,
    conectar,
    copiar_usuario,
    tablas_del_respaldo,
    exigir_servidor_local,
)

VARIABLE_CONEXION = "FINANZAS_URL_MIGRACION"


class ErrorDeRestauracion(Exception):
    """Falla que se explica a la persona sin traza."""


def _exigir_que_salte_rls(conexion: psycopg.Connection, lado: str) -> None:
    """Con RLS activo los conteos saldrían en cero y el borrado no borraría nada."""
    with conexion.cursor() as cursor:
        cursor.execute(
            "select r.rolsuper or r.rolbypassrls or exists ("
            "  select 1 from pg_class c where c.oid = to_regclass(%s) "
            "  and c.relowner = r.oid and not c.relforcerowsecurity) "
            "from pg_roles r where r.rolname = current_user",
            (f"{ESQUEMA}.etiquetas",),
        )
        if not cursor.fetchone()[0]:
            raise ErrorDeRestauracion(f"El rol de la conexión de {lado} no se salta RLS; usa el rol postgres.")


def buscar_usuario(conexion: psycopg.Connection, correo: str) -> UUID:
    with conexion.cursor() as cursor:
        cursor.execute("select id from auth.users where lower(email) = lower(%s)", (correo,))
        filas = cursor.fetchall()
    if not filas:
        raise ErrorDeRestauracion("No existe una cuenta con ese correo en el destino.")
    if len(filas) > 1:
        raise ErrorDeRestauracion("Hay más de una cuenta con ese correo en el destino.")
    return filas[0][0]


def _contar(
    conexion: psycopg.Connection, usuario: UUID, tablas: tuple[str, ...] = TABLAS_DE_RESTAURACION
) -> dict[str, int]:
    conteos: dict[str, int] = {}
    with conexion.cursor() as cursor:
        for tabla in tablas:
            cursor.execute(f'select count(*) from {ESQUEMA}."{tabla}" where usuario_id = %s', (usuario,))
            conteos[tabla] = cursor.fetchone()[0]
    return conteos


def preparar(
    origen: psycopg.Connection, destino: psycopg.Connection, correo: str, usuario_respaldo: UUID | None = None
) -> tuple[UUID, dict[str, int]]:
    """Valida ambos lados sin escribir; devuelve el usuario de destino y lo que trae el respaldo.

    Por omisión el respaldo se lee con el mismo UUID que tiene la cuenta en el destino.
    """
    _exigir_que_salte_rls(origen, "origen")
    _exigir_que_salte_rls(destino, "destino")
    usuario = buscar_usuario(destino, correo)
    presentes, _faltantes = tablas_del_respaldo(origen, ErrorDeRestauracion)
    # Por el lector: un respaldo anterior a las cuentas trae las tablas con su nombre viejo.
    lector = LectorPostgres(origen, usuario_respaldo or usuario)
    esperadas = {tabla: lector.contar(tabla) for tabla in presentes}
    # Sin filas en el respaldo, borrar en el destino dejaría a la persona sin nada.
    if not any(esperadas.values()):
        raise ErrorDeRestauracion(
            "El respaldo no trae datos de ese identificador; no se borró nada. ¿Se volvió a crear la cuenta? "
            "Su identificador cambia: usa --usuario-del-respaldo con el que lista cargar_respaldo_local.py."
        )
    return usuario, esperadas


def restaurar(
    origen: psycopg.Connection,
    destino: psycopg.Connection,
    correo: str,
    usuario_respaldo: UUID | None = None,
    ensayar: bool = False,
) -> dict[str, int]:
    """Reemplaza los datos de la cuenta en una sola transacción y devuelve las filas por tabla.

    Hace ``commit`` solo si los conteos del destino cuadran con los del origen; si no,
    ``rollback``. Con ``ensayar`` siempre hace ``rollback``. El origen solo se lee.
    """
    try:
        usuario, esperadas = preparar(origen, destino, correo, usuario_respaldo)
        with destino.cursor() as cursor:
            for tabla in reversed(TABLAS_DE_RESTAURACION):
                cursor.execute(f'delete from {ESQUEMA}."{tabla}" where usuario_id = %s', (usuario,))
        # Solo puede faltar una tabla posterior al primer respaldo (lo exige
        # `preparar`): queda vacía, como estaba cuando se tomó el respaldo.
        tablas = tuple(esperadas)
        copiadas = copiar_usuario(LectorPostgres(origen, usuario_respaldo or usuario), destino, usuario, tablas)
        if copiadas != esperadas or _contar(destino, usuario, tablas) != esperadas:
            raise ErrorDeRestauracion("Los conteos del destino no cuadran con los del respaldo; se deshizo todo.")
    except BaseException:
        destino.rollback()
        raise
    finally:
        origen.rollback()
    if ensayar:
        destino.rollback()
    else:
        destino.commit()
    return copiadas


def imprimir_conteos(conteos: dict[str, int]) -> None:
    for tabla, cantidad in conteos.items():
        print(f"  {tabla}: {cantidad}")


class _AnalizadorEnEspanol(argparse.ArgumentParser):
    def error(self, message: str):  # noqa: A002
        self.print_usage(sys.stderr)
        print("Error: argumentos incompletos o no válidos.", file=sys.stderr)
        raise SystemExit(2)


def _conectar(url: str, lado: str) -> psycopg.Connection:
    try:
        return conectar(url)
    except (psycopg.Error, RuntimeError):
        raise ErrorDeRestauracion(f"No se pudo conectar a la base de {lado}.") from None


def main(argv: list[str] | None = None) -> int:
    # Redirigida a un archivo, la salida en Windows es cp1252: un símbolo que no tenga
    # (→, ≠) no debe tumbar el script a media operación.
    for flujo in (sys.stdout, sys.stderr):
        flujo.reconfigure(errors="replace")
    analizador = _AnalizadorEnEspanol(description="Restaura una cuenta desde un respaldo cargado en Supabase local.")
    analizador.add_argument("--origen", required=True, help="Conexión a la base local con el respaldo cargado")
    analizador.add_argument("--correo", required=True, help="Correo de la cuenta que se restaura")
    analizador.add_argument("--usuario-del-respaldo", default=None, help="UUID de la cuenta dentro del respaldo")
    analizador.add_argument("--ensayar", action="store_true", help="Hace todo y deshace al final; no escribe nada")
    argumentos = analizador.parse_args(argv)

    try:
        usuario_respaldo = None
        if argumentos.usuario_del_respaldo:
            try:
                usuario_respaldo = UUID(argumentos.usuario_del_respaldo)
            except ValueError:
                raise ErrorDeRestauracion("--usuario-del-respaldo debe ser un UUID.") from None
        exigir_servidor_local(argumentos.origen, ErrorDeRestauracion)
        url_destino = os.environ.get(VARIABLE_CONEXION, "").strip()
        if not url_destino:
            raise ErrorDeRestauracion(f"Falta la variable {VARIABLE_CONEXION} con la conexión de destino.")
        origen = _conectar(argumentos.origen, "origen")
        try:
            destino = _conectar(url_destino, "destino")
            try:
                usuario, esperadas = preparar(origen, destino, argumentos.correo, usuario_respaldo)
                actuales = _contar(destino, usuario)
                destino.rollback()
                origen.rollback()
                frase = f"RESTAURAR {argumentos.correo}"
                if argumentos.ensayar:
                    print("Ensayo: se hará todo y se deshará al final; no se escribe nada.")
                else:
                    print("Se borrarán los datos actuales de la cuenta en el destino y se reemplazarán por los del respaldo.")
                print("Filas por tabla, actual → respaldo:")
                _, faltantes = tablas_del_respaldo(origen, ErrorDeRestauracion)
                origen.rollback()
                for tabla in TABLAS_DE_RESTAURACION:
                    if tabla in esperadas:
                        print(f"  {tabla}: {actuales[tabla]} → {esperadas[tabla]}")
                    elif tabla in faltantes:
                        print(f"  {tabla}: {actuales[tabla]} → 0 (el respaldo no trae la tabla)")
                print(f"El respaldo trae {sum(esperadas.values())} filas de esa cuenta.")
                if input(f"Escribe {frase} para continuar: ").strip() != frase:
                    print("Cancelado: no se escribió nada.")
                    return 1
                conteos = restaurar(origen, destino, argumentos.correo, usuario_respaldo, argumentos.ensayar)
            finally:
                destino.close()
        finally:
            origen.close()
    except (ErrorDeRestauracion, ErrorDeCopia) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    except psycopg.Error as error:
        motivo = error.diag.message_primary or "error de la base"
        print(f"Error: la base rechazó la operación: {motivo}.", file=sys.stderr)
        return 1

    print("Ensayo terminado; no se escribió nada." if argumentos.ensayar else "Restauración terminada.")
    imprimir_conteos(conteos)
    return 0


if __name__ == "__main__":
    sys.exit(main())
