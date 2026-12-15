"""Pruebas contra la API de Auth de Supabase local: registro cerrado y tokens reales.

Las llaves se leen de ``npx supabase status -o env`` al correr la prueba; nunca se
escriben en el repositorio ni en la salida.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import shutil
import struct
import time
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

import httpx
import pytest

from app.sesion import FaltaSegundoPaso, proveedor_jwks, verificar_token

URL_API = "http://127.0.0.1:55321"
EMISOR = f"{URL_API}/auth/v1"
URL_LLAVES = f"{EMISOR}/.well-known/jwks.json"
RAIZ_DEL_REPOSITORIO = Path(__file__).resolve().parents[2]
CARPETA_DOCKER = os.environ.get("FINANZAS_DOCKER_BIN")
CORREO_REAL = "real@pruebas.invalid"
CONTRASENA = "ficticia-1234"
AYUDA_ARRANQUE = (
    "No se pudieron leer las llaves de Supabase local. Inícialo desde la raíz del "
    "repositorio con `npx supabase start` (Docker Desktop debe estar abierto y su CLI debe estar en el PATH o en la "
    "variable FINANZAS_DOCKER_BIN)."
)


def exigir_api_local(url: str) -> None:
    anfitrion = urlparse(url).hostname
    if anfitrion not in ("127.0.0.1", "localhost"):
        pytest.exit(f"Las pruebas de Auth solo corren contra Supabase local, no contra {anfitrion}.")


exigir_api_local(URL_API)


@dataclass(frozen=True)
class Llaves:
    """Sin ``repr`` para que ninguna llave aparezca en los informes de fallos."""

    secreta: str = field(repr=False)
    publica: str = field(repr=False)


@pytest.fixture(scope="module")
def llaves() -> Llaves:
    ruta = os.environ.get("PATH", "")
    if CARPETA_DOCKER:
        ruta = CARPETA_DOCKER + os.pathsep + ruta
    entorno = {**os.environ, "PATH": ruta}
    npx = shutil.which("npx", path=entorno["PATH"]) or "npx"
    try:
        resultado = subprocess.run(
            [npx, "supabase", "status", "-o", "env"],
            cwd=RAIZ_DEL_REPOSITORIO,
            env=entorno,
            capture_output=True,
            text=True,
            timeout=120,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        pytest.fail(AYUDA_ARRANQUE)
    valores: dict[str, str] = {}
    for linea in resultado.stdout.splitlines():
        nombre, separador, valor = linea.partition("=")
        if separador:
            valores[nombre.strip()] = valor.strip().strip('"')
    secreta = valores.get("SERVICE_ROLE_KEY") or valores.get("SECRET_KEY")
    publica = valores.get("PUBLISHABLE_KEY") or valores.get("ANON_KEY")
    if not secreta or not publica:
        pytest.fail(AYUDA_ARRANQUE)
    return Llaves(secreta=secreta, publica=publica)


def _encabezados(llave: str) -> dict[str, str]:
    return {"apikey": llave, "Authorization": f"Bearer {llave}"}


def _borrar_usuarios_de_prueba(llaves: Llaves) -> None:
    administracion = f"{EMISOR}/admin/users"
    encabezados = _encabezados(llaves.secreta)
    respuesta = httpx.get(administracion, headers=encabezados, params={"per_page": 200})
    if not respuesta.is_success:
        raise RuntimeError(
            f"No se pudo listar a los usuarios de prueba (HTTP {respuesta.status_code})."
        )
    for usuario in respuesta.json().get("users", []):
        if str(usuario.get("email", "")).endswith("@pruebas.invalid"):
            httpx.delete(f"{administracion}/{usuario['id']}", headers=encabezados)


@pytest.fixture
def limpieza(llaves):
    _borrar_usuarios_de_prueba(llaves)
    try:
        yield
    except BaseException:
        # Un fallo de la limpieza no debe tapar el de la prueba.
        try:
            _borrar_usuarios_de_prueba(llaves)
        except Exception as error:
            print(f"La limpieza de usuarios de prueba también falló: {error}")
        raise
    else:
        _borrar_usuarios_de_prueba(llaves)


def _crear_usuario(llaves: Llaves, correo: str, contrasena: str) -> httpx.Response:
    return httpx.post(
        f"{EMISOR}/admin/users",
        headers=_encabezados(llaves.secreta),
        json={"email": correo, "password": contrasena, "email_confirm": True},
    )


def test_el_registro_publico_esta_cerrado(llaves):
    encabezados = {"apikey": llaves.publica}
    ajustes = httpx.get(f"{EMISOR}/settings", headers=encabezados)
    assert ajustes.status_code == 200
    assert ajustes.json()["disable_signup"] is True

    registro = httpx.post(
        f"{EMISOR}/signup",
        headers=encabezados,
        json={"email": "intruso@pruebas.invalid", "password": CONTRASENA},
    )
    assert registro.status_code >= 400


def _codigo_totp(secreto: str, ahora: float | None = None) -> str:
    """Código TOTP de la RFC 6238: SHA1, pasos de 30 s y 6 dígitos."""
    clave = base64.b32decode(secreto.upper() + "=" * (-len(secreto) % 8))
    paso = int((time.time() if ahora is None else ahora) // 30)
    resumen = hmac.new(clave, struct.pack(">Q", paso), hashlib.sha1).digest()
    desplazamiento = resumen[-1] & 0x0F
    numero = struct.unpack(">I", resumen[desplazamiento : desplazamiento + 4])[0] & 0x7FFFFFFF
    return f"{numero % 1_000_000:06d}"


def test_token_real_de_solo_contrasena_no_pasa_sin_segundo_paso(llaves, limpieza):
    """Entrar con contraseña da un token `aal1`, que el backend rechaza.

    El caso con `aal2` real está en la prueba siguiente.
    """
    creado = _crear_usuario(llaves, CORREO_REAL, CONTRASENA)
    assert creado.status_code == 200, creado.text

    sesion = httpx.post(
        f"{EMISOR}/token",
        params={"grant_type": "password"},
        headers={"apikey": llaves.publica},
        json={"email": CORREO_REAL, "password": CONTRASENA},
    )
    assert sesion.status_code == 200, sesion.text

    with pytest.raises(FaltaSegundoPaso):
        verificar_token(
            sesion.json()["access_token"],
            llaves=proveedor_jwks(URL_LLAVES),
            emisor=EMISOR,
        )


def test_token_real_aal2_tras_verificar_el_totp_se_acepta(llaves, limpieza):
    creado = _crear_usuario(llaves, CORREO_REAL, CONTRASENA)
    assert creado.status_code == 200, creado.text
    id_usuario = creado.json()["id"]

    sesion = httpx.post(
        f"{EMISOR}/token",
        params={"grant_type": "password"},
        headers={"apikey": llaves.publica},
        json={"email": CORREO_REAL, "password": CONTRASENA},
    )
    assert sesion.status_code == 200, sesion.text
    encabezados = _encabezados(llaves.publica) | {
        "Authorization": f"Bearer {sesion.json()['access_token']}"
    }

    factor = httpx.post(
        f"{EMISOR}/factors",
        headers=encabezados,
        json={"factor_type": "totp", "friendly_name": "pruebas"},
    )
    assert factor.status_code == 200, factor.text
    id_factor = factor.json()["id"]
    secreto = factor.json()["totp"]["secret"]

    reto = httpx.post(f"{EMISOR}/factors/{id_factor}/challenge", headers=encabezados)
    assert reto.status_code == 200, reto.text

    verificado = httpx.post(
        f"{EMISOR}/factors/{id_factor}/verify",
        headers=encabezados,
        json={"challenge_id": reto.json()["id"], "code": _codigo_totp(secreto)},
    )
    assert verificado.status_code == 200, verificado.text

    identificador = verificar_token(
        verificado.json()["access_token"],
        llaves=proveedor_jwks(URL_LLAVES),
        emisor=EMISOR,
    )
    assert str(identificador) == id_usuario


def test_contrasena_corta_se_rechaza(llaves, limpieza):
    respuesta = _crear_usuario(llaves, "corta@pruebas.invalid", "corta1")
    assert respuesta.status_code >= 400
