"""Bitácora de las escrituras de apps conectadas.

La fila se escribe en la misma transacción que la escritura: si esta se deshace,
la bitácora también, y si se confirma, queda registrada sin otro viaje.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import delete, event, insert, select
from sqlalchemy.orm import Session

from ..identidad_mcp import IdentidadMcp
from ..modelos.bitacora import BitacoraMcp
from .comunes import ahora

FILAS_POR_USUARIO = 500
FILAS_VISIBLES = 50

_tabla = BitacoraMcp.__table__


def registrar_al_confirmar(
    sesion: Session, identidad: IdentidadMcp, metodo: str, tipo: str, registro_id: int | None
) -> None:
    """Anota la escritura en el primer ``commit`` de la sesión y se retira."""

    def escribir(sesion_que_confirma: Session) -> None:
        sesion_que_confirma.execute(
            insert(_tabla).values(
                usuario_id=identidad.usuario,
                creada_en=ahora(),
                cliente=identidad.cliente[:200],
                grant_id=identidad.grant[:128],
                herramienta=identidad.herramienta[:60],
                metodo=metodo,
                tipo=tipo,
                registro_id=registro_id,
            )
        )
        conservadas = (
            select(_tabla.c.id)
            .where(_tabla.c.usuario_id == identidad.usuario)
            .order_by(_tabla.c.id.desc())
            .limit(FILAS_POR_USUARIO)
        )
        sesion_que_confirma.execute(
            delete(_tabla).where(
                _tabla.c.usuario_id == identidad.usuario, _tabla.c.id.not_in(conservadas)
            )
        )

    event.listen(sesion, "before_commit", escribir, once=True)


def actividad_reciente(sesion: Session, usuario_id: UUID) -> list[BitacoraMcp]:
    """Las últimas escrituras de la persona, de la más reciente a la más antigua."""
    return list(
        sesion.scalars(
            select(BitacoraMcp)
            .where(BitacoraMcp.usuario_id == usuario_id)
            .order_by(BitacoraMcp.id.desc())
            .limit(FILAS_VISIBLES)
        )
    )
