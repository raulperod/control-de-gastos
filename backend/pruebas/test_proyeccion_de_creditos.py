"""La proyección de créditos sale igual de la base que de los créditos ya cargados."""

from __future__ import annotations

from datetime import date

from app.servicios import servicio_creditos

HOY = date(2026, 9, 1)


def _credito(descripcion: str, pagos: int, primer_pago: str) -> dict:
    return {
        "descripcion": descripcion,
        "tipo": "personal",
        "institucion": "Banco Ficticio",
        "monto_original_centavos": 600_000,
        "num_pagos": pagos,
        "pago_centavos": 600_000 // pagos,
        "periodicidad": "mensual",
        "fecha_primer_pago": primer_pago,
        "dia_pago_1": int(primer_pago[-2:]),
        "forma_pago": "debito",
    }


def _ambas(sesion):
    desde_la_base = servicio_creditos.proyeccion(sesion, hoy=HOY)
    desde_los_creditos = servicio_creditos.proyeccion_de_creditos(
        servicio_creditos.listar(sesion, solo_activos=True, hoy=HOY), hoy=HOY
    )
    return desde_la_base, desde_los_creditos


def test_liquidar_y_despagar_mantienen_las_dos_proyecciones_iguales(cliente, sesion):
    primero = cliente.post("/api/creditos", json=_credito("Préstamo Ejemplo", 6, "2026-09-10")).json()
    segundo = cliente.post("/api/creditos", json=_credito("Préstamo Ejemplo Dos", 3, "2026-10-20")).json()
    assert _ambas(sesion)[0].total_comprometido_centavos == 600_000 * 2

    def comparar(paso: str) -> None:
        desde_la_base, desde_los_creditos = _ambas(sesion)
        assert desde_la_base == desde_los_creditos, paso

    comparar("al inicio")

    servicio_creditos.marcar_pago(sesion, primero["pagos"][0]["id"], True, date(2026, 9, 10), hoy=HOY)
    comparar("con un pago hecho")

    servicio_creditos.liquidar(sesion, segundo["id"], date(2026, 9, 15), hoy=HOY)
    comparar("con un crédito liquidado")
    assert _ambas(sesion)[0].total_comprometido_centavos == 500_000

    # Despagar el único pago hecho del primero lo deja como estaba.
    servicio_creditos.marcar_pago(sesion, primero["pagos"][0]["id"], False, hoy=HOY)
    comparar("con el pago deshecho")
    assert _ambas(sesion)[0].total_comprometido_centavos == 600_000

    # Despagar un pago de un crédito liquidado lo reactiva y vuelve a contar.
    servicio_creditos.marcar_pago(sesion, segundo["pagos"][-1]["id"], False, hoy=HOY)
    comparar("con el crédito liquidado reactivado")
    assert _ambas(sesion)[0].total_comprometido_centavos == 600_000 + 200_000
