r"""Escribe los JSON de ``referencia/`` con el código vigente. Se corre una vez.

    cd backend && .venv\Scripts\python.exe -m pytest pruebas/generar_referencia.py -q -s

El nombre no empieza con ``test_``, así que la suite normal no lo recoge. Los JSON
son la verdad contra la que se comparan las optimizaciones: no se regeneran después
de cambiar el código de ``app/``.
"""

from __future__ import annotations

import json

from pruebas.escenario_referencia import (
    DIRECTORIO,
    RUTAS_DE_REFERENCIA,
    nombre_de_archivo,
    sembrar,
)


def test_generar_referencia(cliente) -> None:
    sembrar(cliente, 24)
    DIRECTORIO.mkdir(exist_ok=True)
    for ruta in RUTAS_DE_REFERENCIA:
        respuesta = cliente.get(ruta)
        assert respuesta.status_code == 200, f"{ruta}: {respuesta.status_code} {respuesta.text}"
        cuerpo = respuesta.json()
        assert cuerpo, f"{ruta}: respuesta vacía"
        (DIRECTORIO / nombre_de_archivo(ruta)).write_text(
            json.dumps(cuerpo, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
