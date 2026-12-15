"""Registro y consulta de ingresos."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..esquemas.movimientos import (
    FiltrosIngresos,
    IngresoActualizar,
    IngresoCrear,
    IngresoLeer,
    PaginaIngresos,
)
from ..modelos import Ingreso
from ..modelos.movimientos import TIPO_RENDIMIENTO
from .comunes import error_solicitud, obtener_o_error
from .consultas import suma_centavos
from .servicio_cuentas import cuenta_activa_propia


def _aplicar_filtros(consulta, filtros: FiltrosIngresos):
    if filtros.tipo is not None:
        consulta = consulta.where(Ingreso.tipo == filtros.tipo)
    if filtros.desde is not None:
        consulta = consulta.where(Ingreso.fecha >= filtros.desde)
    if filtros.hasta is not None:
        consulta = consulta.where(Ingreso.fecha <= filtros.hasta)
    if filtros.texto:
        # Como en gastos: se escapan los comodines para buscar «50%» literal.
        literal = (
            filtros.texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        )
        consulta = consulta.where(Ingreso.descripcion.ilike(f"%{literal}%", escape="\\"))
    return consulta


_COLUMNAS_ORDEN = {
    "fecha": Ingreso.fecha,
    "descripcion": func.lower(Ingreso.descripcion),
    "monto": Ingreso.monto_centavos,
}


def listar(sesion: Session, filtros: FiltrosIngresos) -> PaginaIngresos:
    """Ingresos que cumplen los filtros, del más reciente al más antiguo."""
    if (
        filtros.desde is not None
        and filtros.hasta is not None
        and filtros.desde > filtros.hasta
    ):
        raise error_solicitud("La fecha inicial no puede ser posterior a la final.")

    total = sesion.scalar(_aplicar_filtros(select(func.count(Ingreso.id)), filtros)) or 0
    # La suma se calcula sobre todo el filtro, no sobre la página: es la respuesta a
    # «cuánto entró en este periodo» y no puede cambiar al pasar de página.
    total_centavos = (
        sesion.scalar(
            _aplicar_filtros(
                select(suma_centavos(Ingreso.monto_centavos)), filtros
            )
        )
        or 0
    )

    columna = _COLUMNAS_ORDEN[filtros.orden]
    consulta = (
        _aplicar_filtros(select(Ingreso), filtros)
        # Como en gastos: el orden se aplica antes de paginar y desempata por fecha.
        .order_by(
            columna.desc() if filtros.direccion == "desc" else columna.asc(),
            Ingreso.fecha.desc(),
            Ingreso.id.desc(),
        )
        .offset((filtros.pagina - 1) * filtros.por_pagina)
        .limit(filtros.por_pagina)
    )

    return PaginaIngresos(
        total=int(total),
        pagina=filtros.pagina,
        por_pagina=filtros.por_pagina,
        elementos=[IngresoLeer.model_validate(i) for i in sesion.scalars(consulta).all()],
        total_centavos=int(total_centavos),
    )


def crear(sesion: Session, datos: IngresoCrear) -> IngresoLeer:
    """Registra un ingreso."""
    ingreso = Ingreso(
        fecha=datos.fecha,
        tipo=datos.tipo,
        monto_centavos=datos.monto_centavos,
        descripcion=datos.descripcion,
        cuenta_id=cuenta_activa_propia(sesion, datos.cuenta_id),
    )
    sesion.add(ingreso)
    sesion.commit()
    sesion.refresh(ingreso)
    return IngresoLeer.model_validate(ingreso)


def actualizar(sesion: Session, ingreso_id: int, datos: IngresoActualizar) -> IngresoLeer:
    """Edita un ingreso existente.

    La cuenta omitida se conserva y una nula se quita. Un rendimiento nunca lleva
    cuenta: ya entra a ella por su movimiento.
    """
    ingreso = obtener_o_error(sesion, Ingreso, ingreso_id, "el ingreso")
    if datos.tipo == TIPO_RENDIMIENTO:
        ingreso.cuenta_id = None
    elif "cuenta_id" in datos.model_fields_set:
        ingreso.cuenta_id = cuenta_activa_propia(sesion, datos.cuenta_id)
    ingreso.fecha = datos.fecha
    ingreso.tipo = datos.tipo
    ingreso.monto_centavos = datos.monto_centavos
    ingreso.descripcion = datos.descripcion
    sesion.commit()
    sesion.refresh(ingreso)
    return IngresoLeer.model_validate(ingreso)


def eliminar(sesion: Session, ingreso_id: int) -> None:
    """Elimina un ingreso. La confirmación es responsabilidad de la interfaz."""
    ingreso = obtener_o_error(sesion, Ingreso, ingreso_id, "el ingreso")
    sesion.delete(ingreso)
    sesion.commit()
