"""Modelos de base de datos del sistema.

Todas las tablas y columnas están nombradas en español. Los montos se guardan como
enteros de centavos y las fechas como texto ISO (``AAAA-MM-DD``) sin zona horaria.
"""

from .ahorro import (
    TIPO_AHORRO,
    TIPO_ENTRADA,
    TIPO_RENDIMIENTO,
    TIPO_SALIDA,
    Cuenta,
    MovimientoCuenta,
)
from .base import Base
from .bitacora import BitacoraMcp
from .catalogos import (
    CONFIGURACION_POR_OMISION,
    METODO_CREDITO,
    METODO_DEBITO,
    METODO_EFECTIVO,
    METODOS_PAGO,
    Configuracion,
    Etiqueta,
    Tarjeta,
)
from .credito import (
    ESTADO_ACTIVA,
    ESTADO_LIQUIDADA,
    ESTADOS_COMPRA,
    CompraMSI,
    MensualidadMSI,
    PagoTarjeta,
    compra_msi_etiqueta,
)
from .movimientos import (
    TIPO_BONO,
    TIPO_NOMINA,
    TIPO_TRABAJO_EXTRA,
    TIPOS_INGRESO,
    Gasto,
    GastoRecurrente,
    Ingreso,
    IngresoRecurrente,
    gasto_etiqueta,
)
from .prestamo import (
    CREDITO_ACTIVO,
    CREDITO_LIQUIDADO,
    ESTADOS_CREDITO,
    AbonoCredito,
    Credito,
    PagoCredito,
)
from .planeacion import (
    ESTADOS_META,
    META_ACTIVA,
    META_ARCHIVADA,
    META_COMPLETADA,
    AportacionMeta,
    MetaAhorro,
    Presupuesto,
)

__all__ = [
    "Base",
    "BitacoraMcp",
    "Configuracion",
    "CONFIGURACION_POR_OMISION",
    "Etiqueta",
    "Tarjeta",
    "METODO_EFECTIVO",
    "METODO_DEBITO",
    "METODO_CREDITO",
    "METODOS_PAGO",
    "Gasto",
    "gasto_etiqueta",
    "Ingreso",
    "IngresoRecurrente",
    "GastoRecurrente",
    "TIPO_NOMINA",
    "TIPO_BONO",
    "TIPO_TRABAJO_EXTRA",
    "TIPOS_INGRESO",
    "CompraMSI",
    "MensualidadMSI",
    "PagoTarjeta",
    "compra_msi_etiqueta",
    "ESTADO_ACTIVA",
    "ESTADO_LIQUIDADA",
    "ESTADOS_COMPRA",
    "Credito",
    "PagoCredito",
    "AbonoCredito",
    "CREDITO_ACTIVO",
    "CREDITO_LIQUIDADO",
    "ESTADOS_CREDITO",
    "Presupuesto",
    "MetaAhorro",
    "AportacionMeta",
    "META_ACTIVA",
    "META_COMPLETADA",
    "META_ARCHIVADA",
    "ESTADOS_META",
    "Cuenta",
    "MovimientoCuenta",
    "TIPO_AHORRO",
    "TIPO_ENTRADA",
    "TIPO_SALIDA",
    "TIPO_RENDIMIENTO",
]
