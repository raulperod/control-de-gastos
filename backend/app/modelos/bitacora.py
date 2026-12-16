"""Bitácora de lo que escriben las apps conectadas por el MCP."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, ConDueno, ahora_utc


class BitacoraMcp(ConDueno, Base):
    """Una escritura hecha por una app conectada: qué, quién y cuándo, nunca el contenido.

    No guarda montos, textos ni descripciones: solo el tipo de registro y su
    identificador, para que la persona vea qué tocó cada app.
    """

    __tablename__ = "bitacora_mcp"
    __table_args__ = (
        CheckConstraint("metodo IN ('POST', 'PUT', 'DELETE')", name="metodo_valido"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    creada_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora_utc)
    cliente: Mapped[str] = mapped_column(String(200))
    grant_id: Mapped[str] = mapped_column(String(128))
    herramienta: Mapped[str] = mapped_column(String(60))
    metodo: Mapped[str] = mapped_column(String(6))
    tipo: Mapped[str] = mapped_column(String(40))
    registro_id: Mapped[int | None] = mapped_column(Integer)
