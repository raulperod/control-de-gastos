"""Aplicación FastAPI del sistema de control de gastos.

Solo expone la API bajo `/api`; la interfaz la entrega otro componente.
"""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config, medicion
from .rutas import (
    ahorro,
    conexiones,
    cuentas,
    creditos,
    etiquetas,
    gastos,
    ingresos,
    msi,
    planeacion,
    recurrentes,
    sistema,
    tarjetas,
)

DESCRIPCION = """
Control de finanzas personales.

Todos los montos viajan como **enteros de centavos** de peso mexicano y las fechas
como texto ISO `AAAA-MM-DD`. El esquema de la base de datos lo gestiona Supabase;
el servidor no lo toca al arrancar.
"""


# Lo busca `scripts/run.bat` en `/api/estado` para distinguir este servidor de otro
# programa que ocupe el mismo puerto. Si cambia aquí, cambia allá.
IDENTIFICADOR_APLICACION = "control-gastos"

aplicacion = FastAPI(
    title="Control de Gastos Personales",
    description=DESCRIPCION,
    version="1.0.0",
    docs_url="/docs",
    redoc_url=None,
)

if config.MODO_DESARROLLO:
    # Solo durante el desarrollo con Vite; en producción el Worker enruta al mismo origen.
    from fastapi.middleware.cors import CORSMiddleware

    aplicacion.add_middleware(
        CORSMiddleware,
        allow_origins=list(config.ORIGENES_DESARROLLO),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

medicion.instalar(aplicacion)

for router in (
    etiquetas.router,
    gastos.router,
    ingresos.router,
    tarjetas.router,
    msi.router,
    creditos.router,
    ahorro.router,
    ahorro.router_simulador,
    cuentas.router,
    recurrentes.router,
    planeacion.router_presupuestos,
    planeacion.router_metas,
    sistema.router,
    conexiones.router,
):
    aplicacion.include_router(router)


@aplicacion.exception_handler(ValueError)
async def manejar_valor_invalido(_peticion: Request, error: ValueError) -> JSONResponse:
    """Convierte los errores de validación del dominio en respuestas 400 legibles.

    Se devuelve solo el mensaje, nunca la traza ni rutas del sistema de archivos.
    """
    return JSONResponse(status_code=400, content={"detail": str(error)})


MENSAJE_RUTA_INEXISTENTE = "Recurso no encontrado."


@aplicacion.exception_handler(StarletteHTTPException)
async def manejar_error_http(
    peticion: Request, error: StarletteHTTPException
) -> Response:
    """Da en español el 404 de una ruta de API que no existe.

    Los 404 que lanzan los servicios ya traen su propio mensaje y pasan tal cual.
    """
    if (
        error.status_code == 404
        and error.detail == "Not Found"
        and peticion.url.path.startswith("/api/")
    ):
        error = StarletteHTTPException(status_code=404, detail=MENSAJE_RUTA_INEXISTENTE)
    return await http_exception_handler(peticion, error)


# Traducciones de los mensajes de Pydantic más frecuentes en esta aplicación.
_MENSAJES_VALIDACION: dict[str, str] = {
    "missing": "es un dato obligatorio",
    "greater_than": "debe ser mayor que el mínimo permitido",
    "less_than_equal": "supera el máximo permitido",
    "greater_than_equal": "es menor que el mínimo permitido",
    "int_parsing": "debe ser un número entero",
    "date_from_datetime_parsing": "no es una fecha válida",
    "date_parsing": "no es una fecha válida",
    "string_too_short": "no puede quedar vacío",
    "string_too_long": "es demasiado largo",
    "string_pattern_mismatch": "no tiene el formato esperado",
    "literal_error": "tiene un valor no permitido",
    "extra_forbidden": "no es un campo reconocido",
    "enum": "tiene un valor no permitido",
}


@aplicacion.exception_handler(RequestValidationError)
async def manejar_validacion(
    _peticion: Request, error: RequestValidationError
) -> JSONResponse:
    """Traduce al español los errores de validación de la entrada.

    Los mensajes que genera Pydantic vienen en inglés y su cuerpo incluye el
    payload completo; aquí se devuelve solo una lista legible de qué campo falló.
    """
    problemas: list[str] = []
    for detalle in error.errors():
        ubicacion = [str(p) for p in detalle.get("loc", ()) if p not in ("body", "query")]
        campo = " → ".join(ubicacion) if ubicacion else "La solicitud"
        tipo = str(detalle.get("type", ""))
        if tipo == "value_error":
            # Los validadores propios ya traen el mensaje en español.
            texto = str(detalle.get("msg", "")).replace("Value error, ", "")
            problemas.append(texto or f"{campo}: dato inválido.")
        else:
            problemas.append(f"{campo} {_MENSAJES_VALIDACION.get(tipo, 'no es válido')}.")

    return JSONResponse(status_code=422, content={"detail": " ".join(problemas)})


@aplicacion.get("/api/estado", tags=["Sistema"], summary="Comprobar que el servidor responde")
def estado() -> dict[str, str]:
    # `aplicacion` es la firma con que `scripts/run.bat` reconoce este servidor. Otro
    # proyecto local puede estar escuchando en el mismo puerto; sin ella, el
    # arranque abría el navegador en el programa equivocado sin avisar.
    return {
        "estado": "activo",
        "aplicacion": IDENTIFICADOR_APLICACION,
        "version": aplicacion.version,
    }
