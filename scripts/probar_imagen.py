"""Construye la imagen del backend y la mide con los límites de `standard-1`.

Corre el contenedor con 4 GiB y 1/2 vCPU, el tamaño de producción, contra el Supabase
local, pide el Panel 20 veces con el token de un usuario ficticio y reporta arranque,
latencia, memoria y tiempo de parada. El usuario se crea al empezar y se borra al terminar, también si algo
falla; ni su contraseña ni su token se imprimen.

Uso desde la raíz del proyecto, con Supabase local encendido y la base preparada con
``scripts\\preparar_base_local.py``::

    backend\\.venv\\Scripts\\python.exe scripts\\probar_imagen.py
"""

from __future__ import annotations

import os
import secrets
import shutil
import statistics
import subprocess
import sys
import math
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import invitar_local  # noqa: E402
from invitar_local import ErrorDelScript  # noqa: E402
from preparar_base_local import CONTRASENA_LOCAL  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
IMAGEN = "control-gastos-api:local"
CONTENEDOR = "control-gastos-api-prueba"
PUERTO_LOCAL = 18080
CORREO = "imagen@pruebas.invalid"
ANFITRIONES_PERMITIDOS = ("127.0.0.1", "host.docker.internal")
URL_BASE_DATOS = (
    f"postgresql+psycopg://api_finanzas:{CONTRASENA_LOCAL}@host.docker.internal:55322/postgres"
)
URL_LLAVES = "http://host.docker.internal:55321/auth/v1/.well-known/jwks.json"
PETICIONES = 20
ESPERA_ARRANQUE_S = 60
# Límites de `standard-1`, el tamaño de `nube/wrangler.produccion.jsonc`.
MEMORIA_DOCKER = "4g"
CPUS_DOCKER = "0.5"
# Umbrales tomados de las cifras del cierre de la fase 3
# (docs/superpowers/informes/2026-11-05-fase-3-cierre.md):
# - Arranque: con 0.5 de CPU arrancó en 0.5 s; con 0.25 (`basic`), en 4.8 s. Pasar de 5 s
#   es arrancar como un tamaño menor.
# - p95 del Panel: `standard-1` se eligió por ser el único que dejó el p95 bajo 1 s
#   (CLAUDE.md, regla 8.1), y eso en Cloudflare, con la base a 47 ms por viaje. Aquí la
#   base es local, así que pasar de 1 s es una regresión del backend, no de la red.
# - Memoria: en producción el P99 fue 182.6 MiB. 512 MiB avisa de una fuga o de una
#   dependencia pesada mucho antes de acercarse a los 4 GiB.
LIMITE_ARRANQUE_S = 5
LIMITE_P95_PANEL_MS = 1000
LIMITE_MEMORIA_MIB = 512
LIMITE_PARADA_S = 10

_UNIDADES_MIB = {"B": 1 / 1048576, "KIB": 1 / 1024, "MIB": 1, "GIB": 1024}


def exigir_base_local(url: str) -> None:
    from sqlalchemy.engine import make_url

    anfitrion = make_url(url).host
    if anfitrion not in ANFITRIONES_PERMITIDOS:
        raise ErrorDelScript(
            f"Este script solo prueba contra la base local, no contra {anfitrion or 'otro equipo'}."
        )


def _docker() -> str:
    ruta = os.environ.get("PATH", "")
    carpeta = os.environ.get("FINANZAS_DOCKER_BIN")
    if carpeta:
        ruta = carpeta + os.pathsep + ruta
    return shutil.which("docker", path=ruta) or "docker"


def _correr(*argumentos: str, tiempo: int = 600) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            [_docker(), *argumentos],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=tiempo,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ErrorDelScript("No se pudo ejecutar Docker. ¿Está abierto Docker Desktop?") from error


def construir_imagen() -> None:
    resultado = _correr("build", "--platform", "linux/amd64", "-t", IMAGEN, str(RAIZ / "backend"))
    if resultado.returncode != 0:
        raise ErrorDelScript("No se pudo construir la imagen:\n" + resultado.stderr[-2000:])


def exigir_sin_pytest() -> None:
    resultado = _correr(
        "run", "--rm", "--entrypoint", "python", IMAGEN, "-m", "pip", "list", "--format=freeze"
    )
    if resultado.returncode != 0:
        raise ErrorDelScript("No se pudo listar los paquetes de la imagen.")
    if any(linea.lower().startswith("pytest") for linea in resultado.stdout.splitlines()):
        raise ErrorDelScript("La imagen trae pytest; solo debe llevar dependencias de ejecución.")


def iniciar_contenedor() -> None:
    _correr("rm", "-f", CONTENEDOR)
    resultado = _correr(
        "run", "-d", "--rm", "--name", CONTENEDOR,
        "--memory", MEMORIA_DOCKER, "--cpus", CPUS_DOCKER,
        "-p", f"{PUERTO_LOCAL}:8080",
        "-e", f"FINANZAS_URL_BASE_DATOS={URL_BASE_DATOS}",
        "-e", "FINANZAS_SUPABASE_URL=http://127.0.0.1:55321",
        "-e", f"FINANZAS_URL_LLAVES={URL_LLAVES}",
        IMAGEN,
    )  # fmt: skip
    if resultado.returncode != 0:
        raise ErrorDelScript("No se pudo iniciar el contenedor:\n" + resultado.stderr[-2000:])


def _estado_http(ruta: str, token: str | None = None) -> int:
    encabezados = {"Authorization": f"Bearer {token}"} if token else {}
    peticion = urllib.request.Request(f"http://127.0.0.1:{PUERTO_LOCAL}{ruta}", headers=encabezados)
    try:
        with urllib.request.urlopen(peticion, timeout=30) as respuesta:
            respuesta.read()
            return respuesta.status
    except urllib.error.HTTPError as error:
        return error.code
    except (urllib.error.URLError, OSError):
        return 0


def medir_arranque() -> float:
    inicio = time.monotonic()
    while time.monotonic() - inicio < ESPERA_ARRANQUE_S:
        if _estado_http("/api/estado") == 200:
            return time.monotonic() - inicio
        time.sleep(0.1)
    registros = _correr("logs", "--tail", "30", CONTENEDOR)
    raise ErrorDelScript(
        f"/api/estado no respondió 200 en {ESPERA_ARRANQUE_S} s.\n"
        + (registros.stdout + registros.stderr)[-1500:]
    )


def crear_usuario_y_token(llave: str) -> tuple[str, str]:
    """Devuelve (id del usuario, token ``aal2``). Contraseña y secreto no salen de aquí.

    El backend exige el segundo paso: con solo la contraseña respondería 401. El usuario da
    de alta un TOTP y lo verifica, como lo haría una persona con su app autenticadora.
    """
    contrasena = secrets.token_urlsafe(24)
    creado = invitar_local._pedir(
        "POST", "/admin/users", llave,
        {"email": CORREO, "password": contrasena, "email_confirm": True},
    )  # fmt: skip
    sesion = invitar_local._pedir(
        "POST", "/token?grant_type=password", llave, {"email": CORREO, "password": contrasena}
    )
    token = sesion["access_token"]
    factor = invitar_local._pedir(
        "POST", "/factors", llave, {"factor_type": "totp", "friendly_name": "probar_imagen"}, token=token
    )
    reto = invitar_local._pedir("POST", f"/factors/{factor['id']}/challenge", llave, token=token)
    verificado = invitar_local._pedir(
        "POST", f"/factors/{factor['id']}/verify", llave,
        {"challenge_id": reto["id"], "code": invitar_local.codigo_totp(factor["totp"]["secret"])},
        token=token,
    )  # fmt: skip
    return creado["id"], verificado["access_token"]


def pedir_el_panel(token: str) -> list[float]:
    tiempos_ms = []
    for _ in range(PETICIONES):
        inicio = time.monotonic()
        estado = _estado_http("/api/dashboard", token)
        tiempos_ms.append((time.monotonic() - inicio) * 1000)
        if estado != 200:
            raise ErrorDelScript(f"/api/dashboard respondió HTTP {estado}, no 200.")
    return tiempos_ms


def leer_memoria_mib() -> float:
    resultado = _correr("stats", "--no-stream", "--format", "{{.MemUsage}}", CONTENEDOR)
    uso = resultado.stdout.split("/")[0].strip()
    for sufijo in sorted(_UNIDADES_MIB, key=len, reverse=True):
        if uso.upper().endswith(sufijo):
            return float(uso[: -len(sufijo)]) * _UNIDADES_MIB[sufijo]
    raise ErrorDelScript(f"No se entendió la lectura de memoria: {uso!r}")


def medir_parada() -> float:
    inicio = time.monotonic()
    _correr("stop", "-t", str(LIMITE_PARADA_S + 5), CONTENEDOR)
    duracion = time.monotonic() - inicio
    sigue = _correr("ps", "-q", "--filter", f"name={CONTENEDOR}").stdout.strip()
    if sigue:
        raise ErrorDelScript("El contenedor sigue vivo después de detenerlo.")
    return duracion


def main() -> int:
    try:
        invitar_local.exigir_supabase_local(invitar_local.URL_SUPABASE)
        exigir_base_local(URL_BASE_DATOS)
        llave = invitar_local.leer_llave_secreta()
        construir_imagen()
        exigir_sin_pytest()
        id_usuario = None
        corriendo = False
        try:
            iniciar_contenedor()
            corriendo = True
            arranque = medir_arranque()
            id_usuario, token = crear_usuario_y_token(llave)
            tiempos = pedir_el_panel(token)
            memoria = leer_memoria_mib()
            parada = medir_parada()
            corriendo = False
        finally:
            if corriendo:
                _correr("rm", "-f", CONTENEDOR)
            if id_usuario is None:
                invitar_local.borrar(CORREO, llave)
            else:
                invitar_local._pedir("DELETE", f"/admin/users/{id_usuario}", llave)
    except (ErrorDelScript, KeyError) as error:
        print(f"Falló la prueba: {error}", file=sys.stderr)
        return 1

    mediana = statistics.median(tiempos)
    p95 = sorted(tiempos)[math.ceil(0.95 * len(tiempos)) - 1]
    filas = [
        ("Arranque hasta /api/estado 200", f"{arranque:.1f} s", arranque < LIMITE_ARRANQUE_S),
        (f"Panel ({PETICIONES} peticiones)", "200 en todas", True),
        ("Mediana del Panel", f"{mediana:.0f} ms", True),
        ("p95 del Panel", f"{p95:.0f} ms", p95 < LIMITE_P95_PANEL_MS),
        ("Máximo del Panel", f"{max(tiempos):.0f} ms", True),
        ("Memoria tras la carga", f"{memoria:.0f} MiB", memoria < LIMITE_MEMORIA_MIB),
        ("Parada", f"{parada:.1f} s", parada < LIMITE_PARADA_S),
    ]
    for nombre, valor, bien in filas:
        print(f"{nombre:<34}{valor:>14}  {'ok' if bien else 'FUERA DE LO ESPERADO'}")
    return 0 if all(bien for _, _, bien in filas) else 2


if __name__ == "__main__":
    sys.exit(main())
