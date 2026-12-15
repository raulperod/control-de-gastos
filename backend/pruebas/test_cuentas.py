"""Pruebas del servicio y las rutas de cuentas.

Todos los datos son ficticios. Lo que más se defiende aquí es que el saldo de cada
cuenta salga de **todos** sus orígenes con el signo correcto, que nada se cuente dos
veces y que transferencias y ajustes nunca se vuelvan gasto ni ingreso.

Hasta que los servicios de gastos, ingresos y pagos acepten la cuenta (Task 6), los
movimientos vinculados se siembran directo con el ORM.
"""

from __future__ import annotations

from datetime import date

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.base_datos import sesion_de
from app.modelos import (
    AbonoCredito,
    Credito,
    Gasto,
    Ingreso,
    MovimientoCuenta,
    PagoCredito,
    PagoTarjeta,
    Tarjeta,
)
from app.servicios import consultas, servicio_cuentas
from pruebas.conftest import UUID_B
from pruebas.consultas_util import contar_consultas, sentencias_de, tablas_sin_filtro_por_dueno

HOY = "2026-11-14"


def _crear_cuenta(cliente, nombre: str, tipo: str = "debito", **extra) -> dict:
    datos = {
        "nombre": nombre,
        "banco": "Banco Ficticio",
        "tipo": tipo,
        "saldo_inicial_centavos": 0,
        "fecha_saldo_inicial": "2026-11-01",
        **extra,
    }
    respuesta = cliente.post("/api/cuentas", json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _cuentas(cliente, hoy: str = HOY, incluir_inactivas: bool = True) -> dict[int, dict]:
    respuesta = cliente.get(
        "/api/cuentas", params={"hoy": hoy, "incluir_inactivas": incluir_inactivas}
    )
    assert respuesta.status_code == 200, respuesta.text
    return {c["id"]: c for c in respuesta.json()}


def _saldo(cliente, cuenta_id: int, hoy: str = HOY) -> int:
    return _cuentas(cliente, hoy)[cuenta_id]["saldo_centavos"]


def _transferir(cliente, origen_id, destino_id, monto: int, fecha: str = "2026-11-10"):
    return cliente.post(
        "/api/cuentas/transferencias",
        params={"hoy": HOY},
        json={
            "origen_id": origen_id,
            "destino_id": destino_id,
            "fecha": fecha,
            "monto_centavos": monto,
            "nota": "Movimiento de ejemplo",
        },
    )


def _tarjeta(sesion) -> Tarjeta:
    tarjeta = Tarjeta(
        alias="Tarjeta Ejemplo",
        banco="Banco Ficticio",
        dia_corte=31,
        dia_limite_pago=20,
        limite_credito_centavos=5_000_000,
    )
    sesion.add(tarjeta)
    sesion.flush()
    return tarjeta


def _credito(sesion, forma_pago: str = "debito", descripcion: str = "Crédito Ejemplo") -> Credito:
    credito = Credito(
        descripcion=descripcion,
        tipo="personal",
        institucion="Banco Ficticio",
        monto_original_centavos=1_200_000,
        num_pagos=12,
        pago_centavos=100_000,
        periodicidad="mensual",
        fecha_primer_pago=date(2026, 11, 8),
        dia_pago_1=8,
        forma_pago=forma_pago,
    )
    sesion.add(credito)
    sesion.flush()
    return credito


def _pago_credito(sesion, credito: Credito, cuenta_id: int, monto: int, *, pagado=True) -> None:
    sesion.add(
        PagoCredito(
            credito_id=credito.id,
            numero=1,
            monto_centavos=monto,
            fecha_programada=date(2026, 11, 8),
            pagado=pagado,
            fecha_pago=date(2026, 11, 8) if pagado else None,
            cuenta_id=cuenta_id,
        )
    )


def _abono(sesion, credito: Credito, cuenta_id: int, monto: int) -> None:
    sesion.add(
        AbonoCredito(
            credito_id=credito.id,
            fecha=date(2026, 11, 9),
            monto_centavos=monto,
            modo="reducir_plazo",
            num_pagos_antes=12,
            pago_centavos_antes=100_000,
            capital_antes_centavos=1_200_000,
            cuenta_id=cuenta_id,
        )
    )


def _gasto(sesion, cuenta_id: int | None, monto: int, fecha: date, metodo="debito", **extra):
    sesion.add(
        Gasto(
            fecha=fecha,
            descripcion="Supermercado Ejemplo",
            monto_centavos=monto,
            metodo_pago=metodo,
            cuenta_id=cuenta_id,
            **extra,
        )
    )


def test_cada_origen_mueve_el_saldo_con_su_signo(cliente, sesion):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=100_000)
    cid = cuenta["id"]

    sesion.add(
        Ingreso(
            fecha=date(2026, 11, 5),
            tipo="nomina",
            monto_centavos=50_000,
            descripcion="Nómina Ejemplo",
            cuenta_id=cid,
        )
    )
    _gasto(sesion, cid, 10_000, date(2026, 11, 6))
    tarjeta = _tarjeta(sesion)
    sesion.add(
        PagoTarjeta(
            tarjeta_id=tarjeta.id, cuenta_id=cid, fecha=date(2026, 11, 7), monto_centavos=5_000
        )
    )
    credito = _credito(sesion)
    _pago_credito(sesion, credito, cid, 3_000)
    _abono(sesion, credito, cid, 2_000)
    # El mismo día del saldo inicial ya está dentro de esa cifra; el futuro, aún no.
    _gasto(sesion, cid, 7_000, date(2026, 11, 1))
    _gasto(sesion, cid, 9_000, date(2026, 11, 20))
    sesion.commit()
    assert _transferir(cliente, None, cid, 1_000, fecha="2026-11-10").status_code == 204

    assert _saldo(cliente, cid) == 100_000 + 50_000 - 10_000 - 5_000 - 3_000 - 2_000 + 1_000
    # El 20 llega el gasto futuro.
    assert _saldo(cliente, cid, "2026-11-20") == 131_000 - 9_000

    historial = cliente.get(f"/api/cuentas/{cid}/movimientos", params={"hasta": HOY}).json()
    assert [(m["origen"], m["sentido"], m["monto_centavos"]) for m in historial] == [
        ("gasto", "salida", 7_000),
        ("ingreso", "entrada", 50_000),
        ("gasto", "salida", 10_000),
        ("pago_tarjeta", "salida", 5_000),
        ("pago_credito", "salida", 3_000),
        ("abono_credito", "salida", 2_000),
        ("entrada", "entrada", 1_000),
    ]
    assert historial[3]["descripcion"] == "Pago a tarjeta Tarjeta Ejemplo"
    assert historial[6]["contraparte"] == "Fuera de mis cuentas"
    assert historial[6]["transferencia"]

    completo = cliente.get(f"/api/cuentas/{cid}/movimientos").json()
    assert len(completo) == 8


def test_gasto_con_credito_y_pago_con_descuento_de_nomina_no_mueven_saldo(cliente, sesion):
    cid = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=100_000)["id"]
    tarjeta = _tarjeta(sesion)
    _gasto(sesion, None, 40_000, date(2026, 11, 5), metodo="credito", tarjeta_id=tarjeta.id)
    nomina = _credito(sesion, forma_pago="descuento_nomina")
    _pago_credito(sesion, nomina, cid, 30_000)
    # El abono a capital sí sale del bolsillo, aun con descuento de nómina.
    _abono(sesion, nomina, cid, 4_000)
    # Un pago sin marcar como hecho todavía no sale de la cuenta.
    otro = _credito(sesion, descripcion="Crédito Ficticio")
    _pago_credito(sesion, otro, cid, 20_000, pagado=False)
    sesion.commit()

    assert _saldo(cliente, cid) == 100_000 - 4_000
    historial = cliente.get(f"/api/cuentas/{cid}/movimientos").json()
    assert [m["origen"] for m in historial] == ["abono_credito"]


def test_ingreso_de_rendimiento_no_cuenta_dos_veces(cliente, sesion):
    cid = _crear_cuenta(cliente, "Ahorro Ficticio", tipo="ahorro", tasa_anual_bps=900)["id"]
    assert _transferir(cliente, None, cid, 1_000_000, fecha="2026-11-02").status_code == 204

    ingreso = Ingreso(
        fecha=date(2026, 11, 10),
        tipo="rendimiento",
        monto_centavos=7_000,
        descripcion="Rendimiento de Ahorro Ficticio",
        cuenta_id=cid,
    )
    sesion.add(ingreso)
    sesion.flush()
    sesion.add(
        MovimientoCuenta(
            cuenta_id=cid,
            fecha=date(2026, 11, 10),
            tipo="rendimiento",
            monto_centavos=7_000,
            ingreso_id=ingreso.id,
        )
    )
    sesion.commit()

    assert _saldo(cliente, cid) == 1_007_000
    origenes = [m["origen"] for m in cliente.get(f"/api/cuentas/{cid}/movimientos").json()]
    assert origenes == ["entrada", "rendimiento"]


def test_transferencia_entre_cuentas_mueve_ambas_y_se_borra_completa(cliente, sesion):
    nomina = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=500_000)["id"]
    efectivo = _crear_cuenta(cliente, "Efectivo", tipo="efectivo", banco="")["id"]

    assert _transferir(cliente, nomina, efectivo, 200_000).status_code == 204
    assert _saldo(cliente, nomina) == 300_000
    assert _saldo(cliente, efectivo) == 200_000

    entrada = cliente.get(f"/api/cuentas/{efectivo}/movimientos").json()[0]
    salida = cliente.get(f"/api/cuentas/{nomina}/movimientos").json()[0]
    assert (entrada["origen"], entrada["contraparte"]) == ("entrada", "Nómina Ficticia")
    assert (salida["origen"], salida["contraparte"]) == ("salida", "Efectivo")
    assert entrada["transferencia"] == salida["transferencia"]

    borrado = cliente.delete(f"/api/cuentas/transferencias/{entrada['transferencia']}")
    assert borrado.status_code == 204
    assert _saldo(cliente, nomina) == 500_000
    assert _saldo(cliente, efectivo) == 0
    assert sesion.scalar(select(func.count()).select_from(MovimientoCuenta)) == 0

    otra_vez = cliente.delete(f"/api/cuentas/transferencias/{entrada['transferencia']}")
    assert otra_vez.status_code == 404


def test_transferencia_a_la_misma_cuenta_se_rechaza(cliente):
    cid = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=500_000)["id"]

    misma = _transferir(cliente, cid, cid, 1_000)
    assert misma.status_code == 422
    assert "misma cuenta" in misma.json()["detail"]

    ninguna = _transferir(cliente, None, None, 1_000)
    assert ninguna.status_code == 422

    cero = _transferir(cliente, cid, None, 0)
    assert cero.status_code == 422


def test_salida_que_deja_ahorro_negativo_se_rechaza(cliente, sesion):
    ahorro = _crear_cuenta(
        cliente, "Ahorro Ficticio", tipo="ahorro", saldo_inicial_centavos=1_000
    )["id"]
    nomina = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=1_000)["id"]

    rechazada = _transferir(cliente, ahorro, nomina, 2_000)
    assert rechazada.status_code == 409
    assert "saldo" in rechazada.json()["detail"]
    assert sesion.scalar(select(func.count()).select_from(MovimientoCuenta)) == 0

    # Exacto al saldo sí se puede; el débito admite sobregiro.
    assert _transferir(cliente, ahorro, nomina, 1_000).status_code == 204
    assert _transferir(cliente, nomina, None, 5_000).status_code == 204
    assert _saldo(cliente, ahorro) == 0
    assert _saldo(cliente, nomina) == -3_000


def test_ajuste_iguala_al_saldo_del_banco_y_sin_diferencia_no_escribe(cliente, sesion):
    cid = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=100_000)["id"]

    ajustada = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 95_000},
    )
    assert ajustada.status_code == 200, ajustada.text
    assert ajustada.json()["saldo_centavos"] == 95_000

    igual = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 95_000},
    )
    assert igual.json()["saldo_centavos"] == 95_000
    assert sesion.scalar(select(func.count()).select_from(MovimientoCuenta)) == 1

    a_favor = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 98_000},
    )
    assert a_favor.json()["saldo_centavos"] == 98_000

    # Con fecha, cuadra contra el saldo de ese día, no contra el de hoy.
    del_dia_12 = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 99_000, "fecha": "2026-11-12"},
    )
    assert del_dia_12.json()["saldo_centavos"] == 97_000
    historial = cliente.get(f"/api/cuentas/{cid}/movimientos").json()
    assert [(m["origen"], m["fecha"], m["monto_centavos"]) for m in historial] == [
        ("ajuste_en_contra", "2026-11-12", 1_000),
        ("ajuste_en_contra", HOY, 5_000),
        ("ajuste_a_favor", HOY, 3_000),
    ]

    futura = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 1, "fecha": "2026-11-15"},
    )
    assert futura.status_code == 422


def test_desactivar_cuenta_con_movimientos_la_conserva_en_historial(cliente, sesion):
    usada = _crear_cuenta(cliente, "Nómina Ficticia", principal=True)["id"]
    de_pago = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    vacia = _crear_cuenta(cliente, "Sin Uso")["id"]
    _gasto(sesion, usada, 10_000, date(2026, 11, 6))
    tarjeta = _tarjeta(sesion)
    tarjeta.cuenta_pago_id = de_pago
    sesion.commit()

    # Antes de confirmar, la pantalla pregunta qué pasará con cada una.
    al_eliminar = {
        cid: cliente.get(f"/api/cuentas/{cid}/eliminacion").json()["accion"]
        for cid in (usada, de_pago, vacia)
    }
    assert al_eliminar == {usada: "desactivar", de_pago: "desactivar", vacia: "borrar"}

    for cid in (usada, de_pago, vacia):
        assert cliente.delete(f"/api/cuentas/{cid}").status_code == 204
    assert cliente.get(f"/api/cuentas/{vacia}/eliminacion").status_code == 404

    activas = _cuentas(cliente, incluir_inactivas=False)
    assert activas == {}
    todas = _cuentas(cliente)
    assert set(todas) == {usada, de_pago}
    assert todas[usada]["activa"] is False
    assert todas[usada]["principal"] is False
    assert todas[usada]["saldo_centavos"] == -10_000
    assert len(cliente.get(f"/api/cuentas/{usada}/movimientos").json()) == 1
    assert cliente.get(f"/api/cuentas/{vacia}/movimientos").status_code == 404

    # Una cuenta desactivada ya no se puede elegir para un movimiento nuevo.
    assert _transferir(cliente, None, usada, 1_000).status_code == 422
    with pytest.raises(HTTPException) as error:
        servicio_cuentas.cuenta_activa_propia(sesion, usada)
    assert error.value.status_code == 422
    assert servicio_cuentas.cuenta_activa_propia(sesion, None) is None


def test_saldos_no_hace_una_consulta_por_cuenta(cliente, sesion):
    ruta = f"/api/cuentas?hoy={HOY}"
    primera = _crear_cuenta(cliente, "Cuenta Ficticia 1")["id"]
    _gasto(sesion, primera, 1_000, date(2026, 11, 5))
    sesion.commit()
    con_una = contar_consultas(cliente, ruta)

    for numero in range(2, 6):
        cid = _crear_cuenta(cliente, f"Cuenta Ficticia {numero}")["id"]
        _gasto(sesion, cid, 1_000, date(2026, 11, 5))
        assert _transferir(cliente, None, cid, 5_000).status_code == 204
    sesion.commit()

    assert contar_consultas(cliente, ruta) == con_una

    for lectura in (ruta, f"/api/cuentas/{primera}/movimientos"):
        uniones = [s for s in sentencias_de(cliente, lectura) if " UNION ALL " in s]
        assert len(uniones) == 1
        assert tablas_sin_filtro_por_dueno(uniones[0]) == []
    # La revisión también mira las tablas con alias, como la otra pata de una
    # transferencia.
    sin_filtro_en_alias = (
        "SELECT a FROM finanzas.movimientos_cuenta LEFT OUTER JOIN finanzas.cuentas AS "
        "cuentas_1 ON x WHERE finanzas.movimientos_cuenta.usuario_id = %(u)s"
    )
    assert tablas_sin_filtro_por_dueno(sin_filtro_en_alias) == ["rama 1: cuentas_1"]

    saldos = servicio_cuentas.saldos(sesion, date(2026, 11, 14))
    assert len(saldos) == 5
    assert saldos[primera] == -1_000


def test_panel_trae_saldos_y_total_de_cuentas_activas(cliente, sesion):
    ruta = f"/api/dashboard?hoy={HOY}"
    sin_cuentas = cliente.get(ruta).json()
    assert sin_cuentas["cuentas"] == []
    assert sin_cuentas["dinero_disponible_centavos"] == 0

    nomina = _crear_cuenta(cliente, "Nómina Ficticia", principal=True)["id"]
    ahorro = _crear_cuenta(cliente, "Ahorro Ficticio", "ahorro", color="#112233")["id"]
    vieja = _crear_cuenta(cliente, "Vieja Ficticia")["id"]
    _gasto(sesion, nomina, 1_000, date(2026, 11, 5))
    _gasto(sesion, vieja, 700, date(2026, 11, 5))
    sesion.commit()
    assert _transferir(cliente, None, nomina, 50_000).status_code == 204
    assert _transferir(cliente, None, ahorro, 20_000).status_code == 204
    assert _transferir(cliente, None, vieja, 300).status_code == 204
    assert cliente.delete(f"/api/cuentas/{vieja}").status_code == 204

    panel = cliente.get(ruta).json()
    assert [c["nombre"] for c in panel["cuentas"]] == ["Nómina Ficticia", "Ahorro Ficticio"]
    por_id = {c["id"]: c for c in panel["cuentas"]}
    assert set(por_id) == {nomina, ahorro}
    assert por_id[nomina]["saldo_centavos"] == 49_000
    assert por_id[ahorro]["saldo_centavos"] == 20_000
    assert por_id[ahorro]["tipo"] == "ahorro"
    assert por_id[ahorro]["color"] == "#112233"
    assert panel["dinero_disponible_centavos"] == 69_000
    # Los saldos son los mismos que da el listado de cuentas.
    en_listado = _cuentas(cliente, incluir_inactivas=False)
    assert {i: c["saldo_centavos"] for i, c in por_id.items()} == {
        i: c["saldo_centavos"] for i, c in en_listado.items()
    }


def test_panel_de_otro_mes_conserva_los_saldos_de_hoy(cliente, sesion):
    cid = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    _gasto(sesion, cid, 1_000, date(2026, 11, 5))
    sesion.commit()

    panel = cliente.get(f"/api/dashboard?hoy={HOY}&anio=2026&mes=6").json()

    assert panel["cuentas"][0]["saldo_centavos"] == -1_000
    assert panel["dinero_disponible_centavos"] == -1_000


def test_panel_no_suma_consultas_por_cuenta(cliente, sesion):
    ruta = f"/api/dashboard?hoy={HOY}"
    _crear_cuenta(cliente, "Cuenta Ficticia 1")
    con_una = contar_consultas(cliente, ruta)

    for numero in range(2, 6):
        cid = _crear_cuenta(cliente, f"Cuenta Ficticia {numero}")["id"]
        _gasto(sesion, cid, 1_000, date(2026, 11, 5))
        assert _transferir(cliente, None, cid, 5_000).status_code == 204
    sesion.commit()

    assert contar_consultas(cliente, ruta) == con_una
    assert len(cliente.get(ruta).json()["cuentas"]) == 5


def test_transferencias_y_ajustes_no_entran_al_gasto_del_mes(cliente, sesion):
    nomina = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=500_000)["id"]
    efectivo = _crear_cuenta(cliente, "Efectivo", tipo="efectivo", banco="")["id"]
    _gasto(sesion, nomina, 10_000, date(2026, 11, 6))
    sesion.commit()

    assert _transferir(cliente, nomina, efectivo, 100_000).status_code == 204
    assert _transferir(cliente, None, nomina, 50_000).status_code == 204
    cliente.post(
        f"/api/cuentas/{nomina}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 300_000},
    )

    salidas = consultas.salidas_de_dinero(sesion, date(2026, 11, 1), date(2026, 11, 30))
    assert consultas.sumar_salidas(salidas) == 10_000
    assert consultas.total_ingresos_del_mes(sesion, 2026, 11) == 0


def test_no_se_ve_la_cuenta_de_otra_persona(cliente, cliente_b):
    cid = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=100_000)["id"]

    assert _cuentas(cliente_b) == {}
    assert cliente_b.get(f"/api/cuentas/{cid}/movimientos").status_code == 404
    assert cliente_b.put(f"/api/cuentas/{cid}", json={"nombre": "Ajena"}).status_code == 404
    assert cliente_b.delete(f"/api/cuentas/{cid}").status_code == 404
    assert cliente_b.get(f"/api/cuentas/{cid}/eliminacion").status_code == 404
    ajuste = cliente_b.post(f"/api/cuentas/{cid}/ajustes", json={"saldo_banco_centavos": 1})
    assert ajuste.status_code == 404
    assert _transferir(cliente_b, cid, None, 1_000).status_code == 422
    assert _transferir(cliente_b, None, cid, 1_000).status_code == 422

    assert _transferir(cliente, cid, None, 1_000).status_code == 204
    transferencia = cliente.get(f"/api/cuentas/{cid}/movimientos").json()[0]["transferencia"]
    assert cliente_b.delete(f"/api/cuentas/transferencias/{transferencia}").status_code == 404
    assert _saldo(cliente, cid) == 99_000

    with sesion_de(UUID_B) as sesion_b:
        with pytest.raises(HTTPException) as error:
            servicio_cuentas.cuenta_activa_propia(sesion_b, cid)
        assert error.value.status_code == 422
        assert servicio_cuentas.saldos(sesion_b, date(2026, 11, 14)) == {}


def test_alta_y_edicion_validan_tipo_saldo_y_principal(cliente):
    negativa = cliente.post(
        "/api/cuentas",
        json={
            "nombre": "Ahorro Ficticio",
            "banco": "Banco Ficticio",
            "tipo": "ahorro",
            "saldo_inicial_centavos": -1,
        },
    )
    assert negativa.status_code == 422
    assert "negativo" in negativa.json()["detail"]

    principal_efectivo = cliente.post(
        "/api/cuentas",
        json={"nombre": "Efectivo", "tipo": "efectivo", "principal": True},
    )
    assert principal_efectivo.status_code == 422

    sobregiro = _crear_cuenta(
        cliente, "Nómina Ficticia", saldo_inicial_centavos=-5_000, principal=True
    )
    assert sobregiro["saldo_centavos"] == -5_000
    assert sobregiro["tasa_anual_bps"] is None

    # Solo hay una principal: marcar otra quita la marca a la anterior.
    otra = _crear_cuenta(cliente, "Débito Ficticio", principal=True)
    cuentas = _cuentas(cliente)
    assert cuentas[sobregiro["id"]]["principal"] is False
    assert cuentas[otra["id"]]["principal"] is True

    repetida = cliente.post(
        "/api/cuentas", json={"nombre": "Débito Ficticio", "banco": "Banco Ficticio"}
    )
    assert repetida.status_code == 400

    editada = cliente.put(
        f"/api/cuentas/{sobregiro['id']}",
        json={"nombre": "Nómina Renombrada", "fecha_saldo_inicial": None, "principal": True},
    )
    assert editada.status_code == 200, editada.text
    assert editada.json()["nombre"] == "Nómina Renombrada"
    assert editada.json()["fecha_saldo_inicial"] is None
    assert _cuentas(cliente)[otra["id"]]["principal"] is False

    ahorro = _crear_cuenta(cliente, "Ahorro Ficticio", tipo="ahorro", tasa_anual_bps=900)
    assert ahorro["tasa_anual_bps"] == 900
    assert ahorro["periodicidad_abono"] == "mensual"
    a_negativo = cliente.put(
        f"/api/cuentas/{ahorro['id']}", json={"saldo_inicial_centavos": -1}
    )
    assert a_negativo.status_code == 422


# ---------------------------------------------------------------------- el día del alta


def test_ajuste_el_dia_del_saldo_inicial_corrige_el_saldo_inicial(cliente, sesion):
    """La cuenta nació ese día: no hay historia que preservar, se corrige la cifra."""
    cid = _crear_cuenta(
        cliente, "Nómina Ficticia", saldo_inicial_centavos=100_000, fecha_saldo_inicial=HOY
    )["id"]

    ajustada = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 95_000},
    )
    assert ajustada.status_code == 200, ajustada.text
    assert ajustada.json()["saldo_centavos"] == 95_000
    assert ajustada.json()["saldo_inicial_centavos"] == 95_000
    assert sesion.scalar(select(func.count()).select_from(MovimientoCuenta)) == 0

    # El débito admite sobregiro también al corregir el saldo inicial.
    sobregiro = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": -2_000, "fecha": HOY},
    )
    assert sobregiro.json()["saldo_inicial_centavos"] == -2_000

    # Una fecha anterior al saldo inicial sigue sin poder ajustarse.
    anterior = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 1, "fecha": "2026-11-13"},
    )
    assert anterior.status_code == 422


def test_ajuste_el_dia_del_saldo_inicial_respeta_que_el_efectivo_no_sea_negativo(cliente):
    cid = _crear_cuenta(
        cliente, "Efectivo", tipo="efectivo", banco="", saldo_inicial_centavos=1_000,
        fecha_saldo_inicial=HOY,
    )["id"]
    negativo = cliente.post(
        f"/api/cuentas/{cid}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": -1},
    )
    assert negativo.status_code == 422
    assert _cuentas(cliente)[cid]["saldo_inicial_centavos"] == 1_000


def test_alta_con_saldo_de_ayer_cuenta_lo_de_hoy_y_cuadra_en_cada_paso(cliente, sesion):
    """Crear la cuenta, gastar con débito, sacar efectivo y ajustar: el total cuadra."""
    nomina = _crear_cuenta(
        cliente, "Nómina Ficticia", saldo_inicial_centavos=500_000,
        fecha_saldo_inicial="2026-11-13",
    )["id"]
    efectivo = _crear_cuenta(
        cliente, "Efectivo", tipo="efectivo", banco="", fecha_saldo_inicial="2026-11-13"
    )["id"]

    def disponible() -> int:
        return sum(c["saldo_centavos"] for c in _cuentas(cliente).values())

    _gasto(sesion, nomina, 10_000, date(2026, 11, 14))
    sesion.commit()
    assert _saldo(cliente, nomina) == 490_000
    assert disponible() == 490_000

    assert _transferir(cliente, nomina, efectivo, 50_000, fecha=HOY).status_code == 204
    assert disponible() == 490_000

    ajustada = cliente.post(
        f"/api/cuentas/{nomina}/ajustes",
        params={"hoy": HOY},
        json={"saldo_banco_centavos": 439_000},
    )
    assert ajustada.status_code == 200, ajustada.text
    assert _saldo(cliente, nomina) == 439_000
    assert disponible() == 489_000


def test_transferencia_no_posterior_al_saldo_inicial_se_rechaza(cliente, sesion):
    """Una pata que no contaría cambiaría el dinero disponible."""
    nomina = _crear_cuenta(cliente, "Nómina Ficticia", saldo_inicial_centavos=500_000)["id"]
    efectivo = _crear_cuenta(
        cliente, "Efectivo", tipo="efectivo", banco="", fecha_saldo_inicial="2026-11-12"
    )["id"]

    hacia_efectivo = _transferir(cliente, nomina, efectivo, 1_000, fecha="2026-11-12")
    assert hacia_efectivo.status_code == 422
    assert "«Efectivo»" in hacia_efectivo.json()["detail"]
    assert "12/11/2026" in hacia_efectivo.json()["detail"]

    desde_nomina = _transferir(cliente, nomina, None, 1_000, fecha="2026-11-01")
    assert desde_nomina.status_code == 422
    assert "«Nómina Ficticia»" in desde_nomina.json()["detail"]
    assert sesion.scalar(select(func.count()).select_from(MovimientoCuenta)) == 0

    assert _transferir(cliente, nomina, efectivo, 1_000, fecha="2026-11-13").status_code == 204


def test_fecha_del_saldo_inicial_futura_se_rechaza(cliente):
    futura = cliente.post(
        "/api/cuentas",
        params={"hoy": HOY},
        json={"nombre": "Nómina Ficticia", "fecha_saldo_inicial": "2026-11-15"},
    )
    assert futura.status_code == 422
    assert "futura" in futura.json()["detail"]

    cid = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    editada = cliente.put(
        f"/api/cuentas/{cid}",
        params={"hoy": HOY},
        json={"fecha_saldo_inicial": "2026-11-15"},
    )
    assert editada.status_code == 422
    assert "futura" in editada.json()["detail"]

    assert cliente.put(
        f"/api/cuentas/{cid}", params={"hoy": HOY}, json={"fecha_saldo_inicial": HOY}
    ).status_code == 200
