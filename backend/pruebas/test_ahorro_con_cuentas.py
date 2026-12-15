"""Ahorro sobre el saldo completo de la cuenta.

Todos los datos son ficticios. Una cuenta de ahorro ya no solo recibe aportaciones:
también le llegan transferencias, ingresos y pagos. El rendimiento se calcula sobre
el saldo que da **todo** eso, no solo sobre sus movimientos propios; si no, la
pantalla de ahorro y la de cuentas dirían saldos distintos de la misma cuenta.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import func, select, update

from app.dominio.ahorro import rendimiento_diario
from app.modelos import Cuenta, Gasto, Ingreso, MovimientoCuenta, PagoTarjeta, Tarjeta
from pruebas.consultas_util import contar_consultas


def _caja(cliente, nombre: str = "Caja Ficticia", **extra) -> dict:
    datos = {
        "nombre": nombre,
        "banco": "Banco Ficticio",
        "tasa_anual_bps": 900,
        "dia_rendimiento": 1,
        **extra,
    }
    respuesta = cliente.post("/api/ahorro", json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _cuenta(cliente, nombre: str, tipo: str = "debito", **extra) -> dict:
    datos = {
        "nombre": nombre,
        "banco": "Banco Ficticio",
        "tipo": tipo,
        "saldo_inicial_centavos": 0,
        **extra,
    }
    respuesta = cliente.post("/api/cuentas", json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _mover(cliente, caja_id: int, tipo: str, fecha: str, monto: int):
    """Una entrada o una salida de la caja desde o hacia «Fuera de mis cuentas»."""
    entra = tipo == "entrada"
    return cliente.post(
        "/api/cuentas/transferencias",
        json={
            "origen_id": None if entra else caja_id,
            "destino_id": caja_id if entra else None,
            "fecha": fecha,
            "monto_centavos": monto,
        },
    )


def _transferir(cliente, origen_id, destino_id, monto: int, fecha: str):
    respuesta = cliente.post(
        "/api/cuentas/transferencias",
        params={"hoy": "2026-11-14"},
        json={
            "origen_id": origen_id,
            "destino_id": destino_id,
            "fecha": fecha,
            "monto_centavos": monto,
        },
    )
    assert respuesta.status_code == 204, respuesta.text


def _sembrar_otros_origenes(sesion, cuenta_id: int) -> None:
    """Un pago de tarjeta, una nómina y un gasto de débito en la cuenta de ahorro."""
    tarjeta = Tarjeta(
        alias="Tarjeta Ejemplo",
        banco="Banco Ficticio",
        dia_corte=31,
        dia_limite_pago=20,
        limite_credito_centavos=5_000_000,
    )
    sesion.add(tarjeta)
    sesion.flush()
    sesion.add(
        PagoTarjeta(
            tarjeta_id=tarjeta.id,
            fecha=date(2026, 1, 25),
            monto_centavos=200_000,
            cuenta_id=cuenta_id,
        )
    )
    sesion.add(
        Ingreso(
            fecha=date(2026, 1, 26),
            tipo="nomina",
            monto_centavos=100_000,
            descripcion="Nómina de Empresa Ficticia",
            cuenta_id=cuenta_id,
        )
    )
    sesion.add(
        Gasto(
            fecha=date(2026, 1, 27),
            descripcion="Supermercado Ejemplo",
            monto_centavos=50_000,
            metodo_pago="debito",
            cuenta_id=cuenta_id,
        )
    )
    sesion.commit()


def _resumen(cliente, hoy: str) -> dict:
    respuesta = cliente.get("/api/ahorro", params={"hoy": hoy})
    assert respuesta.status_code == 200, respuesta.text
    return respuesta.json()


def test_rendimiento_considera_pagos_y_transferencias_de_la_cuenta(cliente, sesion):
    """Review Focus 1: la base del rendimiento es el saldo de todos los orígenes."""
    caja = _caja(cliente)
    nomina = _cuenta(cliente, "Nómina Ficticia")
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    _transferir(cliente, nomina["id"], caja["id"], 500_000, "2026-01-20")
    _sembrar_otros_origenes(sesion, caja["id"])

    esperado = 1_000_000 + 500_000 - 200_000 + 100_000 - 50_000
    resumen = _resumen(cliente, "2026-02-10")
    lectura = resumen["cajas"][0]
    assert lectura["saldo_centavos"] == esperado
    saldo_en_cuentas = {c["id"]: c for c in cliente.get(
        "/api/cuentas", params={"hoy": "2026-02-10"}
    ).json()}[caja["id"]]["saldo_centavos"]
    assert saldo_en_cuentas == esperado

    # Lo que entró menos lo que salió más lo que rindió cuadra con el saldo.
    assert lectura["total_aportado_centavos"] == 1_600_000
    assert lectura["total_retirado_centavos"] == 250_000
    assert (
        lectura["total_aportado_centavos"]
        - lectura["total_retirado_centavos"]
        + lectura["total_rendimiento_centavos"]
        == esperado
    )

    [pendiente] = resumen["pendientes"]
    assert pendiente["fecha"] == "2026-02-01"
    assert pendiente["saldo_base_centavos"] == esperado

    # Los movimientos que se listan siguen siendo los propios: son los que esta
    # pantalla puede borrar.
    assert len(lectura["movimientos"]) == 2


def test_rendimiento_diario_sigue_el_saldo_completo_dia_a_dia(cliente, sesion):
    caja = _caja(cliente, periodicidad_abono="diario")
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    _sembrar_otros_origenes(sesion, caja["id"])

    generado = cliente.get(
        f"/api/ahorro/{caja['id']}/generado", params={"hasta": "2026-01-31"}
    ).json()

    # Amanece cada día con el cierre del anterior: el 15 todavía en cero, del 16 al
    # 25 con la aportación, el 26 ya sin el pago de tarjeta del 25, y así.
    saldos = (
        [0]
        + [1_000_000] * 10
        + [800_000]
        + [900_000]
        + [850_000] * 4
    )
    tasa_isr = cliente.get("/api/ahorro", params={"hoy": "2026-01-31"}).json()["tasa_isr_bps"]
    calculado = rendimiento_diario(saldos, 900, tasa_isr)
    assert generado["saldo_base_centavos"] == 850_000
    assert generado["bruto_centavos"] == calculado.bruto_centavos
    assert generado["neto_centavos"] == calculado.neto_centavos


def test_saldo_inicial_de_una_cuenta_de_ahorro_rinde_desde_el_dia_siguiente(cliente):
    cuenta = _cuenta(
        cliente,
        "Ahorro Ficticio",
        tipo="ahorro",
        saldo_inicial_centavos=1_000_000,
        fecha_saldo_inicial="2026-01-10",
        tasa_anual_bps=900,
        dia_rendimiento=1,
    )
    resumen = _resumen(cliente, "2026-02-10")
    assert resumen["cajas"][0]["saldo_centavos"] == 1_000_000
    assert resumen["cajas"][0]["total_aportado_centavos"] == 1_000_000
    assert [(p["caja_ahorro_id"], p["fecha"], p["saldo_base_centavos"]) for p in resumen[
        "pendientes"
    ]] == [(cuenta["id"], "2026-02-01", 1_000_000)]


def test_resumen_de_ahorro_solo_lista_cuentas_de_ahorro(cliente):
    caja = _caja(cliente)
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    debito = _cuenta(
        cliente,
        "Nómina Ficticia",
        saldo_inicial_centavos=5_000_000,
        fecha_saldo_inicial="2026-01-01",
    )
    _cuenta(cliente, "Efectivo", tipo="efectivo", banco="", saldo_inicial_centavos=300_000)

    resumen = _resumen(cliente, "2026-02-10")
    assert [c["id"] for c in resumen["cajas"]] == [caja["id"]]
    assert resumen["saldo_total_centavos"] == 1_000_000
    assert {p["caja_ahorro_id"] for p in resumen["pendientes"]} == {caja["id"]}

    simulacion = cliente.get(
        "/api/simulador", params={"meses": 1, "hoy": "2026-02-10"}
    ).json()
    assert simulacion["saldo_en_ahorro_centavos"] == 1_000_000

    # La API de ahorro no opera sobre cuentas que no son de ahorro.
    generado = cliente.get(f"/api/ahorro/{debito['id']}/generado", params={"hasta": "2026-02-01"})
    assert generado.status_code == 404
    confirmado = cliente.post(
        f"/api/ahorro/{debito['id']}/rendimientos",
        params={"hoy": "2026-02-10"},
        json={"fecha": "2026-02-01", "monto_centavos": 1_000},
    )
    assert confirmado.status_code == 404


def test_un_ajuste_en_la_cuenta_no_rompe_el_resumen_de_ahorro(cliente):
    caja = _caja(cliente)
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    for saldo_banco, fecha in ((1_200_000, "2026-01-20"), (1_150_000, "2026-01-22")):
        respuesta = cliente.post(
            f"/api/cuentas/{caja['id']}/ajustes",
            params={"hoy": "2026-02-10"},
            json={"saldo_banco_centavos": saldo_banco, "fecha": fecha},
        )
        assert respuesta.status_code == 200, respuesta.text

    lectura = _resumen(cliente, "2026-02-10")["cajas"][0]
    assert lectura["saldo_centavos"] == 1_150_000
    # Cada movimiento llega con el tipo que guarda la cuenta, sin traducirlo.
    tipos = [(m["tipo"], m["monto_centavos"]) for m in lectura["movimientos"]]
    assert tipos == [
        ("ajuste_en_contra", 50_000),
        ("ajuste_a_favor", 200_000),
        ("entrada", 1_000_000),
    ]


def test_sacar_dinero_de_la_caja_respeta_lo_que_salio_por_otros_origenes(cliente, sesion):
    caja = _caja(cliente)
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    _sembrar_otros_origenes(sesion, caja["id"])

    # El gasto y el pago de tarjeta también bajaron el saldo: no se puede retirar
    # lo que ya salió por otro lado.
    rechazado = _mover(cliente, caja["id"], "salida", "2026-02-01", 900_000)
    assert rechazado.status_code == 409
    assert "saldo" in rechazado.json()["detail"]

    retiro = _mover(cliente, caja["id"], "salida", "2026-02-01", 850_000)
    assert retiro.status_code == 204, retiro.text
    assert _resumen(cliente, "2026-02-10")["cajas"][0]["saldo_centavos"] == 0

    propios = sesion.scalars(select(MovimientoCuenta).order_by(MovimientoCuenta.fecha)).all()
    assert [(m.tipo, m.transferencia is not None) for m in propios] == [
        ("entrada", True),
        ("salida", True),
    ]
    historial = cliente.get(f"/api/cuentas/{caja['id']}/movimientos").json()
    assert {m["contraparte"] for m in historial if m["origen"] in ("entrada", "salida")} == {
        "Fuera de mis cuentas"
    }


def test_borrar_una_pata_de_transferencia_borra_las_dos(cliente, sesion):
    """Review Focus 4, por la ruta de cuentas y por la vieja de ahorro."""
    caja = _caja(cliente)
    nomina = _cuenta(cliente, "Nómina Ficticia")
    _transferir(cliente, nomina["id"], caja["id"], 500_000, "2026-01-20")
    _transferir(cliente, nomina["id"], caja["id"], 300_000, "2026-01-21")

    def patas() -> int:
        return sesion.scalar(select(func.count()).select_from(MovimientoCuenta))

    assert patas() == 4
    de_la_nomina = cliente.get(f"/api/cuentas/{nomina['id']}/movimientos").json()
    borrado = cliente.delete(f"/api/cuentas/movimientos/{de_la_nomina[0]['id']}")
    assert borrado.status_code == 204, borrado.text
    assert patas() == 2

    de_la_caja = _resumen(cliente, "2026-02-10")["cajas"][0]["movimientos"]
    respuesta = cliente.delete(f"/api/ahorro/movimientos/{de_la_caja[0]['id']}")
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["saldo_centavos"] == 0
    assert patas() == 0

    assert cliente.delete(f"/api/cuentas/movimientos/{de_la_nomina[0]['id']}").status_code == 404


def test_borrar_un_rendimiento_por_la_ruta_de_cuentas_borra_su_ingreso(cliente, sesion):
    caja = _caja(cliente)
    assert _mover(cliente, caja["id"], "entrada", "2026-01-15", 1_000_000).status_code == 204
    for fecha in ("2026-02-01", "2026-03-01"):
        confirmado = cliente.post(
            f"/api/ahorro/{caja['id']}/rendimientos",
            params={"hoy": "2026-03-10"},
            json={"fecha": fecha, "monto_centavos": 7_000},
        )
        assert confirmado.status_code == 201, confirmado.text

    rendimientos = sesion.scalars(
        select(MovimientoCuenta)
        .where(MovimientoCuenta.tipo == "rendimiento")
        .order_by(MovimientoCuenta.fecha)
    ).all()
    viejo, nuevo = (m.id for m in rendimientos)

    # Del más reciente al más antiguo, igual que en la pantalla de ahorro.
    fuera_de_orden = cliente.delete(f"/api/cuentas/movimientos/{viejo}")
    assert fuera_de_orden.status_code == 400

    assert cliente.delete(f"/api/cuentas/movimientos/{nuevo}").status_code == 204
    sesion.expire_all()
    assert sesion.scalar(select(func.count()).select_from(Ingreso)) == 1
    pendientes = _resumen(cliente, "2026-03-10")["pendientes"]
    assert [p["fecha"] for p in pendientes] == ["2026-03-01"]


def test_el_resumen_no_hace_una_consulta_por_caja(cliente):
    ruta = "/api/ahorro?hoy=2026-03-10"
    primera = _caja(cliente, "Caja Ficticia 1", periodicidad_abono="diario")
    assert _mover(cliente, primera["id"], "entrada", "2026-01-15", 100_000).status_code == 204
    con_una = contar_consultas(cliente, ruta)

    for numero in range(2, 5):
        otra = _caja(cliente, f"Caja Ficticia {numero}", periodicidad_abono="diario")
        assert _mover(cliente, otra["id"], "entrada", "2026-01-15", 100_000).status_code == 204

    assert contar_consultas(cliente, ruta) == con_una


def test_saldo_inicial_sin_fecha_rinde_desde_el_alta(cliente, sesion):
    """Sin fecha no se sabe desde cuándo estaba el dinero, pero sí desde el alta."""
    cuenta = _cuenta(
        cliente,
        "Ahorro Ficticio",
        tipo="ahorro",
        saldo_inicial_centavos=1_000_000,
        tasa_anual_bps=900,
        dia_rendimiento=1,
    )
    sesion.execute(
        update(Cuenta)
        .where(Cuenta.id == cuenta["id"])
        .values(creada_en=datetime(2026, 1, 10, 18, tzinfo=timezone.utc))
    )
    sesion.commit()

    resumen = _resumen(cliente, "2026-02-10")
    assert [(p["caja_ahorro_id"], p["fecha"], p["saldo_base_centavos"]) for p in resumen[
        "pendientes"
    ]] == [(cuenta["id"], "2026-02-01", 1_000_000)]
