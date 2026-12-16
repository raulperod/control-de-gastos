"""Qué puede hacer una app conectada por el MCP: permiso por método y lista cerrada de rutas.

La lista sale de la sección 7 de la especificación del MCP. Lo que no está aquí
(respaldo, exportación, conexiones, estado) no se ofrece a las apps conectadas.
"""

from __future__ import annotations

from fastapi import Request

from .identidad_mcp import IdentidadMcp

PERMISO_LEER = "gastos:leer"
PERMISO_ESCRIBIR = "gastos:escribir"
PERMISO_BORRAR = "gastos:borrar"

_PERMISO_POR_METODO = {
    "GET": PERMISO_LEER,
    "POST": PERMISO_ESCRIBIR,
    "PUT": PERMISO_ESCRIBIR,
    "DELETE": PERMISO_BORRAR,
}


def permiso_para(metodo: str) -> str:
    """Permiso que exige un método HTTP; los demás no tienen ninguno y se rechazan."""
    try:
        return _PERMISO_POR_METODO[metodo.upper()]
    except KeyError:
        raise ValueError(f"Método sin permiso asignado: {metodo}") from None


def identidad_mcp(peticion: Request) -> IdentidadMcp | None:
    """Identidad que ``usuario_mcp`` dejó en la petición; ``None`` si no vino por el MCP."""
    return getattr(peticion.state, "identidad_mcp", None)


def _lecturas(*rutas: str) -> dict[tuple[str, str], str]:
    return {("GET", ruta): "consulta" for ruta in rutas}


def _de(tipo: str, metodo: str, *rutas: str) -> dict[tuple[str, str], str]:
    return {(metodo, ruta): tipo for ruta in rutas}


RUTAS_MCP: dict[tuple[str, str], str] = {
    **_lecturas(
        "/api/dashboard",
        "/api/dashboard/gasto-del-mes",
        "/api/dashboard/ingresos-del-mes",
        "/api/presupuestos/gasto-por-etiqueta",
        "/api/gastos",
        "/api/gastos/{gasto_id}",
        "/api/ingresos",
        "/api/tarjetas",
        "/api/tarjetas/resumen",
        "/api/tarjetas/{tarjeta_id}/resumen",
        "/api/tarjetas/{tarjeta_id}/periodos/{fecha_corte}",
        "/api/tarjetas/{tarjeta_id}/pagos",
        "/api/msi",
        "/api/msi/{compra_id}",
        "/api/msi/proyeccion",
        "/api/msi/simular",
        "/api/creditos",
        "/api/creditos/{credito_id}",
        "/api/creditos/proyeccion",
        "/api/creditos/simular",
        "/api/creditos/{credito_id}/simular-abono",
        "/api/cuentas",
        "/api/cuentas/{cuenta_id}/movimientos",
        "/api/cuentas/{cuenta_id}/eliminacion",
        "/api/ahorro",
        "/api/ahorro/{caja_id}/generado",
        "/api/presupuestos",
        "/api/presupuestos/historico",
        "/api/metas",
        "/api/metas/{meta_id}",
        "/api/gastos-recurrentes",
        "/api/ingresos-recurrentes",
        "/api/recurrentes/pendientes",
        "/api/recurrentes/comprometido",
        "/api/etiquetas",
        "/api/configuracion",
        "/api/simulador",
    ),
    # Gastos e ingresos
    **_de("gasto", "POST", "/api/gastos"),
    **_de("gasto", "PUT", "/api/gastos/{gasto_id}"),
    **_de("gasto", "DELETE", "/api/gastos/{gasto_id}"),
    **_de("ingreso", "POST", "/api/ingresos"),
    **_de("ingreso", "PUT", "/api/ingresos/{ingreso_id}"),
    **_de("ingreso", "DELETE", "/api/ingresos/{ingreso_id}"),
    # Compras a meses
    **_de("compra_msi", "POST", "/api/msi", "/api/msi/mensualidades/{mensualidad_id}/pagar",
          "/api/msi/mensualidades/{mensualidad_id}/despagar", "/api/msi/{compra_id}/liquidar"),
    **_de("compra_msi", "PUT", "/api/msi/{compra_id}"),
    **_de("compra_msi", "DELETE", "/api/msi/{compra_id}"),
    # Créditos
    **_de("credito", "POST", "/api/creditos", "/api/creditos/pagos/{pago_id}/pagar",
          "/api/creditos/pagos/{pago_id}/despagar", "/api/creditos/{credito_id}/pagos-atrasados",
          "/api/creditos/{credito_id}/abonos", "/api/creditos/{credito_id}/liquidar"),
    **_de("credito", "PUT", "/api/creditos/{credito_id}"),
    **_de("credito", "DELETE", "/api/creditos/{credito_id}",
          "/api/creditos/{credito_id}/abonos/ultimo"),
    # Tarjetas
    **_de("tarjeta", "POST", "/api/tarjetas"),
    **_de("tarjeta", "PUT", "/api/tarjetas/{tarjeta_id}"),
    **_de("pago_tarjeta", "POST", "/api/tarjetas/{tarjeta_id}/pagos"),
    **_de("pago_tarjeta", "DELETE", "/api/tarjetas/pagos/{pago_id}"),
    # Cuentas y ahorro
    **_de("cuenta", "POST", "/api/cuentas"),
    **_de("cuenta", "PUT", "/api/cuentas/{cuenta_id}", "/api/ahorro/{caja_id}"),
    **_de("cuenta", "DELETE", "/api/cuentas/{cuenta_id}"),
    **_de("movimiento_cuenta", "POST", "/api/cuentas/{cuenta_id}/ajustes"),
    **_de("movimiento_cuenta", "DELETE", "/api/cuentas/movimientos/{movimiento_id}"),
    **_de("transferencia", "POST", "/api/cuentas/transferencias"),
    **_de("transferencia", "DELETE", "/api/cuentas/transferencias/{transferencia}"),
    **_de("movimiento_ahorro", "POST", "/api/ahorro/{caja_id}/rendimientos"),
    **_de("movimiento_ahorro", "DELETE", "/api/ahorro/movimientos/{movimiento_id}"),
    # Etiquetas, presupuestos y metas
    **_de("etiqueta", "POST", "/api/etiquetas"),
    **_de("etiqueta", "PUT", "/api/etiquetas/{etiqueta_id}"),
    **_de("presupuesto", "PUT", "/api/presupuestos"),
    **_de("presupuesto", "POST", "/api/presupuestos/copiar-mes-anterior"),
    **_de("meta", "POST", "/api/metas"),
    **_de("meta", "PUT", "/api/metas/{meta_id}"),
    **_de("meta", "DELETE", "/api/metas/{meta_id}"),
    **_de("aportacion", "POST", "/api/metas/{meta_id}/aportaciones"),
    **_de("aportacion", "DELETE", "/api/metas/aportaciones/{aportacion_id}"),
    # Recurrentes
    **_de("recurrente", "POST", "/api/gastos-recurrentes", "/api/ingresos-recurrentes",
          "/api/gastos-recurrentes/{plantilla_id}/confirmar",
          "/api/ingresos-recurrentes/{plantilla_id}/confirmar",
          "/api/gastos-recurrentes/{plantilla_id}/omitir",
          "/api/ingresos-recurrentes/{plantilla_id}/omitir"),
    **_de("recurrente", "PUT", "/api/gastos-recurrentes/{plantilla_id}",
          "/api/ingresos-recurrentes/{plantilla_id}"),
    **_de("recurrente", "DELETE", "/api/gastos-recurrentes/{plantilla_id}",
          "/api/ingresos-recurrentes/{plantilla_id}"),
    # Preferencias
    **_de("configuracion", "PUT", "/api/configuracion"),
}
