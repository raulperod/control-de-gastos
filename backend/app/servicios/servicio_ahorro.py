"""Cajas de ahorro: saldo, movimientos y confirmación del rendimiento.

El rendimiento se **calcula** para proponerlo, pero lo que cuenta como ingreso es lo
que el usuario confirma: el banco redondea, retiene y deposita en fechas que no
siempre son fin de mes. Es el mismo criterio de las plantillas recurrentes, y por la
misma razón: una cifra teórica en el historial deja de cuadrar con el estado de
cuenta y deja de servir para revisar.

Meter o sacar dinero de una caja **no es ingreso ni gasto**: es una transferencia
de ``servicio_cuentas``. Solo el rendimiento genera un ``Ingreso``.

Una caja es una cuenta de tipo ahorro, y a una cuenta le llegan también ingresos,
pagos, gastos, transferencias y ajustes. El rendimiento se calcula sobre el saldo que
da **todo** eso: con solo sus movimientos propios, esta pantalla y la de cuentas
dirían dos saldos distintos de la misma cuenta. Los movimientos se leen una vez por
pantalla, con la misma unión que usa ``servicio_cuentas``, y el saldo de cada día se
saca en memoria.
"""

from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from datetime import date, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..dominio.ahorro import (
    ABONO_DIARIO,
    TIPO_RENDIMIENTO,
    rendimiento_del_mes,
    rendimiento_diario,
)
from ..dominio.calendario import fecha_con_dia_recortado, sumar_meses
from ..esquemas.ahorro import (
    CajaAhorroActualizar,
    CajaAhorroCrear,
    CajaAhorroLeer,
    MovimientoAhorroLeer,
    RendimientoPendiente,
    ResumenAhorro,
)
from ..esquemas.cuentas import MovimientoHistorial
from ..modelos import (
    TIPO_AHORRO,
    TIPO_ENTRADA,
    TIPO_SALIDA,
    Cuenta,
    Ingreso,
    MovimientoCuenta,
)
from ..modelos.movimientos import TIPO_RENDIMIENTO as TIPO_INGRESO_RENDIMIENTO
from . import servicio_cuentas
from .comunes import error_solicitud, hoy_local, obtener_o_error
from .servicio_configuracion import obtener_umbrales

def _a_lectura_de_movimiento(movimiento: MovimientoCuenta) -> MovimientoAhorroLeer:
    return MovimientoAhorroLeer(
        id=movimiento.id,
        fecha=movimiento.fecha,
        tipo=movimiento.tipo,
        monto_centavos=movimiento.monto_centavos,
        nota=movimiento.nota,
        ingreso_id=movimiento.ingreso_id,
    )


@dataclass(frozen=True)
class _Historia:
    """Saldo de una cuenta en cualquier día, armado una vez con todos sus orígenes.

    Con abono diario hace falta el saldo de cada día del periodo; preguntarlo a la
    base día por día serían treinta lecturas por caja. Aquí se ordena una vez y cada
    día se resuelve con una búsqueda binaria.

    Sigue la regla de ``dominio.cuentas.saldo_de_cuenta``: el saldo inicial es el
    del cierre de su fecha y lo de ese día o antes ya va dentro.
    """

    inicial: int
    fecha_inicial: date | None
    movimientos: tuple[MovimientoHistorial, ...]
    fechas: tuple[date, ...]
    acumulados: tuple[int, ...]
    # Desde cuándo hay dinero que rinda; nula si la cuenta no tiene historia.
    primera: date | None

    def al_cierre(self, dia: date) -> int:
        posicion = bisect_right(self.fechas, dia)
        return self.inicial + (self.acumulados[posicion - 1] if posicion else 0)

    def al_amanecer(self, dia: date) -> int:
        """Con lo que amanece el día: el cierre del anterior.

        Antes de la fecha del saldo inicial no se sabe qué había, y contar ahí el
        saldo inicial cobraría intereses por días en que el dinero no estaba.
        """
        if self.fecha_inicial is not None and dia <= self.fecha_inicial:
            return 0
        return self.al_cierre(dia - timedelta(days=1))

    def hasta(self, dia: date) -> list[MovimientoHistorial]:
        return [m for m in self.movimientos if m.fecha <= dia]


def _historia(caja: Cuenta, movimientos: list[MovimientoHistorial]) -> _Historia:
    """Reduce los movimientos de la cuenta a lo que mueve su saldo."""
    fecha_inicial = caja.fecha_saldo_inicial
    cuentan = sorted(
        (m for m in movimientos if fecha_inicial is None or m.fecha > fecha_inicial),
        key=lambda m: m.fecha,
    )
    fechas: list[date] = []
    acumulados: list[int] = []
    corrido = 0
    for movimiento in cuentan:
        if movimiento.sentido == TIPO_ENTRADA:
            corrido += movimiento.monto_centavos
        else:
            corrido -= movimiento.monto_centavos
        fechas.append(movimiento.fecha)
        acumulados.append(corrido)

    arranques = [cuentan[0].fecha] if cuentan else []
    # Sin fecha no se sabe desde cuándo estaba el saldo inicial, pero sí que estaba
    # el día del alta: rinde desde entonces, o desde un movimiento anterior.
    if caja.saldo_inicial_centavos:
        arranques.append(
            fecha_inicial if fecha_inicial is not None else hoy_local(caja.creada_en)
        )
    return _Historia(
        inicial=caja.saldo_inicial_centavos,
        fecha_inicial=fecha_inicial,
        movimientos=tuple(cuentan),
        fechas=tuple(fechas),
        acumulados=tuple(acumulados),
        primera=min(arranques, default=None),
    )


def _historias(sesion: Session, cajas: list[Cuenta]) -> list[tuple[Cuenta, _Historia]]:
    """Cada caja con su historia, con una sola lectura de movimientos para todas."""
    movimientos = servicio_cuentas.movimientos_de_cuentas(sesion, [c.id for c in cajas])
    return [(caja, _historia(caja, movimientos[caja.id])) for caja in cajas]


def _saldo(historia: _Historia, hasta: date) -> int:
    """Saldo de la caja al cierre de una fecha, con todos los orígenes de la cuenta."""
    return historia.al_cierre(hasta)


def _saldo_que_rindio(historia: _Historia, fecha_abono: date) -> int:
    """Saldo que de verdad generó el rendimiento abonado en una fecha.

    Excluye lo movido **el mismo día del abono**: ese dinero no estuvo en la cuenta
    durante el periodo que se está pagando. Contarlo inflaba el rendimiento —
    depositar el día del corte triplicaba la base— y el simulador arrastraba la
    cifra inflada a todos los meses siguientes.
    """
    return max(0, historia.al_amanecer(fecha_abono))


def _dia_de_abono(caja: Cuenta, anio: int, mes: int) -> date:
    """Fecha en que cierra el periodo de un mes para esta caja.

    Con abono mensual es su día configurado, recortado a fin de mes. Con abono
    diario el interés cae todos los días, así que no hay «un día»: el periodo se
    corta el último del mes, que es como lo presenta cualquier estado de cuenta y
    la única forma de que confirmarlo no sean treinta capturas.
    """
    dia = 31 if caja.periodicidad_abono == ABONO_DIARIO else caja.dia_rendimiento
    return fecha_con_dia_recortado(anio, mes, dia)


def _fechas_de_rendimiento(caja: Cuenta, historia: _Historia, hoy: date) -> list[date]:
    """Cierres de periodo que ya pasaron y siguen sin confirmarse, del viejo al nuevo.

    Se calcula al vuelo contra ``ultimo_rendimiento`` y no escribe nada, igual que
    las ocurrencias de una plantilla recurrente. Es idempotente: consultarlo dos
    veces devuelve lo mismo.
    """
    # Antes del primer movimiento no había saldo que rindiera.
    if historia.primera is None:
        return []
    desde = caja.ultimo_rendimiento or historia.primera

    fechas: list[date] = []
    anio, mes = desde.year, desde.month
    while True:
        candidata = _dia_de_abono(caja, anio, mes)
        if candidata > hoy:
            break
        if candidata > desde:
            fechas.append(candidata)
        anio, mes = sumar_meses(anio, mes, 1)
    return fechas


def _saldos_dia_a_dia(historia: _Historia, desde: date, hasta: date) -> list[int]:
    """Saldo con el que amanece cada día del rango, ambos extremos inclusive.

    Hace falta para el abono diario: el interés de cada día se calcula sobre lo que
    hubiera ese día, así que un depósito del 28 solo rinde los días que estuvo. Un
    saldo negativo por capturas fuera de orden se trata como cero, nunca como deuda.
    """
    saldos: list[int] = []
    dia = desde
    while dia <= hasta:
        saldos.append(max(0, historia.al_amanecer(dia)))
        dia += timedelta(days=1)
    return saldos


def _estimar(caja: Cuenta, historia: _Historia, fecha_abono: date, tasa_isr_bps: int):
    """Rendimiento estimado del periodo que cierra en esa fecha.

    Es el único lugar que decide entre el cálculo diario y el mensual, para que la
    pantalla, el listado de pendientes y el simulador no puedan discrepar.
    """
    if caja.periodicidad_abono == ABONO_DIARIO:
        inicio = _inicio_del_periodo(caja, historia, fecha_abono)
        saldos = _saldos_dia_a_dia(historia, inicio, fecha_abono)
        return rendimiento_diario(saldos, caja.tasa_anual_bps, tasa_isr_bps)
    return rendimiento_del_mes(
        _saldo_que_rindio(historia, fecha_abono), caja.tasa_anual_bps, tasa_isr_bps
    )


def _inicio_del_periodo(caja: Cuenta, historia: _Historia, fecha_abono: date) -> date:
    """Primer día que cubre el abono de esa fecha.

    Es el día siguiente al cierre anterior. Sin esto, el primer periodo de una caja
    empezaría el día uno del mes aunque el dinero llegara el 28, y cobraría
    intereses por días en que la cuenta ni existía.
    """
    anterior_anio, anterior_mes = sumar_meses(fecha_abono.year, fecha_abono.month, -1)
    cierre_anterior = _dia_de_abono(caja, anterior_anio, anterior_mes)
    primer_movimiento = historia.primera or fecha_abono
    arranque = caja.ultimo_rendimiento or max(
        cierre_anterior, primer_movimiento - timedelta(days=1)
    )
    return max(cierre_anterior, arranque) + timedelta(days=1)


def _rendimiento_en_curso(
    caja: Cuenta, historia: _Historia, hoy: date, tasa_isr_bps: int
):
    """Lo que la caja lleva generado desde su último cierre y aún no se confirma.

    Una caja que abona todos los días crece todos los días, pero el saldo solo se
    mueve al confirmar y el cierre es mensual: entre el 1 y el 31 la pantalla se
    quedaba quieta y parecía que el dinero no estaba rindiendo. Esto lo enseña sin
    escribir nada, que es la única forma de que la cifra sea verdad y siga siendo
    el usuario quien decide cuándo se registra.

    Solo tiene sentido con abono diario. En una caja que paga una vez al mes no hay
    nada acreditado a media cuenta, y mostrar una fracción sería inventar precisión.
    """
    if caja.periodicidad_abono != ABONO_DIARIO or historia.primera is None:
        return None
    inicio = _inicio_del_periodo(caja, historia, hoy)
    if inicio > hoy:
        return None
    return inicio, _estimar(caja, historia, hoy, tasa_isr_bps)


def _a_lectura(
    caja: Cuenta, historia: _Historia, tasa_isr_bps: int, hoy: date | None = None
) -> CajaAhorroLeer:
    fecha_hoy = hoy or hoy_local()
    saldo = _saldo(historia, fecha_hoy)
    en_curso = _rendimiento_en_curso(caja, historia, fecha_hoy, tasa_isr_bps)
    # Los totales salen de los mismos movimientos que el saldo, para que entrado
    # menos salido más rendido cuadre con él. El saldo inicial cuenta como entrado.
    hasta_hoy = historia.hasta(fecha_hoy)
    rendido = sum(m.monto_centavos for m in hasta_hoy if m.origen == TIPO_RENDIMIENTO)
    entrado = historia.inicial + sum(
        m.monto_centavos
        for m in hasta_hoy
        if m.sentido == TIPO_ENTRADA and m.origen != TIPO_RENDIMIENTO
    )
    salido = sum(m.monto_centavos for m in hasta_hoy if m.sentido == TIPO_SALIDA)
    # El estimado que se enseña es el de un mes típico de 30 días, para que dos
    # cajas se puedan comparar. El de cada periodo real usa los días que toquen.
    if caja.periodicidad_abono == ABONO_DIARIO:
        estimado = rendimiento_diario(
            [max(0, saldo)] * 30, caja.tasa_anual_bps, tasa_isr_bps
        )
    else:
        estimado = rendimiento_del_mes(max(0, saldo), caja.tasa_anual_bps, tasa_isr_bps)
    return CajaAhorroLeer(
        id=caja.id,
        nombre=caja.nombre,
        banco=caja.banco,
        tasa_anual_bps=caja.tasa_anual_bps,
        dia_rendimiento=caja.dia_rendimiento,
        color=caja.color,
        activa=caja.activa,
        periodicidad_abono=caja.periodicidad_abono,
        ultimo_rendimiento=caja.ultimo_rendimiento,
        saldo_centavos=saldo,
        rendimiento_en_curso_centavos=en_curso[1].neto_centavos if en_curso else 0,
        rendimiento_en_curso_desde=en_curso[0] if en_curso else None,
        saldo_estimado_centavos=saldo
        + (en_curso[1].neto_centavos if en_curso else 0),
        total_aportado_centavos=entrado,
        total_retirado_centavos=salido,
        total_rendimiento_centavos=rendido,
        rendimiento_mensual_estimado_centavos=estimado.neto_centavos,
        movimientos=[
            _a_lectura_de_movimiento(m)
            for m in sorted(caja.movimientos, key=lambda m: (m.fecha, m.id), reverse=True)
        ],
    )


def _cajas(sesion: Session, solo_activas: bool = False) -> list[tuple[Cuenta, _Historia]]:
    """Las cuentas de ahorro con su historia; débito y efectivo no rinden."""
    consulta = (
        select(Cuenta)
        .where(Cuenta.tipo == TIPO_AHORRO)
        .options(selectinload(Cuenta.movimientos))
    )
    if solo_activas:
        consulta = consulta.where(Cuenta.activa.is_(True))
    cajas = list(sesion.scalars(consulta.order_by(Cuenta.nombre)).unique().all())
    return _historias(sesion, cajas)


def _caja(sesion: Session, caja_id: int) -> Cuenta:
    """Una cuenta de ahorro propia. Las de otro tipo no existen para esta pantalla."""
    caja = sesion.get(Cuenta, caja_id)
    if caja is None or caja.tipo != TIPO_AHORRO:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No se encontró la caja de ahorro con identificador {caja_id}.",
        )
    return caja


def _leer(sesion: Session, caja: Cuenta, hoy: date | None = None) -> CajaAhorroLeer:
    [(caja, historia)] = _historias(sesion, [caja])
    return _a_lectura(caja, historia, obtener_umbrales(sesion).isr_ahorro_bps, hoy)


def resumen(sesion: Session, hoy: date | None = None) -> ResumenAhorro:
    """Todas las cajas, lo que suman y los rendimientos que faltan por confirmar."""
    fecha_hoy = hoy or hoy_local()
    tasa_isr = obtener_umbrales(sesion).isr_ahorro_bps
    cajas = _cajas(sesion)
    lecturas = [_a_lectura(c, h, tasa_isr, fecha_hoy) for c, h in cajas]

    pendientes: list[RendimientoPendiente] = []
    for caja, historia in cajas:
        if not caja.activa:
            continue
        for fecha in _fechas_de_rendimiento(caja, historia, fecha_hoy):
            # Sobre el saldo que había antes del abono, no sobre el de hoy: lo que
            # se aportó después —o el mismo día— no rindió en ese periodo.
            base = _saldo_que_rindio(historia, fecha)
            estimado = _estimar(caja, historia, fecha, tasa_isr)
            pendientes.append(
                RendimientoPendiente(
                    caja_ahorro_id=caja.id,
                    caja_nombre=caja.nombre,
                    fecha=fecha,
                    saldo_base_centavos=base,
                    bruto_centavos=estimado.bruto_centavos,
                    isr_centavos=estimado.isr_centavos,
                    neto_centavos=estimado.neto_centavos,
                )
            )

    return ResumenAhorro(
        cajas=lecturas,
        saldo_total_centavos=sum(c.saldo_centavos for c in lecturas),
        rendimiento_mensual_estimado_centavos=sum(
            c.rendimiento_mensual_estimado_centavos for c in lecturas if c.activa
        ),
        rendimiento_en_curso_total_centavos=sum(
            c.rendimiento_en_curso_centavos for c in lecturas if c.activa
        ),
        saldo_estimado_total_centavos=sum(c.saldo_estimado_centavos for c in lecturas),
        pendientes=sorted(pendientes, key=lambda p: (p.fecha, p.caja_nombre)),
        tasa_isr_bps=tasa_isr,
    )


def generado_hasta(
    sesion: Session, caja_id: int, fecha: date | None = None
) -> RendimientoPendiente:
    """Lo que la caja lleva generado hasta esa fecha, para cotejarlo antes de guardar.

    Existe porque el importe cambia con el día elegido: si el usuario corta el 20 en
    vez del 18, el cálculo tiene que seguirlo o la cifra propuesta dejaría de
    corresponder a lo que dice arriba.
    """
    [(caja, historia)] = _historias(sesion, [_caja(sesion, caja_id)])
    tasa_isr = obtener_umbrales(sesion).isr_ahorro_bps
    corte = fecha or hoy_local()
    estimado = _estimar(caja, historia, corte, tasa_isr)
    return RendimientoPendiente(
        caja_ahorro_id=caja.id,
        caja_nombre=caja.nombre,
        fecha=corte,
        saldo_base_centavos=max(0, _saldo(historia, corte)),
        bruto_centavos=estimado.bruto_centavos,
        isr_centavos=estimado.isr_centavos,
        neto_centavos=estimado.neto_centavos,
    )


def crear(sesion: Session, datos: CajaAhorroCrear) -> CajaAhorroLeer:
    """Da de alta una caja de ahorro."""
    if sesion.scalar(select(Cuenta).where(Cuenta.nombre == datos.nombre)):
        raise error_solicitud(f"Ya existe una caja de ahorro llamada «{datos.nombre}».")

    caja = Cuenta(
        nombre=datos.nombre,
        banco=datos.banco,
        tasa_anual_bps=datos.tasa_anual_bps,
        periodicidad_abono=datos.periodicidad_abono,
        dia_rendimiento=datos.dia_rendimiento,
        color=datos.color,
    )
    sesion.add(caja)
    sesion.commit()
    sesion.refresh(caja)
    return _leer(sesion, caja)


def actualizar(
    sesion: Session, caja_id: int, datos: CajaAhorroActualizar
) -> CajaAhorroLeer:
    """Edita los datos de una caja. No toca sus movimientos."""
    caja = _caja(sesion, caja_id)

    if datos.nombre is not None and datos.nombre != caja.nombre:
        if sesion.scalar(select(Cuenta).where(Cuenta.nombre == datos.nombre)):
            raise error_solicitud(
                f"Ya existe una caja de ahorro llamada «{datos.nombre}»."
            )
        caja.nombre = datos.nombre

    if datos.banco is not None:
        caja.banco = datos.banco
    if datos.tasa_anual_bps is not None:
        caja.tasa_anual_bps = datos.tasa_anual_bps
    if datos.periodicidad_abono is not None:
        caja.periodicidad_abono = datos.periodicidad_abono
    if datos.dia_rendimiento is not None:
        caja.dia_rendimiento = datos.dia_rendimiento
    if datos.color is not None:
        caja.color = datos.color
    if datos.activa is not None:
        caja.activa = datos.activa

    sesion.commit()
    sesion.refresh(caja)
    return _leer(sesion, caja)


def confirmar_rendimiento(
    sesion: Session,
    caja_id: int,
    fecha: date,
    monto_centavos: int,
    hoy: date | None = None,
) -> CajaAhorroLeer:
    """Registra el rendimiento abonado hasta una fecha.

    Hace dos cosas a la vez, y por eso vive aquí y no en dos llamadas: sube el saldo
    de la caja y registra un ``Ingreso`` de tipo rendimiento. Separarlas dejaría que
    una fallara sin la otra, y el ahorro diría una cosa distinta que el mes.

    **Una caja de abono diario se puede cortar cualquier día.** El banco abona a
    diario y su cifra rara vez coincide al centavo con la calculada, así que hay que
    poder cotejar y ajustar cuando se quiera, sin esperar al cierre de mes. El corte
    cubre desde el último registro hasta la fecha elegida.

    Una caja de abono mensual solo se corta en sus días de abono, y **de la más
    antigua a la más reciente**: ``ultimo_rendimiento`` es una sola marca de agua y
    saltarse una haría desaparecer las anteriores.
    """
    caja = _caja(sesion, caja_id)
    [(_, historia)] = _historias(sesion, [caja])
    fecha_hoy = hoy or hoy_local()
    if monto_centavos < 0:
        raise error_solicitud("El rendimiento confirmado no puede ser negativo.")

    if caja.periodicidad_abono == ABONO_DIARIO:
        if fecha > fecha_hoy:
            raise error_solicitud(
                "No puedes registrar un rendimiento de una fecha futura."
            )
        if historia.primera is None:
            raise error_solicitud(
                "La caja no tiene movimientos: todavía no hay nada que rinda."
            )
        desde = caja.ultimo_rendimiento
        if desde is not None and fecha <= desde:
            raise error_solicitud(
                f"Ya registraste el rendimiento hasta el "
                f"{desde.strftime('%d/%m/%Y')}. Elige una fecha posterior."
            )
        if fecha < historia.primera:
            raise error_solicitud(
                "Esa fecha es anterior al primer movimiento de la caja."
            )
    else:
        pendientes = _fechas_de_rendimiento(caja, historia, fecha)
        if fecha not in pendientes:
            raise error_solicitud(
                "Esa fecha no tiene un rendimiento pendiente de confirmar."
            )
        if fecha != pendientes[0]:
            raise error_solicitud(
                f"Confirma primero el rendimiento del "
                f"{pendientes[0].strftime('%d/%m/%Y')}: se registran del más "
                "antiguo al más reciente."
            )

    # Cero es un resultado legítimo: una caja sin tasa, o una donde la retención se
    # comió el interés, no abona nada. Antes se rechazaba y la caja quedaba
    # atascada, acumulando pendientes que nunca se podían cerrar. Un abono de cero
    # avanza la marca de agua pero **no** genera ingreso: no se ganó nada, y un
    # ingreso de cero pesos ensuciaría el historial sin decir nada.
    ingreso_id = None
    if monto_centavos > 0:
        ingreso = Ingreso(
            fecha=fecha,
            tipo=TIPO_INGRESO_RENDIMIENTO,
            monto_centavos=monto_centavos,
            descripcion=f"Rendimiento de {caja.nombre}",
        )
        sesion.add(ingreso)
        sesion.flush()
        ingreso_id = ingreso.id

        sesion.add(
            MovimientoCuenta(
                cuenta_id=caja.id,
                fecha=fecha,
                tipo=TIPO_RENDIMIENTO,
                monto_centavos=monto_centavos,
                nota=f"Rendimiento hasta el {fecha.strftime('%d/%m/%Y')}",
                ingreso_id=ingreso_id,
            )
        )
    caja.ultimo_rendimiento = fecha
    sesion.commit()
    sesion.refresh(caja)
    return _leer(sesion, caja)


def eliminar_movimiento(sesion: Session, movimiento_id: int) -> CajaAhorroLeer:
    """Elimina un movimiento propio de la caja con lo que depende de él.

    Lo hace ``servicio_cuentas.eliminar_movimiento``: una pata de transferencia se
    lleva la otra y un rendimiento, su ingreso.
    """
    movimiento = obtener_o_error(sesion, MovimientoCuenta, movimiento_id, "el movimiento")
    caja = _caja(sesion, movimiento.cuenta_id)
    servicio_cuentas.eliminar_movimiento(sesion, movimiento_id)
    sesion.refresh(caja)
    return _leer(sesion, caja)
