"""Clase base declarativa, convenciones de nombres y la mezcla del dueño."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Column,
    ForeignKey,
    ForeignKeyConstraint,
    MetaData,
    Table,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

ESQUEMA = "finanzas"

# Nombres predecibles para índices y restricciones: así una migración puede
# referirse a ellos sin depender del nombre que elegiría Postgres.
CONVENCION_NOMBRES = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    """Base común de todos los modelos del sistema."""

    metadata = MetaData(schema=ESQUEMA, naming_convention=CONVENCION_NOMBRES)


# Referencia mínima a la tabla de usuarios de Supabase, solo para que las claves
# foráneas hacia ella se resuelvan. La administra Supabase, no estas migraciones.
usuarios_supabase = Table(
    "users",
    Base.metadata,
    Column("id", Uuid, primary_key=True),
    schema="auth",
)


def ahora_utc() -> datetime:
    """Marca de auditoría con zona UTC.

    Delega en ``servicios.comunes.ahora`` al llamarse: importarlo al cargar el
    módulo sería circular, porque los servicios importan los modelos.
    """
    from ..servicios.comunes import ahora

    return ahora()


def columna_dueno() -> Mapped[UUID]:
    """Columna ``usuario_id``: el dueño del registro.

    Por omisión toma ``auth.uid()``, la identidad que la sesión fija en cada
    transacción; las políticas de RLS comparan contra esa misma identidad.
    """
    return mapped_column(
        Uuid,
        ForeignKey("auth.users.id", ondelete="CASCADE"),
        nullable=False,
        server_default=text("auth.uid()"),
        index=True,
    )


class ConDueno:
    """Mezcla que agrega el dueño a toda clase mapeada."""

    usuario_id: Mapped[UUID] = columna_dueno()


def unico_con_dueno() -> UniqueConstraint:
    """Clave única ``(id, usuario_id)``, el destino de las claves foráneas compuestas."""
    return UniqueConstraint("id", "usuario_id")


def referencia_con_dueno(columna: str, tabla: str, ondelete: str) -> ForeignKeyConstraint:
    """Clave foránea compuesta ``(columna, usuario_id) → tabla(id, usuario_id)``.

    Postgres no aplica RLS al revisar claves foráneas: incluir al dueño en la
    referencia es lo que impide ligar un registro propio a uno de otro usuario.
    ``SET NULL`` se limita a la columna, porque anular ``usuario_id`` violaría el
    ``NOT NULL`` y dejaría la fila sin dueño.
    """
    if ondelete == "SET NULL":
        ondelete = f"SET NULL ({columna})"
    return ForeignKeyConstraint(
        [columna, "usuario_id"],
        [f"{ESQUEMA}.{tabla}.id", f"{ESQUEMA}.{tabla}.usuario_id"],
        ondelete=ondelete,
    )


def columna_dueno_de_asociacion() -> Column:
    """La misma columna del dueño, para las tablas de asociación de Core."""
    return Column(
        "usuario_id",
        Uuid,
        ForeignKey("auth.users.id", ondelete="CASCADE"),
        nullable=False,
        server_default=text("auth.uid()"),
        index=True,
    )
