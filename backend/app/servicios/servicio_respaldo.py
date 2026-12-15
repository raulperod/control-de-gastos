"""Respaldo que la persona hace desde la aplicación: aviso semanal y restauración.

El archivo de respaldo lo arma y lo cifra el navegador a partir de
``/api/exportar/mis-datos``; aquí solo se registra cuándo se hizo y se restaura su
contenido ya descifrado. La contraseña nunca llega al servidor.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Integer,
    String,
    Table,
    Uuid,
    delete,
    insert,
    select,
    text,
)
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.orm import Session

from ..dominio.respaldo import dias_desde_el_respaldo, posponer_hasta, toca_recordar
from ..esquemas.respaldo import EstadoRespaldo, ResultadoRestauracion
from ..modelos import CONFIGURACION_POR_OMISION, Configuracion
from .comunes import error_solicitud, hoy_local
from .servicio_configuracion import error_de_umbrales, leer_valores
from .servicio_exportacion import VERSION_DE_LA_COPIA, tablas_con_dueno

registro = logging.getLogger(__name__)

# Viven en `configuracion` y describen al equipo de hoy, no a los datos: restaurar un
# respaldo viejo no debe traer de vuelta su fecha de respaldo ni su aviso apagado.
CLAVE_ULTIMO = "respaldo_ultimo"
CLAVE_AVISO_ACTIVO = "respaldo_aviso_activo"
CLAVE_POSPUESTO = "respaldo_pospuesto_hasta"
CLAVES_DEL_RESPALDO = frozenset({CLAVE_ULTIMO, CLAVE_AVISO_ACTIVO, CLAVE_POSPUESTO})

# Un respaldo real tiene cientos o pocos miles de filas; el tope solo impide que un
# archivo fabricado tenga al contenedor encendido (y cobrando) procesándolo.
FILAS_MAXIMAS = 50_000

MENSAJE_NO_ES_RESPALDO = "El archivo no es un respaldo de Control de Gastos."
MENSAJE_RECHAZADO = (
    "La base de datos rechazó el contenido del respaldo. No se cambió nada de tus datos."
)

# `[0-9]` y no `\d`: `\d` acepta dígitos de otras escrituras, y `int()` también.
_FECHA_ISO = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_VALOR_DE_CONFIGURACION = re.compile(r"[0-9]{1,6}")
# Lo que el archivo trae como nombre se repite en el mensaje: que no sea un muro de texto.
_LARGO_DE_NOMBRE_EN_MENSAJE = 40


# ----------------------------------------------------------------- aviso semanal


def _fecha_guardada(valor: str | None) -> date | None:
    """Fecha guardada en configuración; un valor ilegible cuenta como ninguno."""
    if not valor:
        return None
    try:
        return date.fromisoformat(valor)
    except ValueError:
        return None


def estado_de(valores: dict[str, str], hoy: date) -> EstadoRespaldo:
    """Estado del respaldo a partir de la configuración ya leída."""
    ultimo = _fecha_guardada(valores.get(CLAVE_ULTIMO))
    pospuesto = _fecha_guardada(valores.get(CLAVE_POSPUESTO))
    activo = valores.get(CLAVE_AVISO_ACTIVO, "1") != "0"
    return EstadoRespaldo(
        ultimo_respaldo=ultimo,
        dias_desde_el_ultimo=dias_desde_el_respaldo(ultimo, hoy),
        aviso_activo=activo,
        pospuesto_hasta=pospuesto,
        toca_recordar=toca_recordar(
            activo=activo, ultimo_respaldo=ultimo, pospuesto_hasta=pospuesto, hoy=hoy
        ),
    )


def leer_estado(sesion: Session, hoy: date | None = None) -> EstadoRespaldo:
    """Estado del respaldo para Ajustes."""
    return estado_de(leer_valores(sesion), hoy or hoy_local())


def _guardar(sesion: Session, cambios: dict[str, str | None]) -> None:
    """Escribe claves de configuración; ``None`` borra la clave."""
    claves = list(cambios)
    guardados = {
        c.clave: c
        for c in sesion.scalars(select(Configuracion).where(Configuracion.clave.in_(claves)))
    }
    for clave, valor in cambios.items():
        registro = guardados.get(clave)
        if valor is None:
            if registro is not None:
                sesion.delete(registro)
        elif registro is None:
            sesion.add(Configuracion(clave=clave, valor=valor))
        else:
            registro.valor = valor
    sesion.commit()


def registrar_respaldo(sesion: Session, hoy: date | None = None) -> EstadoRespaldo:
    """Anota que hoy se hizo un respaldo; la pausa del aviso ya no hace falta."""
    hoy = hoy or hoy_local()
    _guardar(sesion, {CLAVE_ULTIMO: hoy.isoformat(), CLAVE_POSPUESTO: None})
    return leer_estado(sesion, hoy)


def posponer_aviso(sesion: Session, hoy: date | None = None) -> EstadoRespaldo:
    """«Ahora no»: el aviso vuelve dentro de una semana."""
    hoy = hoy or hoy_local()
    _guardar(sesion, {CLAVE_POSPUESTO: posponer_hasta(hoy).isoformat()})
    return leer_estado(sesion, hoy)


def cambiar_aviso(sesion: Session, activo: bool, hoy: date | None = None) -> EstadoRespaldo:
    """Enciende o apaga el aviso semanal."""
    _guardar(sesion, {CLAVE_AVISO_ACTIVO: "1" if activo else "0"})
    return leer_estado(sesion, hoy)


# ------------------------------------------------------------------ restauración


def _nombre(texto: Any) -> str:
    return str(texto)[:_LARGO_DE_NOMBRE_EN_MENSAJE]


def _invalido(motivo: str) -> Exception:
    return error_solicitud(f"{MENSAJE_NO_ES_RESPALDO} {motivo}")


def _convertir(valor: Any, columna: Column, tabla: str) -> Any:
    """Lleva un valor del JSON al tipo de la columna, sin aceptar conversiones dudosas."""
    donde = f"{tabla}.{columna.name}"
    if valor is None:
        if not columna.nullable:
            raise _invalido(f"Falta el valor de {donde}.")
        return None
    tipo = columna.type
    if isinstance(tipo, Boolean):
        if isinstance(valor, bool):
            return valor
    elif isinstance(tipo, (Integer, BigInteger)):
        if isinstance(valor, int) and not isinstance(valor, bool):
            return valor
    elif isinstance(tipo, DateTime):
        if isinstance(valor, str):
            try:
                marca = datetime.fromisoformat(valor)
            except ValueError:
                pass
            else:
                return marca if marca.tzinfo else marca.replace(tzinfo=UTC)
    elif isinstance(tipo, Date):
        if isinstance(valor, str) and _FECHA_ISO.fullmatch(valor):
            try:
                return date.fromisoformat(valor)
            except ValueError:
                pass
    elif isinstance(tipo, Uuid):
        if isinstance(valor, str):
            try:
                return UUID(valor)
            except ValueError:
                pass
    elif isinstance(tipo, String):
        if isinstance(valor, str) and (tipo.length is None or len(valor) <= tipo.length):
            return valor
    raise _invalido(f"El valor de {donde} no es válido.")


def _referencias(tabla: Table) -> dict[str, str]:
    """Columna → tabla a la que apunta, sin contar al dueño."""
    return {
        columna.name: next(iter(columna.foreign_keys)).column.table.name
        for columna in tabla.c
        if columna.foreign_keys and columna.name != "usuario_id"
    }


def _se_puede_omitir(columna: Column) -> bool:
    return (
        columna.nullable
        or columna.default is not None
        or columna.server_default is not None
    )


def _id_propio(tabla: Table) -> bool:
    return "id" in tabla.c and tabla.c.id.primary_key


def _validar(copia: Any) -> tuple[date, dict[str, list[dict]]]:
    """Revisa la forma completa del respaldo antes de tocar la base."""
    version = copia.get("version") if isinstance(copia, dict) else None
    if type(version) is not int or version != VERSION_DE_LA_COPIA:
        raise _invalido("La versión no es compatible.")
    generado = copia.get("generado_el")
    if not isinstance(generado, str) or not _FECHA_ISO.fullmatch(generado):
        raise _invalido("No trae la fecha en que se generó.")
    try:
        generado_el = date.fromisoformat(generado)
    except ValueError:
        raise _invalido("No trae la fecha en que se generó.") from None

    tablas = copia.get("tablas")
    if not isinstance(tablas, dict):
        raise _invalido("No trae tablas.")
    conocidas = {t.name for t in tablas_con_dueno()}
    sobrantes = sorted(set(tablas) - conocidas)
    if sobrantes:
        raise _invalido(f"Trae tablas desconocidas: {_nombre(', '.join(sobrantes))}.")
    # Una tabla que falta se restaura vacía: es una tabla que aún no existía cuando
    # se hizo el respaldo. El archivo no puede llegar recortado sin que se note,
    # porque su cifrado autenticado lo rechaza en el navegador.

    total = 0
    for nombre, filas in tablas.items():
        if not isinstance(filas, list) or not all(isinstance(f, dict) for f in filas):
            raise _invalido(f"La tabla {_nombre(nombre)} no tiene el formato esperado.")
        total += len(filas)
    if total > FILAS_MAXIMAS:
        raise _invalido("Es demasiado grande.")
    return generado_el, tablas


def _filas_listas(tabla: Table, filas: list[dict]) -> list[dict]:
    """Las filas de una tabla, revisadas y convertidas a los tipos de sus columnas."""
    if not filas:
        return []
    columnas = set(filas[0])
    if any(set(fila) != columnas for fila in filas):
        raise _invalido(f"Las filas de {tabla.name} no traen las mismas columnas.")
    if "usuario_id" in columnas:
        raise _invalido(f"La tabla {tabla.name} no debe traer usuario_id.")
    desconocidas = sorted(columnas - set(tabla.c.keys()))
    if desconocidas:
        raise _invalido(
            f"La tabla {tabla.name} trae columnas desconocidas: {_nombre(', '.join(desconocidas))}."
        )
    for columna in tabla.c:
        if columna.name in columnas or columna.name == "usuario_id":
            continue
        if columna.name == "id" and _id_propio(tabla):
            raise _invalido(f"Las filas de {tabla.name} no traen su id.")
        if not _se_puede_omitir(columna):
            raise _invalido(f"Falta la columna {columna.name} de {tabla.name}.")
    if _id_propio(tabla):
        ids = [fila["id"] for fila in filas]
        if len(set(map(repr, ids))) != len(ids):
            raise _invalido(f"La tabla {tabla.name} repite ids.")

    return [
        {c: _convertir(valor, tabla.c[c], tabla.name) for c, valor in fila.items()}
        for fila in filas
    ]


def _configuracion_restaurable(filas: list[dict]) -> list[dict]:
    """Solo las preferencias conocidas y coherentes, y nunca las del respaldo.

    Se exigen las mismas reglas que al guardarlas desde Ajustes: un archivo no debe
    dejar una configuración que la pantalla habría rechazado.
    """
    restaurables = []
    for fila in filas:
        clave = fila["clave"]
        if clave in CLAVES_DEL_RESPALDO:
            continue
        if clave not in CONFIGURACION_POR_OMISION:
            raise _invalido(f"Trae una preferencia desconocida: {_nombre(clave)}.")
        if not _VALOR_DE_CONFIGURACION.fullmatch(fila["valor"]):
            raise _invalido(f"El valor de la preferencia {clave} no es válido.")
        restaurables.append(fila)
    valores = {**CONFIGURACION_POR_OMISION, **{f["clave"]: f["valor"] for f in restaurables}}
    motivo = error_de_umbrales({clave: int(valor) for clave, valor in valores.items()})
    if motivo:
        raise _invalido(motivo)
    return restaurables


def restaurar_desde_bytes(
    sesion: Session, usuario_id: UUID, cuerpo: bytes
) -> ResultadoRestauracion:
    """Lee el JSON del cuerpo y restaura. Corre fuera del bucle de eventos."""
    try:
        copia = json.loads(cuerpo)
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise error_solicitud(MENSAJE_NO_ES_RESPALDO) from None
    return restaurar(sesion, usuario_id, copia)


def restaurar(sesion: Session, usuario_id: UUID, copia: Any) -> ResultadoRestauracion:
    """Reemplaza todos los datos del usuario por los del respaldo, en una transacción.

    Los ids se renumeran con las secuencias de la base y las referencias entre tablas
    se traducen: el respaldo puede venir de otro proyecto sin chocar con filas de
    nadie, y el rol de la aplicación no necesita mover secuencias. Si algo falla, se
    deshace todo.

    Todas las sentencias filtran o escriben ``usuario_id`` explícitamente; RLS es la
    segunda barrera, no la única.
    """
    generado_el, contenido = _validar(copia)
    tablas = tablas_con_dueno()  # De padres a hijas.

    preparadas: list[tuple[Table, list[dict]]] = []
    for tabla in tablas:
        filas = _filas_listas(tabla, contenido.get(tabla.name, []))
        if tabla.name == Configuracion.__tablename__:
            filas = _configuracion_restaurable(filas)
        preparadas.append((tabla, filas))

    try:
        # Dos restauraciones a la vez (dos pestañas, un reintento) se esperan en fila;
        # sin esto, la segunda no vería lo que insertó la primera y duplicaría filas.
        sesion.execute(
            text("select pg_advisory_xact_lock(hashtextextended(:usuario, 0))"),
            {"usuario": f"restaurar:{usuario_id}"},
        )
        for tabla in reversed(tablas):
            borrar = delete(tabla).where(tabla.c.usuario_id == usuario_id)
            if tabla.name == Configuracion.__tablename__:
                borrar = borrar.where(tabla.c.clave.not_in(CLAVES_DEL_RESPALDO))
            sesion.execute(borrar)

        nuevos_ids: dict[str, dict[int, int]] = {}
        restauradas: dict[str, int] = {}
        for tabla, filas in preparadas:
            referencias = _referencias(tabla)
            for fila in filas:
                for columna, destino in referencias.items():
                    anterior = fila.get(columna)
                    if anterior is None:
                        continue
                    nuevo = nuevos_ids.get(destino, {}).get(anterior)
                    if nuevo is None:
                        raise _invalido(
                            f"Una fila de {tabla.name} apunta a un registro de {destino} "
                            "que no está en el respaldo."
                        )
                    fila[columna] = nuevo
                fila["usuario_id"] = usuario_id

            restauradas[tabla.name] = len(filas)
            if not filas:
                continue
            if _id_propio(tabla):
                ids_anteriores = [fila.pop("id") for fila in filas]
                resultado = sesion.execute(
                    insert(tabla).returning(tabla.c.id, sort_by_parameter_order=True),
                    filas,
                )
                nuevos_ids[tabla.name] = dict(
                    zip(ids_anteriores, resultado.scalars(), strict=True)
                )
            else:
                sesion.execute(insert(tabla), filas)
        sesion.commit()
    except (IntegrityError, DataError) as error:
        sesion.rollback()
        # Solo el nombre de la regla y la clase: nada de los datos de la persona.
        diagnostico = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
        registro.warning(
            "Restauración rechazada por la base: %s %s", type(error.orig).__name__, diagnostico
        )
        raise error_solicitud(MENSAJE_RECHAZADO) from None
    except Exception:
        # Un fallo de conexión o de permisos no es culpa del archivo: sube como 500.
        sesion.rollback()
        raise

    return ResultadoRestauracion(tablas=restauradas, generado_el=generado_el)
