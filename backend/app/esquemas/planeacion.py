"""Esquemas de presupuestos por etiqueta y metas de ahorro."""

from __future__ import annotations

from datetime import date

from pydantic import Field

from .comunes import Anio, Mes, ModeloBase, ModeloEntrada, MontoCentavos, TextoCorto

# ----------------------------------------------------------------------- presupuestos


class PresupuestoGuardar(ModeloEntrada):
    etiqueta_id: int
    monto_centavos: MontoCentavos


class PresupuestosGuardarLote(ModeloEntrada):
    """Guarda de una vez todos los presupuestos de un mes."""

    anio: Anio
    mes: Mes
    presupuestos: list[PresupuestoGuardar]


class PresupuestoLeer(ModeloBase):
    etiqueta_id: int
    etiqueta_nombre: str
    etiqueta_color: str
    anio: int
    mes: int
    monto_centavos: int
    gastado_centavos: int
    disponible_centavos: int
    porcentaje: float
    nivel_alerta: str  # normal | alerta | excedido


class ResumenPresupuestos(ModeloBase):
    anio: int
    mes: int
    presupuestos: list[PresupuestoLeer]
    total_presupuestado_centavos: int
    total_gastado_centavos: int
    # Avance y nivel del mes completo, con los mismos umbrales configurados que se
    # aplican a cada etiqueta. Viajan calculados para que la pantalla no reimplemente
    # la regla con umbrales distintos de los que eligió el usuario.
    porcentaje_total: float = 0.0
    nivel_alerta: str = "normal"  # normal | alerta | excedido
    # Permite a la interfaz ofrecer «copiar los del mes anterior» solo cuando
    # existe algo que copiar.
    hay_mes_anterior: bool = False


class CopiarPresupuestos(ModeloEntrada):
    anio: Anio
    mes: Mes


class CumplimientoMes(ModeloBase):
    anio: int
    mes: int
    etiqueta_periodo: str
    presupuestado_centavos: int
    gastado_centavos: int
    cumplido: bool


# ------------------------------------------------------------------------------ metas


class MetaCrear(ModeloEntrada):
    nombre: TextoCorto
    monto_objetivo_centavos: MontoCentavos
    fecha_objetivo: date | None = None


class MetaActualizar(ModeloEntrada):
    nombre: TextoCorto | None = None
    monto_objetivo_centavos: MontoCentavos | None = None
    fecha_objetivo: date | None = None
    estado: str | None = Field(default=None, pattern="^(activa|completada|archivada)$")


class AportacionCrear(ModeloEntrada):
    fecha: date
    monto_centavos: MontoCentavos
    nota: str = Field(default="", max_length=200)


class AportacionLeer(ModeloBase):
    id: int
    fecha: date
    monto_centavos: int
    nota: str


class MetaLeer(ModeloBase):
    id: int
    nombre: str
    monto_objetivo_centavos: int
    fecha_objetivo: date | None
    estado: str
    total_aportado_centavos: int
    restante_centavos: int
    porcentaje: float
    meses_restantes: int | None = None
    ritmo_mensual_sugerido_centavos: int | None = None
    aportaciones: list[AportacionLeer] = Field(default_factory=list)
