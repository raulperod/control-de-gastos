"""Aislamiento entre usuarios, comprobado desde fuera: por la API.

B da de alta un ejemplar de cada cosa que la aplicación guarda y A intenta verlo,
cambiarlo, borrarlo o ligarle lo suyo. Ninguna capa se prueba por separado aquí: lo
que se defiende es el resultado que ve quien usa la API, sea cual sea la capa que lo
detenga.

Todos los datos son ficticios.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import date
from urllib.parse import parse_qsl

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.dominio.moneda import centavos_a_decimal
from app.main import aplicacion
from app.servicios.servicio_configuracion import ETIQUETAS_INICIALES
from pruebas.escenario_referencia import HOY_REFERENCIA, RUTAS_DE_REFERENCIA, sembrar

HOY = "2026-03-20"
ANIO, MES = 2026, 3
MENSAJE_SIN_SESION = "Inicia sesión para continuar."

# Montos de B elegidos para que no coincidan con ningún otro número de las
# respuestas: si uno aparece en lo que ve A, es que se filtró.
MONTOS_DE_B = {
    "limite": 6_543_219,
    "gasto": 731_947,
    "ingreso": 913_573,
    "msi": 1_234_567,
    "meta": 4_440_017,
    "aportacion": 321_987,
    "caja": 5_550_001,
    "gasto_fijo": 64_321,
    "nomina": 2_718_281,
    "presupuesto": 999_001,
    "pago_tarjeta": 111_229,
    "abono_credito": 1_357_913,
}
DESCRIPCIONES_DE_B = [
    "Tarjeta Ficticia de B",
    "Ferretería Ficticia de B",
    "Bono Ficticio de B",
    "Pantalla Ficticia de B",
    "Moto Ficticia de B",
    "Viaje Ficticio de B",
    "Caja Ficticia de B",
    "Gimnasio Ficticio de B",
    "Nómina Ficticia de B",
]


def _creado(respuesta) -> dict:
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


@pytest.fixture
def datos_de_b(cliente_b) -> dict:
    """Un ejemplar de cada recurso, a nombre de B. Devuelve sus identificadores."""
    etiquetas = cliente_b.get("/api/etiquetas").json()
    despensa = next(e for e in etiquetas if e["nombre"] == "Despensa")

    tarjeta = _creado(
        cliente_b.post(
            "/api/tarjetas",
            json={
                "alias": "Tarjeta Ficticia de B",
                "banco": "Banco Ficticio",
                "dia_corte": 31,
                "dia_limite_pago": 20,
                "limite_credito_centavos": MONTOS_DE_B["limite"],
            },
        )
    )
    pago_tarjeta = _creado(
        cliente_b.post(
            f"/api/tarjetas/{tarjeta['id']}/pagos",
            json={"fecha": "2026-03-15", "monto_centavos": MONTOS_DE_B["pago_tarjeta"]},
        )
    )
    gasto = _creado(
        cliente_b.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-10",
                "descripcion": "Ferretería Ficticia de B",
                "monto_centavos": MONTOS_DE_B["gasto"],
                "metodo_pago": "efectivo",
                "etiquetas": [despensa["id"]],
            },
        )
    )
    ingreso = _creado(
        cliente_b.post(
            "/api/ingresos",
            json={
                "fecha": "2026-03-12",
                "tipo": "bono",
                "monto_centavos": MONTOS_DE_B["ingreso"],
                "descripcion": "Bono Ficticio de B",
            },
        )
    )
    msi = _creado(
        cliente_b.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta["id"],
                "descripcion": "Pantalla Ficticia de B",
                "monto_total_centavos": MONTOS_DE_B["msi"],
                "num_meses": 12,
                "fecha_compra": "2026-01-15",
                "etiquetas": [despensa["id"]],
            },
        )
    )
    credito = _creado(
        cliente_b.post(
            "/api/creditos",
            json={
                "descripcion": "Moto Ficticia de B",
                "tipo": "automotriz",
                "institucion": "Financiera Ficticia",
                "monto_original_centavos": 28_000_000,
                "num_pagos": 48,
                "pago_centavos": 758_137,
                "tasa_anual_bps": 1_350,
                "periodicidad": "mensual",
                "fecha_primer_pago": "2026-03-10",
                "dia_pago_1": 10,
                "forma_pago": "debito",
            },
        )
    )
    # Con un abono registrado, borrar «el último» tendría algo que alcanzar.
    abonado = cliente_b.post(
        f"/api/creditos/{credito['id']}/abonos",
        params={"hoy": "2026-03-05"},
        json={
            "monto_centavos": MONTOS_DE_B["abono_credito"],
            "modo": "reducir_plazo",
            "fecha": "2026-03-05",
        },
    )
    assert abonado.status_code == 200, abonado.text
    credito = abonado.json()
    meta = _creado(
        cliente_b.post(
            "/api/metas",
            json={
                "nombre": "Viaje Ficticio de B",
                "monto_objetivo_centavos": MONTOS_DE_B["meta"],
            },
        )
    )
    meta = _creado(
        cliente_b.post(
            f"/api/metas/{meta['id']}/aportaciones",
            json={"fecha": "2026-03-05", "monto_centavos": MONTOS_DE_B["aportacion"]},
        )
    )
    caja = _creado(
        cliente_b.post(
            "/api/ahorro",
            json={
                "nombre": "Caja Ficticia de B",
                "banco": "Banco Ficticio",
                "tasa_anual_bps": 900,
                "dia_rendimiento": 1,
            },
        )
    )
    transferencia = cliente_b.post(
        "/api/cuentas/transferencias",
        json={
            "origen_id": None,
            "destino_id": caja["id"],
            "fecha": "2026-01-03",
            "monto_centavos": MONTOS_DE_B["caja"],
        },
    )
    assert transferencia.status_code == 204, transferencia.text
    caja = next(c for c in cliente_b.get("/api/ahorro").json()["cajas"] if c["id"] == caja["id"])
    gasto_fijo = _creado(
        cliente_b.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Gimnasio Ficticio de B",
                "monto_centavos": MONTOS_DE_B["gasto_fijo"],
                "periodicidad": "mensual",
                "dia_cobro": 8,
                "metodo_pago": "debito",
                "etiqueta_id": despensa["id"],
                "fecha_inicio": "2026-01-01",
            },
        )
    )
    nomina = _creado(
        cliente_b.post(
            "/api/ingresos-recurrentes",
            json={
                "descripcion": "Nómina Ficticia de B",
                "tipo": "nomina",
                "monto_centavos": MONTOS_DE_B["nomina"],
                "periodicidad": "quincenal",
                "dia_pago_1": 15,
                "dia_pago_2": 31,
                "fecha_inicio": "2026-01-01",
            },
        )
    )
    presupuesto = cliente_b.put(
        "/api/presupuestos",
        json={
            "anio": ANIO,
            "mes": MES,
            "presupuestos": [
                {"etiqueta_id": despensa["id"], "monto_centavos": MONTOS_DE_B["presupuesto"]}
            ],
        },
    )
    assert presupuesto.status_code == 200, presupuesto.text

    return {
        "etiqueta": despensa["id"],
        "tarjeta": tarjeta["id"],
        "pago_tarjeta": pago_tarjeta["id"],
        "gasto": gasto["id"],
        "ingreso": ingreso["id"],
        "msi": msi["id"],
        "mensualidad": msi["mensualidades"][0]["id"],
        "credito": credito["id"],
        "pago_credito": credito["pagos"][0]["id"],
        "meta": meta["id"],
        "aportacion": meta["aportaciones"][0]["id"],
        "caja": caja["id"],
        "movimiento_caja": caja["movimientos"][0]["id"],
        "gasto_fijo": gasto_fijo["id"],
        "nomina": nomina["id"],
    }


# Cada listado con la forma de extraer los identificadores que entrega.
LISTADOS = {
    "/api/tarjetas": ("tarjeta", lambda r: [t["id"] for t in r]),
    "/api/gastos": ("gasto", lambda r: [g["id"] for g in r["elementos"]]),
    "/api/ingresos": ("ingreso", lambda r: [i["id"] for i in r["elementos"]]),
    "/api/msi": ("msi", lambda r: [c["id"] for c in r]),
    "/api/creditos": ("credito", lambda r: [c["id"] for c in r]),
    "/api/metas": ("meta", lambda r: [m["id"] for m in r]),
    "/api/ahorro": ("caja", lambda r: [c["id"] for c in r["cajas"]]),
    "/api/gastos-recurrentes": ("gasto_fijo", lambda r: [p["id"] for p in r]),
    "/api/ingresos-recurrentes": ("nomina", lambda r: [p["id"] for p in r]),
    "/api/presupuestos": ("etiqueta", lambda r: [p["etiqueta_id"] for p in r["presupuestos"]]),
    "/api/presupuestos/gasto-por-etiqueta": ("etiqueta", lambda r: [g["etiqueta_id"] for g in r]),
}
# Los filtros de gastos e ingresos rechazan parámetros que no declaran; el resto
# de las rutas los ignora. `hoy` fija la fecha para que dos fotos sean comparables.
PARAMETROS_DE_LISTADO = {
    "/api/gastos": {},
    "/api/ingresos": {},
    "/api/presupuestos": {"anio": ANIO, "mes": MES},
    "/api/presupuestos/gasto-por-etiqueta": {"anio": ANIO, "mes": MES},
}


def _listar(cliente: TestClient, ruta: str):
    parametros = PARAMETROS_DE_LISTADO.get(ruta, {"hoy": HOY})
    respuesta = cliente.get(ruta, params=parametros)
    assert respuesta.status_code == 200, f"{ruta}: {respuesta.text}"
    return respuesta.json()


def test_a_no_ve_nada_de_b(cliente, cliente_b, datos_de_b):
    for ruta, (recurso, identificadores) in LISTADOS.items():
        id_de_b = datos_de_b[recurso]
        # Sin esto, un extractor equivocado haría pasar la prueba sin mirar nada.
        assert id_de_b in identificadores(_listar(cliente_b, ruta)), ruta
        assert id_de_b not in identificadores(_listar(cliente, ruta)), ruta


def test_las_descripciones_recientes_de_a_no_incluyen_las_de_b(cliente, cliente_b, datos_de_b):
    assert datos_de_b["gasto"]
    de_b = cliente_b.get("/api/gastos/descripciones-recientes").json()
    assert [d["descripcion"] for d in de_b] == ["Ferretería Ficticia de B"]
    assert [d["monto_centavos"] for d in de_b] == [MONTOS_DE_B["gasto"]]
    assert cliente.get("/api/gastos/descripciones-recientes").json() == []


def _foto_de(cliente_b: TestClient, ids: dict) -> dict:
    """Todo lo que B puede consultar de sus datos, para compararlo antes y después."""
    rutas = [*LISTADOS, "/api/etiquetas", "/api/tarjetas/resumen"]
    rutas += [
        f"/api/gastos/{ids['gasto']}",
        f"/api/msi/{ids['msi']}",
        f"/api/creditos/{ids['credito']}",
        f"/api/metas/{ids['meta']}",
        f"/api/tarjetas/{ids['tarjeta']}/pagos",
        f"/api/ahorro/{ids['caja']}/generado",
    ]
    return {ruta: _listar(cliente_b, ruta) for ruta in rutas}


def _ataques(ids: dict) -> list[tuple[str, str, dict | None]]:
    """Lectura, escritura y borrado de A sobre cada identificador de B.

    Los cuerpos son válidos a propósito: con uno inválido la respuesta sería un 422
    de la validación y no probaría nada sobre el aislamiento.
    """
    fecha = {"fecha": HOY}
    monto = {"fecha": HOY, "monto_centavos": 100}
    return [
        ("PUT", f"/api/etiquetas/{ids['etiqueta']}", {"nombre": "Cambiada por A"}),
        ("PUT", f"/api/tarjetas/{ids['tarjeta']}", {"alias": "Cambiada por A"}),
        ("GET", f"/api/tarjetas/{ids['tarjeta']}/resumen", None),
        ("GET", f"/api/tarjetas/{ids['tarjeta']}/pagos", None),
        ("GET", f"/api/tarjetas/{ids['tarjeta']}/periodos/2026-03-31", None),
        ("POST", f"/api/tarjetas/{ids['tarjeta']}/pagos", monto),
        ("DELETE", f"/api/tarjetas/pagos/{ids['pago_tarjeta']}", None),
        ("GET", f"/api/gastos/{ids['gasto']}", None),
        (
            "PUT",
            f"/api/gastos/{ids['gasto']}",
            {
                "fecha": HOY,
                "descripcion": "Cambiado por A",
                "monto_centavos": 100,
                "metodo_pago": "efectivo",
            },
        ),
        ("DELETE", f"/api/gastos/{ids['gasto']}", None),
        (
            "PUT",
            f"/api/ingresos/{ids['ingreso']}",
            {"fecha": HOY, "tipo": "bono", "monto_centavos": 100},
        ),
        ("DELETE", f"/api/ingresos/{ids['ingreso']}", None),
        ("GET", f"/api/msi/{ids['msi']}", None),
        ("PUT", f"/api/msi/{ids['msi']}", {"descripcion": "Cambiada por A"}),
        ("POST", f"/api/msi/{ids['msi']}/liquidar", fecha),
        ("POST", f"/api/msi/mensualidades/{ids['mensualidad']}/pagar", None),
        ("POST", f"/api/msi/mensualidades/{ids['mensualidad']}/despagar", None),
        ("DELETE", f"/api/msi/{ids['msi']}", None),
        ("GET", f"/api/creditos/{ids['credito']}", None),
        ("PUT", f"/api/creditos/{ids['credito']}", {"descripcion": "Cambiado por A"}),
        ("POST", f"/api/creditos/{ids['credito']}/liquidar", fecha),
        ("POST", f"/api/creditos/{ids['credito']}/pagos-atrasados", None),
        (
            "GET",
            f"/api/creditos/{ids['credito']}/simular-abono"
            f"?monto_centavos=100&modo=reducir_plazo&fecha={HOY}",
            None,
        ),
        (
            "POST",
            f"/api/creditos/{ids['credito']}/abonos",
            {"monto_centavos": 100, "modo": "reducir_plazo", "fecha": HOY},
        ),
        ("DELETE", f"/api/creditos/{ids['credito']}/abonos/ultimo", None),
        ("POST", f"/api/creditos/pagos/{ids['pago_credito']}/pagar", None),
        ("POST", f"/api/creditos/pagos/{ids['pago_credito']}/despagar", None),
        ("DELETE", f"/api/creditos/{ids['credito']}", None),
        ("GET", f"/api/metas/{ids['meta']}", None),
        ("PUT", f"/api/metas/{ids['meta']}", {"nombre": "Cambiada por A"}),
        ("POST", f"/api/metas/{ids['meta']}/aportaciones", monto),
        ("DELETE", f"/api/metas/aportaciones/{ids['aportacion']}", None),
        ("DELETE", f"/api/metas/{ids['meta']}", None),
        ("GET", f"/api/ahorro/{ids['caja']}/generado", None),
        ("PUT", f"/api/ahorro/{ids['caja']}", {"nombre": "Cambiada por A"}),
        (
            "POST",
            f"/api/ahorro/{ids['caja']}/rendimientos",
            {"fecha": "2026-02-01", "monto_centavos": 100},
        ),
        ("DELETE", f"/api/ahorro/movimientos/{ids['movimiento_caja']}", None),
        ("GET", f"/api/cuentas/{ids['caja']}/eliminacion", None),
        ("GET", f"/api/cuentas/{ids['caja']}/movimientos", None),
        ("POST", f"/api/cuentas/{ids['caja']}/ajustes", {"saldo_banco_centavos": 1}),
        ("DELETE", f"/api/cuentas/movimientos/{ids['movimiento_caja']}", None),
        ("DELETE", f"/api/cuentas/{ids['caja']}", None),
        (
            "PUT",
            f"/api/gastos-recurrentes/{ids['gasto_fijo']}",
            {"descripcion": "Cambiado por A"},
        ),
        (
            "POST",
            f"/api/gastos-recurrentes/{ids['gasto_fijo']}/confirmar",
            {"fecha": "2026-01-08", "monto_centavos": 100},
        ),
        (
            "POST",
            f"/api/gastos-recurrentes/{ids['gasto_fijo']}/omitir",
            {"fecha": "2026-01-08"},
        ),
        ("DELETE", f"/api/gastos-recurrentes/{ids['gasto_fijo']}", None),
        (
            "PUT",
            f"/api/ingresos-recurrentes/{ids['nomina']}",
            {"descripcion": "Cambiada por A"},
        ),
        (
            "POST",
            f"/api/ingresos-recurrentes/{ids['nomina']}/confirmar",
            {"fecha": "2026-01-15", "monto_centavos": 100},
        ),
        (
            "POST",
            f"/api/ingresos-recurrentes/{ids['nomina']}/omitir",
            {"fecha": "2026-01-15"},
        ),
        ("DELETE", f"/api/ingresos-recurrentes/{ids['nomina']}", None),
    ]


def test_a_no_lee_ni_cambia_ni_borra_lo_de_b(cliente, cliente_b, datos_de_b):
    antes = _foto_de(cliente_b, datos_de_b)

    respuestas_distintas = {}
    for metodo, ruta, cuerpo in _ataques(datos_de_b):
        # `params` reemplaza la consulta de la ruta: se juntan las dos.
        camino, _, consulta = ruta.partition("?")
        parametros = {"hoy": HOY, **dict(parse_qsl(consulta))}
        respuesta = cliente.request(metodo, camino, json=cuerpo, params=parametros)
        if respuesta.status_code != 404:
            respuestas_distintas[f"{metodo} {ruta}"] = (respuesta.status_code, respuesta.text)
    assert respuestas_distintas == {}

    assert _foto_de(cliente_b, datos_de_b) == antes


def _detalle(respuesta) -> str:
    detalle = respuesta.json().get("detail")
    assert isinstance(detalle, str) and detalle, respuesta.text
    return detalle


def test_a_no_liga_lo_suyo_a_lo_de_b(cliente, cliente_b, datos_de_b):
    antes = _foto_de(cliente_b, datos_de_b)
    mias = {e["nombre"]: e["id"] for e in cliente.get("/api/etiquetas").json()}
    gasto = {
        "fecha": HOY,
        "descripcion": "Comercio Ejemplo de A",
        "monto_centavos": 10_000,
    }

    intentos = [
        (
            "/api/gastos",
            "post",
            {**gasto, "metodo_pago": "credito", "tarjeta_id": datos_de_b["tarjeta"]},
        ),
        (
            "/api/gastos",
            "post",
            {**gasto, "metodo_pago": "efectivo", "etiquetas": [datos_de_b["etiqueta"]]},
        ),
        (
            "/api/msi",
            "post",
            {
                "tarjeta_id": datos_de_b["tarjeta"],
                "descripcion": "Compra Ejemplo de A",
                "monto_total_centavos": 120_000,
                "num_meses": 3,
                "fecha_compra": HOY,
            },
        ),
        (
            "/api/gastos-recurrentes",
            "post",
            {
                "descripcion": "Servicio Ejemplo de A",
                "monto_centavos": 10_000,
                "dia_cobro": 5,
                "metodo_pago": "debito",
                "etiqueta_id": datos_de_b["etiqueta"],
                "fecha_inicio": "2026-01-01",
            },
        ),
        (
            "/api/presupuestos",
            "put",
            {
                "anio": ANIO,
                "mes": MES,
                "presupuestos": [
                    {"etiqueta_id": datos_de_b["etiqueta"], "monto_centavos": 10_000}
                ],
            },
        ),
    ]
    for ruta, metodo, cuerpo in intentos:
        respuesta = cliente.request(metodo.upper(), ruta, json=cuerpo)
        assert respuesta.status_code in (400, 404), f"{ruta}: {respuesta.text}"
        _detalle(respuesta)

    # Nada se creó a nombre de A, ni a medias.
    assert cliente.get("/api/gastos").json()["total"] == 0
    assert cliente.get("/api/msi").json() == []
    assert cliente.get("/api/gastos-recurrentes").json() == []
    presupuestos = cliente.get("/api/presupuestos", params={"anio": ANIO, "mes": MES})
    assert presupuestos.json()["presupuestos"] == []
    assert {e["nombre"]: e["id"] for e in cliente.get("/api/etiquetas").json()} == mias
    assert _foto_de(cliente_b, datos_de_b) == antes


def test_a_no_liga_a_lo_de_b_lo_que_ya_tiene(cliente, cliente_b, datos_de_b):
    """Lo mismo, pero editando registros propios en vez de crearlos."""
    antes = _foto_de(cliente_b, datos_de_b)
    tarjeta = _creado(
        cliente.post(
            "/api/tarjetas",
            json={
                "alias": "Tarjeta Ejemplo de A",
                "banco": "Banco Ficticio",
                "dia_corte": 31,
                "dia_limite_pago": 20,
                "limite_credito_centavos": 5_000_000,
            },
        )
    )
    gasto = {
        "fecha": HOY,
        "descripcion": "Comercio Ejemplo de A",
        "monto_centavos": 10_000,
        "metodo_pago": "efectivo",
    }
    gasto_de_a = _creado(cliente.post("/api/gastos", json=gasto))
    msi_de_a = _creado(
        cliente.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta["id"],
                "descripcion": "Compra Ejemplo de A",
                "monto_total_centavos": 120_000,
                "num_meses": 3,
                "fecha_compra": HOY,
            },
        )
    )
    fijo_de_a = _creado(
        cliente.post(
            "/api/gastos-recurrentes",
            json={
                "descripcion": "Servicio Ejemplo de A",
                "monto_centavos": 10_000,
                "dia_cobro": 5,
                "fecha_inicio": "2026-01-01",
            },
        )
    )
    credito = {
        "descripcion": "Préstamo Ejemplo de A",
        "tipo": "personal",
        "monto_original_centavos": 1_000_000,
        "num_pagos": 10,
        "pago_centavos": 100_000,
        "periodicidad": "mensual",
        "fecha_primer_pago": "2026-04-10",
        "dia_pago_1": 10,
        "forma_pago": "debito",
    }
    credito_de_a = _creado(cliente.post("/api/creditos", json=credito))
    fotos_de_a = {
        ruta: cliente.get(ruta).json()
        for ruta in (
            f"/api/gastos/{gasto_de_a['id']}",
            f"/api/msi/{msi_de_a['id']}",
            f"/api/creditos/{credito_de_a['id']}",
            "/api/gastos-recurrentes",
            "/api/creditos",
        )
    }

    intentos = [
        (
            "PUT",
            f"/api/gastos/{gasto_de_a['id']}",
            {**gasto, "metodo_pago": "credito", "tarjeta_id": datos_de_b["tarjeta"]},
        ),
        (
            "PUT",
            f"/api/gastos/{gasto_de_a['id']}",
            {**gasto, "etiquetas": [datos_de_b["etiqueta"]]},
        ),
        ("PUT", f"/api/msi/{msi_de_a['id']}", {"tarjeta_id": datos_de_b["tarjeta"]}),
        ("PUT", f"/api/msi/{msi_de_a['id']}", {"etiquetas": [datos_de_b["etiqueta"]]}),
        (
            "PUT",
            f"/api/gastos-recurrentes/{fijo_de_a['id']}",
            {"etiqueta_id": datos_de_b["etiqueta"]},
        ),
        (
            "PUT",
            f"/api/creditos/{credito_de_a['id']}",
            {"etiqueta_id": datos_de_b["etiqueta"]},
        ),
        # Otra descripción: con la misma, el antiduplicado devolvería el ya creado.
        (
            "POST",
            "/api/creditos",
            {**credito, "descripcion": "Otro Préstamo de A", "etiqueta_id": datos_de_b["etiqueta"]},
        ),
    ]
    for metodo, ruta, cuerpo in intentos:
        respuesta = cliente.request(metodo, ruta, json=cuerpo)
        assert respuesta.status_code in (400, 404), f"{metodo} {ruta}: {respuesta.text}"
        _detalle(respuesta)

    assert {ruta: cliente.get(ruta).json() for ruta in fotos_de_a} == fotos_de_a
    assert _foto_de(cliente_b, datos_de_b) == antes


def test_el_mensaje_de_la_tarjeta_ajena_es_el_de_una_inexistente(cliente, datos_de_b):
    """Por el texto del error no debe poder saberse si la tarjeta existe y es de otro."""
    gasto = {
        "fecha": HOY,
        "descripcion": "Comercio Ejemplo de A",
        "monto_centavos": 10_000,
        "metodo_pago": "credito",
    }
    ajena = cliente.post("/api/gastos", json={**gasto, "tarjeta_id": datos_de_b["tarjeta"]})
    inexistente = cliente.post("/api/gastos", json={**gasto, "tarjeta_id": 999_999})
    assert ajena.status_code == inexistente.status_code
    # El mensaje repite el identificador pedido; fuera de eso, debe ser el mismo.
    assert _detalle(ajena).replace(str(datos_de_b["tarjeta"]), "N") == _detalle(
        inexistente
    ).replace("999999", "N")


def _sin_rastro_de_b(texto: str, montos: list[str]) -> list[str]:
    hallazgos = [d for d in DESCRIPCIONES_DE_B if d in texto]
    hallazgos += [m for m in montos if re.search(rf"(?<![\d.]){re.escape(m)}(?![\d])", texto)]
    return hallazgos


def test_el_panel_y_la_exportacion_de_a_no_incluyen_a_b(cliente, cliente_b, datos_de_b):
    # A tiene algo propio: así un panel o un archivo vacío no pasarían por correctos.
    _creado(
        cliente.post(
            "/api/gastos",
            json={
                "fecha": "2026-03-11",
                "descripcion": "Papelería Ejemplo de A",
                "monto_centavos": 42_017,
                "metodo_pago": "efectivo",
            },
        )
    )
    en_centavos = [str(m) for m in MONTOS_DE_B.values()]
    en_pesos = [str(centavos_a_decimal(m)) for m in MONTOS_DE_B.values()]
    parametros_panel = {"hoy": HOY, "anio": ANIO, "mes": MES}
    exportacion = {"desde": "2026-01-01", "hasta": "2026-12-31", "formato": "csv"}

    for ruta in (
        "/api/dashboard",
        "/api/dashboard/gasto-del-mes",
        "/api/dashboard/ingresos-del-mes",
    ):
        de_b = cliente_b.get(ruta, params=parametros_panel)
        assert de_b.status_code == 200, de_b.text
        de_a = cliente.get(ruta, params=parametros_panel)
        assert de_a.status_code == 200, de_a.text
        assert _sin_rastro_de_b(de_a.text, en_centavos) == [], ruta

    panel = cliente.get("/api/dashboard", params=parametros_panel).json()
    assert panel["resumen"]["gastos_centavos"] == 42_017

    csv_de_b = cliente_b.get("/api/exportar/movimientos", params=exportacion)
    assert "Ferretería Ficticia de B" in csv_de_b.content.decode("utf-8-sig")

    csv_de_a = cliente.get("/api/exportar/movimientos", params=exportacion)
    assert csv_de_a.status_code == 200, csv_de_a.text
    texto = csv_de_a.content.decode("utf-8-sig")
    assert "Papelería Ejemplo de A" in texto
    assert _sin_rastro_de_b(texto, en_pesos) == []


def test_las_etiquetas_son_de_cada_quien(cliente, cliente_b):
    de_a = cliente.get("/api/etiquetas").json()
    de_b = cliente_b.get("/api/etiquetas").json()
    iniciales = sorted(nombre for nombre, _color in ETIQUETAS_INICIALES)
    assert len(iniciales) == 10
    assert sorted(e["nombre"] for e in de_a) == iniciales
    assert sorted(e["nombre"] for e in de_b) == iniciales
    assert {e["id"] for e in de_a}.isdisjoint({e["id"] for e in de_b})

    despensa_a = next(e for e in de_a if e["nombre"] == "Despensa")
    respuesta = cliente.put(
        f"/api/etiquetas/{despensa_a['id']}", json={"nombre": "Súper de A"}
    )
    assert respuesta.status_code == 200, respuesta.text

    assert cliente_b.get("/api/etiquetas").json() == de_b
    assert "Súper de A" in {e["nombre"] for e in cliente.get("/api/etiquetas").json()}


# ------------------------------------------------------------------------ sin sesión

RUTAS_SIN_SESION = {"/api/estado"}
VALORES_DE_PRUEBA = {int: "1", date: "2026-03-31", str: "x"}


def test_a_no_marca_los_pagos_atrasados_del_credito_de_b(cliente, cliente_b, datos_de_b):
    ruta = f"/api/creditos/{datos_de_b['credito']}"
    antes = cliente_b.get(ruta).json()
    # El crédito de B tiene pagos desde marzo: si el aislamiento fallara, habría qué marcar.
    assert not antes["pagos"][0]["pagado"]

    respuesta = cliente.post(f"{ruta}/pagos-atrasados", params={"fecha": "2026-11-15"})

    assert respuesta.status_code == 404
    assert cliente_b.get(ruta).json() == antes


def _rutas_de_la_api() -> list[tuple[str, str, str]]:
    """Cada (método, plantilla, ruta concreta) que la aplicación atiende bajo ``/api``.

    Se leen de la propia aplicación para que una ruta nueva entre sola. A partir de
    FastAPI 0.16x, ``routes`` deja cada router incluido como un nodo sin ``path``;
    sus rutas efectivas salen de ``effective_route_contexts()``.
    """
    rutas = []
    pendientes = list(aplicacion.routes)
    while pendientes:
        ruta = pendientes.pop()
        contextos = getattr(ruta, "effective_route_contexts", None)
        if contextos is not None:
            pendientes.extend(contextos())
            continue
        plantilla = getattr(ruta, "path", "")
        if not plantilla.startswith("/api") or plantilla in RUTAS_SIN_SESION:
            continue
        concreta = plantilla
        for parametro in ruta.dependant.path_params:
            valor = VALORES_DE_PRUEBA[parametro.field_info.annotation]
            concreta = re.sub(rf"\{{{parametro.name}(:[^}}]*)?\}}", valor, concreta)
        assert "{" not in concreta, plantilla
        rutas += [(metodo, plantilla, concreta) for metodo in ruta.methods]
    return sorted(set(rutas))


def test_la_enumeracion_cubre_todas_las_rutas():
    """Si la enumeración dejara de ver rutas, la prueba de 401 pasaría sin probar nada."""
    enumeradas = {(metodo, plantilla) for metodo, plantilla, _ in _rutas_de_la_api()}
    documentadas = {
        (metodo.upper(), ruta)
        for ruta, operaciones in aplicacion.openapi()["paths"].items()
        if ruta.startswith("/api") and ruta not in RUTAS_SIN_SESION
        for metodo in operaciones
    }
    assert len(documentadas) > 50, "El esquema OpenAPI no trae las rutas de /api."
    assert documentadas <= enumeradas


def test_sin_sesion_todo_es_401(base_limpia):  # noqa: ARG001
    anonimo = TestClient(aplicacion)
    sin_401 = {}
    for metodo, _plantilla, ruta in _rutas_de_la_api():
        respuesta = anonimo.request(metodo, ruta)
        if respuesta.status_code != 401 or (
            metodo != "HEAD" and respuesta.json() != {"detail": MENSAJE_SIN_SESION}
        ):
            sin_401[f"{metodo} {ruta}"] = (respuesta.status_code, respuesta.text)
    assert sin_401 == {}

    assert anonimo.get("/api/estado").status_code == 200


# ------------------------------------------- pantallas optimizadas (consultas por columnas)

MARCAS_DE_A = [
    "Ejemplo",
    "Tarjeta Ficticia Cinco",
    "Tarjeta Ficticia Veinte",
    "Tarjeta Ficticia Treinta",
    "Tarjeta Ficticia Inactiva",
    "Nómina Ficticia",
    "Nómina Recurrente",
    "Crédito Automotriz",
    "Préstamo Personal",
    "Crédito de Nómina",
    "Caja Ficticia",
]
GASTO_DE_B = "Gasto Ficticio de B"
MSI_DE_B = "Compra MSI Ficticia de B"
ALIAS_DE_B = "Tarjeta Ficticia de B"
MARCAS_DE_B = [GASTO_DE_B, MSI_DE_B, ALIAS_DE_B, "7654321", "1234577"]


def _valores_de(contenido, clave: str) -> list:
    """Todos los valores que tiene ``clave`` en cualquier parte de un JSON."""
    if isinstance(contenido, dict):
        encontrados = [v for k, v in contenido.items() if k == clave]
        for valor in contenido.values():
            encontrados += _valores_de(valor, clave)
        return encontrados
    if isinstance(contenido, list):
        return [x for elemento in contenido for x in _valores_de(elemento, clave)]
    return []


def _ids_de_tarjeta(contenido) -> set:
    """Ids de tarjeta que aparecen como ``tarjeta_id`` o dentro de un objeto ``tarjeta``."""
    ids = set(_valores_de(contenido, "tarjeta_id"))
    ids |= {t["id"] for t in _valores_de(contenido, "tarjeta") if isinstance(t, dict) and "id" in t}
    return ids


@pytest.fixture(params=["con_rls", "sin_rls"])
def api_con_o_sin_rls(request, motor_postgres):
    """Con ``sin_rls`` la API usa ``postgres``: solo el filtro del ORM separa a A de B."""
    if request.param == "con_rls":
        yield request.param
        return

    from app.base_datos import SesionLocal
    from app.rutas.dependencias import obtener_sesion, usuario_actual

    def _sesion_sin_rls(usuario=Depends(usuario_actual)) -> Iterator[Session]:
        sesion = SesionLocal(bind=motor_postgres)
        sesion.info["usuario_id"] = usuario
        try:
            yield sesion
        finally:
            sesion.close()

    aplicacion.dependency_overrides[obtener_sesion] = _sesion_sin_rls
    yield request.param
    aplicacion.dependency_overrides.pop(obtener_sesion, None)


def _datos_de_b_en_pantallas(cliente_b: TestClient) -> int:
    """Tarjeta, gasto y compra MSI de B, con etiquetas. Devuelve el id de su tarjeta."""
    etiquetas = {e["nombre"]: e["id"] for e in cliente_b.get("/api/etiquetas").json()}
    tarjeta = _creado(
        cliente_b.post(
            "/api/tarjetas",
            json={
                "alias": ALIAS_DE_B,
                "banco": "Banco Ficticio",
                "dia_corte": 10,
                "dia_limite_pago": 28,
                "limite_credito_centavos": 6_000_000,
                "color": "#0f766e",
            },
        )
    )
    _creado(
        cliente_b.post(
            "/api/gastos",
            json={
                "fecha": "2026-11-02",
                "descripcion": GASTO_DE_B,
                "monto_centavos": 7_654_321,
                "metodo_pago": "credito",
                "tarjeta_id": tarjeta["id"],
                "etiquetas": [etiquetas["Despensa"], etiquetas["Transporte"]],
            },
        )
    )
    _creado(
        cliente_b.post(
            "/api/msi",
            json={
                "tarjeta_id": tarjeta["id"],
                "descripcion": MSI_DE_B,
                "monto_total_centavos": 1_234_577,
                "num_meses": 3,
                "fecha_compra": "2026-09-05",
                "etiquetas": [etiquetas["Despensa"]],
            },
        )
    )
    return tarjeta["id"]


def test_pantallas_optimizadas_no_muestran_datos_de_otro(
    api_con_o_sin_rls, cliente, cliente_b  # noqa: ARG001
):
    sembrar(cliente, 6)
    id_de_b = _datos_de_b_en_pantallas(cliente_b)
    assert id_de_b not in (1, 2, 3, 4)
    hoy = HOY_REFERENCIA.isoformat()

    fallos = []
    for ruta in RUTAS_DE_REFERENCIA:
        respuesta = cliente.get(ruta)
        assert respuesta.status_code == 200, f"{ruta}: {respuesta.text}"
        fallos += [f"A {ruta}: «{m}»" for m in MARCAS_DE_B if m in respuesta.text]
        if id_de_b in _ids_de_tarjeta(respuesta.json()):
            fallos.append(f"A {ruta}: aparece la tarjeta {id_de_b} de B")
    assert cliente.get(f"/api/tarjetas/{id_de_b}/resumen?hoy={hoy}").status_code == 404

    for ruta in RUTAS_DE_REFERENCIA:
        if re.search(r"/api/tarjetas/\d+/resumen", ruta):
            assert cliente_b.get(ruta).status_code == 404, ruta
            continue
        respuesta = cliente_b.get(ruta)
        assert respuesta.status_code == 200, f"{ruta}: {respuesta.text}"
        fallos += [f"B {ruta}: «{m}»" for m in MARCAS_DE_A if m in respuesta.text]
        if "/api/presupuestos?" in ruta:
            fallos += [
                f"B {ruta}: presupuesto de A ({m})"
                for m in _valores_de(respuesta.json(), "monto_centavos")
                if m != 0
            ]
    propia = cliente_b.get(f"/api/tarjetas/{id_de_b}/resumen?hoy={hoy}")
    assert propia.status_code == 200, propia.text
    fallos += [f"B tarjeta propia: «{m}»" for m in MARCAS_DE_A if m in propia.text]
    assert not fallos, "\n".join(fallos)

    # B sí ve lo suyo: así una respuesta vacía no pasaría por aislada.
    assert MSI_DE_B in cliente_b.get(f"/api/dashboard/gasto-del-mes?hoy={hoy}&anio=2026&mes=10").text
    assert ALIAS_DE_B in cliente_b.get(f"/api/tarjetas/resumen?hoy={hoy}").text
