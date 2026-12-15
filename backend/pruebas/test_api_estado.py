"""Pruebas de `/api/estado`, la comprobación de vida del servidor.

`scripts/run.bat` la consulta antes de abrir el navegador para saber si el puerto lo tiene
esta aplicación u otro programa. Si la firma cambiara sin cambiar también allá, el
arranque tomaría a esta aplicación por un intruso y se negaría a abrirla.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import IDENTIFICADOR_APLICACION, aplicacion


def test_responde_con_la_firma_que_busca_el_arranque(cliente):
    respuesta = cliente.get("/api/estado")

    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["estado"] == "activo"
    assert cuerpo["aplicacion"] == IDENTIFICADOR_APLICACION == "control-gastos"


def test_run_bat_busca_la_misma_firma():
    # La firma vive en dos lugares que no se ven entre sí: el servidor la emite y
    # el script de arranque la busca como texto. Esta prueba es lo único que los
    # mantiene de acuerdo.
    from pathlib import Path

    run_bat = (Path(__file__).resolve().parents[2] / "scripts" / "run.bat").read_text(
        encoding="utf-8"
    )
    # Dos lugares: la comprobación de si el puerto ya lo tiene esta aplicación, y la
    # espera que abre el navegador cuando el servidor ya responde.
    assert f'findstr /C:"{IDENTIFICADOR_APLICACION}"' in run_bat
    assert f"'*{IDENTIFICADOR_APLICACION}*'" in run_bat


def test_el_arranque_no_migra(monkeypatch):
    # El esquema lo gestiona Supabase; arrancar no debe tocarlo.
    import alembic.command
    def _no_debe_llamarse(*_args, **_kwargs):
        pytest.fail("El arranque no debe aplicar migraciones.")

    monkeypatch.setattr(alembic.command, "upgrade", _no_debe_llamarse)

    with TestClient(aplicacion) as cliente_con_ciclo:
        assert cliente_con_ciclo.get("/api/estado").status_code == 200


def test_respaldo_ya_no_existe(cliente):
    assert cliente.get("/api/respaldo/lista").status_code == 404
