r"""Publica un entorno en Cloudflare, en orden y deteniéndose en el primer fallo.

Uso desde la raíz del proyecto (``--entorno`` es obligatorio)::

    set FINANZAS_URL_MIGRACIONES_ENSAYO=<conexión con un rol que puede cambiar el esquema>
    backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno ensayo

    set FINANZAS_URL_MIGRACIONES_PRODUCCION=<ídem, del proyecto de producción>
    backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno produccion

Cada entorno pide ``frontend\.env.<entorno>.local`` (git lo ignora) con
``VITE_SUPABASE_URL`` y ``VITE_SUPABASE_PUBLISHABLE_KEY`` de su proyecto de Supabase.
De ahí sale la única copia de la URL de Supabase: el despliegue la pasa al Worker con
``--var``. Cada entorno publica con su propio archivo de Wrangler.

El dominio propio tampoco se versiona: ``produccion`` pide en ese mismo archivo
``FINANZAS_DOMINIO_APP`` y ``FINANZAS_DOMINIO_MCP`` (nombres de host, p. ej.
``gastos.ejemplo.com``). Con ellos escribe, junto a cada ``wrangler.produccion.jsonc``,
un ``wrangler.produccion.generado.json`` (git lo ignora) con las rutas y las URLs; publica
con él y lo borra al terminar, aunque falle. La compilación recibe ``VITE_URL_MCP``.

``gastos-mcp`` (``nube-mcp``) solo se publica con ``produccion``; ``ensayo`` no lo toca.

``produccion`` se niega, antes de construir o publicar nada, si hay cambios sin commit,
si la rama no es ``nube`` ni ``master``, si ``nube-mcp/wrangler.produccion.jsonc`` aún
dice ``PENDIENTE`` (el id del KV) o si ``FINANZAS_LLAVE_PUBLICA_MCP`` está vacía en
``nube/wrangler.produccion.jsonc``.

La cadena de conexión nunca se imprime y solo la recibe el paso de ``alembic``. La
suite del backend corre con las variables de Supabase local, no con las del entorno:
vacía tablas y no debe tocar otra base.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

RAIZ = Path(__file__).resolve().parent.parent
VARIABLES_DE_VITE = ("VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY")
VARIABLES_DE_DOMINIO = ("FINANZAS_DOMINIO_APP", "FINANZAS_DOMINIO_MCP")
WRANGLER_GENERADO = "wrangler.produccion.generado.json"
_NOMBRE_DE_HOST = re.compile(r"^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")
RAMAS_DE_PRODUCCION = ("nube", "master")
ANFITRIONES_LOCALES = ("127.0.0.1", "localhost", "host.docker.internal")
NPM = "npm.cmd" if os.name == "nt" else "npm"
NPX = "npx.cmd" if os.name == "nt" else "npx"

ENTORNO_PRUEBAS_LOCAL = {
    "FINANZAS_URL_BASE_DATOS": "postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres",
    "FINANZAS_URL_MIGRACIONES": "postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres",
    "FINANZAS_SUPABASE_URL": "http://127.0.0.1:55321",
}


class ErrorDelScript(Exception):
    """Falla que se explica a la persona sin traza."""


@dataclass(frozen=True)
class Entorno:
    nombre: str
    variable_migraciones: str
    wrangler: str
    candados_de_git: bool = False
    publica_mcp: bool = False
    dominio_propio: bool = False

    @property
    def modo(self) -> str:
        return self.nombre

    @property
    def archivo_env(self) -> str:
        return f".env.{self.nombre}.local"


ENTORNOS = {
    "ensayo": Entorno("ensayo", "FINANZAS_URL_MIGRACIONES_ENSAYO", "wrangler.jsonc"),
    "produccion": Entorno(
        "produccion", "FINANZAS_URL_MIGRACIONES_PRODUCCION", "wrangler.produccion.jsonc", candados_de_git=True,
        publica_mcp=True, dominio_propio=True,
    ),
}


@dataclass(frozen=True)
class Paso:
    nombre: str
    comando: list[str]
    cwd: Path
    entorno_extra: dict[str, str] = field(default_factory=dict)
    # Se escriben justo antes del comando y se borran al terminar, aunque falle.
    archivos_temporales: dict[Path, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Dominios:
    app: str
    mcp: str


def leer_url_migraciones(entorno: Entorno) -> str:
    variable = entorno.variable_migraciones
    url = os.environ.get(variable, "").strip()
    if not url:
        raise ErrorDelScript(
            f"Falta la variable {variable} con la conexión de migraciones de {entorno.nombre}."
        )
    try:
        anfitrion = urlparse(url).hostname
    except ValueError:
        anfitrion = None
    if not anfitrion:
        raise ErrorDelScript(f"{variable} no es una URL de conexión válida.")
    if anfitrion in ANFITRIONES_LOCALES:
        raise ErrorDelScript(
            f"{variable} apunta a una base local ({anfitrion}); "
            f"{entorno.nombre} se publica contra la base de la nube."
        )
    return url


def leer_archivo_env(raiz: Path, entorno: Entorno) -> dict[str, str]:
    archivo = raiz / "frontend" / entorno.archivo_env
    if not archivo.is_file():
        raise ErrorDelScript(
            f"Falta frontend/{entorno.archivo_env} con VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY."
        )
    valores: dict[str, str] = {}
    for linea in archivo.read_text(encoding="utf-8").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        clave, _, valor = linea.partition("=")
        valores[clave.strip()] = valor.strip().strip("\"'")
    return valores


def leer_url_supabase(raiz: Path, entorno: Entorno) -> str:
    valores = leer_archivo_env(raiz, entorno)
    # Vite completa lo que falte con frontend/.env.local, que trae la llave de desarrollo local.
    faltan = [clave for clave in VARIABLES_DE_VITE if not valores.get(clave)]
    if faltan:
        raise ErrorDelScript(f"frontend/{entorno.archivo_env} no define {' ni '.join(faltan)}.")
    return valores["VITE_SUPABASE_URL"].rstrip("/")


def leer_dominios(raiz: Path, entorno: Entorno) -> Dominios | None:
    """El dominio propio de la app y el del MCP: viven fuera del repositorio, que es público."""
    if not entorno.dominio_propio:
        return None
    valores = leer_archivo_env(raiz, entorno)
    ruta = f"frontend/{entorno.archivo_env}"
    faltan = [clave for clave in VARIABLES_DE_DOMINIO if not valores.get(clave)]
    if faltan:
        raise ErrorDelScript(f"{ruta} no define {' ni '.join(faltan)} (p. ej. gastos.ejemplo.com).")
    for clave in VARIABLES_DE_DOMINIO:
        if not _NOMBRE_DE_HOST.fullmatch(valores[clave]):
            raise ErrorDelScript(
                f"{clave} en {ruta} debe ser solo un nombre de host en minúsculas, "
                "sin https://, sin barra y sin puerto (p. ej. gastos.ejemplo.com)."
            )
    dominios = Dominios(valores["FINANZAS_DOMINIO_APP"], valores["FINANZAS_DOMINIO_MCP"])
    if dominios.app == dominios.mcp:
        raise ErrorDelScript(f"FINANZAS_DOMINIO_APP y FINANZAS_DOMINIO_MCP no pueden ser el mismo en {ruta}.")
    return dominios


def salida_de_git(raiz: Path, *argumentos: str) -> str:
    try:
        resultado = subprocess.run(
            ["git", *argumentos], cwd=raiz, capture_output=True, text=True, check=True
        )
    except (OSError, subprocess.CalledProcessError):
        raise ErrorDelScript("No se pudo consultar git para validar el árbol de trabajo.") from None
    return resultado.stdout


def comprobar_candados(entorno: Entorno, raiz: Path) -> None:
    if not entorno.candados_de_git:
        return
    if salida_de_git(raiz, "status", "--porcelain").strip():
        raise ErrorDelScript(
            f"Hay cambios sin commit; {entorno.nombre} solo se publica desde un árbol limpio."
        )
    rama = salida_de_git(raiz, "branch", "--show-current").strip()
    if rama not in RAMAS_DE_PRODUCCION:
        raise ErrorDelScript(
            f"La rama actual («{rama or 'ninguna'}») no es una de {' ni '.join(RAMAS_DE_PRODUCCION)}; "
            f"{entorno.nombre} solo se publica desde una de ellas."
        )


def sin_comentarios(texto: str) -> str:
    """El JSONC sin ``//`` ni ``/* */``; dentro de una cadena no son comentarios (``"https://…"``)."""
    salida: list[str] = []
    i, n = 0, len(texto)
    while i < n:
        caracter = texto[i]
        if caracter == '"':
            fin = i + 1
            while fin < n and texto[fin] != '"':
                fin += 2 if texto[fin] == "\\" else 1
            salida.append(texto[i : fin + 1])
            i = fin + 1
        elif texto.startswith("//", i):
            fin = texto.find("\n", i)
            i = n if fin == -1 else fin
        elif texto.startswith("/*", i):
            fin = texto.find("*/", i + 2)
            i = n if fin == -1 else fin + 2
        else:
            salida.append(caracter)
            i += 1
    return "".join(salida)


_LLAVE_PUBLICA_MCP = re.compile(r'"FINANZAS_LLAVE_PUBLICA_MCP"\s*:\s*"((?:[^"\\]|\\.)*)"')


def comprobar_configuracion_mcp(entorno: Entorno, raiz: Path) -> None:
    """Sin el KV creado ni la llave pública, gastos-mcp no funcionaría: mejor no publicar nada."""
    if not entorno.publica_mcp:
        return
    mcp = raiz / "nube-mcp" / "wrangler.produccion.jsonc"
    app = raiz / "nube" / "wrangler.produccion.jsonc"
    try:
        # Un comentario no configura nada: una llave comentada antes de la real vacía no cuenta.
        texto_mcp = sin_comentarios(mcp.read_text(encoding="utf-8"))
        texto_app = sin_comentarios(app.read_text(encoding="utf-8"))
    except OSError:
        raise ErrorDelScript("No se pudieron leer los archivos de Wrangler de producción.") from None
    if "PENDIENTE" in texto_mcp:
        raise ErrorDelScript(
            "nube-mcp/wrangler.produccion.jsonc aún dice PENDIENTE: crea el KV OAUTH_KV y pega su id."
        )
    encontrada = _LLAVE_PUBLICA_MCP.search(texto_app)
    if encontrada is None or not encontrada.group(1).strip():
        raise ErrorDelScript(
            "FINANZAS_LLAVE_PUBLICA_MCP está vacía en nube/wrangler.produccion.jsonc: "
            "pega la JWK pública del servidor MCP."
        )


def wrangler_con_dominio(versionado: Path, dominio: str, variables: dict[str, str] | None = None) -> str:
    """El Wrangler versionado, sin comentarios, con la ruta del dominio propio y las variables dadas."""
    try:
        configuracion = json.loads(sin_comentarios(versionado.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        raise ErrorDelScript(f"No se pudo leer {versionado.parent.name}/{versionado.name} como JSON.") from None
    configuracion["routes"] = [{"pattern": dominio, "custom_domain": True}]
    if variables:
        configuracion["vars"] = {**configuracion.get("vars", {}), **variables}
    return json.dumps(configuracion, ensure_ascii=False, indent=2) + "\n"


def pasos(raiz: Path, nombre_entorno: str) -> list[Paso]:
    entorno = ENTORNOS[nombre_entorno]
    url_migraciones = leer_url_migraciones(entorno)
    url_supabase = leer_url_supabase(raiz, entorno)
    dominios = leer_dominios(raiz, entorno)
    python_backend = raiz / "backend" / ".venv" / "Scripts" / "python.exe"
    python = str(python_backend) if python_backend.exists() else sys.executable
    backend, frontend, nube = raiz / "backend", raiz / "frontend", raiz / "nube"
    nube_mcp = raiz / "nube-mcp"
    compilacion: dict[str, str] = {}
    wrangler_app, temporales_app = entorno.wrangler, {}
    if dominios is not None:
        compilacion["VITE_URL_MCP"] = f"https://{dominios.mcp}/mcp"
        wrangler_app = WRANGLER_GENERADO
        temporales_app = {nube / WRANGLER_GENERADO: wrangler_con_dominio(nube / entorno.wrangler, dominios.app)}
    lista = [
        Paso("Pruebas del backend", [python, "-m", "pytest", "-q"], backend, dict(ENTORNO_PRUEBAS_LOCAL)),
        Paso("Pruebas del frontend", [NPM, "run", "pruebas"], frontend),
        Paso("Pruebas de nube", [NPM, "run", "pruebas"], nube),
        Paso("Pruebas de nube-mcp", [NPM, "run", "pruebas"], nube_mcp),
        Paso("Compilación del frontend", [NPM, "run", "build", "--", "--mode", entorno.modo], frontend, compilacion),
        Paso(
            "Encabezados de seguridad",
            ["node", "scripts/escribirEncabezados.ts"],
            nube,
            {"VITE_SUPABASE_URL": url_supabase},
        ),
        Paso(
            "Migraciones de la base",
            [python, "-m", "alembic", "upgrade", "head"],
            backend,
            {"FINANZAS_URL_MIGRACIONES": url_migraciones},
        ),
        Paso(
            "Despliegue del Worker",
            [NPX, "wrangler", "deploy", "-c", wrangler_app, "--var", f"FINANZAS_SUPABASE_URL:{url_supabase}"],
            nube,
            archivos_temporales=temporales_app,
        ),
    ]
    if entorno.publica_mcp:
        if dominios is None:
            raise ErrorDelScript("gastos-mcp solo se publica con dominio propio.")
        variables = {"URL_APP": f"https://{dominios.app}", "URL_MCP": f"https://{dominios.mcp}"}
        generado = wrangler_con_dominio(nube_mcp / "wrangler.produccion.jsonc", dominios.mcp, variables)
        # Va después de la app: el Worker de la app lo enlaza por Service Binding y el MCP llama a la app.
        lista.append(
            Paso(
                "Despliegue de gastos-mcp",
                [NPX, "wrangler", "deploy", "-c", WRANGLER_GENERADO],
                nube_mcp,
                archivos_temporales={nube_mcp / WRANGLER_GENERADO: generado},
            )
        )
    return lista


def entorno_base() -> dict[str, str]:
    """Entorno heredado sin conexiones a bases ni ``VITE_*`` del shell.

    Cada conexión solo viaja en el ``entorno_extra`` del paso que la necesita, y Vite
    prefiere las variables del shell sobre ``.env.<entorno>.local``.
    """
    ajenas = {
        *(e.variable_migraciones for e in ENTORNOS.values()),
        "FINANZAS_URL_MIGRACIONES",
        "FINANZAS_URL_BASE_DATOS",
    }
    return {
        clave: valor
        for clave, valor in os.environ.items()
        if clave not in ajenas and not clave.startswith("VITE_")
    }


def ejecutar(lista: list[Paso], correr: Callable | None = None, nombre_entorno: str = "") -> int:
    correr = correr or subprocess.run
    for numero, paso in enumerate(lista, start=1):
        print(f"[{numero}/{len(lista)}] {paso.nombre}...")
        try:
            for ruta, contenido in paso.archivos_temporales.items():
                ruta.write_text(contenido, encoding="utf-8")
            resultado = correr(paso.comando, cwd=paso.cwd, env={**entorno_base(), **paso.entorno_extra})
        except OSError:
            print(f"Falló el paso {numero} ({paso.nombre}): no se pudo ejecutar «{paso.comando[0]}».")
            return 1
        finally:
            for ruta in paso.archivos_temporales:
                ruta.unlink(missing_ok=True)
        if resultado.returncode != 0:
            print(f"Falló el paso {numero} ({paso.nombre}). No se ejecutaron los pasos siguientes.")
            return resultado.returncode or 1
    print(f"Publicación de {nombre_entorno or 'el entorno'} terminada.")
    return 0


def main(argv: list[str] | None = None) -> int:
    analizador = argparse.ArgumentParser(description="Publica un entorno en Cloudflare.")
    analizador.add_argument("--entorno", required=True, choices=sorted(ENTORNOS))
    nombre = analizador.parse_args(argv).entorno
    try:
        comprobar_candados(ENTORNOS[nombre], RAIZ)
        comprobar_configuracion_mcp(ENTORNOS[nombre], RAIZ)
        lista = pasos(RAIZ, nombre)
    except ErrorDelScript as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    if not ENTORNOS[nombre].publica_mcp:
        print("Nota: gastos-mcp solo se publica en producción; este entorno no lo toca.")
    return ejecutar(lista, nombre_entorno=nombre)


if __name__ == "__main__":
    sys.exit(main())
