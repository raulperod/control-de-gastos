"""Dependencias compartidas por los routers."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .. import config
from ..base_datos import sesion_de
from ..sesion import (
    LLAVES_DEL_PROCESO,
    FaltaSegundoPaso,
    LlavesInalcanzables,
    ProveedorLlaves,
    SesionInvalida,
    verificar_token,
)

registro = logging.getLogger(__name__)

MENSAJE_SIN_SESION = "Inicia sesión para continuar."
MENSAJE_SESION_VENCIDA = "Tu sesión expiró. Inicia sesión de nuevo."
MENSAJE_SIN_LLAVES = "No se pudo verificar tu sesión. Intenta de nuevo en un momento."
MENSAJE_SIN_SEGUNDO_PASO = "Falta la verificación en dos pasos."


def llaves_de_sesion() -> ProveedorLlaves:
    """Proveedor de llaves públicas del proceso; las pruebas lo sustituyen."""
    return LLAVES_DEL_PROCESO


def _token_de(peticion: Request) -> str | None:
    esquema, _, token = peticion.headers.get("Authorization", "").partition(" ")
    token = token.strip()
    if esquema.lower() != "bearer" or not token:
        return None
    return token


def usuario_actual(
    peticion: Request, llaves: ProveedorLlaves = Depends(llaves_de_sesion)
) -> UUID:
    """Identifica a quien hace la petición por su token de acceso de Supabase."""
    token = _token_de(peticion)
    if token is None:
        raise HTTPException(
            status_code=401,
            detail=MENSAJE_SIN_SESION,
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        return verificar_token(token, llaves=llaves, emisor=config.EMISOR_TOKENS)
    except FaltaSegundoPaso:
        raise HTTPException(
            status_code=401,
            detail=MENSAJE_SIN_SEGUNDO_PASO,
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    except SesionInvalida:
        raise HTTPException(
            status_code=401,
            detail=MENSAJE_SESION_VENCIDA,
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    except LlavesInalcanzables as error:
        # Solo la causa; el token jamás va al registro.
        registro.warning("No se pudieron obtener las llaves de Supabase: %s", error)
        raise HTTPException(status_code=503, detail=MENSAJE_SIN_LLAVES) from None


def obtener_sesion(usuario: UUID = Depends(usuario_actual)) -> Iterator[Session]:
    """Entrega una sesión a nombre del usuario y la cierra al terminar la petición."""
    sesion = sesion_de(usuario)
    try:
        yield sesion
    finally:
        sesion.close()


# Sesión de base de datos inyectada en cada petición.
SesionBD = Annotated[Session, Depends(obtener_sesion)]
