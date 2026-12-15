"""Utilidades compartidas por los servicios."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import TypeVar
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..dominio.calendario import sumar_meses
from ..modelos import Etiqueta
from ..modelos.base import Base

ModeloT = TypeVar("ModeloT", bound=Base)

ZONA_HORARIA = ZoneInfo("America/Mexico_City")

MESES_ABREVIADOS = (
    "ene",
    "feb",
    "mar",
    "abr",
    "may",
    "jun",
    "jul",
    "ago",
    "sep",
    "oct",
    "nov",
    "dic",
)

MESES_COMPLETOS = (
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
)


def ahora() -> datetime:
    """Momento actual con zona UTC, para las marcas de auditoría.

    Es el **único** lugar, junto con ``hoy_local``, donde se consulta el reloj.
    """
    return datetime.now(UTC)


def hoy_local(ahora: datetime | None = None) -> date:
    """Fecha de hoy en la zona horaria de México.

    Si se pasa ``ahora`` (con zona), se usa ese instante en lugar del reloj. Es el
    **único** lugar donde se consulta la fecha actual: los servicios reciben ``hoy``
    como parámetro para que su comportamiento sea reproducible en pruebas.
    """
    instante = ahora if ahora is not None else datetime.now(UTC)
    return instante.astimezone(ZONA_HORARIA).date()


def etiqueta_periodo(anio: int, mes: int) -> str:
    """Etiqueta corta de un periodo mensual, por ejemplo ``ago 2026``."""
    return f"{MESES_ABREVIADOS[mes - 1]} {anio}"


def nombre_mes(mes: int) -> str:
    """Nombre completo del mes en español."""
    return MESES_COMPLETOS[mes - 1]


def rango_del_mes(anio: int, mes: int) -> tuple[date, date]:
    """Primer y último día de un mes calendario."""
    siguiente_anio, siguiente_mes = sumar_meses(anio, mes, 1)
    primero = date(anio, mes, 1)
    ultimo = date(siguiente_anio, siguiente_mes, 1)
    return primero, date.fromordinal(ultimo.toordinal() - 1)


def obtener_o_error(
    sesion: Session, modelo: type[ModeloT], identificador: int, nombre: str
) -> ModeloT:
    """Busca un registro por id o lanza un 404 con mensaje en español."""
    registro = sesion.get(modelo, identificador)
    if registro is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No se encontró {nombre} con identificador {identificador}.",
        )
    return registro


def resolver_etiquetas(
    sesion: Session, identificadores: list[int], *, solo_activas: bool = True
) -> list[Etiqueta]:
    """Convierte una lista de identificadores en etiquetas, validando que existan.

    Al registrar movimientos nuevos solo se admiten etiquetas activas; al editar un
    movimiento antiguo se permiten las inactivas para no perder su clasificación.
    """
    if not identificadores:
        return []

    unicos = list(dict.fromkeys(identificadores))
    encontradas = sesion.scalars(select(Etiqueta).where(Etiqueta.id.in_(unicos))).all()
    por_id = {etiqueta.id: etiqueta for etiqueta in encontradas}

    faltantes = [i for i in unicos if i not in por_id]
    if faltantes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No existen las etiquetas con identificador: {faltantes}.",
        )

    if solo_activas:
        inactivas = [por_id[i].nombre for i in unicos if not por_id[i].activa]
        if inactivas:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "No se pueden usar etiquetas desactivadas en un registro nuevo: "
                    + ", ".join(inactivas)
                    + "."
                ),
            )

    return [por_id[i] for i in unicos]


def repartir_entre_etiquetas(monto_centavos: int, cantidad: int) -> list[int]:
    """Reparte un monto entre varias etiquetas sin perder ni inventar centavos.

    Un gasto con tres etiquetas aporta un tercio a cada una; el residuo se suma a la
    primera. Así la suma por etiquetas es exactamente igual al total gastado y las
    gráficas cuadran.
    """
    if cantidad <= 0:
        return []
    base = monto_centavos // cantidad
    partes = [base] * cantidad
    partes[0] += monto_centavos % cantidad
    return partes


def error_solicitud(mensaje: str) -> HTTPException:
    """Construye un error 400 con mensaje en español."""
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=mensaje)


def error_validacion(mensaje: str) -> HTTPException:
    """Construye un error 422 para datos bien formados que no cuadran entre sí."""
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=mensaje)


def error_conflicto(mensaje: str) -> HTTPException:
    """Construye un error 409 para operaciones incompatibles con el estado actual."""
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=mensaje)
