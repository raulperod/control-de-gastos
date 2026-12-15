"""Tarjetas de crédito: alta, resumen del periodo, detalle de corte y pagos."""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import Boolean, Integer, cast, func, literal, null, select, union_all
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from ..dominio import movimientos_tarjeta as mov
from ..dominio import msi as dominio_msi
from ..dominio.moneda import centavos_a_texto
from ..dominio.periodos import (
    dias_restantes,
    fecha_limite_pago,
    proximo_corte,
    rango_del_periodo,
    ultimo_corte,
)
from ..dominio.resumen_tarjeta import (
    credito_disponible,
    deuda_utilizada,
    nivel_alerta,
    pago_para_no_generar_intereses,
    pagos_sobrantes_de_cortes_cerrados,
    porcentaje_utilizacion,
    repartir_pagos_entre_cortes,
    saldo_facturado_pendiente,
)
from ..esquemas.catalogos import (
    CorteConSaldo,
    DetallePeriodo,
    GastoPorEtiqueta,
    MovimientoDelPeriodo,
    ResumenTarjeta,
    TarjetaActualizar,
    TarjetaCrear,
    TarjetaLeer,
)
from ..esquemas.credito import PagoTarjetaCrear, PagoTarjetaLeer
from ..modelos import (
    ESTADO_ACTIVA,
    ESTADO_LIQUIDADA,
    CompraMSI,
    Gasto,
    MensualidadMSI,
    PagoTarjeta,
    Tarjeta,
)
from .comunes import (
    ahora,
    error_solicitud,
    error_validacion,
    hoy_local,
    obtener_o_error,
)
from .consultas import repartir_por_etiqueta
from .servicio_configuracion import UmbralesConfigurados, obtener_umbrales
from .servicio_cuentas import cuenta_activa_propia, cuenta_elegida_o_habitual

# Margen dentro del cual dos peticiones idénticas se consideran el mismo envío
# (un doble clic), no dos movimientos distintos.
VENTANA_ANTIDUPLICADO = timedelta(seconds=10)


# ------------------------------------------------------------------ carga de movimientos

_GASTO, _MENSUALIDAD, _PAGO = 0, 1, 2


def cargar_movimientos(
    sesion: Session, tarjeta_ids: list[int]
) -> dict[int, mov.MovimientosDeTarjeta]:
    """Gastos, mensualidades MSI y pagos de las tarjetas, en una sola consulta.

    Las sumas del resumen se hacen en memoria sobre estos movimientos, así que el
    costo no crece con el número de tarjetas ni con los meses de historia. No
    filtra por estado de la compra ni por tarjeta activa: las sumas se hacían
    sobre todo lo cargado y no pagado.
    """
    if not tarjeta_ids:
        return {}

    gastos: dict[int, list[mov.CargoDeTarjeta]] = {t: [] for t in tarjeta_ids}
    mensualidades: dict[int, list[mov.MensualidadDeTarjeta]] = {t: [] for t in tarjeta_ids}
    pagos: dict[int, list[mov.PagoDeTarjeta]] = {t: [] for t in tarjeta_ids}

    sin_valor = cast(null(), Boolean)
    filas = sesion.execute(
        union_all(
            select(
                literal(_GASTO, Integer).label("tipo"),
                Gasto.tarjeta_id,
                Gasto.fecha,
                Gasto.monto_centavos,
                sin_valor,
                sin_valor,
            ).where(Gasto.tarjeta_id.in_(tarjeta_ids)),
            select(
                literal(_MENSUALIDAD, Integer),
                CompraMSI.tarjeta_id,
                MensualidadMSI.fecha_corte,
                MensualidadMSI.monto_centavos,
                MensualidadMSI.pago_tarjeta_id.is_not(None),
                MensualidadMSI.pagada,
            )
            .select_from(MensualidadMSI)
            .join(CompraMSI, MensualidadMSI.compra_msi_id == CompraMSI.id)
            .where(CompraMSI.tarjeta_id.in_(tarjeta_ids)),
            select(
                literal(_PAGO, Integer),
                PagoTarjeta.tarjeta_id,
                PagoTarjeta.fecha,
                PagoTarjeta.monto_centavos,
                sin_valor,
                sin_valor,
            ).where(PagoTarjeta.tarjeta_id.in_(tarjeta_ids)),
        )
    ).all()
    for tipo, tarjeta_id, fecha, monto, cubierta, pagada in filas:
        if tipo == _GASTO:
            gastos[tarjeta_id].append(mov.CargoDeTarjeta(fecha, monto))
        elif tipo == _MENSUALIDAD:
            mensualidades[tarjeta_id].append(
                mov.MensualidadDeTarjeta(fecha, monto, cubierta, pagada)
            )
        else:
            pagos[tarjeta_id].append(mov.PagoDeTarjeta(fecha, monto))

    return {
        t: mov.MovimientosDeTarjeta(
            gastos=tuple(gastos[t]),
            mensualidades=tuple(mensualidades[t]),
            pagos=tuple(pagos[t]),
        )
        for t in tarjeta_ids
    }


# ------------------------------------------------------------------------- catálogo


def listar(sesion: Session, incluir_inactivas: bool = False) -> list[TarjetaLeer]:
    """Tarjetas ordenadas por alias."""
    consulta = select(Tarjeta).order_by(Tarjeta.alias)
    if not incluir_inactivas:
        consulta = consulta.where(Tarjeta.activa.is_(True))
    return [TarjetaLeer.model_validate(t) for t in sesion.scalars(consulta).all()]


def crear(sesion: Session, datos: TarjetaCrear) -> TarjetaLeer:
    """Da de alta una tarjeta de crédito."""
    cuenta_activa_propia(sesion, datos.cuenta_pago_id)
    tarjeta = Tarjeta(**datos.model_dump())
    sesion.add(tarjeta)
    try:
        sesion.commit()
    except IntegrityError as error:
        sesion.rollback()
        raise error_solicitud(f"Ya existe una tarjeta con el alias '{datos.alias}'.") from error
    sesion.refresh(tarjeta)
    return TarjetaLeer.model_validate(tarjeta)


def actualizar(sesion: Session, tarjeta_id: int, datos: TarjetaActualizar) -> TarjetaLeer:
    """Edita una tarjeta.

    Cambiar el día de corte afecta el calendario de las compras a MSI en curso. Solo
    se reprograman las mensualidades **pendientes** y únicamente si la interfaz lo
    pide de forma explícita, tras confirmarlo con el usuario.
    """
    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    dia_corte_anterior = tarjeta.dia_corte

    for campo, valor in datos.model_dump(
        exclude_unset=True,
        exclude={"reprogramar_mensualidades_pendientes", "cuenta_pago_id"},
    ).items():
        if valor is not None:
            setattr(tarjeta, campo, valor)
    if "cuenta_pago_id" in datos.model_fields_set:
        tarjeta.cuenta_pago_id = cuenta_activa_propia(sesion, datos.cuenta_pago_id)

    cambio_dia_corte = tarjeta.dia_corte != dia_corte_anterior
    if cambio_dia_corte and datos.reprogramar_mensualidades_pendientes:
        _reprogramar_mensualidades(sesion, tarjeta)
    elif cambio_dia_corte:
        compras_activas = sesion.scalar(
            select(func.count(CompraMSI.id)).where(
                CompraMSI.tarjeta_id == tarjeta_id, CompraMSI.estado == ESTADO_ACTIVA
            )
        )
        if compras_activas:
            sesion.rollback()
            raise error_solicitud(
                "La tarjeta tiene "
                + (
                    "1 compra a MSI en curso"
                    if compras_activas == 1
                    else f"{compras_activas} compras a MSI en curso"
                )
                + ". Para cambiar el día de corte confirma la reprogramación de las "
                "mensualidades pendientes."
            )

    try:
        sesion.commit()
    except IntegrityError as error:
        sesion.rollback()
        raise error_solicitud(f"Ya existe una tarjeta con el alias '{datos.alias}'.") from error
    sesion.refresh(tarjeta)
    return TarjetaLeer.model_validate(tarjeta)


def _reprogramar_mensualidades(sesion: Session, tarjeta: Tarjeta) -> None:
    """Reasigna la fecha de corte de las mensualidades pendientes de la tarjeta."""
    compras = sesion.scalars(
        select(CompraMSI).where(
            CompraMSI.tarjeta_id == tarjeta.id, CompraMSI.estado == ESTADO_ACTIVA
        )
    ).unique().all()

    for compra in compras:
        calendario = [
            dominio_msi.MensualidadCalculada(
                numero=m.numero,
                monto_centavos=m.monto_centavos,
                fecha_corte=m.fecha_corte,
                pagada=m.pagada,
            )
            for m in compra.mensualidades
        ]
        nuevas_fechas = {
            m.numero: m.fecha_corte
            for m in dominio_msi.recalcular_fechas_corte(calendario, tarjeta.dia_corte)
        }
        for mensualidad in compra.mensualidades:
            if not mensualidad.pagada:
                mensualidad.fecha_corte = nuevas_fechas[mensualidad.numero]


# -------------------------------------------------------------------------- resumen


def saldos_de_cortes_cerrados(
    movimientos: mov.MovimientosDeTarjeta, dia_corte: int, hasta_corte: date
) -> list[tuple[date, int]]:
    """Lo que sigue debiendo cada corte cerrado hasta ``hasta_corte``, inclusive.

    Es el mismo saldo que «Cortes por pagar» muestra por corte: los pagos saldan
    primero el corte más antiguo, así que acotar la fecha no cambia el saldo de los
    cortes anteriores.
    """
    return repartir_pagos_entre_cortes(
        mov.cargos_por_corte_cerrado(movimientos, dia_corte, hasta_corte),
        mov.total_pagos(movimientos),
    )


def resumen(sesion: Session, tarjeta_id: int, hoy: date | None = None) -> ResumenTarjeta:
    """Estado del periodo en curso de una tarjeta."""
    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    return resumen_de_modelo(sesion, tarjeta, hoy)


def resumen_de_modelo(
    sesion: Session,
    tarjeta: Tarjeta,
    hoy: date | None = None,
    *,
    movimientos: mov.MovimientosDeTarjeta | None = None,
    umbrales: UmbralesConfigurados | None = None,
) -> ResumenTarjeta:
    """Igual que :func:`resumen`, pero recibiendo la tarjeta ya cargada.

    Quien resume varias tarjetas pasa ``movimientos`` y ``umbrales`` ya cargados para
    no repetir las consultas por tarjeta.
    """
    fecha_hoy = hoy or hoy_local()
    if umbrales is None:
        umbrales = obtener_umbrales(sesion)
    if movimientos is None:
        movimientos = cargar_movimientos(sesion, [tarjeta.id])[tarjeta.id]

    fecha_corte = proximo_corte(fecha_hoy, tarjeta.dia_corte)
    inicio, fin = rango_del_periodo(fecha_corte, tarjeta.dia_corte)
    limite_pago = fecha_limite_pago(fecha_corte, tarjeta.dia_limite_pago)

    gastos = mov.total_gastos_periodo(movimientos, inicio, fin)
    mensualidades = mov.total_mensualidades_corte(movimientos, fecha_corte)
    pagos = mov.total_pagos_periodo(movimientos, inicio, fin)
    saldo_msi = mov.saldo_msi_pendiente(movimientos)

    # La deuda de la línea se mide sobre todo lo cargado y no pagado, no sobre el
    # periodo: `gastos` y `pagos` de arriba son para el corte, no para la deuda.
    deuda = deuda_utilizada(
        mov.total_gastos_a_credito(movimientos),
        saldo_msi,
        mov.pagos_aplicados_a_gastos(movimientos),
    )
    porcentaje = porcentaje_utilizacion(deuda, tarjeta.limite_credito_centavos)

    # El corte anterior es el día previo al inicio de este periodo. Lo facturado
    # hasta ahí y no pagado se debe ya, no en el corte que viene.
    corte_anterior = inicio - timedelta(days=1)
    facturado_cerrado = mov.cargos_facturados_hasta(movimientos, corte_anterior)
    pagos_totales = mov.total_pagos(movimientos)
    saldo_anterior = saldo_facturado_pendiente(facturado_cerrado, pagos_totales)
    # Los mismos pagos no pueden saldar la deuda vieja y además el corte en curso.
    # Al corte nuevo solo se le abona lo que sobre después de cubrir lo ya
    # facturado; mientras quede saldo anterior, no sobra nada.
    pagos_al_corte = pagos_sobrantes_de_cortes_cerrados(facturado_cerrado, pagos_totales)
    limite_anterior = fecha_limite_pago(corte_anterior, tarjeta.dia_limite_pago)

    # Desglose de ese saldo, para que se vea de qué cortes viene: sin esto, un
    # total que abarca varios cortes cerrados no cuadra con el detalle de uno solo.
    cortes_pendientes = [
        CorteConSaldo(
            fecha_corte=corte,
            fecha_limite_pago=fecha_limite_pago(corte, tarjeta.dia_limite_pago),
            saldo_centavos=saldo,
            vencido=fecha_hoy > fecha_limite_pago(corte, tarjeta.dia_limite_pago),
        )
        for corte, saldo in saldos_de_cortes_cerrados(
            movimientos, tarjeta.dia_corte, corte_anterior
        )
    ]

    # Separar lo vencido de lo que todavía no vence. Juntos bajo «se te pasó la
    # fecha de pago», un corte al corriente se leía como atrasado; y «pago para
    # no generar intereses» apuntaba al ciclo siguiente mientras otro corte
    # vencía antes.
    al_corriente = [corte for corte in cortes_pendientes if not corte.vencido]
    pago_del_corte_en_curso = pago_para_no_generar_intereses(gastos, mensualidades, pagos_al_corte)
    if al_corriente:
        proximo_centavos = al_corriente[0].saldo_centavos
        proximo_fecha: date | None = al_corriente[0].fecha_limite_pago
        proximo_en_curso = False
    elif pago_del_corte_en_curso > 0:
        proximo_centavos, proximo_fecha, proximo_en_curso = pago_del_corte_en_curso, limite_pago, True
    else:
        proximo_centavos, proximo_fecha, proximo_en_curso = None, None, False

    return ResumenTarjeta(
        tarjeta=TarjetaLeer.model_validate(tarjeta),
        fecha_corte_actual=fecha_corte,
        fecha_corte_anterior=corte_anterior,
        inicio_periodo=inicio,
        fecha_limite_pago=limite_pago,
        dias_para_corte=dias_restantes(fecha_hoy, fecha_corte),
        dias_para_limite_pago=dias_restantes(fecha_hoy, limite_pago),
        gastos_periodo_centavos=gastos,
        mensualidades_periodo_centavos=mensualidades,
        pagos_periodo_centavos=pagos,
        pago_para_no_generar_intereses_centavos=pago_del_corte_en_curso,
        saldo_msi_pendiente_centavos=saldo_msi,
        saldo_corte_anterior_centavos=saldo_anterior,
        fecha_limite_pago_anterior=limite_anterior,
        # Vencido si lo está cualquiera de los cortes que se deben, no solo el
        # último: con dos cortes viejos sin pagar y uno al corriente, mirar solo
        # el último pintaba de advertencia una deuda que ya estaba atrasada.
        saldo_anterior_vencido=any(corte.vencido for corte in cortes_pendientes),
        cortes_pendientes=cortes_pendientes,
        saldo_vencido_centavos=sum(c.saldo_centavos for c in cortes_pendientes if c.vencido),
        proximo_pago_centavos=proximo_centavos,
        proximo_pago_fecha=proximo_fecha,
        proximo_pago_dias=dias_restantes(fecha_hoy, proximo_fecha) if proximo_fecha else None,
        proximo_pago_es_corte_en_curso=proximo_en_curso,
        deuda_utilizada_centavos=deuda,
        credito_disponible_centavos=credito_disponible(
            tarjeta.limite_credito_centavos, deuda
        ),
        porcentaje_utilizacion=porcentaje,
        nivel_alerta=nivel_alerta(
            porcentaje, umbrales.utilizacion_medio, umbrales.utilizacion_alto
        ),
    )


def todas_por_alias(sesion: Session) -> list[Tarjeta]:
    """Todas las tarjetas, incluidas las desactivadas, ordenadas por alias."""
    return list(sesion.scalars(select(Tarjeta).order_by(Tarjeta.alias)).all())


def resumen_de_todas(
    sesion: Session,
    hoy: date | None = None,
    *,
    umbrales: UmbralesConfigurados | None = None,
    todas: list[Tarjeta] | None = None,
    movimientos: dict[int, mov.MovimientosDeTarjeta] | None = None,
) -> list[ResumenTarjeta]:
    """Resumen de las tarjetas activas, ordenado por urgencia de pago.

    ``todas`` reutiliza las tarjetas ya leídas con :func:`todas_por_alias`, y
    ``movimientos``, los ya cargados con :func:`cargar_movimientos` (al menos de las
    activas).
    """
    if todas is None:
        tarjetas = sesion.scalars(
            select(Tarjeta).where(Tarjeta.activa.is_(True)).order_by(Tarjeta.alias)
        ).all()
    else:
        tarjetas = [t for t in todas if t.activa]
    if umbrales is None:
        umbrales = obtener_umbrales(sesion)
    if movimientos is None:
        movimientos = cargar_movimientos(sesion, [t.id for t in tarjetas])
    resumenes = [
        resumen_de_modelo(sesion, t, hoy, movimientos=movimientos[t.id], umbrales=umbrales)
        for t in tarjetas
    ]
    return sorted(resumenes, key=lambda r: (r.dias_para_limite_pago, r.dias_para_corte))


def detalle_periodo(
    sesion: Session, tarjeta_id: int, fecha_corte: date
) -> DetallePeriodo:
    """Movimientos que componen un periodo de corte concreto."""
    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    inicio, fin = rango_del_periodo(fecha_corte, tarjeta.dia_corte)
    limite_pago = fecha_limite_pago(fecha_corte, tarjeta.dia_limite_pago)

    gastos = sesion.scalars(
        select(Gasto)
        .where(Gasto.tarjeta_id == tarjeta_id, Gasto.fecha >= inicio, Gasto.fecha <= fin)
        .order_by(Gasto.fecha)
    ).unique().all()

    # La compra se carga por adelantado, con sus etiquetas: abajo se arma la
    # descripción de cada renglón con ``m.compra`` y se reparte por etiqueta, que
    # sin esto dispararía dos consultas por mensualidad.
    mensualidades = sesion.scalars(
        select(MensualidadMSI)
        .join(CompraMSI, MensualidadMSI.compra_msi_id == CompraMSI.id)
        .options(selectinload(MensualidadMSI.compra).selectinload(CompraMSI.etiquetas))
        .where(CompraMSI.tarjeta_id == tarjeta_id, MensualidadMSI.fecha_corte == fecha_corte)
        .order_by(MensualidadMSI.numero)
    ).unique().all()

    pagos = sesion.scalars(
        select(PagoTarjeta)
        .where(
            PagoTarjeta.tarjeta_id == tarjeta_id,
            PagoTarjeta.fecha >= inicio,
            PagoTarjeta.fecha <= fin,
        )
        .order_by(PagoTarjeta.fecha)
    ).all()

    renglones_gastos = [
        MovimientoDelPeriodo(
            tipo="gasto",
            fecha=g.fecha,
            descripcion=g.descripcion,
            monto_centavos=g.monto_centavos,
            referencia_id=g.id,
            es_recurrente=g.gasto_recurrente_id is not None,
        )
        for g in gastos
    ]
    renglones_mensualidades = [
        MovimientoDelPeriodo(
            tipo="mensualidad_msi",
            fecha=m.fecha_corte,
            descripcion=(
                f"{m.compra.descripcion} — mensualidad {m.numero} de {m.compra.num_meses}"
            ),
            monto_centavos=m.monto_centavos,
            referencia_id=m.id,
        )
        for m in mensualidades
    ]
    renglones_pagos = [
        MovimientoDelPeriodo(
            tipo="pago",
            fecha=p.fecha,
            descripcion=p.nota or "Pago a la tarjeta",
            monto_centavos=p.monto_centavos,
            referencia_id=p.id,
        )
        for p in pagos
    ]

    total_gastos = sum(r.monto_centavos for r in renglones_gastos)
    total_mensualidades = sum(r.monto_centavos for r in renglones_mensualidades)
    total_pagos = sum(r.monto_centavos for r in renglones_pagos)

    return DetallePeriodo(
        tarjeta_id=tarjeta_id,
        fecha_corte=fecha_corte,
        inicio_periodo=inicio,
        fecha_limite_pago=limite_pago,
        gastos=renglones_gastos,
        mensualidades=renglones_mensualidades,
        pagos=renglones_pagos,
        total_gastos_centavos=total_gastos,
        total_mensualidades_centavos=total_mensualidades,
        total_pagos_centavos=total_pagos,
        # Lo que el corte facturó, que es justo la suma de los renglones de arriba.
        # Antes aquí se restaban los pagos del periodo y el pie no cuadraba con su
        # propia tabla; cuánto hay que pagar es cosa del resumen, que sabe si esos
        # abonos ya se fueron en cortes anteriores.
        total_cargado_centavos=total_gastos + total_mensualidades,
        # Los pagos quedan fuera del reparto: son abonos a la deuda, no gasto.
        por_etiqueta=[
            GastoPorEtiqueta(
                etiqueta_id=t.etiqueta_id,
                nombre=t.nombre,
                color=t.color,
                total_centavos=t.total_centavos,
                porcentaje=t.porcentaje,
            )
            for t in repartir_por_etiqueta(
                [(list(g.etiquetas), g.monto_centavos) for g in gastos]
                + [
                    (list(m.compra.etiquetas), m.monto_centavos)
                    for m in mensualidades
                ]
            )
        ],
    )


# ---------------------------------------------------------------------------- pagos


def listar_pagos(sesion: Session, tarjeta_id: int) -> list[PagoTarjetaLeer]:
    """Pagos registrados a una tarjeta, del más reciente al más antiguo."""
    obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    pagos = sesion.scalars(
        select(PagoTarjeta)
        .where(PagoTarjeta.tarjeta_id == tarjeta_id)
        .order_by(PagoTarjeta.fecha.desc(), PagoTarjeta.id.desc())
    ).all()

    cubiertas = dict(
        sesion.execute(
            select(MensualidadMSI.pago_tarjeta_id, func.count(MensualidadMSI.id))
            .where(MensualidadMSI.pago_tarjeta_id.is_not(None))
            .group_by(MensualidadMSI.pago_tarjeta_id)
        ).all()
    )

    return [
        PagoTarjetaLeer(
            id=p.id,
            tarjeta_id=p.tarjeta_id,
            fecha=p.fecha,
            monto_centavos=p.monto_centavos,
            nota=p.nota,
            cuenta_id=p.cuenta_id,
            mensualidades_cubiertas=int(cubiertas.get(p.id, 0)),
        )
        for p in pagos
    ]


def registrar_pago(
    sesion: Session, tarjeta_id: int, datos: PagoTarjetaCrear
) -> PagoTarjetaLeer:
    """Registra un pago a la tarjeta.

    Si se pide, marca como pagadas las mensualidades MSI cargadas al corte que se
    está saldando. Todo ocurre en una sola transacción: o se guarda el pago con sus
    mensualidades marcadas, o no se guarda nada.

    Sin ``cuenta_id`` en la petición, el pago sale de la cuenta de pago habitual de
    la tarjeta si sigue activa; con ella en nulo, de ninguna.
    """
    tarjeta = obtener_o_error(sesion, Tarjeta, tarjeta_id, "la tarjeta")
    cuenta_id = cuenta_elegida_o_habitual(sesion, datos, tarjeta.cuenta_pago_id)

    # Un doble clic en el botón no debe registrar dos pagos: si acaba de guardarse
    # uno idéntico, se devuelve ese en lugar de duplicarlo. La ventana es corta
    # para no bloquear dos pagos legítimos del mismo monto el mismo día.
    reciente = sesion.scalar(
        select(PagoTarjeta)
        .where(
            PagoTarjeta.tarjeta_id == tarjeta_id,
            PagoTarjeta.fecha == datos.fecha,
            PagoTarjeta.monto_centavos == datos.monto_centavos,
            PagoTarjeta.nota == datos.nota,
            PagoTarjeta.creada_en >= ahora() - VENTANA_ANTIDUPLICADO,
        )
        .order_by(PagoTarjeta.id.desc())
    )
    if reciente is not None:
        cubiertas_previas = sesion.scalar(
            select(func.count(MensualidadMSI.id)).where(
                MensualidadMSI.pago_tarjeta_id == reciente.id
            )
        )
        return PagoTarjetaLeer(
            id=reciente.id,
            tarjeta_id=reciente.tarjeta_id,
            fecha=reciente.fecha,
            monto_centavos=reciente.monto_centavos,
            nota=reciente.nota,
            cuenta_id=reciente.cuenta_id,
            mensualidades_cubiertas=int(cubiertas_previas or 0),
        )

    hasta = datos.marcar_mensualidades_hasta
    # Se calcula antes de guardar el pago nuevo: lo que tiene que cubrir es lo que
    # se debía sin él.
    pendiente_hasta = 0
    if hasta is not None:
        movimientos = cargar_movimientos(sesion, [tarjeta_id])[tarjeta_id]
        pendiente_hasta = sum(
            saldo
            for _, saldo in saldos_de_cortes_cerrados(movimientos, tarjeta.dia_corte, hasta)
        )

    pago = PagoTarjeta(
        tarjeta_id=tarjeta_id,
        fecha=datos.fecha,
        monto_centavos=datos.monto_centavos,
        nota=datos.nota,
        cuenta_id=cuenta_id,
    )
    sesion.add(pago)
    sesion.flush()  # asigna el identificador sin cerrar la transacción

    cubiertas = 0
    if datos.marcar_mensualidades_del_corte or hasta is not None:
        consulta = (
            select(MensualidadMSI)
            .join(CompraMSI, MensualidadMSI.compra_msi_id == CompraMSI.id)
            .where(
                CompraMSI.tarjeta_id == tarjeta_id,
                MensualidadMSI.pagada.is_(False),
            )
        )
        if hasta is not None:
            consulta = consulta.where(MensualidadMSI.fecha_corte <= hasta)
        else:
            corte = datos.fecha_corte or ultimo_corte(datos.fecha, tarjeta.dia_corte)
            consulta = consulta.where(MensualidadMSI.fecha_corte == corte)
        mensualidades = sesion.scalars(consulta).unique().all()

        # El pago tiene que alcanzar para lo que se va a marcar. Sin esta guarda,
        # un abono simbólico podía marcar mensualidades enteras como pagadas, y
        # como la deuda de la línea confía en esa marca, borraba deuda real: con
        # once pagos de un peso, una compra de $12,000.00 llegaba a reportar
        # $1,000.00 de deuda. No se marca de forma parcial a propósito: elegir
        # cuáles cubrir sería adivinar.
        #
        # Con varios cortes se exige lo que queda pendiente de ellos, no la suma de
        # sus mensualidades: un corte ya pagado sin marcar sus MSI no debe nada, y
        # pedírselas otra vez rechazaba el monto que la pantalla misma precarga.
        if hasta is not None:
            if pendiente_hasta > datos.monto_centavos:
                raise error_validacion(
                    f"El pago no alcanza a cubrir lo pendiente de esos cortes, que "
                    f"suma {centavos_a_texto(pendiente_hasta)}. Captura un monto que "
                    f"lo cubra, o registra el pago sin marcar las mensualidades."
                )
        else:
            a_cubrir = sum(m.monto_centavos for m in mensualidades)
            if a_cubrir > datos.monto_centavos:
                raise error_solicitud(
                    f"El pago no alcanza a cubrir las mensualidades de ese corte, que "
                    f"suman {centavos_a_texto(a_cubrir)}. Registra el pago sin "
                    f"marcarlas, o captura el monto que de verdad cubre esas "
                    f"mensualidades."
                )

        for mensualidad in mensualidades:
            mensualidad.pagada = True
            mensualidad.fecha_pago = datos.fecha
            mensualidad.pago_tarjeta_id = pago.id
            cubiertas += 1

        _actualizar_estado_compras(sesion, {m.compra_msi_id for m in mensualidades})

    sesion.commit()
    sesion.refresh(pago)
    return PagoTarjetaLeer(
        id=pago.id,
        tarjeta_id=pago.tarjeta_id,
        fecha=pago.fecha,
        monto_centavos=pago.monto_centavos,
        nota=pago.nota,
        cuenta_id=pago.cuenta_id,
        mensualidades_cubiertas=cubiertas,
    )


def _actualizar_estado_compras(sesion: Session, compras_ids: set[int]) -> None:
    """Marca como liquidadas las compras cuyas mensualidades ya están todas pagadas."""
    for compra_id in compras_ids:
        compra = sesion.get(CompraMSI, compra_id)
        if compra is None:
            continue
        todas_pagadas = all(m.pagada for m in compra.mensualidades)
        compra.estado = ESTADO_LIQUIDADA if todas_pagadas else ESTADO_ACTIVA


def eliminar_pago(sesion: Session, pago_id: int) -> None:
    """Elimina un pago y revierte las mensualidades que había marcado como pagadas."""
    pago = obtener_o_error(sesion, PagoTarjeta, pago_id, "el pago")

    mensualidades = sesion.scalars(
        select(MensualidadMSI).where(MensualidadMSI.pago_tarjeta_id == pago_id)
    ).unique().all()
    compras_afectadas = {m.compra_msi_id for m in mensualidades}
    for mensualidad in mensualidades:
        mensualidad.pagada = False
        mensualidad.fecha_pago = None
        mensualidad.pago_tarjeta_id = None

    sesion.delete(pago)
    sesion.flush()
    _actualizar_estado_compras(sesion, compras_afectadas)
    sesion.commit()
