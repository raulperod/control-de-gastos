"""El código TOTP que usan los scripts locales para pasar el segundo paso.

No toca Supabase: se compara con los vectores de prueba de la RFC 6238 (SHA1).
"""

from __future__ import annotations

import base64
import importlib.util
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]


def _cargar(nombre: str):
    especificacion = importlib.util.spec_from_file_location(nombre, RAIZ / "scripts" / f"{nombre}.py")
    modulo = importlib.util.module_from_spec(especificacion)
    sys.modules[nombre] = modulo
    especificacion.loader.exec_module(modulo)
    return modulo


invitar_local = _cargar("invitar_local")

# Semilla de la RFC 6238, apéndice B, para SHA1; Supabase la entrega en base32 y sin relleno.
SECRETO = base64.b32encode(b"12345678901234567890").decode().rstrip("=")


@pytest.mark.parametrize(
    ("ahora", "codigo"),
    [
        # La RFC da 8 dígitos; con 6 son sus últimos seis.
        (59, "287082"),
        (1111111109, "081804"),
        (1111111111, "050471"),
        (1234567890, "005924"),
        (2000000000, "279037"),
    ],
)
def test_el_codigo_coincide_con_la_rfc_6238(ahora, codigo):
    assert invitar_local.codigo_totp(SECRETO, ahora) == codigo


def test_acepta_el_secreto_en_minusculas():
    assert invitar_local.codigo_totp(SECRETO.lower(), 59) == "287082"
