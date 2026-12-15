"""Tipos y clases base compartidos por todos los esquemas de la API."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

# Los montos viajan siempre como enteros de centavos: nunca como decimales o flotantes.
MontoCentavos = Annotated[
    int, Field(gt=0, le=99_999_999_99, description="Monto en centavos de peso mexicano")
]
MontoCentavosOpcional = Annotated[
    int, Field(ge=0, le=99_999_999_99, description="Monto en centavos de peso mexicano")
]
ColorHexadecimal = Annotated[
    str, Field(pattern=r"^#[0-9a-fA-F]{6}$", description="Color en formato #rrggbb")
]
DiaDelMes = Annotated[int, Field(ge=1, le=31)]
Mes = Annotated[int, Field(ge=1, le=12)]
Anio = Annotated[int, Field(ge=2000, le=2999)]
TextoCorto = Annotated[str, Field(min_length=1, max_length=200)]


class ModeloBase(BaseModel):
    """Base de los esquemas de salida: permite construirlos desde modelos ORM."""

    model_config = ConfigDict(from_attributes=True)


class ModeloEntrada(BaseModel):
    """Base de los esquemas de entrada: rechaza campos desconocidos."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RespuestaSimple(BaseModel):
    """Respuesta genérica para operaciones que solo confirman un resultado."""

    mensaje: str
