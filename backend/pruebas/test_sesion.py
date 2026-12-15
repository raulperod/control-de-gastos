"""Verificación del token de Supabase: quién hace la petición.

Las llaves se generan aquí mismo y se sirven desde memoria: estas pruebas no tocan
la red. La prueba contra el Supabase local real es aparte.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from json import JSONDecodeError
from typing import Any
from uuid import UUID

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt import PyJWKClient
from jwt.exceptions import PyJWKClientConnectionError

from app import config
from app.main import aplicacion
from app.rutas.dependencias import llaves_de_sesion, usuario_actual
from app import sesion as modulo_sesion
from app.sesion import (
    ALGORITMOS,
    ESPERA_ENTRE_RECARGAS_SEGUNDOS,
    LlavesDelProceso,
    FaltaSegundoPaso,
    LlavesInalcanzables,
    ProveedorJWKS,
    SesionInvalida,
    verificar_token,
)
from pruebas.conftest import UUID_A

EMISOR = "http://127.0.0.1:55321/auth/v1"
KID = "llave-de-prueba"

MENSAJE_SIN_TOKEN = "Inicia sesión para continuar."
MENSAJE_VENCIDA = "Tu sesión expiró. Inicia sesión de nuevo."
MENSAJE_SIN_LLAVES = "No se pudo verificar tu sesión. Intenta de nuevo en un momento."
MENSAJE_SIN_SEGUNDO_PASO = "Falta la verificación en dos pasos."


def _nueva_llave() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


LLAVE = _nueva_llave()
OTRA_LLAVE = _nueva_llave()


class ProveedorEnMemoria:
    """Entrega llaves públicas desde un diccionario, sin red."""

    def __init__(self, llaves: dict[str, Any]):
        self._llaves = llaves

    def llave_para(self, kid: str) -> Any:
        try:
            return self._llaves[kid]
        except KeyError:
            raise SesionInvalida from None


class ProveedorCaido:
    def llave_para(self, kid: str) -> Any:  # noqa: ARG002
        raise LlavesInalcanzables


PROVEEDOR = ProveedorEnMemoria({KID: LLAVE.public_key()})


def _carga(**cambios: Any) -> dict[str, Any]:
    ahora = int(time.time())
    datos = {
        "sub": str(UUID_A),
        "iss": EMISOR,
        "aud": "authenticated",
        "role": "authenticated",
        "aal": "aal2",
        "iat": ahora,
        "exp": ahora + 3600,
    }
    datos.update(cambios)
    return {clave: valor for clave, valor in datos.items() if valor is not None}


def _token(
    llave: ec.EllipticCurvePrivateKey = LLAVE, kid: str = KID, **cambios: Any
) -> str:
    return jwt.encode(_carga(**cambios), llave, algorithm="ES256", headers={"kid": kid})


def _verificar(token: str, llaves: Any = PROVEEDOR, **opciones: Any) -> UUID:
    return verificar_token(token, llaves=llaves, emisor=EMISOR, **opciones)


def _b64(datos: bytes) -> str:
    return base64.urlsafe_b64encode(datos).rstrip(b"=").decode()


def _sin_firmar(encabezado: dict, carga: dict, firma: bytes = b"") -> str:
    partes = [_b64(json.dumps(encabezado).encode()), _b64(json.dumps(carga).encode())]
    return ".".join([*partes, _b64(firma)])


# --- verificar_token ---------------------------------------------------------


def test_token_valido_devuelve_el_usuario():
    assert _verificar(_token()) == UUID_A


def test_rechaza_usuario_anonimo():
    with pytest.raises(SesionInvalida):
        _verificar(_token(is_anonymous=True))


@pytest.mark.parametrize("anonimo", [False, None])
def test_acepta_is_anonymous_falso_o_ausente(anonimo):
    assert _verificar(_token(is_anonymous=anonimo)) == UUID_A


@pytest.mark.parametrize("nivel", ["aal1", None, "aal3", 2])
def test_rechaza_token_sin_segundo_paso(nivel):
    with pytest.raises(FaltaSegundoPaso):
        _verificar(_token(aal=nivel))


def test_falta_segundo_paso_es_sesion_invalida():
    assert issubclass(FaltaSegundoPaso, SesionInvalida)


def test_token_vencido_es_invalido():
    ahora = int(time.time())
    with pytest.raises(SesionInvalida):
        _verificar(_token(exp=ahora - 60, iat=ahora - 3660))


def test_margen_de_diez_segundos_para_relojes_desfasados():
    ahora = int(time.time())
    assert _verificar(_token(exp=ahora - 3, iat=ahora - 3600)) == UUID_A


def test_rechaza_otro_emisor_y_otra_audiencia():
    with pytest.raises(SesionInvalida):
        _verificar(_token(iss="http://127.0.0.1:9999/auth/v1"))
    with pytest.raises(SesionInvalida):
        _verificar(_token(aud="anon"))
    with pytest.raises(SesionInvalida):
        _verificar(_token(iss=None))
    with pytest.raises(SesionInvalida):
        _verificar(_token(aud=None))


def test_rechaza_alg_none_y_hs256():
    sin_firma = _sin_firmar({"alg": "none", "typ": "JWT", "kid": KID}, _carga())
    with pytest.raises(SesionInvalida):
        _verificar(sin_firma)

    publica_pem = LLAVE.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    encabezado = {"alg": "HS256", "typ": "JWT", "kid": KID}
    sin_firma = _sin_firmar(encabezado, _carga()).rsplit(".", 1)[0]
    firma = hmac.new(publica_pem, sin_firma.encode(), hashlib.sha256).digest()
    with pytest.raises(SesionInvalida):
        _verificar(f"{sin_firma}.{_b64(firma)}")
    # El mismo ataque con la llave tal como la entrega el proveedor real.
    with pytest.raises(SesionInvalida):
        _verificar(
            f"{sin_firma}.{_b64(firma)}",
            llaves=ProveedorEnMemoria({KID: publica_pem}),
        )


def test_rechaza_firma_de_otra_llave():
    with pytest.raises(SesionInvalida):
        _verificar(_token(llave=OTRA_LLAVE))


def test_rechaza_sub_que_no_es_uuid():
    for sub in ("usuario-a", "", str(UUID_A).replace("-", ""), None):
        with pytest.raises(SesionInvalida):
            _verificar(_token(sub=sub))
    with pytest.raises(SesionInvalida):
        _verificar(_token(sub=12345))


def test_rechaza_token_sin_vencimiento_y_basura():
    with pytest.raises(SesionInvalida):
        _verificar(_token(exp=None))
    for basura in ("", "abc", "a.b.c", "x" * 50):
        with pytest.raises(SesionInvalida):
            _verificar(basura)


def test_rechaza_token_sin_kid():
    token = jwt.encode(_carga(), LLAVE, algorithm="ES256")
    with pytest.raises(SesionInvalida):
        _verificar(token)


def test_llaves_inalcanzables_no_se_disfrazan_de_sesion_invalida():
    with pytest.raises(LlavesInalcanzables):
        _verificar(_token(), llaves=ProveedorCaido())


# --- ProveedorJWKS, sobre PyJWKClient sin red ------------------------------------


def _conjunto(*pares: tuple[str, ec.EllipticCurvePrivateKey]) -> dict:
    llaves = []
    for kid, privada in pares:
        jwk = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(privada.public_key()))
        llaves.append({**jwk, "kid": kid, "alg": "ES256", "use": "sig"})
    return {"keys": llaves}


class ClienteJWKSFalso(PyJWKClient):
    """``PyJWKClient`` que sirve conjuntos de llaves en orden y cuenta las descargas."""

    def __init__(self, *respuestas: Any):
        super().__init__(
            "http://127.0.0.1:55321/auth/v1/.well-known/jwks.json",
            lifespan=600,
        )
        self._respuestas = list(respuestas)
        self.descargas = 0

    def fetch_data(self) -> Any:
        self.descargas += 1
        respuesta = self._respuestas[min(self.descargas, len(self._respuestas)) - 1]
        if isinstance(respuesta, Exception):
            raise respuesta
        return respuesta


class RelojFalso:
    def __init__(self) -> None:
        self.ahora = 1_000.0

    def __call__(self) -> float:
        return self.ahora


def test_kid_desconocido_vuelve_a_pedir_llaves():
    cliente = ClienteJWKSFalso(
        _conjunto(("vieja", OTRA_LLAVE)),
        _conjunto(("vieja", OTRA_LLAVE), ("nueva", LLAVE)),
    )
    proveedor = ProveedorJWKS(cliente)
    assert _verificar(_token(kid="nueva"), llaves=proveedor) == UUID_A
    assert cliente.descargas == 2
    # Ya en caché: no se vuelve a descargar.
    assert _verificar(_token(kid="nueva"), llaves=proveedor) == UUID_A
    assert cliente.descargas == 2


def test_kid_que_no_aparece_tras_recargar_es_sesion_invalida():
    cliente = ClienteJWKSFalso(_conjunto(("vieja", OTRA_LLAVE)))
    with pytest.raises(SesionInvalida):
        _verificar(_token(kid="inventada"), llaves=ProveedorJWKS(cliente))
    assert cliente.descargas == 2


def test_jwks_sin_red_son_llaves_inalcanzables():
    caida = PyJWKClientConnectionError("tiempo de espera agotado")
    with pytest.raises(LlavesInalcanzables):
        _verificar(_token(), llaves=ProveedorJWKS(ClienteJWKSFalso(caida)))
    with pytest.raises(LlavesInalcanzables):
        _verificar(_token(), llaves=ProveedorJWKS(ClienteJWKSFalso({"keys": []})))
    with pytest.raises(LlavesInalcanzables):
        _verificar(_token(), llaves=ProveedorJWKS(ClienteJWKSFalso(["no es un objeto"])))


def test_jwks_que_se_cae_al_recargar_son_llaves_inalcanzables():
    cliente = ClienteJWKSFalso(
        _conjunto(("vieja", OTRA_LLAVE)), PyJWKClientConnectionError("sin red")
    )
    with pytest.raises(LlavesInalcanzables):
        _verificar(_token(kid="nueva"), llaves=ProveedorJWKS(cliente))


def test_solo_algoritmos_asimetricos():
    assert ALGORITMOS == ["ES256", "RS256"]


def test_jwks_mal_formado_o_cortado_son_llaves_inalcanzables():
    for falla in (JSONDecodeError("x", "", 0), ConnectionResetError("cortada"), OSError()):
        with pytest.raises(LlavesInalcanzables):
            _verificar(_token(), llaves=ProveedorJWKS(ClienteJWKSFalso(falla)))


def test_jwks_mal_formado_al_recargar_son_llaves_inalcanzables():
    """Solo «no hay llave con ese kid» es culpa del token; lo demás es de Supabase."""
    for recarga in (
        {"keys": []},
        ["no es un objeto"],
        JSONDecodeError("x", "", 0),
        ConnectionResetError("cortada"),
        {"keys": [{"kty": "EC", "kid": "nueva", "use": "enc"}]},
    ):
        cliente = ClienteJWKSFalso(_conjunto(("vieja", OTRA_LLAVE)), recarga)
        with pytest.raises(LlavesInalcanzables):
            _verificar(_token(kid="nueva"), llaves=ProveedorJWKS(cliente))


def test_kid_desconocido_tras_la_espera_recarga_una_vez():
    reloj = RelojFalso()
    cliente = ClienteJWKSFalso(
        _conjunto(("vieja", OTRA_LLAVE)),
        _conjunto(("vieja", OTRA_LLAVE)),
        _conjunto(("vieja", OTRA_LLAVE), ("nueva", LLAVE)),
    )
    proveedor = ProveedorJWKS(cliente, reloj=reloj)
    with pytest.raises(SesionInvalida):
        _verificar(_token(kid="nueva"), llaves=proveedor)
    assert cliente.descargas == 2

    reloj.ahora += ESPERA_ENTRE_RECARGAS_SEGUNDOS
    assert _verificar(_token(kid="nueva"), llaves=proveedor) == UUID_A
    assert cliente.descargas == 3


def test_kid_desconocido_durante_la_espera_no_descarga():
    reloj = RelojFalso()
    cliente = ClienteJWKSFalso(
        _conjunto(("vieja", OTRA_LLAVE)),
        _conjunto(("vieja", OTRA_LLAVE)),
        _conjunto(("vieja", OTRA_LLAVE), ("nueva", LLAVE)),
    )
    proveedor = ProveedorJWKS(cliente, reloj=reloj)
    with pytest.raises(SesionInvalida):
        _verificar(_token(kid="inventada"), llaves=proveedor)
    assert cliente.descargas == 2

    reloj.ahora += ESPERA_ENTRE_RECARGAS_SEGUNDOS - 1
    for kid in ("inventada", "nueva", "otra"):
        with pytest.raises(SesionInvalida):
            _verificar(_token(kid=kid), llaves=proveedor)
    assert cliente.descargas == 2


def test_kid_conocido_no_espera_ni_descarga():
    reloj = RelojFalso()
    cliente = ClienteJWKSFalso(_conjunto((KID, LLAVE)))
    proveedor = ProveedorJWKS(cliente, reloj=reloj)
    with pytest.raises(SesionInvalida):
        _verificar(_token(kid="inventada"), llaves=proveedor)
    assert _verificar(_token(), llaves=proveedor) == UUID_A
    assert cliente.descargas == 2


def test_token_con_algoritmo_distinto_al_de_su_llave_es_invalido():
    """La llave publicada es para ES384: un token ES256 con ese kid no se acepta."""
    conjunto = _conjunto((KID, LLAVE))
    conjunto["keys"][0]["alg"] = "ES384"
    cliente = ClienteJWKSFalso(conjunto)
    with pytest.raises(SesionInvalida):
        _verificar(_token(), llaves=ProveedorJWKS(cliente))


def test_sin_supabase_url_son_llaves_inalcanzables(monkeypatch):
    monkeypatch.setattr(config, "SUPABASE_URL", "")
    with pytest.raises(LlavesInalcanzables):
        LlavesDelProceso().llave_para(KID)


# --- usuario_actual por la API ---------------------------------------------------


@pytest.fixture
def cliente_real():
    """Cliente sin la sustitución de ``X-Usuario-Prueba``: verifica el token de verdad."""
    sustitucion = aplicacion.dependency_overrides.pop(usuario_actual, None)
    try:
        yield TestClient(aplicacion)
    finally:
        aplicacion.dependency_overrides.pop(llaves_de_sesion, None)
        if sustitucion is not None:
            aplicacion.dependency_overrides[usuario_actual] = sustitucion


def _con_llaves(proveedor: Any) -> None:
    aplicacion.dependency_overrides[llaves_de_sesion] = lambda: proveedor


def _autorizacion(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_sin_encabezado_y_con_token_malo_responden_401(cliente_real, monkeypatch):
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    _con_llaves(PROVEEDOR)

    for encabezados in ({}, {"Authorization": "Bearer "}, {"Authorization": "Basic eDp5"}):
        respuesta = cliente_real.get("/api/tarjetas", headers=encabezados)
        assert respuesta.status_code == 401, encabezados
        assert respuesta.json()["detail"] == MENSAJE_SIN_TOKEN

    ahora = int(time.time())
    for token in ("basura", _token(llave=OTRA_LLAVE), _token(exp=ahora - 60)):
        respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(token))
        assert respuesta.status_code == 401
        assert respuesta.json()["detail"] == MENSAJE_VENCIDA

    # El encabezado de pruebas no sirve frente a la verificación real.
    respuesta = cliente_real.get("/api/tarjetas", headers={"X-Usuario-Prueba": str(UUID_A)})
    assert respuesta.status_code == 401


def test_token_aal1_responde_401_por_falta_del_segundo_paso(cliente_real, monkeypatch):
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    _con_llaves(PROVEEDOR)
    respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token(aal="aal1")))
    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == MENSAJE_SIN_SEGUNDO_PASO
    assert respuesta.headers["WWW-Authenticate"] == "Bearer"


def test_jwks_caido_responde_503(cliente_real, monkeypatch):
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    _con_llaves(ProveedorCaido())
    respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token()))
    assert respuesta.status_code == 503
    assert respuesta.json()["detail"] == MENSAJE_SIN_LLAVES


def test_sin_supabase_url_responde_503(cliente_real, monkeypatch):
    monkeypatch.setattr(config, "SUPABASE_URL", "")
    _con_llaves(LlavesDelProceso())
    respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token()))
    assert respuesta.status_code == 503
    assert respuesta.json()["detail"] == MENSAJE_SIN_LLAVES


def test_token_valido_por_la_api_atiende_al_usuario(cliente_real, base_limpia, monkeypatch):  # noqa: ARG001
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    _con_llaves(PROVEEDOR)
    respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token()))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json() == []


@pytest.mark.parametrize(
    "falla",
    [JSONDecodeError("x", "", 0), ConnectionResetError("cortada")],
    ids=["cuerpo-que-no-es-json", "conexion-cortada"],
)
def test_jwks_mal_formado_responde_503(cliente_real, monkeypatch, falla):
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    _con_llaves(ProveedorJWKS(ClienteJWKSFalso(falla)))
    respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token()))
    assert respuesta.status_code == 503
    assert respuesta.json()["detail"] == MENSAJE_SIN_LLAVES


def test_supabase_url_sin_esquema_responde_503_y_no_se_guarda(cliente_real, monkeypatch):
    monkeypatch.setattr(config, "EMISOR_TOKENS", EMISOR)
    monkeypatch.setattr(config, "SUPABASE_URL", "127.0.0.1:55321")
    monkeypatch.setattr(config, "URL_LLAVES", "127.0.0.1:55321/auth/v1/.well-known/jwks.json")
    llaves = LlavesDelProceso()
    _con_llaves(llaves)
    for _ in range(2):
        respuesta = cliente_real.get("/api/tarjetas", headers=_autorizacion(_token()))
        assert respuesta.status_code == 503
        assert respuesta.json()["detail"] == MENSAJE_SIN_LLAVES

    # La construcción fallida no quedó guardada: al corregirse, se reintenta.
    monkeypatch.setattr(modulo_sesion, "proveedor_jwks", lambda url: PROVEEDOR)  # noqa: ARG005
    assert llaves.llave_para(KID) == PROVEEDOR.llave_para(KID)
