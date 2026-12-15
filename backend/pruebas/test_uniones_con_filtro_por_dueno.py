"""Cada rama de las lecturas unidas con ``UNION ALL`` lleva el filtro por dueño.

El filtro del ORM (``with_loader_criteria``) es la primera capa de aislamiento. Si
una rama de la unión lo perdiera, solo RLS separaría a un usuario de otro, y con RLS
desactivado (como en ``test_aislamiento``) se verían datos ajenos.
"""

from __future__ import annotations

import pytest

from pruebas.consultas_util import sentencias_de, tablas_sin_filtro_por_dueno
from pruebas.escenario_referencia import HOY_REFERENCIA, sembrar

_HOY = HOY_REFERENCIA.isoformat()

# Cuántas lecturas unidas emite cada ruta: si una deja de unirse, la prueba lo dice
# en vez de pasar sin revisar nada.
UNIONES_POR_RUTA = {
    # La cuarta es la de los saldos de las cuentas.
    f"/api/dashboard?hoy={_HOY}": 4,
    f"/api/tarjetas/resumen?hoy={_HOY}": 1,
    "/api/presupuestos?anio=2026&mes=11": 1,
    "/api/presupuestos/historico?anio=2026&mes=11": 1,
    # La segunda es la de los movimientos de las cuentas de ahorro, que dan su saldo.
    f"/api/simulador?hoy={_HOY}&meses=12": 2,
}


@pytest.mark.parametrize("ruta", UNIONES_POR_RUTA)
def test_cada_rama_de_la_union_lleva_el_filtro_por_dueno(cliente, ruta):
    sembrar(cliente, 6)
    cliente.get(ruta)
    uniones = [s for s in sentencias_de(cliente, ruta) if " UNION ALL " in s]

    assert len(uniones) == UNIONES_POR_RUTA[ruta]
    faltantes = [f"{u[:60]}… {t}" for u in uniones for t in tablas_sin_filtro_por_dueno(u)]
    assert not faltantes, "\n".join(faltantes)


def test_la_revision_detecta_una_rama_sin_filtro():
    sentencia = (
        "SELECT a FROM finanzas.gastos WHERE finanzas.gastos.usuario_id = %(u)s "
        "UNION ALL SELECT b FROM finanzas.pagos_tarjeta JOIN finanzas.tarjetas "
        "ON x AND finanzas.tarjetas.usuario_id = %(u)s"
    )
    assert tablas_sin_filtro_por_dueno(sentencia) == ["rama 2: pagos_tarjeta"]
