"""Rutas del panel principal, configuración y exportación."""

from __future__ import annotations

import json
from datetime import date
from uuid import UUID
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from ..esquemas.catalogos import (
    ConfiguracionActualizar,
    ConfiguracionLeer,
)
from ..esquemas.dashboard import Dashboard, DetalleGastoDelMes, DetalleIngresosDelMes
from ..esquemas.respaldo import (
    AvisoRespaldoActualizar,
    EstadoRespaldo,
    ResultadoRestauracion,
)
from ..servicios import (
    servicio_configuracion,
    servicio_dashboard,
    servicio_exportacion,
    servicio_respaldo,
)
from .dependencias import SesionBD, usuario_actual

router = APIRouter(prefix="/api", tags=["Sistema"])

TIPO_EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/dashboard", response_model=Dashboard, summary="Panel principal")
def dashboard(
    sesion: SesionBD,
    hoy: date | None = None,
    anio: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    mes: Annotated[int | None, Query(ge=1, le=12)] = None,
) -> Dashboard:
    return servicio_dashboard.construir(sesion, hoy, anio, mes)


@router.get(
    "/dashboard/gasto-del-mes",
    response_model=DetalleGastoDelMes,
    summary="Movimientos que componen el gasto del mes",
)
def detalle_del_gasto(
    sesion: SesionBD,
    anio: int | None = Query(default=None, ge=2000, le=2100),
    mes: int | None = Query(default=None, ge=1, le=12),
    hoy: date | None = None,
) -> DetalleGastoDelMes:
    return servicio_dashboard.detalle_del_gasto(sesion, anio, mes, hoy)


@router.get(
    "/dashboard/ingresos-del-mes",
    response_model=DetalleIngresosDelMes,
    summary="Ingresos que componen la cifra del mes",
)
def detalle_de_ingresos(
    sesion: SesionBD,
    anio: int | None = Query(default=None, ge=2000, le=2100),
    mes: int | None = Query(default=None, ge=1, le=12),
    hoy: date | None = None,
) -> DetalleIngresosDelMes:
    return servicio_dashboard.detalle_de_ingresos(sesion, anio, mes, hoy)


@router.get(
    "/configuracion", response_model=ConfiguracionLeer, summary="Leer preferencias"
)
def leer_configuracion(sesion: SesionBD) -> ConfiguracionLeer:
    return servicio_configuracion.leer(sesion)


@router.put(
    "/configuracion",
    response_model=ConfiguracionLeer,
    summary="Actualizar umbrales de alerta",
)
def actualizar_configuracion(
    sesion: SesionBD, datos: ConfiguracionActualizar
) -> ConfiguracionLeer:
    return servicio_configuracion.actualizar(sesion, datos)


# ----------------------------------------------------------------------- exportación


@router.get(
    "/exportar/movimientos",
    summary="Exportar los movimientos de un periodo a CSV o Excel",
)
def exportar_movimientos(
    sesion: SesionBD,
    desde: date,
    hasta: date,
    formato: Literal["csv", "xlsx"] = Query(default="xlsx"),
) -> Response:
    if formato == "csv":
        contenido = servicio_exportacion.exportar_csv(sesion, desde, hasta)
        tipo = "text/csv; charset=utf-8"
    else:
        contenido = servicio_exportacion.exportar_excel(sesion, desde, hasta)
        tipo = TIPO_EXCEL

    nombre = servicio_exportacion.nombre_archivo(desde, hasta, formato)
    return Response(
        content=contenido,
        media_type=tipo,
        headers={
            "Content-Disposition": f'attachment; filename="{nombre}"',
            "Cache-Control": "no-store",
        },
    )


@router.get(
    "/exportar/mis-datos",
    summary="Descargar todo lo registrado por el usuario en un archivo JSON",
)
def exportar_mis_datos(
    sesion: SesionBD,
    usuario: UUID = Depends(usuario_actual),
    hoy: date | None = None,
) -> Response:
    copia = servicio_exportacion.exportar_todo(sesion, usuario, hoy)
    return Response(
        content=json.dumps(copia, ensure_ascii=False).encode("utf-8"),
        media_type="application/json",
        headers={
            "Content-Disposition": (
                f'attachment; filename="control-gastos-{copia["generado_el"]}.json"'
            ),
            # Todas tus finanzas en claro: ni el navegador ni un intermediario las guardan.
            "Cache-Control": "no-store",
        },
    )


# ------------------------------------------------------------------------ respaldo

# Un respaldo real pesa unos cientos de KB; el tope deja holgura de sobra.
TAMANO_MAXIMO_DE_RESPALDO = 10 * 1024 * 1024


@router.get("/respaldo", response_model=EstadoRespaldo, summary="Estado del respaldo")
def estado_del_respaldo(sesion: SesionBD, hoy: date | None = None) -> EstadoRespaldo:
    return servicio_respaldo.leer_estado(sesion, hoy)


@router.post(
    "/respaldo/registrar",
    response_model=EstadoRespaldo,
    summary="Anotar que hoy se descargó un respaldo",
)
def registrar_respaldo(sesion: SesionBD, hoy: date | None = None) -> EstadoRespaldo:
    return servicio_respaldo.registrar_respaldo(sesion, hoy)


@router.post(
    "/respaldo/posponer",
    response_model=EstadoRespaldo,
    summary="Esconder el aviso de respaldo una semana",
)
def posponer_aviso(sesion: SesionBD, hoy: date | None = None) -> EstadoRespaldo:
    return servicio_respaldo.posponer_aviso(sesion, hoy)


@router.put(
    "/respaldo/aviso",
    response_model=EstadoRespaldo,
    summary="Activar o desactivar el aviso semanal de respaldo",
)
def cambiar_aviso(
    sesion: SesionBD, datos: AvisoRespaldoActualizar, hoy: date | None = None
) -> EstadoRespaldo:
    return servicio_respaldo.cambiar_aviso(sesion, datos.activo, hoy)


@router.post(
    "/respaldo/restaurar",
    response_model=ResultadoRestauracion,
    summary="Reemplazar todos los datos del usuario por los de un respaldo",
)
async def restaurar_respaldo(
    peticion: Request,
    sesion: SesionBD,
    usuario: UUID = Depends(usuario_actual),
) -> ResultadoRestauracion:
    declarado = peticion.headers.get("content-length")
    if declarado is not None and declarado.isdigit() and int(declarado) > TAMANO_MAXIMO_DE_RESPALDO:
        raise HTTPException(status_code=413, detail="El respaldo es demasiado grande.")
    cuerpo = bytearray()
    async for trozo in peticion.stream():
        cuerpo.extend(trozo)
        if len(cuerpo) > TAMANO_MAXIMO_DE_RESPALDO:
            raise HTTPException(status_code=413, detail="El respaldo es demasiado grande.")
    # El cuerpo se lee en asíncrono para cortarlo al pasar el tope; leer el JSON y
    # escribir en la base, que es síncrona, va al grupo de hilos.
    return await run_in_threadpool(
        servicio_respaldo.restaurar_desde_bytes, sesion, usuario, bytes(cuerpo)
    )
