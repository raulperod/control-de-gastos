r"""Mide las consultas SQL y el tiempo de cada ruta GET de la API, en la base local.

Crea un usuario temporal ``@pruebas.invalid``, siembra el escenario de referencia de
24 meses (el mismo de las pruebas) y mide cada ruta: cuántas consultas hace, el
tiempo total, lo que pasa esperando a la base y lo que queda para Python. Al terminar
borra al usuario y, en cascada, todos sus datos. No toca los de nadie más.

Uso desde la raíz del proyecto::

    backend\.venv\Scripts\python.exe scripts\medir_consultas.py

Se niega a correr si las direcciones de la base no son de esta máquina o si el
puerto lo publica la Supabase de otro proyecto. Los tiempos son de referencia: en
la nube cada consulta además paga el viaje a la base.
"""

from __future__ import annotations

import os
import re
import statistics
import sys
import time
from pathlib import Path
from uuid import UUID

RAIZ = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(RAIZ / "backend"), str(Path(__file__).resolve().parent)]

os.environ.setdefault(
    "FINANZAS_URL_BASE_DATOS",
    "postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres",
)
os.environ.setdefault(
    "FINANZAS_URL_MIGRACIONES",
    "postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres",
)

import preparar_base_local as guardia  # noqa: E402

MESES = 24
REPETICIONES = 5
CORREO = "medicion-consultas@pruebas.invalid"


def _verificar_base() -> None:
    for variable in ("FINANZAS_URL_MIGRACIONES", "FINANZAS_URL_BASE_DATOS"):
        url = os.environ[variable]
        guardia.exigir_base_local(url)
        guardia.exigir_base_de_este_proyecto(url)


def _rutas_a_medir(ids: dict[str, int], aplicacion) -> list[str]:
    """Las rutas de referencia con los ids reales, más las demás GET sin parámetros."""
    from pruebas.escenario_referencia import RUTAS_DE_REFERENCIA

    rutas = []
    for ruta in RUTAS_DE_REFERENCIA:
        rutas.append(
            re.sub(
                r"/api/tarjetas/(\d)/",
                lambda m: f"/api/tarjetas/{ids[f'tarjeta_{m.group(1)}_id']}/",
                ruta,
            )
        )
    cubiertas = {r.split("?")[0] for r in rutas}
    # FastAPI reciente deja cada router incluido como un nodo sin ``path``.
    pendientes = list(aplicacion.routes)
    otras = set()
    while pendientes:
        ruta = pendientes.pop()
        contextos = getattr(ruta, "effective_route_contexts", None)
        if contextos is not None:
            pendientes.extend(contextos())
            continue
        camino = getattr(ruta, "path", "")
        if (
            "GET" in getattr(ruta, "methods", ())
            and camino.startswith("/api/")
            and "{" not in camino
            and camino not in cubiertas
        ):
            otras.add(camino)
    rutas += sorted(otras)
    return rutas


def _medir(cliente, ruta: str, motor) -> tuple[int, float, float, int]:
    """Mediana de ``REPETICIONES`` pasadas: consultas, total, espera a la base (ms) y estado."""
    from sqlalchemy import event

    estado = cliente.get(ruta).status_code  # calentamiento
    consultas = 0
    espera = 0.0
    inicio_consulta = 0.0

    def antes(*_argumentos) -> None:
        nonlocal inicio_consulta
        inicio_consulta = time.perf_counter()

    def despues(*_argumentos) -> None:
        nonlocal consultas, espera
        consultas += 1
        espera += time.perf_counter() - inicio_consulta

    event.listen(motor, "before_cursor_execute", antes)
    event.listen(motor, "after_cursor_execute", despues)
    try:
        totales, esperas, cuentas = [], [], []
        for _ in range(REPETICIONES):
            consultas, espera = 0, 0.0
            comienzo = time.perf_counter()
            cliente.get(ruta)
            totales.append((time.perf_counter() - comienzo) * 1000)
            esperas.append(espera * 1000)
            cuentas.append(consultas)
    finally:
        event.remove(motor, "before_cursor_execute", antes)
        event.remove(motor, "after_cursor_execute", despues)
    return int(statistics.median(cuentas)), statistics.median(totales), statistics.median(esperas), estado


def main() -> int:
    try:
        _verificar_base()
    except guardia.ErrorDelScript as error:
        print(error, file=sys.stderr)
        return 1

    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine, text

    import app.base_datos as base_datos
    from app.main import aplicacion
    from app.rutas.dependencias import usuario_actual
    from pruebas.conftest import borrar_usuarios_de_prueba, crear_usuario
    from pruebas.escenario_referencia import sembrar

    administrador = create_engine(os.environ["FINANZAS_URL_MIGRACIONES"], connect_args={"connect_timeout": 5})
    usuario: UUID | None = None
    try:
        with administrador.begin() as conexion:
            conexion.execute(text("delete from auth.users where email = :c"), {"c": CORREO})
            usuario = crear_usuario(conexion, CORREO)
        aplicacion.dependency_overrides[usuario_actual] = lambda: usuario
        cliente = TestClient(aplicacion)

        print(f"Sembrando {MESES} meses de datos ficticios...", flush=True)
        ids = sembrar(cliente, MESES, ids_fijos=False)
        motor = base_datos.motor
        rutas = _rutas_a_medir(ids, aplicacion)

        print(f"\n| Ruta | Consultas | Total (ms) | Espera a la BD (ms) | Python (ms) |")
        print("|---|---|---|---|---|")
        for ruta in rutas:
            consultas, total, espera, estado = _medir(cliente, ruta, motor)
            nota = "" if estado == 200 else f" (responde {estado})"
            print(f"| `{ruta}`{nota} | {consultas} | {total:.0f} | {espera:.0f} | {total - espera:.0f} |")
    finally:
        aplicacion.dependency_overrides.pop(usuario_actual, None)
        if usuario is not None:
            with administrador.begin() as conexion:
                conexion.execute(text("delete from auth.users where id = :u"), {"u": usuario})
        administrador.dispose()
        if base_datos._motor is not None:
            base_datos._motor.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
