"""Tiempo de cada petición y parte de él que pasa esperando a la base.

Se publica en el encabezado `Server-Timing`. En la nube cada viaje a Supabase cuesta
decenas de milisegundos, y sin este desglose no se distingue la espera a la base del
trabajo de Python ni del trayecto entre el Worker y el contenedor.
"""

from __future__ import annotations

import time
from contextvars import ContextVar
from dataclasses import dataclass

from sqlalchemy import Engine, event


@dataclass
class _Cuenta:
    segundos_bd: float = 0.0
    consultas: int = 0
    # La sentencia más rápida es casi solo el viaje de ida y vuelta a la base: con
    # ella se distingue la distancia a Supabase del trabajo de cada consulta.
    viaje_minimo: float | None = None


# Las rutas síncronas corren en otro hilo con una copia del contexto: la copia apunta
# al mismo objeto, así que lo que sume ese hilo se ve aquí.
_cuenta_actual: ContextVar[_Cuenta | None] = ContextVar("cuenta_de_la_peticion", default=None)


@event.listens_for(Engine, "before_cursor_execute")
def _antes(_conexion, _cursor, _sentencia, _parametros, contexto, _varios) -> None:
    if contexto is not None:
        contexto._inicio_medicion = time.perf_counter()


@event.listens_for(Engine, "after_cursor_execute")
def _despues(_conexion, _cursor, _sentencia, _parametros, contexto, _varios) -> None:
    cuenta = _cuenta_actual.get()
    inicio = getattr(contexto, "_inicio_medicion", None)
    if cuenta is None or inicio is None:
        return
    duracion = time.perf_counter() - inicio
    cuenta.segundos_bd += duracion
    cuenta.consultas += 1
    if cuenta.viaje_minimo is None or duracion < cuenta.viaje_minimo:
        cuenta.viaje_minimo = duracion


def instalar(aplicacion) -> None:
    """Agrega `Server-Timing: app;dur=…, bd;dur=…;desc="N consultas", viaje;dur=…`.

    `viaje` es la sentencia más rápida de la petición; sin consultas vale cero.
    """

    @aplicacion.middleware("http")
    async def _medir(peticion, siguiente):
        cuenta = _Cuenta()
        ficha = _cuenta_actual.set(cuenta)
        inicio = time.perf_counter()
        try:
            respuesta = await siguiente(peticion)
        finally:
            _cuenta_actual.reset(ficha)
        total_ms = (time.perf_counter() - inicio) * 1000
        viaje_ms = (cuenta.viaje_minimo or 0.0) * 1000
        respuesta.headers["Server-Timing"] = (
            f"app;dur={total_ms:.1f}, bd;dur={cuenta.segundos_bd * 1000:.1f};"
            f'desc="{cuenta.consultas} consultas", viaje;dur={viaje_ms:.1f}'
        )
        return respuesta
