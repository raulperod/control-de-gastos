"""``salidas_de_dinero`` lee por columnas, en un número fijo de consultas."""

from __future__ import annotations

from datetime import date

from sqlalchemy import event, select

import app.base_datos as base_datos
from app.base_datos import sesion_de
from app.esquemas.catalogos import TarjetaCrear
from app.esquemas.movimientos import GastoCrear
from app.modelos import Etiqueta
from app.servicios import servicio_gastos, servicio_tarjetas
from app.servicios.comunes import repartir_entre_etiquetas
from app.servicios.consultas import (
    ingresos_por_mes,
    por_etiqueta_de,
    repartir_por_etiqueta,
    salidas_de_dinero,
    salidas_e_ingresos_por_mes,
)
from pruebas.conftest import UUID_A
from pruebas.escenario_referencia import sembrar

TOPE_DE_CONSULTAS = 2


def _consultas_de_salidas(desde: date, hasta: date) -> int:
    """Sentencias de una llamada directa al servicio, sin el ``set_config`` de RLS."""
    cuenta = 0

    def _contar(_conexion, _cursor, sentencia, *_resto) -> None:
        nonlocal cuenta
        if "set_config" not in sentencia:
            cuenta += 1

    with sesion_de(UUID_A) as sesion:
        salidas_de_dinero(sesion, desde, hasta)  # calentamiento
    motor = base_datos.motor
    event.listen(motor, "before_cursor_execute", _contar)
    try:
        with sesion_de(UUID_A) as sesion:
            salidas_de_dinero(sesion, desde, hasta)
    finally:
        event.remove(motor, "before_cursor_execute", _contar)
    return cuenta


def test_salidas_no_crecen_con_los_gastos(cliente, motor_postgres):
    from pruebas.test_consultas_por_pantalla import _vaciar_cuenta

    desde, hasta = date(2024, 1, 1), date(2026, 12, 31)
    sembrar(cliente, 6)
    con_pocos_meses = _consultas_de_salidas(desde, hasta)
    _vaciar_cuenta(motor_postgres)
    sembrar(cliente, 24)
    con_muchos_meses = _consultas_de_salidas(desde, hasta)
    assert con_pocos_meses == con_muchos_meses
    assert con_muchos_meses <= TOPE_DE_CONSULTAS, f"{con_muchos_meses} consultas"


def test_reparto_de_un_gasto_con_dos_etiquetas(base_limpia):  # noqa: ARG001
    with sesion_de(UUID_A) as sesion:
        servicio_tarjetas.crear(
            sesion,
            TarjetaCrear(
                alias="Tarjeta Ejemplo",
                banco="Banco Ficticio",
                dia_corte=15,
                dia_limite_pago=5,
                limite_credito_centavos=5_000_000,
            ),
        )
        ids = sesion.scalars(
            select(Etiqueta.id).where(Etiqueta.nombre.in_(["Transporte", "Despensa"]))
        ).all()
        assert len(ids) == 2
        servicio_gastos.crear(
            sesion,
            GastoCrear(
                fecha=date(2026, 8, 14),
                descripcion="Supermercado Ejemplo",
                monto_centavos=1001,
                metodo_pago="efectivo",
                tarjeta_id=None,
                etiquetas=ids,
            ),
        )
        salidas = salidas_de_dinero(sesion, date(2026, 8, 1), date(2026, 8, 31))
        assert [e.nombre for e in salidas[0].etiquetas] == ["Despensa", "Transporte"]
        totales = repartir_por_etiqueta((s.etiquetas, s.monto_centavos) for s in salidas)

    partes = repartir_entre_etiquetas(1001, 2)
    por_nombre = {t.nombre: t.total_centavos for t in totales}
    assert por_nombre == {"Despensa": partes[0], "Transporte": partes[1]}
    assert partes == [501, 500]


def test_la_union_con_etiquetas_lleva_el_filtro_por_dueno(cliente):
    sembrar(cliente, 6)
    sentencias: list[str] = []

    def _registrar(_conexion, _cursor, sentencia, *_resto) -> None:
        sentencias.append(sentencia)

    motor = base_datos.motor
    event.listen(motor, "before_cursor_execute", _registrar)
    try:
        with sesion_de(UUID_A) as sesion:
            salidas_de_dinero(sesion, date(2026, 1, 1), date(2026, 12, 31))
    finally:
        event.remove(motor, "before_cursor_execute", _registrar)

    ramas = [r for s in sentencias for r in s.split(" UNION ALL ")]
    con_etiquetas = [r for r in ramas if "JOIN finanzas.etiquetas" in r]
    # Gastos, mensualidades MSI, pagos de crédito y abonos a capital.
    assert len(con_etiquetas) == 4
    assert all("etiquetas.usuario_id = " in r for r in con_etiquetas)


def test_compra_msi_con_dos_etiquetas_no_duplica_mensualidades(cliente):
    tarjeta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Ejemplo",
            "banco": "Banco Ficticio",
            "dia_corte": 15,
            "dia_limite_pago": 5,
            "limite_credito_centavos": 5_000_000,
            "color": "#2563eb",
        },
    ).json()
    etiquetas = {e["nombre"]: e["id"] for e in cliente.get("/api/etiquetas").json()}
    respuesta = cliente.post(
        "/api/msi",
        json={
            "tarjeta_id": tarjeta["id"],
            "descripcion": "Televisión Ejemplo",
            "monto_total_centavos": 600_001,
            "num_meses": 3,
            "fecha_compra": "2026-08-14",
            "etiquetas": [etiquetas["Transporte"], etiquetas["Despensa"]],
        },
    )
    assert respuesta.status_code == 201, respuesta.text

    with sesion_de(UUID_A) as sesion:
        salidas = salidas_de_dinero(sesion, date(2026, 1, 1), date(2026, 12, 31))
        totales = por_etiqueta_de(salidas)

    assert len(salidas) == 3
    assert sorted(s.detalle for s in salidas) == [
        f"Mensualidad {n} de 3 · Tarjeta Ejemplo" for n in (1, 2, 3)
    ]
    assert all([e.nombre for e in s.etiquetas] == ["Despensa", "Transporte"] for s in salidas)
    mensualidades = sorted(s.monto_centavos for s in salidas)
    assert mensualidades == [200_000, 200_000, 200_001]
    assert sum(mensualidades) == 600_001

    esperado = {"Despensa": 0, "Transporte": 0}
    for monto in mensualidades:
        primera, segunda = repartir_entre_etiquetas(monto, 2)
        esperado["Despensa"] += primera
        esperado["Transporte"] += segunda
    assert {t.nombre: t.total_centavos for t in totales} == esperado
    assert sum(esperado.values()) == 600_001


def test_salidas_e_ingresos_juntos_dan_lo_mismo_que_por_separado(cliente):
    sembrar(cliente, 24)
    desde, hasta = date(2025, 12, 1), date(2026, 11, 30)
    with sesion_de(UUID_A) as sesion:
        salidas, ingresos = salidas_e_ingresos_por_mes(sesion, desde, hasta)
        assert ingresos
        assert ingresos == ingresos_por_mes(sesion, desde, hasta)
        assert salidas == salidas_de_dinero(sesion, desde, hasta)
