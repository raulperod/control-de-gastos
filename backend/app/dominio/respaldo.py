"""Cuándo recordarle a la persona que respalde sus datos.

Lógica pura: recibe las fechas ya leídas y ``hoy``; no consulta el reloj ni la base.
"""

from __future__ import annotations

from datetime import date, timedelta

DIAS_ENTRE_AVISOS = 7


def dias_desde_el_respaldo(ultimo_respaldo: date | None, hoy: date) -> int | None:
    """Días completos desde el último respaldo; ``None`` si nunca hubo uno.

    Un respaldo con fecha futura (otro reloj) cuenta como de hoy, nunca negativo.
    """
    if ultimo_respaldo is None:
        return None
    return max(0, (hoy - ultimo_respaldo).days)


def toca_recordar(
    *,
    activo: bool,
    ultimo_respaldo: date | None,
    pospuesto_hasta: date | None,
    hoy: date,
) -> bool:
    """Si el Panel debe mostrar el aviso de respaldo.

    Sin respaldo previo se avisa de inmediato: es justo cuando más falta hace. Un
    respaldo con fecha posterior a ``hoy`` (restaurado de otro equipo con el reloj
    adelantado) no adelanta el aviso: cuenta como reciente.
    """
    if not activo:
        return False
    if pospuesto_hasta is not None and hoy < pospuesto_hasta:
        return False
    dias = dias_desde_el_respaldo(ultimo_respaldo, hoy)
    return dias is None or dias >= DIAS_ENTRE_AVISOS


def posponer_hasta(hoy: date) -> date:
    """Fecha en que vuelve el aviso tras «Ahora no»: una semana después."""
    return hoy + timedelta(days=DIAS_ENTRE_AVISOS)
