"""Punto de arranque: ``python -m app``.

Levanta el servidor. Por omisión solo escucha en 127.0.0.1; `FINANZAS_HOST` fija otra
interfaz (por ejemplo, en un contenedor).
"""

from __future__ import annotations

import uvicorn

from . import config


def main() -> None:
    print("Sistema de Control de Gastos Personales")
    print(f"Interfaz disponible en: {config.URL_APLICACION}")
    print("Presiona Ctrl+C para detener el servidor.\n")
    uvicorn.run(
        "app.main:aplicacion",
        host=config.HOST,
        port=config.PUERTO,
        log_level="warning",
        access_log=False,
        timeout_graceful_shutdown=5,
    )


if __name__ == "__main__":
    main()
