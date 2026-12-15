"""Armado del panel principal en una sola respuesta agregada."""

from __future__ import annotations

from datetime import date

from sqlalchemy.orm import Session

from ..dominio.calendario import sumar_meses
from ..esquemas.dashboard import (
    Dashboard,
    DetalleGastoDelMes,
    DetalleIngresosDelMes,
    GastoPorEtiqueta,
    MovimientoDeIngreso,
    MovimientoDelGasto,
    PagoCreditoProximo,
    PagoProximo,
    PuntoEvolucion,
    ResumenDelMes,
    SaldoDeCuenta,
)
from .comunes import etiqueta_periodo, hoy_local, rango_del_mes
from .consultas import (
    ORIGEN_ABONO_CREDITO,
    ORIGEN_CREDITO,
    ORIGEN_GASTO,
    ORIGEN_MSI,
    SalidaDeDinero,
    TotalPorEtiqueta,
    dias_de,
    detalle_gastos_del_mes,
    detalle_ingresos_del_mes,
    gastado_por_etiqueta_de,
    gastos_por_mes_de,
    por_etiqueta_de,
    salidas_del_mes_de,
    salidas_e_ingresos_por_mes,
    sumar_salidas,
)
from . import (
    servicio_creditos,
    servicio_cuentas,
    servicio_metas,
    servicio_msi,
    servicio_presupuestos,
    servicio_recurrentes,
    servicio_respaldo,
)
from .servicio_configuracion import leer_valores, umbrales_de
from .servicio_tarjetas import cargar_movimientos, resumen_de_todas, todas_por_alias

MESES_EVOLUCION = 12
COMPROMISOS_A_MOSTRAR = 6
PRESUPUESTOS_CRITICOS = 3


def _variacion(actual: int, anterior: int) -> float | None:
    """Variación porcentual contra el mes anterior. Nula si no hay base de comparación."""
    if anterior == 0:
        return None
    return round((actual - anterior) * 100 / anterior, 2)


def _resumen_del_mes(
    salidas: list[SalidaDeDinero],
    ingresos_por_mes_: dict[tuple[int, int], int],
    anio: int,
    mes: int,
) -> ResumenDelMes:
    anio_anterior, mes_anterior = sumar_meses(anio, mes, -1)

    ingresos = ingresos_por_mes_.get((anio, mes), 0)
    # Se suman los componentes por separado, en vez del total, para poder enseñar
    # de qué está hecho sin que el desglose y la cifra se separen.
    del_mes = salidas_del_mes_de(salidas, anio, mes)
    directos = sumar_salidas(del_mes, ORIGEN_GASTO)
    mensualidades = sumar_salidas(del_mes, ORIGEN_MSI)
    pagos_credito = sumar_salidas(del_mes, ORIGEN_CREDITO)
    abonos_credito = sumar_salidas(del_mes, ORIGEN_ABONO_CREDITO)
    gastos = directos + mensualidades + pagos_credito + abonos_credito

    ingresos_previos = ingresos_por_mes_.get((anio_anterior, mes_anterior), 0)
    gastos_previos = sumar_salidas(salidas_del_mes_de(salidas, anio_anterior, mes_anterior))

    return ResumenDelMes(
        anio=anio,
        mes=mes,
        etiqueta_periodo=etiqueta_periodo(anio, mes),
        ingresos_centavos=ingresos,
        gastos_centavos=gastos,
        gastos_directos_centavos=directos,
        mensualidades_msi_centavos=mensualidades,
        pagos_credito_centavos=pagos_credito,
        abonos_credito_centavos=abonos_credito,
        balance_centavos=ingresos - gastos,
        ingresos_mes_anterior_centavos=ingresos_previos,
        gastos_mes_anterior_centavos=gastos_previos,
        variacion_gastos_porcentaje=_variacion(gastos, gastos_previos),
        variacion_ingresos_porcentaje=_variacion(ingresos, ingresos_previos),
    )


def _mes_pedido(
    anio: int | None, mes: int | None, hoy: date | None
) -> tuple[int, int]:
    fecha_hoy = hoy or hoy_local()
    return anio or fecha_hoy.year, mes or fecha_hoy.month


def detalle_de_ingresos(
    sesion: Session,
    anio: int | None = None,
    mes: int | None = None,
    hoy: date | None = None,
) -> DetalleIngresosDelMes:
    """Ingreso por ingreso de lo que suma la cifra del mes."""
    anio_pedido, mes_pedido = _mes_pedido(anio, mes, hoy)

    movimientos = [
        MovimientoDeIngreso(
            fecha=m.fecha,
            descripcion=m.descripcion,
            detalle=m.detalle,
            monto_centavos=m.monto_centavos,
        )
        for m in detalle_ingresos_del_mes(sesion, anio_pedido, mes_pedido)
    ]
    return DetalleIngresosDelMes(
        anio=anio_pedido,
        mes=mes_pedido,
        etiqueta_periodo=etiqueta_periodo(anio_pedido, mes_pedido),
        total_centavos=sum(m.monto_centavos for m in movimientos),
        movimientos=movimientos,
    )


def detalle_del_gasto(
    sesion: Session, anio: int | None = None, mes: int | None = None, hoy: date | None = None
) -> DetalleGastoDelMes:
    """Movimiento por movimiento de lo que suma el gasto del mes."""
    anio_pedido, mes_pedido = _mes_pedido(anio, mes, hoy)

    movimientos = [
        MovimientoDelGasto(
            origen=m.origen,
            fecha=m.fecha,
            fecha_pago=m.fecha_pago,
            descripcion=m.descripcion,
            detalle=m.detalle,
            monto_centavos=m.monto_centavos,
        )
        for m in detalle_gastos_del_mes(sesion, anio_pedido, mes_pedido)
    ]
    return DetalleGastoDelMes(
        anio=anio_pedido,
        mes=mes_pedido,
        etiqueta_periodo=etiqueta_periodo(anio_pedido, mes_pedido),
        total_centavos=sum(m.monto_centavos for m in movimientos),
        movimientos=movimientos,
    )


def _gastos_por_etiqueta(totales: list[TotalPorEtiqueta]) -> list[GastoPorEtiqueta]:
    return [
        GastoPorEtiqueta(
            etiqueta_id=t.etiqueta_id,
            nombre=t.nombre,
            color=t.color,
            total_centavos=t.total_centavos,
            porcentaje=t.porcentaje,
        )
        for t in totales
    ]


def _evolucion(
    salidas: list[SalidaDeDinero],
    ingresos_por_mes_: dict[tuple[int, int], int],
    anio: int,
    mes: int,
) -> list[PuntoEvolucion]:
    """Ingresos contra gastos de los últimos doce meses, del más antiguo al reciente."""
    gastos_por_mes = gastos_por_mes_de(salidas)

    puntos: list[PuntoEvolucion] = []
    for desplazamiento in range(MESES_EVOLUCION - 1, -1, -1):
        anio_punto, mes_punto = sumar_meses(anio, mes, -desplazamiento)
        ingresos = ingresos_por_mes_.get((anio_punto, mes_punto), 0)
        gastos = gastos_por_mes.get((anio_punto, mes_punto), 0)
        puntos.append(
            PuntoEvolucion(
                anio=anio_punto,
                mes=mes_punto,
                etiqueta_periodo=etiqueta_periodo(anio_punto, mes_punto),
                ingresos_centavos=ingresos,
                gastos_centavos=gastos,
                balance_centavos=ingresos - gastos,
            )
        )
    return puntos


def construir(
    sesion: Session,
    hoy: date | None = None,
    anio: int | None = None,
    mes: int | None = None,
) -> Dashboard:
    """Arma el panel principal completo.

    `anio` y `mes` eligen el mes que se resume —totales, reparto por etiqueta,
    evolución y presupuestos—. Lo que hay que pagar, lo pendiente y las tarjetas
    se cuentan siempre desde hoy: consultar agosto no hace que se deba otra cosa.
    """
    fecha_hoy = hoy or hoy_local()
    anio_hoy, mes_hoy = fecha_hoy.year, fecha_hoy.month
    if anio is None or mes is None:
        anio, mes = anio_hoy, mes_hoy

    # Una sola lectura de las salidas, de los ingresos y de la configuración para
    # todo lo que depende del mes pedido. El rango arranca en el primer mes de la
    # evolución, que ya cubre el mes anterior que usa la comparación.
    primer_anio, primer_mes = sumar_meses(anio, mes, -(MESES_EVOLUCION - 1))
    desde, _ = rango_del_mes(primer_anio, primer_mes)
    _, hasta = rango_del_mes(anio, mes)
    # Las salidas necesitan los días de todas las tarjetas, y el resumen, las
    # activas: una sola lectura sirve a los dos.
    todas_las_tarjetas = todas_por_alias(sesion)
    salidas, ingresos = salidas_e_ingresos_por_mes(
        sesion, desde, hasta, dias_de(todas_las_tarjetas)
    )
    configuracion = leer_valores(sesion)
    umbrales = umbrales_de(configuracion)
    por_etiqueta = por_etiqueta_de(salidas_del_mes_de(salidas, anio, mes))

    # Los movimientos de todas las tarjetas, no solo de las activas: toda compra MSI
    # cuelga de una tarjeta del mismo dueño (llave foránea obligatoria), así que sus
    # mensualidades son todas las del usuario y sirven también a la proyección.
    movimientos = cargar_movimientos(sesion, [t.id for t in todas_las_tarjetas])
    tarjetas = resumen_de_todas(
        sesion,
        fecha_hoy,
        umbrales=umbrales,
        todas=todas_las_tarjetas,
        movimientos=movimientos,
    )
    pendientes = servicio_recurrentes.obtener_pendientes(sesion, fecha_hoy)
    proyeccion = servicio_msi.proyeccion_de_pendientes(
        [
            (m.fecha_corte, m.monto_centavos)
            for de_la_tarjeta in movimientos.values()
            for m in de_la_tarjeta.mensualidades
            if not m.pagada
        ],
        meses=COMPROMISOS_A_MOSTRAR,
        hoy=fecha_hoy,
    )
    creditos_activos = servicio_creditos.listar(sesion, solo_activos=True, hoy=fecha_hoy)
    proyeccion_creditos = servicio_creditos.proyeccion_de_creditos(
        creditos_activos, meses=COMPROMISOS_A_MOSTRAR, hoy=fecha_hoy
    )

    # Cada tarjeta puede deber dos cosas a la vez: lo que quedó de cortes ya
    # cerrados, que vence antes, y lo que cierra el corte en curso. Se emiten las dos
    # por separado en vez de quedarse con la más urgente, porque van a meses
    # distintos y el panel las separa en «este mes» y «el que viene». Quedarse con
    # una escondía la otra justo cuando había que apartar el dinero.
    pagos_proximos: list[PagoProximo] = []
    for r in tarjetas:
        # Un renglón por corte cerrado, cada uno con su fecha límite. Sumados en
        # uno solo con la fecha del último, dos cortes ya vencidos quedaban en «el
        # mes que viene» sin marca de vencido, justo donde no se ven.
        for corte in r.cortes_pendientes:
            pagos_proximos.append(
                PagoProximo(
                    tarjeta_id=r.tarjeta.id,
                    tarjeta_alias=r.tarjeta.alias,
                    color=r.tarjeta.color,
                    fecha_limite_pago=corte.fecha_limite_pago,
                    dias_restantes=(corte.fecha_limite_pago - fecha_hoy).days,
                    monto_centavos=corte.saldo_centavos,
                    es_saldo_anterior=True,
                    fecha_corte=corte.fecha_corte,
                    vencido=corte.vencido,
                )
            )
        if r.pago_para_no_generar_intereses_centavos > 0:
            pagos_proximos.append(
                PagoProximo(
                    tarjeta_id=r.tarjeta.id,
                    tarjeta_alias=r.tarjeta.alias,
                    color=r.tarjeta.color,
                    fecha_limite_pago=r.fecha_limite_pago,
                    dias_restantes=r.dias_para_limite_pago,
                    monto_centavos=r.pago_para_no_generar_intereses_centavos,
                    es_saldo_anterior=False,
                )
            )
    # El panel solo tiene «este mes» y «el mes que viene». Una tarjeta cuyo día
    # límite de pago cae antes que su día de corte paga el corte en curso dos
    # meses después, y ese pago se colaba en la columna del mes que viene.
    _, fin_del_mes_siguiente = rango_del_mes(*sumar_meses(anio_hoy, mes_hoy, 1))
    pagos_proximos = [p for p in pagos_proximos if p.fecha_limite_pago <= fin_del_mes_siguiente]
    pagos_proximos.sort(key=lambda p: (p.fecha_limite_pago, p.tarjeta_alias))

    # Los pagos de crédito sin registrar: los atrasados y los que vencen de aquí
    # al fin del mes que viene. Los de descuento de nómina van marcados, porque
    # no se pagan a mano.
    pagos_creditos_proximos = sorted(
        (
            PagoCreditoProximo(
                credito_id=credito.id,
                descripcion=credito.descripcion,
                institucion=credito.institucion,
                numero=pago.numero,
                num_pagos=credito.num_pagos,
                fecha_programada=pago.fecha_programada,
                dias_restantes=(pago.fecha_programada - fecha_hoy).days,
                monto_centavos=pago.monto_centavos,
                descuenta_de_nomina=credito.descuenta_de_nomina,
            )
            for credito in creditos_activos
            for pago in credito.pagos
            if not pago.pagado and pago.fecha_programada <= fin_del_mes_siguiente
        ),
        key=lambda p: (p.fecha_programada, p.descripcion, p.numero),
    )

    cuentas = [
        SaldoDeCuenta(
            id=c.id, nombre=c.nombre, tipo=c.tipo, color=c.color, saldo_centavos=c.saldo_centavos
        )
        for c in servicio_cuentas.listar(sesion, fecha_hoy)
    ]

    return Dashboard(
        hoy=fecha_hoy,
        cuentas=cuentas,
        dinero_disponible_centavos=sum(c.saldo_centavos for c in cuentas),
        resumen=_resumen_del_mes(salidas, ingresos, anio, mes),
        gastos_por_etiqueta=_gastos_por_etiqueta(por_etiqueta),
        evolucion=_evolucion(salidas, ingresos, anio, mes),
        tarjetas=tarjetas,
        pagos_proximos=pagos_proximos,
        pagos_creditos_proximos=pagos_creditos_proximos,
        compromisos_msi=proyeccion.meses,
        compromisos_creditos=proyeccion_creditos.meses,
        creditos=creditos_activos,
        ingresos_pendientes=pendientes.ingresos,
        gastos_pendientes=pendientes.gastos,
        presupuestos_criticos=servicio_presupuestos.criticos(
            sesion,
            anio,
            mes,
            PRESUPUESTOS_CRITICOS,
            gastado=gastado_por_etiqueta_de(por_etiqueta),
            umbrales=umbrales,
        ),
        metas=servicio_metas.listar(sesion, incluir_archivadas=False, hoy=fecha_hoy),
        aviso_respaldo=servicio_respaldo.estado_de(configuracion, fecha_hoy),
    )
