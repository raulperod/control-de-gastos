"""Compara, por HTTP y hasta el centavo, la app local (SQLite) con la de producción.

Uso desde la raíz del proyecto, con la app vieja corriendo sobre una copia de la base::

    set FINANZAS_CORREO=<correo del dueño>
    set FINANZAS_CONTRASENA=<contraseña>
    backend\\.venv\\Scripts\\python.exe scripts\\comparar_migracion.py ^
        --vieja http://127.0.0.1:8799 --nueva https://<la app> ^
        --desde 2025-01 --hasta 2026-11 --hoy 2026-11-07

La URL de Supabase y su llave pública salen de ``frontend\\.env.produccion.local``.
Termina con 0 si no hay diferencias y con 1 si las hay o si algo no se pudo leer.
Se imprimen las rutas que difieren y los valores en conflicto, es decir, cifras reales
de tu cuenta: ejecútalo en tu propia terminal. Ni la contraseña ni el token se imprimen.
"""

from __future__ import annotations

import argparse
import calendar
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any, Callable

RAIZ = Path(__file__).resolve().parent.parent
CLAVES_IGNORADAS = frozenset({"creada_en", "actualizada_en"})
MAXIMO_POR_RUTA = 20
TIEMPO_LIMITE_SEGUNDOS = 30
# La protección de navegadores de Cloudflare rechaza con 403 (error 1010) a «Python-urllib».
AGENTE = "comparar-migracion/1.0 (control-gastos)"
INTENTOS_DE_CALENTAMIENTO = 6
ESPERA_DE_CALENTAMIENTO_SEGUNDOS = 10


class ErrorDelScript(Exception):
    """Falla que se explica a la persona sin traza."""


class ErrorDePeticion(Exception):
    """Una petición no devolvió una respuesta utilizable."""


def _unir(ruta: str, clave: str) -> str:
    return f"{ruta}.{clave}" if ruta else clave


def _nombre_tipo(valor: Any) -> str:
    return type(valor).__name__


def _linea_de_diferencia(a: bytes, b: bytes) -> int:
    lineas_a, lineas_b = a.split(b"\n"), b.split(b"\n")
    for numero, (x, y) in enumerate(zip(lineas_a, lineas_b), start=1):
        if x != y:
            return numero
    return min(len(lineas_a), len(lineas_b)) + 1


def _con_id_unico(lista: list) -> bool:
    """Lista de diccionarios con ``id`` sin repetir: se puede emparejar por ``id``."""
    if not all(isinstance(e, dict) and "id" in e for e in lista):
        return False
    ids = [e["id"] for e in lista]
    return len(set(map(repr, ids))) == len(ids)


def _diferencias_por_id(a: list, b: list, ruta: str) -> list[str]:
    """SQLite ordena el texto en BINARY y Postgres con su collation: el orden no es un dato."""
    en_b = {repr(e["id"]): e for e in b}
    en_a = {repr(e["id"]) for e in a}
    resultado: list[str] = []
    for elemento in a:
        sitio = f"{ruta}[id={elemento['id']}]"
        if repr(elemento["id"]) not in en_b:
            resultado.append(f"{sitio}: falta en la app nueva")
        else:
            resultado += diferencias(elemento, en_b[repr(elemento["id"])], sitio)
    for elemento in b:
        if repr(elemento["id"]) not in en_a:
            resultado.append(f"{ruta}[id={elemento['id']}]: falta en la app vieja")
    return resultado


def diferencias(a: Any, b: Any, ruta: str = "") -> list[str]:
    """Rutas JSON donde ``a`` (app vieja) y ``b`` (app nueva) no coinciden.

    Los números se comparan por valor: ``5`` y ``5.0`` se ven igual en pantalla. Un
    booleano nunca equivale a un número. Los bytes (la exportación CSV) se comparan
    tal cual y solo se informa la primera línea distinta, sin volcar el contenido.
    """
    etiqueta = ruta or "(raíz)"
    if isinstance(a, bytes) and isinstance(b, bytes):
        if a == b:
            return []
        return [f"{etiqueta}: difiere desde la línea {_linea_de_diferencia(a, b)}"]
    if isinstance(a, bool) != isinstance(b, bool):
        return [f"{etiqueta}: {json.dumps(a)} ≠ {json.dumps(b)}"]
    numeros = (int, float)
    if isinstance(a, numeros) and isinstance(b, numeros):
        return [] if a == b else [f"{etiqueta}: {a} ≠ {b}"]
    if isinstance(a, dict) and isinstance(b, dict):
        resultado: list[str] = []
        for clave in a:
            if clave in CLAVES_IGNORADAS:
                continue
            if clave not in b:
                resultado.append(f"{_unir(ruta, clave)}: falta en la app nueva")
            else:
                resultado += diferencias(a[clave], b[clave], _unir(ruta, clave))
        for clave in b:
            if clave not in CLAVES_IGNORADAS and clave not in a:
                resultado.append(f"{_unir(ruta, clave)}: falta en la app vieja")
        return resultado
    if isinstance(a, list) and isinstance(b, list):
        if _con_id_unico(a) and _con_id_unico(b):
            return _diferencias_por_id(a, b, ruta)
        resultado = []
        for indice in range(max(len(a), len(b))):
            sitio = f"{ruta}[{indice}]"
            if indice >= len(b):
                resultado.append(f"{sitio}: falta en la app nueva")
            elif indice >= len(a):
                resultado.append(f"{sitio}: falta en la app vieja")
            else:
                resultado += diferencias(a[indice], b[indice], sitio)
        return resultado
    if type(a) is not type(b) and (a is not None or b is not None):
        if isinstance(a, (dict, list, bytes)) or isinstance(b, (dict, list, bytes)):
            return [f"{etiqueta}: tipo distinto ({_nombre_tipo(a)} ≠ {_nombre_tipo(b)})"]
    return [] if a == b else [f"{etiqueta}: {json.dumps(a)} ≠ {json.dumps(b)}"]


def _meses(desde: str, hasta: str) -> list[tuple[int, int]]:
    try:
        anio_d, mes_d = (int(parte) for parte in desde.split("-"))
        anio_h, mes_h = (int(parte) for parte in hasta.split("-"))
        date(anio_d, mes_d, 1)
        date(anio_h, mes_h, 1)
    except ValueError:
        raise ErrorDelScript("--desde y --hasta deben tener la forma AAAA-MM.") from None
    meses = []
    anio, mes = anio_d, mes_d
    while (anio, mes) <= (anio_h, mes_h):
        meses.append((anio, mes))
        anio, mes = (anio + 1, 1) if mes == 12 else (anio, mes + 1)
    if not meses:
        raise ErrorDelScript("--desde no puede ser posterior a --hasta.")
    return meses


def rutas_a_comparar(
    obtener_vieja: Callable[[str], Any], desde: str, hasta: str, hoy: str
) -> list[str]:
    """Arma las rutas a comparar; los identificadores salen de los catálogos de la app vieja."""
    meses = _meses(desde, hasta)

    def catalogo(ruta: str) -> Any:
        valor = obtener_vieja(ruta)
        if isinstance(valor, bytes):
            raise ErrorDelScript(
                f"La app vieja no devolvió JSON en {ruta.split('?')[0]}: revisa que --vieja apunte a la API."
            )
        return valor

    rutas: list[str] = []
    for anio, mes in meses:
        periodo = f"anio={anio}&mes={mes}"
        rutas += [
            f"/api/dashboard?{periodo}&hoy={hoy}",
            f"/api/dashboard/gasto-del-mes?{periodo}&hoy={hoy}",
            f"/api/dashboard/ingresos-del-mes?{periodo}&hoy={hoy}",
            f"/api/presupuestos?{periodo}",
            f"/api/presupuestos/historico?{periodo}&meses=12",
            f"/api/recurrentes/comprometido?{periodo}",
        ]
    rutas += [
        "/api/configuracion",
        "/api/etiquetas?incluir_inactivas=true",
        "/api/tarjetas?incluir_inactivas=true",
        f"/api/tarjetas/resumen?hoy={hoy}",
        f"/api/creditos?hoy={hoy}",
        "/api/msi",
        f"/api/ahorro?hoy={hoy}",
        f"/api/metas?incluir_archivadas=true&hoy={hoy}",
        f"/api/ingresos-recurrentes?incluir_inactivas=true&hoy={hoy}",
        f"/api/gastos-recurrentes?incluir_inactivas=true&hoy={hoy}",
        f"/api/recurrentes/pendientes?hoy={hoy}",
        f"/api/creditos/proyeccion?meses=60&hoy={hoy}",
        f"/api/msi/proyeccion?meses=60&hoy={hoy}",
    ]
    for tarjeta in catalogo("/api/tarjetas?incluir_inactivas=true"):
        rutas += [f"/api/tarjetas/{tarjeta['id']}/resumen?hoy={hoy}", f"/api/tarjetas/{tarjeta['id']}/pagos"]
    for credito in catalogo(f"/api/creditos?hoy={hoy}"):
        rutas.append(f"/api/creditos/{credito['id']}?hoy={hoy}")
    for compra in catalogo("/api/msi"):
        rutas.append(f"/api/msi/{compra['id']}")
    for caja in catalogo(f"/api/ahorro?hoy={hoy}")["cajas"]:
        rutas.append(f"/api/ahorro/{caja['id']}/generado?hasta={hoy}")
    (anio_i, mes_i), (anio_f, mes_f) = meses[0], meses[-1]
    ultimo = calendar.monthrange(anio_f, mes_f)[1]
    rutas.append(
        f"/api/exportar/movimientos?desde={anio_i:04d}-{mes_i:02d}-01"
        f"&hasta={anio_f:04d}-{mes_f:02d}-{ultimo:02d}&formato=csv"
    )
    return list(dict.fromkeys(rutas))


def describir_error_http(codigo: int) -> str:
    return f"HTTP {codigo}"


def leer_entorno_produccion(raiz: Path) -> tuple[str, str]:
    archivo = raiz / "frontend" / ".env.produccion.local"
    if not archivo.is_file():
        raise ErrorDelScript(
            "Falta frontend/.env.produccion.local con VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY."
        )
    valores: dict[str, str] = {}
    for linea in archivo.read_text(encoding="utf-8").splitlines():
        linea = linea.strip()
        if not linea or linea.startswith("#") or "=" not in linea:
            continue
        clave, _, valor = linea.partition("=")
        valores[clave.strip()] = valor.strip().strip("\"'")
    url = valores.get("VITE_SUPABASE_URL", "").rstrip("/")
    llave = valores.get("VITE_SUPABASE_PUBLISHABLE_KEY", "")
    if not url or not llave:
        raise ErrorDelScript(
            "frontend/.env.produccion.local debe definir VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY."
        )
    return url, llave


def iniciar_sesion(url_supabase: str, llave: str, correo: str, contrasena: str) -> str:
    peticion = urllib.request.Request(
        f"{url_supabase}/auth/v1/token?grant_type=password",
        data=json.dumps({"email": correo, "password": contrasena}).encode("utf-8"),
        headers={"apikey": llave, "Content-Type": "application/json", "User-Agent": AGENTE},
        method="POST",
    )
    try:
        with urllib.request.urlopen(peticion, timeout=TIEMPO_LIMITE_SEGUNDOS) as respuesta:
            cuerpo = json.loads(respuesta.read())
    except urllib.error.HTTPError as error:
        raise ErrorDelScript(
            f"No se pudo iniciar sesión: Supabase respondió {describir_error_http(error.code)}."
        ) from None
    except (urllib.error.URLError, OSError, ValueError):
        raise ErrorDelScript("No se pudo conectar con Supabase para iniciar sesión.") from None
    token = cuerpo.get("access_token") if isinstance(cuerpo, dict) else None
    if not token:
        raise ErrorDelScript("Supabase no devolvió un token de sesión.")
    return token


class _SinRedirecciones(urllib.request.HTTPRedirectHandler):
    """Rechaza toda redirección: urllib reenviaría ``Authorization`` al destino."""

    def redirect_request(self, *args, **kwargs):
        return None


_abridor = urllib.request.build_opener(_SinRedirecciones)


def _abrir(peticion: urllib.request.Request) -> tuple[bytes, str]:
    with _abridor.open(peticion, timeout=TIEMPO_LIMITE_SEGUNDOS) as respuesta:
        return respuesta.read(), respuesta.headers.get("Content-Type", "")


def crear_obtener(base: str, token: str | None = None) -> Callable[[str], Any]:
    """Devuelve ``obtener(ruta)``: JSON ya leído, o ``bytes`` si la respuesta no es JSON."""
    base = base.rstrip("/")
    encabezados = {"User-Agent": AGENTE}
    if token:
        encabezados["Authorization"] = f"Bearer {token}"

    def obtener(ruta: str) -> Any:
        peticion = urllib.request.Request(base + ruta, headers=encabezados)
        try:
            contenido, tipo = _abrir(peticion)
        except urllib.error.HTTPError as error:
            raise ErrorDePeticion(describir_error_http(error.code)) from None
        except (urllib.error.URLError, OSError, http.client.HTTPException):
            raise ErrorDePeticion("sin conexión") from None
        if "json" not in tipo:
            return contenido
        try:
            return json.loads(contenido)
        except ValueError:
            raise ErrorDePeticion("respuesta que no es JSON") from None

    return obtener


def _traer(obtener: Callable[[str], Any], ruta: str) -> tuple[Any, str | None]:
    try:
        return obtener(ruta), None
    except ErrorDePeticion as error:
        return None, str(error)


def comparar_ruta(vieja: Callable[[str], Any], nueva: Callable[[str], Any], ruta: str) -> list[str]:
    valor_a, error_a = _traer(vieja, ruta)
    valor_b, error_b = _traer(nueva, ruta)
    if error_a or error_b:
        if error_a == error_b:
            return [f"falló igual en ambas apps ({error_a}); no se pudo comparar"]
        return [
            f"la app vieja respondió {error_a or 'bien'} y la nueva {error_b or 'bien'}"
        ]
    es_exportacion = ruta.startswith("/api/exportar/")
    for nombre, valor in (("vieja", valor_a), ("nueva", valor_b)):
        if es_exportacion and not isinstance(valor, bytes):
            return [f"la app {nombre} no devolvió un archivo CSV"]
        if not es_exportacion and isinstance(valor, bytes):
            return [f"la app {nombre} no devolvió JSON"]
    return diferencias(valor_a, valor_b, "csv" if es_exportacion else "")


def calentar(
    obtener: Callable[[str], Any],
    intentos: int = INTENTOS_DE_CALENTAMIENTO,
    espera: int = ESPERA_DE_CALENTAMIENTO_SEGUNDOS,
    dormir: Callable[[float], None] = time.sleep,
) -> None:
    """Despierta el contenedor de la app nueva: la primera petición puede tardar y dar 503."""
    ultimo = ""
    for numero in range(intentos):
        try:
            obtener("/api/estado")
            return
        except ErrorDePeticion as error:
            ultimo = str(error)
            if numero < intentos - 1:
                dormir(espera)
    raise ErrorDelScript(
        f"La app nueva no despertó tras {intentos} intentos de /api/estado (último error: {ultimo}); "
        "revisa que esté desplegada y vuelve a intentar."
    )


def _leer_argumentos(argv: list[str]) -> argparse.Namespace:
    analizador = argparse.ArgumentParser(description="Compara la app local con la de producción.")
    analizador.add_argument("--vieja", required=True, help="URL de la app local, p. ej. http://127.0.0.1:8799")
    analizador.add_argument("--nueva", required=True, help="URL de la app en producción")
    analizador.add_argument("--desde", required=True, help="primer mes, AAAA-MM")
    analizador.add_argument("--hasta", required=True, help="último mes, AAAA-MM")
    analizador.add_argument("--hoy", default=None, help="fecha de referencia AAAA-MM-DD (por omisión, la de hoy)")
    return analizador.parse_args(argv)


def main(argv: list[str] | None = None, raiz: Path = RAIZ, dormir: Callable[[float], None] = time.sleep) -> int:
    # Redirigida a un archivo, la salida en Windows es cp1252: un símbolo que no tenga
    # (→, ≠) no debe tumbar el script a media operación.
    for flujo in (sys.stdout, sys.stderr):
        flujo.reconfigure(errors="replace")
    argumentos = _leer_argumentos(sys.argv[1:] if argv is None else argv)
    try:
        hoy = argumentos.hoy or date.today().isoformat()
        try:
            date.fromisoformat(hoy)
        except ValueError:
            raise ErrorDelScript("--hoy debe tener la forma AAAA-MM-DD.") from None
        url_supabase, llave = leer_entorno_produccion(raiz)
        correo = os.environ.get("FINANZAS_CORREO", "").strip()
        contrasena = os.environ.get("FINANZAS_CONTRASENA", "")
        faltan = [n for n, v in (("FINANZAS_CORREO", correo), ("FINANZAS_CONTRASENA", contrasena)) if not v]
        if faltan:
            raise ErrorDelScript(f"Falta fijar en la terminal: {', '.join(faltan)}.")
        _meses(argumentos.desde, argumentos.hasta)
        token = iniciar_sesion(url_supabase, llave, correo, contrasena)
        vieja = crear_obtener(argumentos.vieja)
        nueva = crear_obtener(argumentos.nueva, token)
        calentar(nueva, dormir=dormir)
        try:
            rutas = rutas_a_comparar(vieja, argumentos.desde, argumentos.hasta, hoy)
        except ErrorDePeticion as error:
            raise ErrorDelScript(f"No se pudieron leer los catálogos de la app vieja ({error}).") from None
    except ErrorDelScript as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    con_diferencias = 0
    for ruta in rutas:
        encontradas = comparar_ruta(vieja, nueva, ruta)
        if not encontradas:
            continue
        con_diferencias += 1
        print(f"\n{ruta.split('&hoy=')[0]}  ({len(encontradas)} diferencias)")
        for linea in encontradas[:MAXIMO_POR_RUTA]:
            print(f"  {linea}")
        if len(encontradas) > MAXIMO_POR_RUTA:
            print(f"  ... y {len(encontradas) - MAXIMO_POR_RUTA} más")
    print(f"\nSe compararon {len(rutas)} rutas; {con_diferencias} difieren.")
    return 1 if con_diferencias else 0


if __name__ == "__main__":
    sys.exit(main())
