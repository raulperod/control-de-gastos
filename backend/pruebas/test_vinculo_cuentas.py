"""Gastos, ingresos, pagos y plantillas quedan ligados a la cuenta de donde sale el dinero.

Todos los datos son ficticios. Lo que se defiende: la cuenta habitual se hereda solo
si sigue activa, un gasto con crédito y un pago descontado de nómina nunca llevan
cuenta (ni al editarse), y no se puede vincular la cuenta de otra persona.
"""

from __future__ import annotations

import csv
import io

from openpyxl import load_workbook

HOY = "2026-11-14"


def _crear_cuenta(cliente, nombre: str, tipo: str = "debito", **extra) -> dict:
    respuesta = cliente.post(
        "/api/cuentas",
        json={
            "nombre": nombre,
            "banco": "Banco Ficticio",
            "tipo": tipo,
            "saldo_inicial_centavos": 0,
            "fecha_saldo_inicial": "2026-10-01",
            **extra,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _tarjeta(cliente, **extra) -> dict:
    respuesta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Ejemplo",
            "banco": "Banco Ficticio",
            "dia_corte": 31,
            "dia_limite_pago": 20,
            "limite_credito_centavos": 5_000_000,
            **extra,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _credito(cliente, **extra) -> dict:
    datos = {
        "descripcion": "Crédito Ejemplo",
        "tipo": "personal",
        "institucion": "Financiera Ficticia",
        "monto_original_centavos": 1_200_000,
        "num_pagos": 12,
        "pago_centavos": 106_618,
        "tasa_anual_bps": 1_200,
        "periodicidad": "mensual",
        "fecha_primer_pago": "2026-09-10",
        "dia_pago_1": 10,
        "forma_pago": "debito",
        **extra,
    }
    respuesta = cliente.post("/api/creditos", params={"hoy": HOY}, json=datos)
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _gasto(cliente, **extra) -> dict:
    respuesta = cliente.post(
        "/api/gastos",
        json={
            "fecha": "2026-11-05",
            "descripcion": "Supermercado Ejemplo",
            "monto_centavos": 45_000,
            "metodo_pago": "debito",
            **extra,
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def _ver_credito(cliente, credito_id: int) -> dict:
    respuesta = cliente.get(f"/api/creditos/{credito_id}", params={"hoy": HOY})
    assert respuesta.status_code == 200, respuesta.text
    return respuesta.json()


# ---------------------------------------------------------------------------- gastos


def test_gasto_e_ingreso_guardan_y_devuelven_su_cuenta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    gasto = _gasto(cliente, cuenta_id=cuenta)
    assert gasto["cuenta_id"] == cuenta
    assert cliente.get(f"/api/gastos/{gasto['id']}").json()["cuenta_id"] == cuenta

    ingreso = cliente.post(
        "/api/ingresos",
        json={"fecha": "2026-11-01", "tipo": "nomina", "monto_centavos": 1_000_000,
              "cuenta_id": cuenta},
    )
    assert ingreso.status_code == 201, ingreso.text
    assert ingreso.json()["cuenta_id"] == cuenta


def test_editar_sin_mandar_la_cuenta_la_conserva_y_nulo_la_quita(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    gasto = _gasto(cliente, cuenta_id=cuenta)
    base = {
        "fecha": "2026-11-05",
        "descripcion": "Supermercado Ejemplo editado",
        "monto_centavos": 46_000,
        "metodo_pago": "debito",
    }
    editado = cliente.put(f"/api/gastos/{gasto['id']}", json=base)
    assert editado.status_code == 200, editado.text
    assert editado.json()["cuenta_id"] == cuenta

    sin_cuenta = cliente.put(f"/api/gastos/{gasto['id']}", json={**base, "cuenta_id": None})
    assert sin_cuenta.json()["cuenta_id"] is None


def test_editar_gasto_de_debito_a_credito_limpia_la_cuenta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    tarjeta = _tarjeta(cliente)["id"]
    gasto = _gasto(cliente, cuenta_id=cuenta)

    editado = cliente.put(
        f"/api/gastos/{gasto['id']}",
        json={
            "fecha": "2026-11-05",
            "descripcion": "Supermercado Ejemplo",
            "monto_centavos": 45_000,
            "metodo_pago": "credito",
            "tarjeta_id": tarjeta,
        },
    )
    assert editado.status_code == 200, editado.text
    assert editado.json()["cuenta_id"] is None

    # Aun si la petición insiste en mandarla, una compra a crédito no sale de una cuenta.
    nuevo = _gasto(cliente, metodo_pago="credito", tarjeta_id=tarjeta, cuenta_id=cuenta)
    assert nuevo["cuenta_id"] is None


# -------------------------------------------------------------------------- ingresos


def test_ingreso_de_rendimiento_no_admite_cuenta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    rechazado = cliente.post(
        "/api/ingresos",
        json={"fecha": "2026-11-01", "tipo": "rendimiento", "monto_centavos": 1_000,
              "cuenta_id": cuenta},
    )
    assert rechazado.status_code == 422

    ingreso = cliente.post(
        "/api/ingresos",
        json={"fecha": "2026-11-01", "tipo": "bono", "monto_centavos": 1_000,
              "cuenta_id": cuenta},
    ).json()
    editado = cliente.put(
        f"/api/ingresos/{ingreso['id']}",
        json={"fecha": "2026-11-01", "tipo": "rendimiento", "monto_centavos": 1_000},
    )
    assert editado.status_code == 200, editado.text
    assert editado.json()["cuenta_id"] is None


# --------------------------------------------------------------------------- tarjetas


def test_pago_de_tarjeta_usa_la_cuenta_habitual_si_no_viene(cliente):
    habitual = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    otra = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    tarjeta = _tarjeta(cliente, cuenta_pago_id=habitual)
    assert tarjeta["cuenta_pago_id"] == habitual

    pago = cliente.post(
        f"/api/tarjetas/{tarjeta['id']}/pagos",
        json={"fecha": "2026-11-10", "monto_centavos": 10_000},
    )
    assert pago.status_code == 201, pago.text
    assert pago.json()["cuenta_id"] == habitual

    elegido = cliente.post(
        f"/api/tarjetas/{tarjeta['id']}/pagos",
        json={"fecha": "2026-11-11", "monto_centavos": 20_000, "cuenta_id": otra},
    )
    assert elegido.json()["cuenta_id"] == otra

    fuera = cliente.post(
        f"/api/tarjetas/{tarjeta['id']}/pagos",
        json={"fecha": "2026-11-12", "monto_centavos": 30_000, "cuenta_id": None},
    )
    assert fuera.json()["cuenta_id"] is None

    listados = cliente.get(f"/api/tarjetas/{tarjeta['id']}/pagos").json()
    assert {p["monto_centavos"]: p["cuenta_id"] for p in listados} == {
        10_000: habitual,
        20_000: otra,
        30_000: None,
    }


def test_editar_la_cuenta_habitual_de_una_tarjeta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    tarjeta = _tarjeta(cliente)
    assert tarjeta["cuenta_pago_id"] is None

    con = cliente.put(f"/api/tarjetas/{tarjeta['id']}", json={"cuenta_pago_id": cuenta})
    assert con.status_code == 200, con.text
    assert con.json()["cuenta_pago_id"] == cuenta
    # Sin mandarla se conserva; con nulo se quita.
    assert cliente.put(
        f"/api/tarjetas/{tarjeta['id']}", json={"color": "#123456"}
    ).json()["cuenta_pago_id"] == cuenta
    assert cliente.put(
        f"/api/tarjetas/{tarjeta['id']}", json={"cuenta_pago_id": None}
    ).json()["cuenta_pago_id"] is None


# --------------------------------------------------------------------------- créditos


def test_pago_de_credito_en_lote_hereda_la_cuenta_y_al_desmarcar_se_limpia(cliente):
    habitual = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    otra = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    credito = _credito(cliente, cuenta_pago_id=habitual)
    assert credito["cuenta_pago_id"] == habitual

    marcados = cliente.post(
        f"/api/creditos/{credito['id']}/pagos-atrasados", params={"fecha": HOY}
    )
    assert marcados.status_code == 200, marcados.text
    assert marcados.json()["marcados"] == 3  # septiembre, octubre y noviembre

    pagos = _ver_credito(cliente, credito["id"])["pagos"]
    assert [p["cuenta_id"] for p in pagos[:3]] == [habitual] * 3
    assert all(p["cuenta_id"] is None for p in pagos[3:])

    despagado = cliente.post(
        f"/api/creditos/pagos/{pagos[2]['id']}/despagar", params={"hoy": HOY}
    ).json()
    assert despagado["pagos"][2]["cuenta_id"] is None

    # Uno solo: la recibida manda sobre la habitual; sin ella, la habitual.
    elegido = cliente.post(
        f"/api/creditos/pagos/{pagos[2]['id']}/pagar",
        params={"hoy": HOY, "fecha": HOY, "cuenta_id": otra},
    )
    assert elegido.status_code == 200, elegido.text
    assert elegido.json()["pagos"][2]["cuenta_id"] == otra

    siguiente = cliente.post(
        f"/api/creditos/pagos/{pagos[3]['id']}/pagar", params={"hoy": HOY, "fecha": HOY}
    ).json()
    assert siguiente["pagos"][3]["cuenta_id"] == habitual

    sin_cuenta = cliente.post(
        f"/api/creditos/pagos/{pagos[4]['id']}/pagar",
        params={"hoy": HOY, "fecha": HOY, "sin_cuenta": True},
    ).json()
    assert sin_cuenta["pagos"][4]["cuenta_id"] is None


def test_pago_con_descuento_de_nomina_no_lleva_cuenta_pero_el_abono_si(cliente):
    habitual = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    otra = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    credito = _credito(cliente, forma_pago="descuento_nomina", cuenta_pago_id=habitual)

    cliente.post(f"/api/creditos/{credito['id']}/pagos-atrasados", params={"fecha": HOY})
    pagos = _ver_credito(cliente, credito["id"])["pagos"]
    assert all(p["cuenta_id"] is None for p in pagos)

    # Ni pidiéndola: el sueldo ya llega neto, el pago no pasa por ninguna cuenta.
    cliente.post(f"/api/creditos/pagos/{pagos[2]['id']}/despagar", params={"hoy": HOY})
    pagado = cliente.post(
        f"/api/creditos/pagos/{pagos[2]['id']}/pagar",
        params={"hoy": HOY, "fecha": HOY, "cuenta_id": otra},
    ).json()
    assert pagado["pagos"][2]["cuenta_id"] is None

    abono = cliente.post(
        f"/api/creditos/{credito['id']}/abonos",
        params={"hoy": HOY},
        json={"monto_centavos": 50_000, "modo": "reducir_plazo", "fecha": HOY},
    )
    assert abono.status_code == 200, abono.text
    assert abono.json()["abonos"][-1]["cuenta_id"] == habitual


def test_abono_con_cuenta_elegida_o_sin_cuenta(cliente):
    habitual = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    otra = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    credito = _credito(cliente, cuenta_pago_id=habitual, fecha_primer_pago="2026-12-10")

    elegido = cliente.post(
        f"/api/creditos/{credito['id']}/abonos",
        params={"hoy": HOY},
        json={"monto_centavos": 10_000, "modo": "reducir_plazo", "fecha": "2026-11-10",
              "cuenta_id": otra},
    ).json()
    assert elegido["abonos"][-1]["cuenta_id"] == otra

    fuera = cliente.post(
        f"/api/creditos/{credito['id']}/abonos",
        params={"hoy": HOY},
        json={"monto_centavos": 10_000, "modo": "reducir_plazo", "fecha": "2026-11-11",
              "cuenta_id": None},
    ).json()
    assert fuera["abonos"][-1]["cuenta_id"] is None


def test_editar_la_cuenta_habitual_de_un_credito(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    credito = _credito(cliente)
    assert credito["cuenta_pago_id"] is None
    ruta = f"/api/creditos/{credito['id']}"
    assert cliente.put(ruta, json={"cuenta_pago_id": cuenta}).json()["cuenta_pago_id"] == cuenta
    assert cliente.put(ruta, json={"descripcion": "Otro"}).json()["cuenta_pago_id"] == cuenta
    assert cliente.put(ruta, json={"cuenta_pago_id": None}).json()["cuenta_pago_id"] is None


# ------------------------------------------------------------------------- recurrentes


def test_confirmar_fijo_hereda_la_cuenta_de_la_plantilla(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    otra = _crear_cuenta(cliente, "Débito Ficticio")["id"]
    plantilla = cliente.post(
        "/api/gastos-recurrentes",
        json={
            "descripcion": "Internet Ejemplo",
            "monto_centavos": 50_000,
            "dia_cobro": 5,
            "metodo_pago": "debito",
            "fecha_inicio": "2026-10-01",
            "cuenta_id": cuenta,
        },
    )
    assert plantilla.status_code == 201, plantilla.text
    assert plantilla.json()["cuenta_id"] == cuenta
    pid = plantilla.json()["id"]

    gasto = cliente.post(
        f"/api/gastos-recurrentes/{pid}/confirmar",
        params={"hoy": HOY},
        json={"fecha": "2026-10-05", "monto_centavos": 50_000},
    )
    assert gasto.status_code == 201, gasto.text
    assert gasto.json()["cuenta_id"] == cuenta

    elegido = cliente.post(
        f"/api/gastos-recurrentes/{pid}/confirmar",
        params={"hoy": HOY},
        json={"fecha": "2026-11-05", "monto_centavos": 50_000, "cuenta_id": otra},
    )
    assert elegido.json()["cuenta_id"] == otra

    nomina = cliente.post(
        "/api/ingresos-recurrentes",
        json={
            "descripcion": "Nómina Ejemplo",
            "monto_centavos": 1_000_000,
            "periodicidad": "mensual",
            "dia_pago_1": 1,
            "dia_pago_2": None,
            "fecha_inicio": "2026-11-01",
            "cuenta_id": cuenta,
        },
    )
    assert nomina.status_code == 201, nomina.text
    ingreso = cliente.post(
        f"/api/ingresos-recurrentes/{nomina.json()['id']}/confirmar",
        params={"hoy": HOY},
        json={"fecha": "2026-11-01", "monto_centavos": 1_000_000},
    )
    assert ingreso.status_code == 201, ingreso.text
    assert ingreso.json()["cuenta_id"] == cuenta

    # La plantilla se edita igual que los demás campos: omitida se queda, nula se va.
    ruta = f"/api/gastos-recurrentes/{pid}"
    assert cliente.put(ruta, json={"monto_centavos": 51_000}).json()["cuenta_id"] == cuenta
    assert cliente.put(ruta, json={"cuenta_id": otra}).json()["cuenta_id"] == otra
    assert cliente.put(ruta, json={"cuenta_id": None}).json()["cuenta_id"] is None


def test_plantilla_a_credito_no_lleva_cuenta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    tarjeta = _tarjeta(cliente)["id"]
    plantilla = cliente.post(
        "/api/gastos-recurrentes",
        json={
            "descripcion": "Streaming Ejemplo",
            "monto_centavos": 20_000,
            "dia_cobro": 5,
            "metodo_pago": "credito",
            "tarjeta_id": tarjeta,
            "fecha_inicio": "2026-10-01",
            "cuenta_id": cuenta,
        },
    )
    assert plantilla.status_code == 201, plantilla.text
    assert plantilla.json()["cuenta_id"] is None
    ruta = f"/api/gastos-recurrentes/{plantilla.json()['id']}"
    assert cliente.put(ruta, json={"cuenta_id": cuenta}).json()["cuenta_id"] is None

    gasto = cliente.post(
        f"{ruta}/confirmar",
        params={"hoy": HOY},
        json={"fecha": "2026-10-05", "monto_centavos": 20_000, "cuenta_id": cuenta},
    )
    assert gasto.status_code == 201, gasto.text
    assert gasto.json()["cuenta_id"] is None


# ------------------------------------------------------------------ cuentas inactivas


def test_cuenta_inactiva_no_se_hereda(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    tarjeta = _tarjeta(cliente, cuenta_pago_id=cuenta)
    credito = _credito(cliente, cuenta_pago_id=cuenta)
    plantilla = cliente.post(
        "/api/gastos-recurrentes",
        json={
            "descripcion": "Internet Ejemplo",
            "monto_centavos": 50_000,
            "dia_cobro": 5,
            "metodo_pago": "debito",
            "fecha_inicio": "2026-10-01",
            "cuenta_id": cuenta,
        },
    ).json()
    # Tiene referencias: se desactiva en lugar de borrarse.
    assert cliente.delete(f"/api/cuentas/{cuenta}").status_code == 204

    pago = cliente.post(
        f"/api/tarjetas/{tarjeta['id']}/pagos",
        json={"fecha": "2026-11-10", "monto_centavos": 10_000},
    )
    assert pago.status_code == 201, pago.text
    assert pago.json()["cuenta_id"] is None

    cliente.post(f"/api/creditos/{credito['id']}/pagos-atrasados", params={"fecha": HOY})
    pagos = _ver_credito(cliente, credito["id"])["pagos"]
    assert all(p["cuenta_id"] is None for p in pagos)
    cliente.post(f"/api/creditos/pagos/{pagos[2]['id']}/despagar", params={"hoy": HOY})
    uno = cliente.post(
        f"/api/creditos/pagos/{pagos[2]['id']}/pagar", params={"hoy": HOY, "fecha": HOY}
    )
    assert uno.status_code == 200, uno.text
    assert uno.json()["pagos"][2]["cuenta_id"] is None
    abono = cliente.post(
        f"/api/creditos/{credito['id']}/abonos",
        params={"hoy": HOY},
        json={"monto_centavos": 10_000, "modo": "reducir_plazo", "fecha": HOY},
    )
    assert abono.status_code == 200, abono.text
    assert abono.json()["abonos"][-1]["cuenta_id"] is None

    gasto = cliente.post(
        f"/api/gastos-recurrentes/{plantilla['id']}/confirmar",
        params={"hoy": HOY},
        json={"fecha": "2026-10-05", "monto_centavos": 50_000},
    )
    assert gasto.status_code == 201, gasto.text
    assert gasto.json()["cuenta_id"] is None

    # Elegirla a propósito para algo nuevo sí es un error.
    assert cliente.post(
        f"/api/tarjetas/{tarjeta['id']}/pagos",
        json={"fecha": "2026-11-11", "monto_centavos": 10_000, "cuenta_id": cuenta},
    ).status_code == 422


# -------------------------------------------------------------------- otra persona


def test_vincular_cuenta_ajena_se_rechaza(cliente, cliente_b):
    ajena = _crear_cuenta(cliente_b, "Cuenta Ajena Ficticia")["id"]
    tarjeta = _tarjeta(cliente)
    credito = _credito(cliente)
    gasto = _gasto(cliente)

    gasto_base = {
        "fecha": "2026-11-05",
        "descripcion": "Supermercado Ejemplo",
        "monto_centavos": 45_000,
        "metodo_pago": "debito",
        "cuenta_id": ajena,
    }
    peticiones = [
        cliente.post("/api/gastos", json=gasto_base),
        cliente.put(f"/api/gastos/{gasto['id']}", json=gasto_base),
        cliente.post(
            "/api/ingresos",
            json={"fecha": "2026-11-01", "tipo": "bono", "monto_centavos": 1_000,
                  "cuenta_id": ajena},
        ),
        cliente.post(
            f"/api/tarjetas/{tarjeta['id']}/pagos",
            json={"fecha": "2026-11-10", "monto_centavos": 10_000, "cuenta_id": ajena},
        ),
        cliente.put(f"/api/tarjetas/{tarjeta['id']}", json={"cuenta_pago_id": ajena}),
        cliente.post(
            "/api/tarjetas",
            json={"alias": "Otra Tarjeta", "banco": "Banco Ficticio", "dia_corte": 5,
                  "dia_limite_pago": 25, "limite_credito_centavos": 100_000,
                  "cuenta_pago_id": ajena},
        ),
        cliente.put(f"/api/creditos/{credito['id']}", json={"cuenta_pago_id": ajena}),
        cliente.post(
            f"/api/creditos/pagos/{credito['pagos'][0]['id']}/pagar",
            params={"hoy": HOY, "fecha": HOY, "cuenta_id": ajena},
        ),
        cliente.post(
            f"/api/creditos/{credito['id']}/abonos",
            params={"hoy": HOY},
            json={"monto_centavos": 10_000, "modo": "reducir_plazo", "fecha": HOY,
                  "cuenta_id": ajena},
        ),
        cliente.post(
            "/api/gastos-recurrentes",
            json={"descripcion": "Internet Ejemplo", "monto_centavos": 50_000,
                  "dia_cobro": 5, "metodo_pago": "debito", "fecha_inicio": "2026-10-01",
                  "cuenta_id": ajena},
        ),
    ]
    assert [p.status_code for p in peticiones] == [422] * len(peticiones)
    assert cliente.get(f"/api/gastos/{gasto['id']}").json()["cuenta_id"] is None
    assert _ver_credito(cliente, credito["id"])["pagos"][0]["pagado"] is False


# ---------------------------------------------------------------------- exportación


def test_exportacion_incluye_la_columna_cuenta(cliente):
    cuenta = _crear_cuenta(cliente, "Nómina Ficticia")["id"]
    _gasto(cliente, cuenta_id=cuenta, descripcion="Con cuenta")
    _gasto(cliente, metodo_pago="efectivo", descripcion="Sin cuenta")
    parametros = {"desde": "2026-11-01", "hasta": "2026-11-30"}

    csv_ = cliente.get("/api/exportar/movimientos", params={**parametros, "formato": "csv"})
    filas = list(csv.DictReader(io.StringIO(csv_.content.decode("utf-8-sig"))))
    assert {f["Descripción"]: f["Cuenta"] for f in filas} == {
        "Con cuenta": "Nómina Ficticia",
        "Sin cuenta": "",
    }

    xlsx = cliente.get("/api/exportar/movimientos", params={**parametros, "formato": "xlsx"})
    hoja = load_workbook(io.BytesIO(xlsx.content)).active
    renglones = list(hoja.iter_rows(values_only=True))
    columna = renglones[0].index("Cuenta")
    por_descripcion = {r[2]: r[columna] for r in renglones[1:]}
    assert por_descripcion["Con cuenta"] == "Nómina Ficticia"
    assert por_descripcion["Sin cuenta"] in (None, "")
