"""Esquemas de la actividad de las apps conectadas."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict


class ActividadLeer(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    # Clave estable de la fila en la interfaz: dos escrituras pueden compartir instante y app.
    id: int
    creada_en: datetime
    cliente: str
    herramienta: str
    metodo: str
    tipo: str
    registro_id: int | None
