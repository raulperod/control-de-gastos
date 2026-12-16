"""``scripts/generar_llave_mcp.mjs``: ``--destino`` solo se acepta en un ensayo declarado.

Nunca corre la rama de Wrangler: todas las llamadas llevan ``--destino``.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
SCRIPT = RAIZ / "scripts" / "generar_llave_mcp.mjs"
NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(NODE is None, reason="Hace falta Node para correr el script.")


def _correr(destino_archivo: Path, ensayo: str | None) -> subprocess.CompletedProcess[str]:
    entorno = {k: v for k, v in os.environ.items() if k != "FINANZAS_ENSAYO_LLAVE"}
    if ensayo is not None:
        entorno["FINANZAS_ENSAYO_LLAVE"] = ensayo
    # El destino es Python: copia la entrada estándar (la llave privada) a un archivo temporal.
    copiar = f"import sys; open({str(destino_archivo)!r}, 'w').write(sys.stdin.read())"
    return subprocess.run(
        [NODE, str(SCRIPT), "--destino", sys.executable, "-c", copiar],
        capture_output=True,
        text=True,
        env=entorno,
        timeout=60,
    )


@pytest.mark.parametrize("ensayo", [None, "", "0", "si"])
def test_destino_sin_la_variable_de_ensayo_es_error_y_no_genera_nada(tmp_path, ensayo):
    archivo = tmp_path / "privada.json"
    resultado = _correr(archivo, ensayo)
    assert resultado.returncode != 0
    assert "FINANZAS_ENSAYO_LLAVE=1" in resultado.stderr
    assert resultado.stdout == ""
    assert not archivo.exists()


def test_destino_con_la_variable_de_ensayo_entrega_la_privada_y_muestra_la_publica(tmp_path):
    archivo = tmp_path / "privada.json"
    resultado = _correr(archivo, "1")
    assert resultado.returncode == 0, resultado.stderr
    privada = json.loads(archivo.read_text(encoding="utf-8"))
    assert privada["crv"] == "Ed25519" and "d" in privada
    publica = json.loads(resultado.stdout.strip().splitlines()[-1])
    assert publica["x"] == privada["x"] and "d" not in publica
