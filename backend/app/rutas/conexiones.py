"""Apps conectadas: lo que han escrito en tu cuenta.

Solo con sesión de Supabase: ninguna ruta de este módulo está en la lista cerrada del MCP.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends

from ..esquemas.conexiones import ActividadLeer
from ..servicios import servicio_bitacora
from .dependencias import SesionBD, usuario_actual

router = APIRouter(prefix="/api/conexiones", tags=["Apps conectadas"])


@router.get(
    "/actividad",
    response_model=list[ActividadLeer],
    summary="Últimas escrituras de las apps conectadas",
)
def actividad(sesion: SesionBD, usuario: UUID = Depends(usuario_actual)) -> list[ActividadLeer]:
    return servicio_bitacora.actividad_reciente(sesion, usuario)
