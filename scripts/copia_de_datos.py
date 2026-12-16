"""Copia las filas de una cuenta entre SQLite y Postgres, y de Postgres a Postgres.

La usan ``migrar_datos.py`` (SQLite al Postgres de la nube) y la restauración por
usuario. Aquí no hay ``commit`` ni ``rollback``: la transacción es de quien llama.

El origen nunca se abre para escribir: ``copiar_en_solo_lectura`` lo abre con
``mode=ro`` y se trabaja sobre la copia.
"""

from __future__ import annotations

import sqlite3
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any, Iterator, Protocol
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

_BACKEND = str(Path(__file__).resolve().parents[1] / "backend")
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from app.base_datos import ajustes_tls  # noqa: E402

ESQUEMA = "finanzas"
HOSTS_LOCALES = {"127.0.0.1", "localhost", "::1"}

# Las marcas de SQLite son hora local sin zona; Postgres las guarda con zona.
ZONA_DE_LAS_MARCAS = ZoneInfo("America/Mexico_City")


# Primero las padres y después las hijas: cada clave foránea apunta a una tabla
# anterior. Son las tablas de la versión local en SQLite, de donde se migra una sola
# vez, con sus nombres de hoy: ``pruebas/test_migrar_datos.py`` lo compara con su DDL.
TABLAS_EN_ORDEN: tuple[str, ...] = (
    "etiquetas",
    "cuentas",
    "tarjetas",
    "configuracion",
    "metas_ahorro",
    "ingresos_recurrentes",
    "ingresos",
    "gastos_recurrentes",
    "gastos",
    "gasto_etiqueta",
    "compras_msi",
    "compra_msi_etiqueta",
    "pagos_tarjeta",
    "mensualidades_msi",
    "creditos",
    "pagos_credito",
    "presupuestos",
    "aportaciones_meta",
    "movimientos_cuenta",
)

# Las cajas de ahorro pasaron a ser cuentas. La base SQLite y un respaldo tomado antes
# de ese cambio traen los nombres y los tipos viejos: se leen con ellos y se entregan
# con los nuevos, así quien copia no necesita saberlo.
NOMBRES_ANTERIORES = {"cuentas": "cajas_ahorro", "movimientos_cuenta": "movimientos_ahorro"}
COLUMNAS_ANTERIORES = {"movimientos_cuenta": {"caja_ahorro_id": "cuenta_id"}}
TIPOS_DE_MOVIMIENTO_ANTERIORES = {"aportacion": "entrada", "retiro": "salida"}

# Las tablas de ``finanzas`` que respaldan y restauran una cuenta, en el mismo orden
# de padres a hijas. Incluye las que nacieron en línea y no existen en SQLite.
# ``pruebas/test_respaldo.py`` la compara con el catálogo para que no falte ninguna.
TABLAS_DE_RESTAURACION: tuple[str, ...] = (
    *TABLAS_EN_ORDEN[: TABLAS_EN_ORDEN.index("creditos") + 1],
    "abonos_credito",
    *TABLAS_EN_ORDEN[TABLAS_EN_ORDEN.index("creditos") + 1 :],
    "bitacora_mcp",
)

# Las únicas tablas que un respaldo puede no traer: nacieron después del primer
# respaldo de la versión en línea, así que uno anterior a su migración no las tiene.
# Si falta cualquier otra, el respaldo está incompleto y restaurar se niega antes de
# borrar nada: vaciaría esa tabla en silencio.
TABLAS_POSTERIORES_AL_PRIMER_RESPALDO = frozenset({"abonos_credito", "bitacora_mcp"})

TAMANO_DE_LOTE = 500
TIPOS_ENTEROS = ("bigint", "integer", "smallint")


class ErrorDeCopia(Exception):
    """Falla que se explica a la persona, sin traza ni datos de las filas."""


def conectar(url: str) -> psycopg.Connection:
    """Conexión que verifica el certificado de Supabase si la base no es de esta máquina.

    Lanza ``RuntimeError`` si la cadena no se puede leer o falta la raíz de Supabase.
    """
    return psycopg.connect(url, **ajustes_tls(url))


def exigir_servidor_local(url: str, error: type[Exception] = ErrorDeCopia) -> dict:
    """Devuelve los parámetros de la conexión, o se niega si no es de esta máquina."""
    try:
        datos = conninfo_to_dict(url)
    except psycopg.Error:
        raise error("La conexión local no tiene un formato válido.") from None
    if datos.get("host") not in HOSTS_LOCALES:
        raise error("Este script solo trabaja con una base en esta máquina (127.0.0.1 o localhost).")
    return datos


class Lector(Protocol):
    def columnas(self, tabla: str) -> list[str]: ...

    def filas(self, tabla: str) -> Iterator[dict]: ...


def copiar_en_solo_lectura(origen: Path, destino: Path) -> None:
    """Copia una base SQLite sin poder escribir en ella.

    ``backup`` toma una foto consistente aunque la base esté en modo WAL y la
    aplicación la tenga abierta. El destino queda en un solo archivo.
    """
    origen, destino = Path(origen).resolve(), Path(destino).resolve()
    if origen == destino:
        raise ErrorDeCopia("El destino de la copia no puede ser el mismo archivo de origen.")
    try:
        entrada = sqlite3.connect(f"{origen.as_uri()}?mode=ro", uri=True)
    except sqlite3.Error:
        raise ErrorDeCopia("No se pudo abrir la base de origen en modo de solo lectura.") from None
    try:
        salida = sqlite3.connect(destino)
        try:
            entrada.backup(salida)
            salida.execute("pragma journal_mode = delete")
        finally:
            salida.close()
    except sqlite3.Error:
        raise ErrorDeCopia("No se pudo copiar la base de origen.") from None
    finally:
        entrada.close()


def _exigir_tabla(tabla: str) -> None:
    if tabla not in TABLAS_DE_RESTAURACION:
        raise ErrorDeCopia(f"La tabla «{tabla}» no forma parte del esquema.")


def nombre_en_origen(tabla: str, existentes: set[str]) -> str:
    """El nombre con que el origen trae la tabla: el de hoy o, si no lo tiene, el anterior."""
    anterior = NOMBRES_ANTERIORES.get(tabla)
    if tabla not in existentes and anterior in existentes:
        return anterior
    return tabla


def _columna_actual(tabla: str, columna: str) -> str:
    return COLUMNAS_ANTERIORES.get(tabla, {}).get(columna, columna)


def _traducir(tabla: str, fila: dict) -> dict:
    """La fila con los nombres de columna y los tipos de hoy."""
    fila = {_columna_actual(tabla, columna): valor for columna, valor in fila.items()}
    if tabla == "movimientos_cuenta":
        fila["tipo"] = TIPOS_DE_MOVIMIENTO_ANTERIORES.get(fila["tipo"], fila["tipo"])
    return fila


class LectorSqlite:
    """Lee las tablas de un archivo SQLite, siempre en modo de solo lectura."""

    def __init__(self, ruta: Path) -> None:
        self._ruta = Path(ruta).resolve()

    def _abrir(self) -> sqlite3.Connection:
        conexion = sqlite3.connect(f"{self._ruta.as_uri()}?mode=ro", uri=True)
        conexion.row_factory = sqlite3.Row
        return conexion

    @staticmethod
    def _nombre(conexion: sqlite3.Connection, tabla: str) -> str:
        _exigir_tabla(tabla)
        existentes = {f["name"] for f in conexion.execute("select name from sqlite_master where type = 'table'")}
        return nombre_en_origen(tabla, existentes)

    def columnas(self, tabla: str) -> list[str]:
        conexion = self._abrir()
        try:
            nombre = self._nombre(conexion, tabla)
            return [
                _columna_actual(tabla, fila["name"])
                for fila in conexion.execute(f'pragma table_info("{nombre}")')
            ]
        finally:
            conexion.close()

    def filas(self, tabla: str) -> Iterator[dict]:
        conexion = self._abrir()
        try:
            nombre = self._nombre(conexion, tabla)
            for fila in conexion.execute(f'select * from "{nombre}" order by rowid'):
                yield _traducir(tabla, dict(fila))
        finally:
            conexion.close()


def _tablas_de_postgres(conexion: psycopg.Connection) -> set[str]:
    with conexion.cursor() as cursor:
        cursor.execute(
            "select table_name from information_schema.tables where table_schema = %s",
            (ESQUEMA,),
        )
        return {fila[0] for fila in cursor.fetchall()}


def _columnas_de_postgres(conexion: psycopg.Connection, tabla: str) -> list[str]:
    with conexion.cursor() as cursor:
        cursor.execute(
            "select column_name from information_schema.columns "
            "where table_schema = %s and table_name = %s order by ordinal_position",
            (ESQUEMA, tabla),
        )
        return [fila[0] for fila in cursor.fetchall()]


class LectorPostgres:
    """Lee las filas de un solo usuario del esquema ``finanzas``.

    Sin ``usuario_id`` en las columnas ni en las filas, para que tenga la misma forma
    que ``LectorSqlite``. Con un rol que se salta RLS el filtro lo pone este lector.
    """

    def __init__(self, conexion: psycopg.Connection, usuario_id: UUID) -> None:
        self._conexion = conexion
        self._usuario_id = usuario_id

    def _en_origen(self, tabla: str) -> tuple[str, list[str]]:
        """Nombre y columnas de la tabla tal como los trae el origen."""
        _exigir_tabla(tabla)
        nombre = nombre_en_origen(tabla, _tablas_de_postgres(self._conexion))
        return nombre, [c for c in _columnas_de_postgres(self._conexion, nombre) if c != "usuario_id"]

    def columnas(self, tabla: str) -> list[str]:
        return [_columna_actual(tabla, c) for c in self._en_origen(tabla)[1]]

    def filas(self, tabla: str) -> Iterator[dict]:
        nombre, columnas = self._en_origen(tabla)
        orden = "id" if "id" in columnas else ", ".join(f'"{c}"' for c in columnas)
        lista = ", ".join(f'"{c}"' for c in columnas)
        with self._conexion.cursor(row_factory=dict_row) as cursor:
            cursor.execute(
                f'select {lista} from {ESQUEMA}."{nombre}" where usuario_id = %s order by {orden}',
                (self._usuario_id,),
            )
            for fila in cursor:
                yield _traducir(tabla, fila)

    def contar(self, tabla: str) -> int:
        nombre, _ = self._en_origen(tabla)
        with self._conexion.cursor() as cursor:
            cursor.execute(
                f'select count(*) from {ESQUEMA}."{nombre}" where usuario_id = %s', (self._usuario_id,)
            )
            return cursor.fetchone()[0]


def _convertir(valor: Any, tipo: str, tabla: str, columna: str) -> Any:
    """Lleva un valor de SQLite al tipo de la columna de Postgres.

    Acepta también valores que ya vienen tipados (el origen puede ser Postgres).
    """
    if valor is None:
        return None
    try:
        if tipo == "boolean":
            if isinstance(valor, bool):
                return valor
            if isinstance(valor, int) and valor in (0, 1):
                return bool(valor)
            raise ValueError
        if tipo == "date":
            if isinstance(valor, datetime):
                raise ValueError
            return valor if isinstance(valor, date) else date.fromisoformat(valor)
        if tipo == "timestamp with time zone":
            marca = valor if isinstance(valor, datetime) else datetime.fromisoformat(valor)
            return marca if marca.tzinfo else marca.replace(tzinfo=ZONA_DE_LAS_MARCAS)
        if tipo in TIPOS_ENTEROS:
            # SQLite guarda un REAL en una columna INTEGER; Postgres lo redondearía sin avisar.
            if isinstance(valor, int) and not isinstance(valor, bool):
                return valor
            raise ValueError
    except (ValueError, TypeError):
        raise ErrorDeCopia(
            f"Valor no válido en {tabla}.{columna}: no se pudo leer como {tipo}."
        ) from None
    return valor


def _destino(conexion: psycopg.Connection, tabla: str) -> dict[str, dict]:
    with conexion.cursor(row_factory=dict_row) as cursor:
        cursor.execute(
            "select column_name, data_type, is_nullable, column_default, "
            "identity_generation from information_schema.columns "
            "where table_schema = %s and table_name = %s order by ordinal_position",
            (ESQUEMA, tabla),
        )
        return {fila["column_name"]: fila for fila in cursor.fetchall()}


def _validar_columnas(tabla: str, origen: list[str], destino: dict[str, dict]) -> None:
    if not destino:
        raise ErrorDeCopia(f"La tabla «{tabla}» no existe en el destino.")
    if "usuario_id" in origen:
        raise ErrorDeCopia(f"El origen de «{tabla}» no debe traer la columna usuario_id.")
    for columna in origen:
        if columna not in destino:
            raise ErrorDeCopia(
                f"La columna «{columna}» de la tabla «{tabla}» no existe en el destino."
            )
    for columna, datos in destino.items():
        if columna == "usuario_id" or columna in origen:
            continue
        if (
            datos["is_nullable"] == "NO"
            and datos["column_default"] is None
            and datos["identity_generation"] is None
        ):
            raise ErrorDeCopia(
                f"La columna «{columna}» de la tabla «{tabla}» es obligatoria en el destino "
                "y el origen no la trae."
            )


def _avanzar_secuencia(conexion: psycopg.Connection, tabla: str) -> None:
    """Deja la secuencia en el id más alto de la tabla, sin hacerla retroceder."""
    with conexion.cursor() as cursor:
        cursor.execute(f'select max(id) from {ESQUEMA}."{tabla}"')
        mayor = cursor.fetchone()[0]
        if mayor is None:
            return
        cursor.execute("select pg_get_serial_sequence(%s, 'id')", (f'{ESQUEMA}."{tabla}"',))
        secuencia = cursor.fetchone()[0]
        if secuencia is None:
            raise ErrorDeCopia(f"La tabla «{tabla}» tiene id pero no tiene secuencia.")
        cursor.execute(
            "select setval(%s, greatest(%s, coalesce(pg_sequence_last_value(%s::regclass), 1)))",
            (secuencia, mayor, secuencia),
        )


def nombres_del_respaldo(
    conexion: psycopg.Connection, error: type[Exception] = ErrorDeCopia
) -> dict[str, str]:
    """Cada tabla de restauración que trae esa base, con el nombre que tiene en ella.

    Las claves son los nombres de hoy; en un respaldo anterior a las cuentas, el valor
    es el nombre viejo. Lanza ``error`` como ``tablas_del_respaldo``.
    """
    presentes, _ = tablas_del_respaldo(conexion, error)
    existentes = _tablas_de_postgres(conexion)
    return {tabla: nombre_en_origen(tabla, existentes) for tabla in presentes}


def tablas_del_respaldo(
    conexion: psycopg.Connection, error: type[Exception] = ErrorDeCopia
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Las tablas de restauración que trae esa base y las toleradas que le faltan.

    Una tabla con su nombre anterior a las cuentas cuenta como presente. Lanza
    ``error`` si falta una tabla que no está en ``TABLAS_POSTERIORES_AL_PRIMER_RESPALDO``.
    """
    existentes = _tablas_de_postgres(conexion)
    faltantes = tuple(t for t in TABLAS_DE_RESTAURACION if nombre_en_origen(t, existentes) not in existentes)
    inesperadas = [t for t in faltantes if t not in TABLAS_POSTERIORES_AL_PRIMER_RESPALDO]
    if inesperadas:
        raise error(
            f"El respaldo no trae las tablas {', '.join(inesperadas)}: está incompleto y no "
            "se borró nada."
        )
    presentes = tuple(t for t in TABLAS_DE_RESTAURACION if t not in faltantes)
    return presentes, faltantes


def copiar_usuario(
    lector: Lector,
    conexion: psycopg.Connection,
    usuario_id: UUID,
    tablas: tuple[str, ...] = TABLAS_EN_ORDEN,
) -> dict[str, int]:
    """Inserta las filas del lector a nombre de ``usuario_id``, conservando sus ids.

    No hace ``commit``. Devuelve las filas copiadas por tabla.
    """
    copiadas: dict[str, int] = {}
    for tabla in tablas:
        origen = lector.columnas(tabla)
        destino = _destino(conexion, tabla)
        _validar_columnas(tabla, origen, destino)

        columnas = origen + ["usuario_id"]
        lista = ", ".join(f'"{c}"' for c in columnas)
        marcadores = ", ".join(["%s"] * len(columnas))
        forzar = " overriding system value" if destino.get("id", {}).get("identity_generation") == "ALWAYS" else ""
        instruccion = f'insert into {ESQUEMA}."{tabla}" ({lista}){forzar} values ({marcadores})'

        total = 0
        lote: list[tuple] = []

        def vaciar() -> None:
            nonlocal total
            if not lote:
                return
            try:
                with conexion.cursor() as cursor:
                    cursor.executemany(instruccion, lote)
            except psycopg.Error as error:
                motivo = error.diag.message_primary or "error de la base"
                raise ErrorDeCopia(f"La tabla «{tabla}» rechazó las filas: {motivo}.") from None
            total += len(lote)
            lote.clear()

        for fila in lector.filas(tabla):
            valores = [
                _convertir(fila[c], destino[c]["data_type"], tabla, c) for c in origen
            ]
            lote.append((*valores, usuario_id))
            if len(lote) >= TAMANO_DE_LOTE:
                vaciar()
        vaciar()

        if "id" in destino:
            _avanzar_secuencia(conexion, tabla)
        copiadas[tabla] = total
    return copiadas
