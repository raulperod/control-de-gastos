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
from ..identidad_mcp import TokenMcpInvalido, verificar_token_mcp
from ..permisos_mcp import (
    PERMISO_BORRAR,
    PERMISO_ESCRIBIR,
    PERMISO_LEER,
    RUTAS_MCP,
    identidad_mcp,
    permiso_para,
)
from ..servicios import servicio_bitacora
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
ENCABEZADO_MCP = "X-Gastos-Mcp"
MENSAJE_CONEXION_INVALIDA = "La conexión ya no es válida."
MENSAJE_DOS_ENCABEZADOS = MENSAJE_CONEXION_INVALIDA
MENSAJE_RUTA_NO_DISPONIBLE = "Esta acción no está disponible para apps conectadas."
_VERBO_DEL_PERMISO = {PERMISO_LEER: "leer", PERMISO_ESCRIBIR: "escribir", PERMISO_BORRAR: "borrar"}


def llaves_de_sesion() -> ProveedorLlaves:
    """Proveedor de llaves públicas del proceso; las pruebas lo sustituyen."""
    return LLAVES_DEL_PROCESO


def _token_de(peticion: Request) -> str | None:
    esquema, _, token = peticion.headers.get("Authorization", "").partition(" ")
    token = token.strip()
    if esquema.lower() != "bearer" or not token:
        return None
    return token


def _plantilla_de_ruta(peticion: Request) -> str | None:
    ruta = peticion.scope.get("route")
    return getattr(ruta, "path", None)


def usuario_mcp(peticion: Request) -> UUID:
    """Identifica a una app conectada por su token interno del MCP.

    Verifica el token, acepta solo las rutas de la lista cerrada y exige el permiso
    del método. Deja la identidad en ``peticion.state.identidad_mcp`` para la bitácora.
    """
    if "Authorization" in peticion.headers:
        # Dos identidades a la vez: no se elige ninguna.
        raise HTTPException(status_code=401, detail=MENSAJE_DOS_ENCABEZADOS)
    try:
        identidad = verificar_token_mcp(
            peticion.headers.get(ENCABEZADO_MCP, ""), llave_publica=config.LLAVE_PUBLICA_MCP
        )
    except TokenMcpInvalido:
        raise HTTPException(status_code=401, detail=MENSAJE_CONEXION_INVALIDA) from None

    metodo = peticion.method.upper()
    if (metodo, _plantilla_de_ruta(peticion)) not in RUTAS_MCP:
        raise HTTPException(status_code=403, detail=MENSAJE_RUTA_NO_DISPONIBLE)
    permiso = permiso_para(metodo)
    if permiso not in identidad.permisos:
        raise HTTPException(
            status_code=403,
            detail=f"Esta conexión no tiene permiso para {_VERBO_DEL_PERMISO[permiso]}.",
        )
    peticion.state.identidad_mcp = identidad
    return identidad.usuario


def usuario_actual(
    peticion: Request, llaves: ProveedorLlaves = Depends(llaves_de_sesion)
) -> UUID:
    """Identifica a quien hace la petición: app conectada por MCP o sesión de Supabase."""
    if ENCABEZADO_MCP in peticion.headers:
        return usuario_mcp(peticion)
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


def _registro_id_de(peticion: Request) -> int | None:
    """Primer parámetro de ruta que sea un entero; ``None`` si ninguno lo es."""
    for valor in peticion.path_params.values():
        texto = str(valor)
        if texto.isascii() and texto.isdigit() and len(texto) < 10:
            return int(texto)
    return None


def obtener_sesion(
    peticion: Request, usuario: UUID = Depends(usuario_actual)
) -> Iterator[Session]:
    """Entrega una sesión a nombre del usuario y la cierra al terminar la petición.

    Si la escritura viene de una app conectada, deja anotada la bitácora para que se
    guarde en la misma transacción.
    """
    sesion = sesion_de(usuario)
    identidad = identidad_mcp(peticion)
    if identidad is not None and peticion.method.upper() != "GET":
        servicio_bitacora.registrar_al_confirmar(
            sesion,
            identidad,
            peticion.method.upper(),
            RUTAS_MCP[(peticion.method.upper(), _plantilla_de_ruta(peticion))],
            _registro_id_de(peticion),
        )
    try:
        yield sesion
    finally:
        sesion.close()


# Sesión de base de datos inyectada en cada petición.
SesionBD = Annotated[Session, Depends(obtener_sesion)]
