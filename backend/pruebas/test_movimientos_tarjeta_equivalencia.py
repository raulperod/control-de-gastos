"""El cargador de movimientos de producción entrega lo que el dominio espera.

Con el escenario de referencia de 24 meses se cargan los movimientos con
``cargar_movimientos``, el mismo que usan los resúmenes. Que el resultado final sea
el de siempre lo fijan las respuestas de referencia.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import event, select

from app.dominio import movimientos_tarjeta as dominio
from app.modelos import Tarjeta
from app.servicios import servicio_msi
from app.servicios.servicio_tarjetas import cargar_movimientos
from pruebas.escenario_referencia import sembrar


def test_el_cargador_entrega_tuplas_con_nombre_de_todas_las_tarjetas(cliente, sesion):
    sembrar(cliente, 24)
    tarjetas = {t.id: t for t in sesion.scalars(select(Tarjeta)).all()}
    assert sorted(tarjetas) == [1, 2, 3, 4]
    assert not tarjetas[4].activa

    cargados = cargar_movimientos(sesion, [1, 2, 3, 4])

    assert sorted(cargados) == [1, 2, 3, 4]
    for tarjeta_id, m in cargados.items():
        assert isinstance(m, dominio.MovimientosDeTarjeta)
        assert m.gastos, tarjeta_id
        assert all(isinstance(g, dominio.CargoDeTarjeta) for g in m.gastos)
        assert all(isinstance(x, dominio.MensualidadDeTarjeta) for x in m.mensualidades)
        assert all(isinstance(p, dominio.PagoDeTarjeta) for p in m.pagos)
        assert all(isinstance(g.fecha, date) and isinstance(g.monto_centavos, int)
                   for g in m.gastos)
        assert all(
            isinstance(x.cubierta_por_pago, bool) and isinstance(x.pagada, bool)
            for x in m.mensualidades
        )


def test_el_cargador_hace_una_consulta_y_ninguna_sin_tarjetas(cliente, sesion):
    sembrar(cliente, 24)
    consultas: list[str] = []

    def _contar(_conexion, _cursor, sentencia, *_resto) -> None:
        # El primer paso de cada sesión fija el usuario para RLS; no es una consulta de datos.
        if "set_config" not in sentencia:
            consultas.append(sentencia)

    motor = sesion.get_bind()
    event.listen(motor, "before_cursor_execute", _contar)
    try:
        cargar_movimientos(sesion, [1, 2, 3, 4])
        assert len(consultas) == 1
        consultas.clear()
        assert cargar_movimientos(sesion, []) == {}
        assert consultas == []
    finally:
        event.remove(motor, "before_cursor_execute", _contar)


def test_los_pagos_vigentes_y_las_tarjetas_sin_movimientos_ajenos(cliente, sesion):
    sembrar(cliente, 24)
    cargados = cargar_movimientos(sesion, [2, 3])
    assert sorted(cargados) == [2, 3]
    assert any(men.cubierta_por_pago for men in cargados[3].mensualidades)
    assert dominio.total_pagos_periodo(cargados[3], date(2026, 11, 1), date(2026, 11, 30)) > 0
    assert dominio.total_pagos_periodo(cargados[2], date(2026, 11, 3), date(2026, 11, 3)) == 100_000


def test_el_escenario_distingue_mensualidades_pagadas_de_cubiertas(cliente, sesion):
    sembrar(cliente, 24)
    sin_pago_ligado = [
        men
        for m in cargar_movimientos(sesion, [1, 2, 3, 4]).values()
        for men in m.mensualidades
        if men.pagada and not men.cubierta_por_pago
    ]
    assert sin_pago_ligado, "el cargador debe conservar las pagadas sin pago ligado"


def test_las_mensualidades_de_todas_las_tarjetas_dan_la_proyeccion_msi(cliente, sesion):
    # El Panel arma la proyección con lo que ya cargó para los resúmenes: debe dar
    # lo mismo que leer las mensualidades no pagadas directamente, incluida la
    # tarjeta inactiva.
    sembrar(cliente, 24)
    hoy = date(2026, 11, 5)
    pendientes = [
        (men.fecha_corte, men.monto_centavos)
        for m in cargar_movimientos(sesion, [1, 2, 3, 4]).values()
        for men in m.mensualidades
        if not men.pagada
    ]
    assert pendientes

    desde_movimientos = servicio_msi.proyeccion_de_pendientes(pendientes, meses=6, hoy=hoy)

    assert desde_movimientos == servicio_msi.proyeccion(sesion, meses=6, hoy=hoy)
    assert desde_movimientos.total_comprometido_centavos > 0
