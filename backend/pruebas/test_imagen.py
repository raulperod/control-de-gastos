"""El Dockerfile y .dockerignore dicen lo que la imagen necesita; no se construye nada."""

from __future__ import annotations

import re

from app import config

DOCKERFILE = (config.DIRECTORIO_BACKEND / "Dockerfile").read_text(encoding="utf-8")
DOCKERIGNORE = (config.DIRECTORIO_BACKEND / ".dockerignore").read_text(encoding="utf-8")


def _instrucciones(nombre: str) -> list[str]:
    return [
        linea.strip()
        for linea in DOCKERFILE.splitlines()
        if linea.strip().upper().startswith(nombre + " ")
    ]


def test_parte_de_python_312_slim_fijada_por_digest():
    # Con la etiqueta sola, cada publicación podría tomar otra imagen sin que nada cambie aquí.
    (desde,) = _instrucciones("FROM")
    assert re.fullmatch(r"FROM python:3\.12-slim@sha256:[0-9a-f]{64}", desde)


def test_escucha_en_todas_las_interfaces_en_el_8080():
    assert re.search(r"^ENV .*FINANZAS_HOST=0\.0\.0\.0", DOCKERFILE, re.M)
    assert re.search(r"^ENV .*FINANZAS_PUERTO=8080", DOCKERFILE, re.M)


def test_salida_sin_buffer():
    assert "PYTHONUNBUFFERED=1" in DOCKERFILE


def test_instala_solo_las_dependencias_de_ejecucion():
    assert "COPY requirements.txt" in DOCKERFILE
    assert "pip install --no-cache-dir -r requirements.txt" in DOCKERFILE
    assert "requirements-pruebas" not in DOCKERFILE


def test_copia_la_aplicacion_y_nada_mas():
    copias = " ".join(_instrucciones("COPY"))
    assert "app/" in copias
    # Sin la raíz de Supabase el contenedor no podría verificar la conexión a la base.
    assert "COPY certificados/ ./certificados/" in _instrucciones("COPY")
    for excluido in ("pruebas", "migraciones", ".venv"):
        assert excluido not in copias


def test_precompila_el_bytecode_antes_de_bajar_privilegios():
    lineas = [linea.strip() for linea in DOCKERFILE.splitlines()]
    compilar = next(i for i, l in enumerate(lineas) if l.startswith("RUN python -m compileall") and "/srv/app" in l)
    copiar = next(i for i, l in enumerate(lineas) if l.startswith("COPY app/"))
    usuario = next(i for i, l in enumerate(lineas) if l.startswith("USER "))
    assert copiar < compilar < usuario


def test_no_corre_como_root():
    usuarios = _instrucciones("USER")
    assert usuarios and usuarios[-1].split()[1] not in ("root", "0")


def test_uvicorn_es_el_pid_1():
    assert _instrucciones("CMD") == ['CMD ["python", "-m", "app"]']


def test_dockerignore_excluye_lo_que_no_va_en_la_imagen():
    lineas = {linea.strip().rstrip("/") for linea in DOCKERIGNORE.splitlines()}
    for excluido in (".venv", "pruebas", "migraciones", ".pytest_cache"):
        assert excluido in lineas
    # Sin `**/`, el patrón solo vale en la raíz y llegan los .pyc de otra versión de Python.
    assert "**/__pycache__" in lineas
