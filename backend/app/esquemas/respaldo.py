"""Esquemas del respaldo que la persona hace desde la aplicación."""

from __future__ import annotations

from datetime import date

from .comunes import ModeloBase, ModeloEntrada


class EstadoRespaldo(ModeloBase):
    ultimo_respaldo: date | None
    # Días desde el último respaldo; nulo si nunca hubo uno.
    dias_desde_el_ultimo: int | None
    aviso_activo: bool
    pospuesto_hasta: date | None
    # Si el Panel muestra el aviso hoy. Lo decide el servidor, con la fecha de México.
    toca_recordar: bool


class AvisoRespaldoActualizar(ModeloEntrada):
    activo: bool


class ResultadoRestauracion(ModeloBase):
    # Filas restauradas por tabla.
    tablas: dict[str, int]
    generado_el: date
