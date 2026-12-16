"""Verificación del token interno que firma el servidor MCP.

Distinto del token de Supabase: otro algoritmo (solo EdDSA), otro emisor, otra audiencia
y una llave fija. Así un token de sesión nunca se acepta como del MCP ni al revés.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from uuid import UUID

import jwt
from jwt.exceptions import PyJWTError

ALGORITMOS = ["EdDSA"]
TIPO = "gastos-mcp+jwt"
EMISOR = "gastos-mcp"
AUDIENCIA = "gastos-api"
MARGEN_SEGUNDOS = 10
PERMISOS_MCP = frozenset({"gastos:leer", "gastos:escribir", "gastos:borrar"})


class TokenMcpInvalido(Exception):
    """El token no prueba una llamada legítima del servidor MCP."""


@dataclass(frozen=True)
class IdentidadMcp:
    usuario: UUID
    permisos: frozenset[str]
    grant: str
    cliente: str
    herramienta: str


def _texto(datos: dict, campo: str) -> str:
    valor = datos.get(campo)
    if not isinstance(valor, str) or not valor:
        raise TokenMcpInvalido
    return valor


def verificar_token_mcp(token: str, *, llave_publica: str) -> IdentidadMcp:
    """Identidad del token interno, o ``TokenMcpInvalido``."""
    if not llave_publica:
        raise TokenMcpInvalido
    try:
        encabezado = jwt.get_unverified_header(token)
        if encabezado.get("typ") != TIPO or encabezado.get("alg") not in ALGORITMOS:
            raise TokenMcpInvalido
        llave = jwt.PyJWK(json.loads(llave_publica))
        datos = jwt.decode(
            token,
            llave,
            algorithms=ALGORITMOS,
            audience=AUDIENCIA,
            issuer=EMISOR,
            leeway=MARGEN_SEGUNDOS,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except (PyJWTError, TypeError, ValueError):
        # ValueError cubre la llave que no es JSON; TypeError, la que no corresponde
        # al algoritmo.
        raise TokenMcpInvalido from None

    sub = _texto(datos, "sub")
    try:
        usuario = UUID(sub)
    except ValueError:
        raise TokenMcpInvalido from None
    # `UUID()` acepta llaves, sin guiones y mayúsculas; el MCP solo firma la forma canónica.
    if str(usuario) != sub:
        raise TokenMcpInvalido

    permisos = datos.get("permisos")
    if (
        not isinstance(permisos, list)
        or not permisos
        or not all(isinstance(p, str) for p in permisos)
        or not set(permisos) <= PERMISOS_MCP
    ):
        raise TokenMcpInvalido

    return IdentidadMcp(
        usuario=usuario,
        permisos=frozenset(permisos),
        grant=_texto(datos, "grant"),
        cliente=datos["cliente"] if isinstance(datos.get("cliente"), str) else "",
        herramienta=datos["herramienta"] if isinstance(datos.get("herramienta"), str) else "",
    )
