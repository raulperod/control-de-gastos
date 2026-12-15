"""Las pantallas pesadas hacen un número fijo de consultas, sin importar los datos."""

from __future__ import annotations

from datetime import date

import pytest
from sqlalchemy import text

from app.modelos import Gasto, Ingreso
from app.servicios.servicio_recurrentes import (
    movimientos_parecidos,
    parecidos_de_ingresos_y_gastos,
)

from pruebas.conftest import USUARIOS_DE_PRUEBA

from pruebas.consultas_util import contar_consultas
from pruebas.escenario_referencia import HOY_REFERENCIA, sembrar

TOPE_DE_CONSULTAS = 4
_HOY = HOY_REFERENCIA.isoformat()
RUTAS_DE_TARJETAS = [
    f"/api/tarjetas/resumen?hoy={_HOY}",
    f"/api/tarjetas/{{tarjeta_1_id}}/resumen?hoy={_HOY}",
]


# Dos más que antes: las cuentas activas y la unión que da sus saldos.
TOPE_DEL_PANEL = 13
RUTAS_DEL_PANEL = [
    f"/api/dashboard?hoy={_HOY}",
    f"/api/dashboard?hoy={_HOY}&anio=2026&mes=6",
]


@pytest.mark.parametrize("ruta", RUTAS_DEL_PANEL)
def test_tope_de_consultas_del_panel(cliente, ruta):
    sembrar(cliente, 24)
    consultas = contar_consultas(cliente, ruta)
    assert consultas <= TOPE_DEL_PANEL, f"{ruta}: {consultas} consultas"


@pytest.mark.parametrize("ruta", RUTAS_DE_TARJETAS)
def test_tope_de_consultas(cliente, ruta):
    ids = sembrar(cliente, 24)
    consultas = contar_consultas(cliente, ruta.format(**ids))
    assert consultas <= TOPE_DE_CONSULTAS, f"{ruta}: {consultas} consultas"


def _vaciar_cuenta(motor_postgres) -> None:
    """Deja la cuenta de A como recién creada, con los ids reiniciados."""
    with motor_postgres.begin() as conexion:
        tablas = conexion.scalars(
            text(
                "select format('%I.%I', schemaname, tablename) from pg_tables "
                "where schemaname = 'finanzas' and tablename <> 'alembic_version'"
            )
        ).all()
        conexion.execute(text(f"truncate {', '.join(tablas)} restart identity cascade"))
        for usuario in USUARIOS_DE_PRUEBA:
            conexion.execute(text("select finanzas.preparar_cuenta(:u)"), {"u": usuario})


@pytest.mark.parametrize("ruta", RUTAS_DE_TARJETAS)
def test_consultas_constantes(cliente, motor_postgres, ruta):
    ids = sembrar(cliente, 6)
    con_pocos_meses = contar_consultas(cliente, ruta.format(**ids))
    _vaciar_cuenta(motor_postgres)
    ids = sembrar(cliente, 24)
    con_muchos_meses = contar_consultas(cliente, ruta.format(**ids))
    assert con_pocos_meses == con_muchos_meses, ruta


def test_sin_tarjetas_dentro_del_tope(cliente):
    consultas = contar_consultas(cliente, f"/api/tarjetas/resumen?hoy={_HOY}")
    assert consultas <= TOPE_DE_CONSULTAS


def test_tarjeta_inactiva_fuera_del_resumen_y_dentro_del_gasto(cliente):
    sembrar(cliente, 24)
    resumen = cliente.get(f"/api/tarjetas/resumen?hoy={_HOY}").json()
    assert "Tarjeta Ficticia Inactiva" not in {r["tarjeta"]["alias"] for r in resumen}

    # Sus gastos caen en los seis meses más viejos de la ventana de 24.
    descripciones = []
    for anio, mes in [(2024, 12)] + [(2025, m) for m in range(1, 9)]:
        gasto = cliente.get(
            f"/api/dashboard/gasto-del-mes?hoy={_HOY}&anio={anio}&mes={mes}"
        ).json()
        descripciones += [m["descripcion"] for m in gasto["movimientos"]]
    assert any("tarjeta inactiva" in d for d in descripciones)


@pytest.mark.parametrize("ruta", RUTAS_DEL_PANEL)
def test_consultas_constantes_del_panel(cliente, motor_postgres, ruta):
    sembrar(cliente, 6)
    con_pocos_meses = contar_consultas(cliente, ruta)
    _vaciar_cuenta(motor_postgres)
    sembrar(cliente, 24)
    con_muchos_meses = contar_consultas(cliente, ruta)
    assert con_pocos_meses == con_muchos_meses, ruta


# El mes de presupuestos cuesta una más que el histórico: lee la configuración para
# clasificar las alertas, y esa lectura no se puede evitar.
TOPES_DE_PLANEACION = {
    "/api/presupuestos/historico?anio=2026&mes=11": 4,
    "/api/presupuestos?anio=2026&mes=11": 5,
    "/api/presupuestos/gasto-por-etiqueta?anio=2026&mes=10": 3,
    f"/api/simulador?hoy={_HOY}&meses=12": 9,
}


@pytest.mark.parametrize("ruta", TOPES_DE_PLANEACION)
def test_tope_de_consultas_de_planeacion(cliente, ruta):
    sembrar(cliente, 24)
    consultas = contar_consultas(cliente, ruta)
    assert consultas <= TOPES_DE_PLANEACION[ruta], f"{ruta}: {consultas} consultas"


@pytest.mark.parametrize("ruta", TOPES_DE_PLANEACION)
def test_consultas_constantes_de_planeacion(cliente, motor_postgres, ruta):
    sembrar(cliente, 6)
    con_pocos_meses = contar_consultas(cliente, ruta)
    _vaciar_cuenta(motor_postgres)
    sembrar(cliente, 24)
    con_muchos_meses = contar_consultas(cliente, ruta)
    assert con_pocos_meses == con_muchos_meses, ruta


def _sembrar_recurrentes_vencidas(cliente, cantidad: int) -> None:
    """Plantillas con su ocurrencia de noviembre vencida y sin confirmar.

    La primera de ingresos y de gastos tiene además un movimiento capturado a mano
    que se le parece: el simulador no debe proyectarla otra vez.
    """
    for k in range(cantidad):
        monto = 100_000 + k * 1_000
        for ruta, extra in (
            ("/api/ingresos-recurrentes", {"tipo": "nomina", "dia_pago_1": 3, "dia_pago_2": None, "periodicidad": "mensual"}),
            ("/api/gastos-recurrentes", {"dia_cobro": 3, "periodicidad": "mensual", "metodo_pago": "debito"}),
        ):
            respuesta = cliente.post(
                ruta,
                json={
                    "descripcion": f"Recurrente Ficticia {k}",
                    "monto_centavos": monto,
                    "fecha_inicio": "2026-11-03",
                    **extra,
                },
            )
            assert respuesta.status_code == 201, respuesta.text
    duplicado = {"fecha": "2026-11-03", "descripcion": "Recurrente Ficticia 0", "monto_centavos": 100_000}
    assert cliente.post("/api/ingresos", json={**duplicado, "tipo": "nomina"}).status_code == 201
    assert cliente.post(
        "/api/gastos", json={**duplicado, "metodo_pago": "debito", "etiquetas": []}
    ).status_code == 201


def test_recurrentes_vencidas_no_suman_consultas(cliente, motor_postgres):
    ruta = f"/api/simulador?hoy={_HOY}&meses=12"
    _sembrar_recurrentes_vencidas(cliente, 1)
    con_una = contar_consultas(cliente, ruta)
    _vaciar_cuenta(motor_postgres)
    _sembrar_recurrentes_vencidas(cliente, 5)
    con_cinco = contar_consultas(cliente, ruta)
    assert con_una == con_cinco
    assert con_cinco <= TOPES_DE_PLANEACION[f"/api/simulador?hoy={_HOY}&meses=12"]


def test_simulador_descuenta_la_recurrente_ya_capturada(cliente):
    _sembrar_recurrentes_vencidas(cliente, 5)
    noviembre = cliente.get(f"/api/simulador?hoy={_HOY}&meses=1").json()["meses"][0]
    # La plantilla 0 ya está capturada a mano (cuenta como registrada); las otras 4 se proyectan.
    esperado = sum(100_000 + k * 1_000 for k in range(1, 5))
    assert noviembre["ingresos_proyectados_centavos"] == esperado
    assert noviembre["salidas_proyectadas_centavos"] == esperado
    assert noviembre["ingresos_registrados_centavos"] == 100_000
    assert noviembre["salidas_registradas_centavos"] == 100_000


def _sembrar_ingreso_y_gasto_a_credito_vencidos(cliente) -> None:
    """Nómina y gasto fijo a crédito, ambos vencidos el 3 de noviembre y sin confirmar.

    La tarjeta corta el 2 y paga el 15: una compra del 3 de noviembre entra al corte
    del 2 de diciembre y se paga el 15 de diciembre.
    """
    tarjeta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Ficticia Fija",
            "banco": "Banco Ficticio",
            "dia_corte": 2,
            "dia_limite_pago": 15,
            "limite_credito_centavos": 5_000_000,
            "color": "#2563eb",
        },
    )
    assert tarjeta.status_code == 201, tarjeta.text
    respuesta = cliente.post(
        "/api/ingresos-recurrentes",
        json={
            "descripcion": "Nómina Ficticia",
            "monto_centavos": 300_000,
            "fecha_inicio": "2026-11-03",
            "tipo": "nomina",
            "dia_pago_1": 3,
            "dia_pago_2": None,
            "periodicidad": "mensual",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    respuesta = cliente.post(
        "/api/gastos-recurrentes",
        json={
            "descripcion": "Suscripción Ficticia",
            "monto_centavos": 45_000,
            "fecha_inicio": "2026-11-03",
            "dia_cobro": 3,
            "periodicidad": "mensual",
            "metodo_pago": "credito",
            "tarjeta_id": tarjeta.json()["id"],
        },
    )
    assert respuesta.status_code == 201, respuesta.text


def test_simulador_con_ingreso_y_gasto_a_credito_vencidos_dentro_del_tope(cliente):
    _sembrar_ingreso_y_gasto_a_credito_vencidos(cliente)
    ruta = f"/api/simulador?hoy={_HOY}&meses=12"
    consultas = contar_consultas(cliente, ruta)
    assert consultas <= TOPES_DE_PLANEACION[ruta], f"{ruta}: {consultas} consultas"


def test_simulador_situa_el_gasto_a_credito_en_su_fecha_de_pago(cliente):
    _sembrar_ingreso_y_gasto_a_credito_vencidos(cliente)
    meses = cliente.get(f"/api/simulador?hoy={_HOY}&meses=2").json()["meses"]
    noviembre, diciembre = meses[0], meses[1]
    assert noviembre["salidas_proyectadas_centavos"] == 0
    assert diciembre["salidas_proyectadas_centavos"] == 45_000
    assert noviembre["ingresos_proyectados_centavos"] == 300_000


def test_parecidos_de_ingresos_y_gastos_juntos_igual_que_por_separado(cliente, sesion):
    _sembrar_recurrentes_vencidas(cliente, 3)
    ingresos = [
        (date(2026, 11, 3), 100_000, "Otra"),
        (date(2026, 11, 4), 1, "recurrente ficticia 0"),
    ]
    gastos = [(date(2026, 11, 2), 100_000, "x"), (date(2026, 10, 1), 1, "Recurrente Ficticia 0")]

    juntos = parecidos_de_ingresos_y_gastos(sesion, ingresos, gastos)

    assert juntos == (
        movimientos_parecidos(sesion, Ingreso, Ingreso.ingreso_recurrente_id, ingresos),
        movimientos_parecidos(sesion, Gasto, Gasto.gasto_recurrente_id, gastos),
    )
    assert juntos[0][0] is not None and juntos[1][0] is not None
    assert juntos[1][1] is None
