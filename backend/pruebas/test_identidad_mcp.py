"""Verificación del token interno que firma el servidor MCP."""

from __future__ import annotations

import base64
import json
import time
from datetime import datetime, timezone
from uuid import UUID

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.identidad_mcp import (
    PERMISOS_MCP,
    IdentidadMcp,
    TokenMcpInvalido,
    verificar_token_mcp,
)

UUID_A = UUID("aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb")

LLAVE_PRIVADA = Ed25519PrivateKey.generate()
LLAVE_AJENA = Ed25519PrivateKey.generate()


def _jwk_publica(llave: Ed25519PrivateKey) -> str:
    return jwt.algorithms.OKPAlgorithm.to_jwk(llave.public_key())


LLAVE_PUBLICA = _jwk_publica(LLAVE_PRIVADA)
LLAVE_PUBLICA_CRUDA = LLAVE_PRIVADA.public_key().public_bytes(
    Encoding.Raw, PublicFormat.Raw
)


def firmar(
    *, quitar: tuple[str, ...] = (), encabezado=None, llave=LLAVE_PRIVADA,
    algoritmo="EdDSA", **cambios
) -> str:
    ahora = int(time.time())
    cuerpo = {
        "iss": "gastos-mcp",
        "aud": "gastos-api",
        "sub": str(UUID_A),
        "permisos": ["gastos:leer"],
        "grant": "grant-ejemplo",
        "cliente": "cliente-ejemplo",
        "herramienta": "listar_gastos",
        "iat": ahora,
        "exp": ahora + 60,
    }
    cuerpo.update(cambios)
    for campo in quitar:
        cuerpo.pop(campo)
    cabecera = {"typ": "gastos-mcp+jwt"}
    cabecera.update(encabezado or {})
    return jwt.encode(cuerpo, llave, algorithm=algoritmo, headers=cabecera)


def test_token_valido_devuelve_la_identidad():
    identidad = verificar_token_mcp(firmar(), llave_publica=LLAVE_PUBLICA)
    assert isinstance(identidad, IdentidadMcp)
    assert identidad.usuario == UUID_A
    assert identidad.permisos == frozenset({"gastos:leer"})
    assert identidad.grant == "grant-ejemplo"
    assert identidad.cliente == "cliente-ejemplo"
    assert identidad.herramienta == "listar_gastos"


def test_permisos_conocidos():
    assert PERMISOS_MCP == {"gastos:leer", "gastos:escribir", "gastos:borrar"}


def test_margen_de_reloj():
    ahora = int(time.time())
    token = firmar(iat=ahora - 60, exp=ahora - 9)
    assert verificar_token_mcp(token, llave_publica=LLAVE_PUBLICA).usuario == UUID_A


CASOS = {
    "vencido": (lambda: firmar(exp=int(time.time()) - 11), LLAVE_PUBLICA),
    "iss distinto": (lambda: firmar(iss="otro"), LLAVE_PUBLICA),
    "aud authenticated": (lambda: firmar(aud="authenticated"), LLAVE_PUBLICA),
    "alg HS256": (
        lambda: jwt.encode(
            {"iss": "gastos-mcp", "aud": "gastos-api", "sub": str(UUID_A),
             "permisos": ["gastos:leer"], "grant": "g", "iat": int(time.time()),
             "exp": int(time.time()) + 60},
            LLAVE_PUBLICA_CRUDA, algorithm="HS256", headers={"typ": "gastos-mcp+jwt"},
        ),
        LLAVE_PUBLICA,
    ),
    "alg ES256": (
        lambda: firmar(llave=ec.generate_private_key(ec.SECP256R1()), algoritmo="ES256"),
        LLAVE_PUBLICA,
    ),
    "typ distinto": (lambda: firmar(encabezado={"typ": "JWT"}), LLAVE_PUBLICA),
    "otra llave": (lambda: firmar(llave=LLAVE_AJENA), LLAVE_PUBLICA),
    "sub en mayusculas": (lambda: firmar(sub=str(UUID_A).upper()), LLAVE_PUBLICA),
    "permiso desconocido": (lambda: firmar(permisos=["gastos:leer", "root"]), LLAVE_PUBLICA),
    "permisos vacios": (lambda: firmar(permisos=[]), LLAVE_PUBLICA),
    "sin grant": (lambda: firmar(quitar=("grant",)), LLAVE_PUBLICA),
    "llave publica vacia": (lambda: firmar(), ""),
    "vigencia de 71 s": (
        lambda: firmar(iat=int(time.time()), exp=int(time.time()) + 71), LLAVE_PUBLICA
    ),
    "sin cliente": (lambda: firmar(quitar=("cliente",)), LLAVE_PUBLICA),
    "cliente vacio": (lambda: firmar(cliente=""), LLAVE_PUBLICA),
    "cliente no es texto": (lambda: firmar(cliente=7), LLAVE_PUBLICA),
    "sin herramienta": (lambda: firmar(quitar=("herramienta",)), LLAVE_PUBLICA),
    "herramienta vacia": (lambda: firmar(herramienta=""), LLAVE_PUBLICA),
    "herramienta no es texto": (lambda: firmar(herramienta=["x"]), LLAVE_PUBLICA),
    "vigencia cero": (
        lambda: firmar(iat=int(time.time()), exp=int(time.time())), LLAVE_PUBLICA
    ),
    "vigencia negativa": (
        lambda: firmar(iat=int(time.time()) + 5, exp=int(time.time()) + 1), LLAVE_PUBLICA
    ),
    "exp decimal": (lambda: firmar(exp=time.time() + 60.5), LLAVE_PUBLICA),
    "iat decimal": (lambda: firmar(iat=time.time()), LLAVE_PUBLICA),
    "iat texto": (lambda: firmar(iat=str(int(time.time()))), LLAVE_PUBLICA),
    "exp booleano": (lambda: firmar(exp=True), LLAVE_PUBLICA),
    "sin exp": (lambda: firmar(quitar=("exp",)), LLAVE_PUBLICA),
    "sin iat": (lambda: firmar(quitar=("iat",)), LLAVE_PUBLICA),
    "no es un JWT": (lambda: "esto-no-es-un-jwt", LLAVE_PUBLICA),
    "tres partes sin sentido": (lambda: "a.b.c", LLAVE_PUBLICA),
}


@pytest.mark.parametrize("nombre", list(CASOS))
def test_rechaza(nombre):
    construir, llave_publica = CASOS[nombre]
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(construir(), llave_publica=llave_publica)


def test_vigencia_de_70_segundos_es_el_limite():
    ahora = int(time.time())
    token = firmar(iat=ahora, exp=ahora + 70)
    assert verificar_token_mcp(token, llave_publica=LLAVE_PUBLICA).usuario == UUID_A


# --- Bordes del reloj (con el reloj de PyJWT detenido) y forma de los datos ---------------------

FIJO = datetime(2026, 12, 15, 18, 0, tzinfo=timezone.utc)
T = int(FIJO.timestamp())


@pytest.fixture
def reloj_detenido(monkeypatch):
    class _Reloj(datetime):
        @classmethod
        def now(cls, tz=None):  # noqa: ARG003
            return FIJO

    monkeypatch.setattr(jwt.api_jwt, "datetime", _Reloj)


def _b64(datos: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(datos).encode()).rstrip(b"=").decode()


def test_rechaza_alg_none():
    ahora = int(time.time())
    cuerpo = {"iss": "gastos-mcp", "aud": "gastos-api", "sub": str(UUID_A), "permisos": ["gastos:leer"],
              "grant": "g", "cliente": "c", "herramienta": "h", "iat": ahora, "exp": ahora + 60}
    token = f"{_b64({'alg': 'none', 'typ': 'gastos-mcp+jwt'})}.{_b64(cuerpo)}."
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(token, llave_publica=LLAVE_PUBLICA)


def test_iat_diez_segundos_en_el_futuro_se_acepta_y_once_no(reloj_detenido):  # noqa: ARG001
    assert verificar_token_mcp(firmar(iat=T + 10, exp=T + 70), llave_publica=LLAVE_PUBLICA).usuario == UUID_A
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(firmar(iat=T + 11, exp=T + 71), llave_publica=LLAVE_PUBLICA)


def test_exp_hace_nueve_segundos_se_acepta_y_hace_diez_no(reloj_detenido):  # noqa: ARG001
    assert verificar_token_mcp(firmar(iat=T - 51, exp=T - 9), llave_publica=LLAVE_PUBLICA).usuario == UUID_A
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(firmar(iat=T - 50, exp=T - 10), llave_publica=LLAVE_PUBLICA)


@pytest.mark.parametrize("campo", ["iss", "aud", "sub"])
def test_rechaza_sin_reclamo_obligatorio(campo):
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(firmar(quitar=(campo,)), llave_publica=LLAVE_PUBLICA)


@pytest.mark.parametrize("permisos", ["gastos:leer", "gastos:leer gastos:escribir", None, {"gastos:leer": 1}])
def test_rechaza_permisos_que_no_son_lista(permisos):
    with pytest.raises(TokenMcpInvalido):
        verificar_token_mcp(firmar(permisos=permisos), llave_publica=LLAVE_PUBLICA)
