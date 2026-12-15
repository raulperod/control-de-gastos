"""Gestión del catálogo de etiquetas.

Las etiquetas nunca se eliminan: se desactivan. Así los gastos históricos conservan
su clasificación aunque la etiqueta deje de usarse.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..esquemas.catalogos import EtiquetaActualizar, EtiquetaCrear, EtiquetaLeer
from ..modelos import Etiqueta
from .comunes import error_solicitud, obtener_o_error


def listar(sesion: Session, incluir_inactivas: bool = False) -> list[EtiquetaLeer]:
    """Etiquetas ordenadas por nombre."""
    consulta = select(Etiqueta).order_by(Etiqueta.nombre)
    if not incluir_inactivas:
        consulta = consulta.where(Etiqueta.activa.is_(True))
    return [EtiquetaLeer.model_validate(e) for e in sesion.scalars(consulta).all()]


def crear(sesion: Session, datos: EtiquetaCrear) -> EtiquetaLeer:
    """Crea una etiqueta nueva."""
    etiqueta = Etiqueta(nombre=datos.nombre, color=datos.color)
    sesion.add(etiqueta)
    try:
        sesion.commit()
    except IntegrityError as error:
        sesion.rollback()
        raise error_solicitud(f"Ya existe una etiqueta llamada '{datos.nombre}'.") from error
    sesion.refresh(etiqueta)
    return EtiquetaLeer.model_validate(etiqueta)


def actualizar(
    sesion: Session, etiqueta_id: int, datos: EtiquetaActualizar
) -> EtiquetaLeer:
    """Renombra, cambia el color o activa/desactiva una etiqueta."""
    etiqueta = obtener_o_error(sesion, Etiqueta, etiqueta_id, "la etiqueta")

    if datos.nombre is not None:
        etiqueta.nombre = datos.nombre
    if datos.color is not None:
        etiqueta.color = datos.color
    if datos.activa is not None:
        etiqueta.activa = datos.activa

    try:
        sesion.commit()
    except IntegrityError as error:
        sesion.rollback()
        raise error_solicitud(f"Ya existe una etiqueta llamada '{datos.nombre}'.") from error
    sesion.refresh(etiqueta)
    return EtiquetaLeer.model_validate(etiqueta)
