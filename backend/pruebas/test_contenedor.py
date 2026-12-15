"""Preparación del backend para correr en un contenedor."""

from __future__ import annotations

import importlib
import subprocess
import sys

from app import config

DIRECTORIO_BACKEND = config.DIRECTORIO_BACKEND
URL_SUPABASE = "http://127.0.0.1:55321"


def _recargar_config(monkeypatch, **variables: str | None) -> None:
    monkeypatch.setenv("FINANZAS_SUPABASE_URL", URL_SUPABASE)
    for nombre, valor in variables.items():
        if valor is None:
            monkeypatch.delenv(nombre, raising=False)
        else:
            monkeypatch.setenv(nombre, valor)
    importlib.reload(config)


def test_url_llaves_se_puede_sustituir(monkeypatch):
    url = "http://host.docker.internal:55321/auth/v1/.well-known/jwks.json"
    try:
        _recargar_config(monkeypatch, FINANZAS_URL_LLAVES=url)
        assert config.URL_LLAVES == url
        assert config.EMISOR_TOKENS == f"{URL_SUPABASE}/auth/v1"
    finally:
        monkeypatch.undo()
        importlib.reload(config)


def test_url_llaves_por_omision(monkeypatch):
    try:
        _recargar_config(monkeypatch, FINANZAS_URL_LLAVES=None)
        assert config.URL_LLAVES == config.EMISOR_TOKENS + "/.well-known/jwks.json"
    finally:
        monkeypatch.undo()
        importlib.reload(config)


def test_arrancar_no_importa_openpyxl():
    resultado = subprocess.run(
        [sys.executable, "-c", "import app.main, sys; print('openpyxl' in sys.modules)"],
        cwd=DIRECTORIO_BACKEND,
        capture_output=True,
        text=True,
    )
    assert resultado.returncode == 0, resultado.stderr
    assert resultado.stdout.strip() == "False"


def test_la_raiz_no_sirve_la_interfaz(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>Interfaz</html>", encoding="utf-8")
    codigo = (
        "import pathlib, sys\n"
        "from app import config\n"
        "config.DIRECTORIO_FRONTEND = pathlib.Path(sys.argv[1])\n"
        "from fastapi.testclient import TestClient\n"
        "from app.main import aplicacion\n"
        "cliente = TestClient(aplicacion)\n"
        "print(cliente.get('/').status_code, cliente.get('/gastos').status_code)\n"
    )
    resultado = subprocess.run(
        [sys.executable, "-c", codigo, str(tmp_path)],
        cwd=DIRECTORIO_BACKEND,
        capture_output=True,
        text=True,
    )
    assert resultado.returncode == 0, resultado.stderr
    assert resultado.stdout.strip() == "404 404"


def test_requirements_sin_dependencias_de_pruebas():
    produccion = (DIRECTORIO_BACKEND / "requirements.txt").read_text(encoding="utf-8")
    for paquete in ("pytest", "httpx", "python-multipart"):
        assert paquete not in produccion
    pruebas = (DIRECTORIO_BACKEND / "requirements-pruebas.txt").read_text(encoding="utf-8")
    assert pruebas.startswith("-r requirements.txt")
    assert "pytest" in pruebas
    assert "httpx" in pruebas


def test_uvicorn_sin_registro_de_accesos(monkeypatch):
    from app import __main__ as arranque

    recibido: dict = {}
    monkeypatch.setattr(
        arranque.uvicorn, "run", lambda *args, **kwargs: recibido.update(kwargs)
    )
    arranque.main()
    assert recibido["access_log"] is False
    assert recibido["log_level"] == "warning"
    assert "reload" not in recibido
