"""La columna de cuenta en los orígenes: llaves con dueño, restricciones e índices.

Los datos son ficticios. Se prueba en la base misma, sin pasar por la API: las
rutas todavía no reciben la cuenta.
"""

from __future__ import annotations

from datetime import date

import pytest
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError

from app.base_datos import sesion_de
from app.modelos import (
    AbonoCredito,
    Credito,
    Cuenta,
    Gasto,
    GastoRecurrente,
    Ingreso,
    IngresoRecurrente,
    PagoCredito,
    PagoTarjeta,
    Tarjeta,
)
from pruebas.conftest import UUID_B

FECHA = date(2026, 3, 10)
ORIGENES = [
    "gasto",
    "ingreso",
    "gasto_recurrente",
    "ingreso_recurrente",
    "pago_tarjeta",
    "pago_credito",
    "abono_credito",
    "tarjeta",
    "credito",
]


def _cuenta(nombre: str = "Cuenta Ficticia") -> Cuenta:
    return Cuenta(nombre=nombre, banco="Banco Ficticio", tipo="debito")


def _tarjeta(**extra) -> Tarjeta:
    return Tarjeta(
        alias="Tarjeta Ficticia",
        banco="Banco Ficticio",
        dia_corte=10,
        dia_limite_pago=28,
        limite_credito_centavos=5_000_000,
        **extra,
    )


def _credito(**extra) -> Credito:
    return Credito(
        descripcion="Crédito Ficticio",
        tipo="personal",
        monto_original_centavos=1_000_000,
        num_pagos=10,
        pago_centavos=100_000,
        periodicidad="mensual",
        fecha_primer_pago=FECHA,
        dia_pago_1=10,
        forma_pago="debito",
        **extra,
    )


def _origen(sesion, nombre: str, cuenta_id: int):
    """Un ejemplar del origen ``nombre`` apuntando a ``cuenta_id``, sin guardar."""
    if nombre == "gasto":
        return Gasto(
            fecha=FECHA, descripcion="Supermercado Ejemplo", monto_centavos=1_000,
            metodo_pago="debito", cuenta_id=cuenta_id,
        )
    if nombre == "ingreso":
        return Ingreso(fecha=FECHA, tipo="nomina", monto_centavos=1_000, cuenta_id=cuenta_id)
    if nombre == "gasto_recurrente":
        return GastoRecurrente(
            descripcion="Servicio Ficticio", monto_centavos=1_000, periodicidad="mensual",
            dia_cobro=5, metodo_pago="debito", fecha_inicio=FECHA, cuenta_id=cuenta_id,
        )
    if nombre == "ingreso_recurrente":
        return IngresoRecurrente(
            descripcion="Nómina Ficticia", tipo="nomina", monto_centavos=1_000,
            periodicidad="mensual", dia_pago_1=15, fecha_inicio=FECHA, cuenta_id=cuenta_id,
        )
    if nombre == "tarjeta":
        return _tarjeta(cuenta_pago_id=cuenta_id)
    if nombre == "credito":
        return _credito(cuenta_pago_id=cuenta_id)
    if nombre == "pago_tarjeta":
        tarjeta = _tarjeta()
        sesion.add(tarjeta)
        sesion.flush()
        return PagoTarjeta(
            tarjeta_id=tarjeta.id, fecha=FECHA, monto_centavos=1_000, cuenta_id=cuenta_id
        )
    credito = _credito()
    sesion.add(credito)
    sesion.flush()
    if nombre == "pago_credito":
        return PagoCredito(
            credito_id=credito.id, numero=1, monto_centavos=100_000,
            fecha_programada=FECHA, cuenta_id=cuenta_id,
        )
    return AbonoCredito(
        credito_id=credito.id, fecha=FECHA, monto_centavos=1_000, modo="reducir_plazo",
        num_pagos_antes=10, pago_centavos_antes=100_000, capital_antes_centavos=1_000_000,
        cuenta_id=cuenta_id,
    )


@pytest.fixture
def cuenta_de_b(base_limpia):  # noqa: ARG001
    with sesion_de(UUID_B) as sesion_b:
        cuenta = _cuenta("Cuenta Ficticia de B")
        sesion_b.add(cuenta)
        sesion_b.commit()
        return cuenta.id


@pytest.mark.parametrize("origen", ORIGENES)
def test_se_vincula_cuenta_propia(sesion, origen):
    cuenta = _cuenta()
    sesion.add(cuenta)
    sesion.flush()
    sesion.add(_origen(sesion, origen, cuenta.id))
    sesion.flush()


@pytest.mark.parametrize("origen", ORIGENES)
def test_no_se_vincula_cuenta_de_otra_persona(sesion, cuenta_de_b, origen):
    sesion.add(_origen(sesion, origen, cuenta_de_b))
    with pytest.raises(IntegrityError):
        sesion.flush()


@pytest.mark.parametrize("clase", [Gasto, GastoRecurrente])
def test_gasto_con_credito_no_acepta_cuenta(sesion, clase):
    cuenta, tarjeta = _cuenta(), _tarjeta()
    sesion.add_all([cuenta, tarjeta])
    sesion.flush()
    comunes = dict(
        descripcion="Supermercado Ejemplo", monto_centavos=1_000, metodo_pago="credito",
        tarjeta_id=tarjeta.id, cuenta_id=cuenta.id,
    )
    if clase is Gasto:
        movimiento = Gasto(fecha=FECHA, **comunes)
    else:
        movimiento = GastoRecurrente(
            periodicidad="mensual", dia_cobro=5, fecha_inicio=FECHA, **comunes
        )
    sesion.add(movimiento)
    with pytest.raises(IntegrityError, match="credito_no_lleva_cuenta"):
        sesion.flush()


def test_cuenta_con_movimientos_no_se_borra_en_bd(sesion):
    cuenta = _cuenta()
    sesion.add(cuenta)
    sesion.flush()
    sesion.add(_origen(sesion, "gasto", cuenta.id))
    sesion.flush()
    sesion.delete(cuenta)
    with pytest.raises(IntegrityError):
        sesion.flush()


@pytest.mark.parametrize(
    ("tabla", "columna", "indice", "columnas"),
    [
        ("gastos", "cuenta_id", "ix_gastos_cuenta_fecha", ["cuenta_id", "fecha"]),
        ("ingresos", "cuenta_id", "ix_ingresos_cuenta_fecha", ["cuenta_id", "fecha"]),
        ("pagos_tarjeta", "cuenta_id", "ix_pagos_tarjeta_cuenta_fecha", ["cuenta_id", "fecha"]),
        (
            "pagos_credito", "cuenta_id", "ix_pagos_credito_cuenta_fecha_pago",
            ["cuenta_id", "fecha_pago"],
        ),
        ("abonos_credito", "cuenta_id", "ix_abonos_credito_cuenta_fecha", ["cuenta_id", "fecha"]),
        ("gastos_recurrentes", "cuenta_id", None, None),
        ("ingresos_recurrentes", "cuenta_id", None, None),
        ("tarjetas", "cuenta_pago_id", None, None),
        ("creditos", "cuenta_pago_id", None, None),
    ],
)
def test_esquema_de_la_columna_de_cuenta(motor_postgres, tabla, columna, indice, columnas):
    inspector = inspect(motor_postgres)
    nombres = {c["name"]: c for c in inspector.get_columns(tabla, schema="finanzas")}
    assert nombres[columna]["nullable"] is True
    llaves = [
        f
        for f in inspector.get_foreign_keys(tabla, schema="finanzas")
        if f["referred_table"] == "cuentas"
    ]
    assert [f["constrained_columns"] for f in llaves] == [[columna, "usuario_id"]]
    assert llaves[0]["options"]["ondelete"] == "RESTRICT"
    if indice:
        indices = {
            i["name"]: i["column_names"]
            for i in inspector.get_indexes(tabla, schema="finanzas")
        }
        assert indices[indice] == columnas
