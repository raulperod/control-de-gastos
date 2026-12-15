"""Invita (o borra) a una persona ficticia en el Supabase local.

Sirve para recorrer en el equipo el mismo camino que sigue una invitación real: el
correo llega a Mailpit (http://127.0.0.1:55324) y su enlace abre la aplicación.

Uso desde la raíz del proyecto::

    backend\\.venv\\Scripts\\python.exe scripts\\invitar_local.py prueba@pruebas.invalid
    backend\\.venv\\Scripts\\python.exe scripts\\invitar_local.py --borrar prueba@pruebas.invalid

Solo acepta correos ``@pruebas.invalid`` y solo habla con un Supabase en esta misma
máquina. La llave secreta se lee de ``npx supabase status -o env`` en cada ejecución;
nunca se guarda ni se imprime.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import shutil
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

RAIZ = Path(__file__).resolve().parent.parent
URL_SUPABASE = os.environ.get("FINANZAS_SUPABASE_URL", "http://127.0.0.1:55321").rstrip("/")
ANFITRIONES_LOCALES = ("127.0.0.1", "localhost")
DOMINIO_FICTICIO = "@pruebas.invalid"
AYUDA_ARRANQUE = (
    "No se pudo leer la llave de Supabase local. Inícialo desde la raíz del proyecto con "
    "`npx supabase start` (Docker Desktop debe estar abierto y su CLI en el PATH o en la "
    "variable FINANZAS_DOCKER_BIN)."
)


class ErrorDelScript(Exception):
    """Falla que se explica a la persona sin traza."""


def exigir_supabase_local(url: str) -> None:
    anfitrion = urlparse(url).hostname
    if anfitrion not in ANFITRIONES_LOCALES:
        raise ErrorDelScript(
            f"Este script solo habla con Supabase local, no con {anfitrion or url}."
        )


def exigir_correo_ficticio(correo: str) -> str:
    correo = correo.strip().lower()
    local, _, dominio = correo.partition("@")
    if not local or f"@{dominio}" != DOMINIO_FICTICIO:
        raise ErrorDelScript(f"Solo se aceptan correos ficticios que terminen en {DOMINIO_FICTICIO}.")
    return correo


def leer_llave_secreta() -> str:
    ruta = os.environ.get("PATH", "")
    carpeta_docker = os.environ.get("FINANZAS_DOCKER_BIN")
    if carpeta_docker:
        ruta = carpeta_docker + os.pathsep + ruta
    entorno = {**os.environ, "PATH": ruta}
    npx = shutil.which("npx", path=ruta) or "npx"
    try:
        resultado = subprocess.run(
            [npx, "supabase", "status", "-o", "env"],
            cwd=RAIZ,
            env=entorno,
            capture_output=True,
            text=True,
            timeout=120,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ErrorDelScript(AYUDA_ARRANQUE) from error
    valores: dict[str, str] = {}
    for linea in resultado.stdout.splitlines():
        nombre, separador, valor = linea.partition("=")
        if separador:
            valores[nombre.strip()] = valor.strip().strip('"')
    llave = valores.get("SERVICE_ROLE_KEY") or valores.get("SECRET_KEY")
    if not llave:
        raise ErrorDelScript(AYUDA_ARRANQUE)
    return llave


def _pedir(
    metodo: str, ruta: str, llave: str, cuerpo: dict | None = None, *, token: str | None = None
) -> dict:
    """Petición a Supabase Auth local; ``token`` actúa como la persona y no como el servicio."""
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    peticion = urllib.request.Request(
        f"{URL_SUPABASE}/auth/v1{ruta}",
        data=datos,
        method=metodo,
        headers={
            "apikey": llave,
            "Authorization": f"Bearer {token or llave}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(peticion, timeout=30) as respuesta:
            contenido = respuesta.read()
    except urllib.error.HTTPError as error:
        try:
            detalle = json.loads(error.read() or b"{}")
        except ValueError:
            detalle = {}
        mensaje = detalle.get("msg") or detalle.get("message") or detalle.get("error_description")
        raise ErrorDelScript(
            f"Supabase respondió HTTP {error.code}" + (f": {mensaje}" if mensaje else ".")
        ) from error
    except (urllib.error.URLError, OSError) as error:
        raise ErrorDelScript(f"No se pudo conectar con Supabase local en {URL_SUPABASE}.") from error
    return json.loads(contenido) if contenido else {}


def codigo_totp(secreto: str, ahora: float | None = None) -> str:
    """Código TOTP de la RFC 6238 (SHA1, pasos de 30 s, 6 dígitos), como una app autenticadora."""
    clave = base64.b32decode(secreto.upper() + "=" * (-len(secreto) % 8))
    paso = int((time.time() if ahora is None else ahora) // 30)
    resumen = hmac.new(clave, struct.pack(">Q", paso), hashlib.sha1).digest()
    desplazamiento = resumen[-1] & 0x0F
    numero = struct.unpack(">I", resumen[desplazamiento : desplazamiento + 4])[0] & 0x7FFFFFFF
    return f"{numero % 1_000_000:06d}"


def invitar(correo: str, llave: str) -> None:
    # Sin `redirect_to`: igual que una invitación desde el panel de Supabase, el
    # enlace lleva a `site_url` y la aplicación decide a dónde mandar a la persona.
    _pedir("POST", "/invite", llave, {"email": correo})
    print(f"Invitación enviada a {correo}. Ábrela en Mailpit: http://127.0.0.1:55324")


def borrar(correo: str, llave: str) -> None:
    usuarios = _pedir("GET", "/admin/users?per_page=1000", llave).get("users", [])
    encontrado = next((u for u in usuarios if str(u.get("email", "")).lower() == correo), None)
    if encontrado is None:
        print(f"No hay nadie con el correo {correo}; no se borró nada.")
        return
    # Borrar al usuario de Auth arrastra en cascada todos sus datos de finanzas.
    _pedir("DELETE", f"/admin/users/{encontrado['id']}", llave)
    print(f"Se borró a {correo} y todos sus datos del Supabase local.")


def main(argumentos: list[str] | None = None) -> int:
    analizador = argparse.ArgumentParser(
        description="Invita o borra a una persona ficticia en el Supabase local."
    )
    analizador.add_argument("correo", help=f"correo que termine en {DOMINIO_FICTICIO}")
    analizador.add_argument(
        "--borrar", action="store_true", help="borra a la persona y sus datos en vez de invitarla"
    )
    opciones = analizador.parse_args(argumentos)
    try:
        exigir_supabase_local(URL_SUPABASE)
        correo = exigir_correo_ficticio(opciones.correo)
        llave = leer_llave_secreta()
        if opciones.borrar:
            borrar(correo, llave)
        else:
            invitar(correo, llave)
    except ErrorDelScript as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
