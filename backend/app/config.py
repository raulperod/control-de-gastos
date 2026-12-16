"""Configuración de rutas y del servidor.

Por omisión el servidor solo escucha en la interfaz de loopback; `FINANZAS_HOST`
permite cambiarlo cuando se despliega detrás de un proxy.
"""

from __future__ import annotations

import os
from pathlib import Path

# backend/app/config.py -> backend/app -> backend -> raíz del proyecto
DIRECTORIO_APP = Path(__file__).resolve().parent
DIRECTORIO_BACKEND = DIRECTORIO_APP.parent
DIRECTORIO_RAIZ = DIRECTORIO_BACKEND.parent

DIRECTORIO_MIGRACIONES = DIRECTORIO_BACKEND / "migraciones"

# Por omisión, loopback: nadie más en la red puede alcanzarlo. Al desplegar en un
# contenedor se fija `FINANZAS_HOST`.
HOST = os.environ.get("FINANZAS_HOST", "127.0.0.1")
# 8766 y no 8765: otro proyecto local usaba el 8765, y con los dos abiertos este
# no lograba arrancar. `scripts/run.bat` lee la misma variable.
PUERTO = int(os.environ.get("FINANZAS_PUERTO", "8766"))
URL_APLICACION = f"http://{HOST}:{PUERTO}"

# Origen permitido para el servidor de desarrollo de Vite. En producción el frontend
# se sirve desde el mismo origen que la API, así que no se necesita CORS.
ORIGENES_DESARROLLO = (
    "http://127.0.0.1:5173",
    "http://localhost:5173",
)
MODO_DESARROLLO = os.environ.get("FINANZAS_DESARROLLO", "0") == "1"

# Proyecto de Supabase que emite los tokens de sesión. Sin él no se puede verificar a
# nadie: las peticiones con token responden 503, no se aceptan sin verificar.
SUPABASE_URL = os.environ.get("FINANZAS_SUPABASE_URL", "").strip().rstrip("/")
EMISOR_TOKENS = f"{SUPABASE_URL}/auth/v1"
# Las llaves públicas pueden estar en otra dirección que el emisor: en local, el
# contenedor alcanza Supabase en `host.docker.internal`, pero los tokens dicen `127.0.0.1`.
URL_LLAVES = (
    os.environ.get("FINANZAS_URL_LLAVES", "").strip()
    or f"{EMISOR_TOKENS}/.well-known/jwks.json"
)

# Llave pública Ed25519 (JWK en JSON) con la que se verifica el token interno del MCP.
# No es secreta; vacía, ninguna petición del MCP se acepta.
LLAVE_PUBLICA_MCP = os.environ.get("FINANZAS_LLAVE_PUBLICA_MCP", "").strip()

# Cadena de conexión de la aplicación a Postgres (obligatoria; se exige al crear el
# motor, no al importar) y la de migraciones, que usa un rol con privilegios de esquema.
URL_BASE_DATOS = os.environ.get("FINANZAS_URL_BASE_DATOS", "")
URL_MIGRACIONES = os.environ.get("FINANZAS_URL_MIGRACIONES", "")

# Raíz con la que se verifica el certificado de Postgres en Supabase. Es pública: va en el
# repositorio y en la imagen (`/srv/certificados`).
CERTIFICADO_BASE_DATOS = DIRECTORIO_BACKEND / "certificados" / "supabase-raiz.crt"

