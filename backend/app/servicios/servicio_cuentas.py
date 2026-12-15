"""Cuentas: saldo al día, historial, transferencias y ajustes.

El saldo **no se guarda**: sale del saldo inicial más todo lo vinculado a la cuenta
—sus movimientos propios, ingresos, gastos, pagos de tarjeta y de crédito, abonos a
capital—, y lo calcula ``dominio.cuentas.saldo_de_cuenta``. Aquí solo se reúnen esos
movimientos, con una sola lectura unida para todas las cuentas: el número de
sentencias no crece con el de cuentas.

Lo que no cuenta, y por qué:

- Un gasto con crédito no lleva cuenta: sale el pago a la tarjeta, no la compra.
- Un pago de crédito con descuento de nómina nunca pasa por la cuenta: el sueldo ya
  llega neto. Su abono a capital sí, porque se paga aparte.
- Un ingreso de rendimiento ya cuenta por su movimiento ``rendimiento``.

Transferencias y ajustes mueven el saldo pero **no son gasto ni ingreso**: viven en
``movimientos_cuenta`` y ``consultas.salidas_de_dinero`` no los lee.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import (
    Integer,
    Select,
    String,
    case,
    cast,
    exists,
    literal,
    null,
    or_,
    select,
    union_all,
    update,
)
from sqlalchemy.orm import Session, aliased

from ..dominio.creditos import FORMA_DESCUENTO_NOMINA
from ..dominio.cuentas import (
    SENTIDO_POR_TIPO,
    TIPO_DEBITO,
    MovimientoDeSaldo,
    ajuste_para,
    saldo_de_cuenta,
    validar_saldo_inicial,
)
from ..dominio.moneda import centavos_a_texto
from ..esquemas.cuentas import (
    AjusteCrear,
    CuentaCrear,
    CuentaEditar,
    CuentaLeer,
    MovimientoHistorial,
    TransferenciaCrear,
)
from ..modelos import (
    TIPO_AHORRO,
    TIPO_ENTRADA,
    TIPO_RENDIMIENTO,
    TIPO_SALIDA,
    AbonoCredito,
    Credito,
    Cuenta,
    Gasto,
    GastoRecurrente,
    Ingreso,
    IngresoRecurrente,
    MovimientoCuenta,
    PagoCredito,
    PagoTarjeta,
    Tarjeta,
)
from ..modelos.movimientos import TIPO_RENDIMIENTO as TIPO_INGRESO_RENDIMIENTO
from .comunes import (
    error_conflicto,
    error_solicitud,
    error_validacion,
    hoy_local,
    obtener_o_error,
)
from .consultas import suma_centavos

FUERA_DE_MIS_CUENTAS = "Fuera de mis cuentas"

_NOMBRES_DE_INGRESO = {"nomina": "Nómina", "bono": "Bono", "trabajo_extra": "Trabajo extra"}
ETIQUETA_DE_AJUSTE = "Ajuste al saldo del banco"


def _texto(valor) -> object:
    return literal(valor, String)


def _nulo(tipo) -> object:
    return cast(null(), tipo)


def _rama(
    orden: int,
    origen,
    *,
    id_,
    cuenta_id,
    fecha,
    sentido,
    monto,
    descripcion,
    nota=None,
    transferencia=None,
    contraparte=None,
) -> Select:
    """Un ``select`` con las columnas comunes a todas las ramas de la unión."""
    return select(
        literal(orden, Integer).label("orden"),
        (origen if not isinstance(origen, str) else _texto(origen)).label("origen"),
        id_.label("id"),
        cuenta_id.label("cuenta_id"),
        fecha.label("fecha"),
        (sentido if not isinstance(sentido, str) else _texto(sentido)).label("sentido"),
        monto.label("monto_centavos"),
        descripcion.label("descripcion"),
        (nota if nota is not None else _nulo(String)).label("nota"),
        (transferencia if transferencia is not None else _nulo(String)).label(
            "transferencia"
        ),
        (contraparte if contraparte is not None else _nulo(String)).label("contraparte"),
    )


def _ramas(cuentas: list[int] | None, hasta: date | None) -> list[Select]:
    """Cada origen que mueve el saldo, reducido a las mismas columnas.

    ``cuentas`` limita a esas cuentas (``None``: todas las que tengan una).
    """

    def de_las_cuentas(columna):
        return columna.is_not(None) if cuentas is None else columna.in_(cuentas)

    def hasta_la_fecha(columna):
        return [] if hasta is None else [columna <= hasta]

    pareja = aliased(MovimientoCuenta)
    cuenta_pareja = aliased(Cuenta)
    entradas = [tipo for tipo, sentido in SENTIDO_POR_TIPO.items() if sentido == TIPO_ENTRADA]
    propios = (
        _rama(
            1,
            MovimientoCuenta.tipo,
            id_=MovimientoCuenta.id,
            cuenta_id=MovimientoCuenta.cuenta_id,
            fecha=MovimientoCuenta.fecha,
            sentido=case(
                (MovimientoCuenta.tipo.in_(entradas), _texto(TIPO_ENTRADA)),
                else_=_texto(TIPO_SALIDA),
            ),
            monto=MovimientoCuenta.monto_centavos,
            descripcion=_nulo(String),
            nota=MovimientoCuenta.nota,
            transferencia=MovimientoCuenta.transferencia,
            contraparte=cuenta_pareja.nombre,
        )
        .select_from(MovimientoCuenta)
        .outerjoin(
            pareja,
            (pareja.transferencia == MovimientoCuenta.transferencia)
            & (pareja.id != MovimientoCuenta.id),
        )
        .outerjoin(cuenta_pareja, cuenta_pareja.id == pareja.cuenta_id)
        .where(
            de_las_cuentas(MovimientoCuenta.cuenta_id),
            *hasta_la_fecha(MovimientoCuenta.fecha),
        )
    )
    ingresos = _rama(
        0,
        "ingreso",
        id_=Ingreso.id,
        cuenta_id=Ingreso.cuenta_id,
        fecha=Ingreso.fecha,
        sentido=TIPO_ENTRADA,
        monto=Ingreso.monto_centavos,
        descripcion=Ingreso.descripcion,
        nota=Ingreso.tipo,
    ).where(
        de_las_cuentas(Ingreso.cuenta_id),
        Ingreso.tipo != TIPO_INGRESO_RENDIMIENTO,
        *hasta_la_fecha(Ingreso.fecha),
    )
    gastos = _rama(
        2,
        "gasto",
        id_=Gasto.id,
        cuenta_id=Gasto.cuenta_id,
        fecha=Gasto.fecha,
        sentido=TIPO_SALIDA,
        monto=Gasto.monto_centavos,
        descripcion=Gasto.descripcion,
    ).where(de_las_cuentas(Gasto.cuenta_id), *hasta_la_fecha(Gasto.fecha))
    pagos_tarjeta = (
        _rama(
            3,
            "pago_tarjeta",
            id_=PagoTarjeta.id,
            cuenta_id=PagoTarjeta.cuenta_id,
            fecha=PagoTarjeta.fecha,
            sentido=TIPO_SALIDA,
            monto=PagoTarjeta.monto_centavos,
            descripcion=_texto("Pago a tarjeta ") + Tarjeta.alias,
        )
        .select_from(PagoTarjeta)
        .join(Tarjeta, PagoTarjeta.tarjeta_id == Tarjeta.id)
        .where(de_las_cuentas(PagoTarjeta.cuenta_id), *hasta_la_fecha(PagoTarjeta.fecha))
    )
    # Cuentan el día en que se pagaron, no el programado.
    pagos_credito = (
        _rama(
            4,
            "pago_credito",
            id_=PagoCredito.id,
            cuenta_id=PagoCredito.cuenta_id,
            fecha=PagoCredito.fecha_pago,
            sentido=TIPO_SALIDA,
            monto=PagoCredito.monto_centavos,
            descripcion=_texto("Pago de ") + Credito.descripcion,
        )
        .select_from(PagoCredito)
        .join(Credito, PagoCredito.credito_id == Credito.id)
        .where(
            de_las_cuentas(PagoCredito.cuenta_id),
            PagoCredito.pagado.is_(True),
            PagoCredito.fecha_pago.is_not(None),
            Credito.forma_pago != FORMA_DESCUENTO_NOMINA,
            *hasta_la_fecha(PagoCredito.fecha_pago),
        )
    )
    # Sin excluir el descuento de nómina: el abono se paga aparte del sueldo.
    abonos = (
        _rama(
            5,
            "abono_credito",
            id_=AbonoCredito.id,
            cuenta_id=AbonoCredito.cuenta_id,
            fecha=AbonoCredito.fecha,
            sentido=TIPO_SALIDA,
            monto=AbonoCredito.monto_centavos,
            descripcion=_texto("Abono a capital: ") + Credito.descripcion,
        )
        .select_from(AbonoCredito)
        .join(Credito, AbonoCredito.credito_id == Credito.id)
        .where(de_las_cuentas(AbonoCredito.cuenta_id), *hasta_la_fecha(AbonoCredito.fecha))
    )
    return [ingresos, propios, gastos, pagos_tarjeta, pagos_credito, abonos]


def _saldos_de(sesion: Session, cuentas: Iterable[Cuenta], hoy: date) -> dict[int, int]:
    """Saldo al cierre de ``hoy`` de cada cuenta, con una sola sentencia.

    Se agrega por día y sentido en la base; la regla de qué cuenta la aplica el
    dominio, para que no haya dos versiones de ella.
    """
    cuentas = list(cuentas)
    if not cuentas:
        return {}
    union = union_all(*_ramas([c.id for c in cuentas], hoy)).subquery()
    filas = sesion.execute(
        select(
            union.c.cuenta_id,
            union.c.fecha,
            union.c.sentido,
            suma_centavos(union.c.monto_centavos).label("monto_centavos"),
        ).group_by(union.c.cuenta_id, union.c.fecha, union.c.sentido)
    ).all()
    movimientos: dict[int, list[MovimientoDeSaldo]] = defaultdict(list)
    for fila in filas:
        movimientos[fila.cuenta_id].append(
            MovimientoDeSaldo(fila.fecha, fila.monto_centavos, fila.sentido)
        )
    return {
        c.id: saldo_de_cuenta(
            c.saldo_inicial_centavos, c.fecha_saldo_inicial, movimientos[c.id], hoy
        )
        for c in cuentas
    }


def saldos(sesion: Session, hoy: date | None = None) -> dict[int, int]:
    """Saldo de hoy de cada cuenta, activa o no. Dos sentencias, haya las que haya."""
    return _saldos_de(sesion, sesion.scalars(select(Cuenta)).all(), hoy or hoy_local())


def _lectura(cuenta: Cuenta, saldo: int) -> CuentaLeer:
    es_ahorro = cuenta.tipo == TIPO_AHORRO
    return CuentaLeer(
        id=cuenta.id,
        nombre=cuenta.nombre,
        banco=cuenta.banco,
        tipo=cuenta.tipo,
        color=cuenta.color,
        activa=cuenta.activa,
        principal=cuenta.principal,
        saldo_inicial_centavos=cuenta.saldo_inicial_centavos,
        fecha_saldo_inicial=cuenta.fecha_saldo_inicial,
        saldo_centavos=saldo,
        tasa_anual_bps=cuenta.tasa_anual_bps if es_ahorro else None,
        periodicidad_abono=cuenta.periodicidad_abono if es_ahorro else None,
        dia_rendimiento=cuenta.dia_rendimiento if es_ahorro else None,
    )


def _leer_una(sesion: Session, cuenta: Cuenta, hoy: date | None = None) -> CuentaLeer:
    fecha = hoy or hoy_local()
    return _lectura(cuenta, _saldos_de(sesion, [cuenta], fecha)[cuenta.id])


def listar(
    sesion: Session, hoy: date | None = None, incluir_inactivas: bool = False
) -> list[CuentaLeer]:
    """Las cuentas con su saldo de hoy: la principal primero y luego por nombre."""
    consulta = select(Cuenta).order_by(
        Cuenta.activa.desc(), Cuenta.principal.desc(), Cuenta.nombre
    )
    if not incluir_inactivas:
        consulta = consulta.where(Cuenta.activa.is_(True))
    cuentas = list(sesion.scalars(consulta).all())
    por_cuenta = _saldos_de(sesion, cuentas, hoy or hoy_local())
    return [_lectura(c, por_cuenta[c.id]) for c in cuentas]


def _validar_saldo_inicial(tipo: str, centavos: int) -> None:
    try:
        validar_saldo_inicial(tipo, centavos)
    except (TypeError, ValueError) as error:
        raise error_validacion(str(error)) from None


def _validar_nombre_libre(sesion: Session, nombre: str, cuenta_id: int | None = None) -> None:
    consulta = select(Cuenta.id).where(Cuenta.nombre == nombre)
    if cuenta_id is not None:
        consulta = consulta.where(Cuenta.id != cuenta_id)
    if sesion.scalar(consulta) is not None:
        raise error_solicitud(f"Ya existe una cuenta llamada «{nombre}».")


def _quitar_otra_principal(sesion: Session, cuenta_id: int | None = None) -> None:
    """Solo hay una principal: marcar otra le quita la marca a la anterior."""
    consulta = update(Cuenta).where(Cuenta.principal.is_(True))
    if cuenta_id is not None:
        consulta = consulta.where(Cuenta.id != cuenta_id)
    sesion.execute(consulta.values(principal=False))
    sesion.flush()


def _exigir_debito_para_principal(tipo: str) -> None:
    if tipo != TIPO_DEBITO:
        raise error_validacion("Solo una cuenta de nómina o débito puede ser la principal.")


def _validar_fecha_saldo_inicial(fecha: date | None, hoy: date | None) -> None:
    # Un saldo inicial futuro todavía no existe, y la cuenta ignoraría todo lo que
    # pase hasta esa fecha.
    if fecha is not None and fecha > (hoy or hoy_local()):
        raise error_validacion("La fecha del saldo inicial no puede ser futura.")


def crear(sesion: Session, datos: CuentaCrear, hoy: date | None = None) -> CuentaLeer:
    """Da de alta una cuenta con su saldo al cierre de una fecha."""
    _validar_saldo_inicial(datos.tipo, datos.saldo_inicial_centavos)
    _validar_fecha_saldo_inicial(datos.fecha_saldo_inicial, hoy)
    if datos.principal:
        _exigir_debito_para_principal(datos.tipo)
    _validar_nombre_libre(sesion, datos.nombre)
    if datos.principal:
        _quitar_otra_principal(sesion)

    cuenta = Cuenta(
        nombre=datos.nombre,
        banco=datos.banco,
        tipo=datos.tipo,
        color=datos.color,
        saldo_inicial_centavos=datos.saldo_inicial_centavos,
        fecha_saldo_inicial=datos.fecha_saldo_inicial,
        principal=datos.principal,
    )
    if datos.tipo == TIPO_AHORRO:
        cuenta.tasa_anual_bps = datos.tasa_anual_bps
        cuenta.periodicidad_abono = datos.periodicidad_abono
        cuenta.dia_rendimiento = datos.dia_rendimiento
    sesion.add(cuenta)
    sesion.commit()
    sesion.refresh(cuenta)
    return _leer_una(sesion, cuenta)


def actualizar(
    sesion: Session, cuenta_id: int, datos: CuentaEditar, hoy: date | None = None
) -> CuentaLeer:
    """Edita los datos de una cuenta. No toca sus movimientos."""
    cuenta = obtener_o_error(sesion, Cuenta, cuenta_id, "la cuenta")
    enviados = datos.model_fields_set

    if datos.nombre is not None and datos.nombre != cuenta.nombre:
        _validar_nombre_libre(sesion, datos.nombre, cuenta.id)
        cuenta.nombre = datos.nombre
    if datos.banco is not None:
        cuenta.banco = datos.banco
    if datos.color is not None:
        cuenta.color = datos.color
    if datos.saldo_inicial_centavos is not None:
        _validar_saldo_inicial(cuenta.tipo, datos.saldo_inicial_centavos)
        cuenta.saldo_inicial_centavos = datos.saldo_inicial_centavos
    if "fecha_saldo_inicial" in enviados:
        _validar_fecha_saldo_inicial(datos.fecha_saldo_inicial, hoy)
        cuenta.fecha_saldo_inicial = datos.fecha_saldo_inicial
    if datos.activa is not None:
        cuenta.activa = datos.activa
    if cuenta.tipo == TIPO_AHORRO:
        if datos.tasa_anual_bps is not None:
            cuenta.tasa_anual_bps = datos.tasa_anual_bps
        if datos.periodicidad_abono is not None:
            cuenta.periodicidad_abono = datos.periodicidad_abono
        if datos.dia_rendimiento is not None:
            cuenta.dia_rendimiento = datos.dia_rendimiento

    if datos.principal:
        _exigir_debito_para_principal(cuenta.tipo)
        if not cuenta.activa:
            raise error_validacion("Una cuenta desactivada no puede ser la principal.")
        if not cuenta.principal:
            _quitar_otra_principal(sesion, cuenta.id)
            cuenta.principal = True
    elif datos.principal is False or not cuenta.activa:
        cuenta.principal = False

    sesion.commit()
    sesion.refresh(cuenta)
    return _leer_una(sesion, cuenta)


def _tiene_referencias(sesion: Session, cuenta_id: int) -> bool:
    """Si algo apunta a la cuenta: un movimiento, un pago o una cuenta habitual."""
    referencias = [
        MovimientoCuenta.cuenta_id,
        Ingreso.cuenta_id,
        Gasto.cuenta_id,
        PagoTarjeta.cuenta_id,
        PagoCredito.cuenta_id,
        AbonoCredito.cuenta_id,
        GastoRecurrente.cuenta_id,
        IngresoRecurrente.cuenta_id,
        Tarjeta.cuenta_pago_id,
        Credito.cuenta_pago_id,
    ]
    return bool(
        sesion.scalar(select(or_(*(exists().where(c == cuenta_id) for c in referencias))))
    )


def accion_al_eliminar(sesion: Session, cuenta_id: int) -> str:
    """Lo que haría ``eliminar_o_desactivar``: ``"borrar"`` o ``"desactivar"``.

    Existe para que la confirmación diga lo que va a pasar antes de que pase.
    """
    cuenta = obtener_o_error(sesion, Cuenta, cuenta_id, "la cuenta")
    return "desactivar" if _tiene_referencias(sesion, cuenta.id) else "borrar"


def eliminar_o_desactivar(sesion: Session, cuenta_id: int) -> None:
    """Borra una cuenta sin historia; si algo la usa, solo la desactiva.

    Desactivada deja de ofrecerse, pero sus movimientos siguen en el historial y en
    el saldo: borrarla movería meses ya revisados.
    """
    cuenta = obtener_o_error(sesion, Cuenta, cuenta_id, "la cuenta")
    if _tiene_referencias(sesion, cuenta.id):
        cuenta.activa = False
        cuenta.principal = False
    else:
        sesion.delete(cuenta)
    sesion.commit()


def _cuenta_activa(sesion: Session, cuenta_id: int) -> Cuenta:
    cuenta = sesion.get(Cuenta, cuenta_id)
    if cuenta is None or not cuenta.activa:
        raise error_validacion("La cuenta elegida no existe o está desactivada.")
    return cuenta


def cuenta_activa_propia(sesion: Session, cuenta_id: int | None) -> int | None:
    """Valida la cuenta que otro servicio va a vincular: propia y activa."""
    if cuenta_id is None:
        return None
    return _cuenta_activa(sesion, cuenta_id).id


def cuenta_heredable(sesion: Session, cuenta_id: int | None) -> int | None:
    """La cuenta habitual de una tarjeta, un crédito o una plantilla, si sigue activa.

    A diferencia de ``cuenta_activa_propia``, una desactivada no es un error: nadie
    la eligió para este movimiento, así que simplemente no se hereda.
    """
    if cuenta_id is None:
        return None
    cuenta = sesion.get(Cuenta, cuenta_id)
    return cuenta.id if cuenta is not None and cuenta.activa else None


def cuenta_elegida_o_habitual(
    sesion: Session, datos, habitual_id: int | None
) -> int | None:
    """La ``cuenta_id`` que trae ``datos`` si la trae (nula incluida); si no, la habitual."""
    if "cuenta_id" in datos.model_fields_set:
        return cuenta_activa_propia(sesion, datos.cuenta_id)
    return cuenta_heredable(sesion, habitual_id)


def _descripcion(fila) -> str:
    if fila.origen == "ingreso":
        return fila.descripcion or _NOMBRES_DE_INGRESO.get(fila.nota, "Ingreso")
    if fila.origen in (TIPO_ENTRADA, TIPO_SALIDA):
        if fila.contraparte is None:
            base = "Entrada" if fila.origen == TIPO_ENTRADA else "Salida"
            base = f"{base} {FUERA_DE_MIS_CUENTAS.lower()}"
        elif fila.origen == TIPO_ENTRADA:
            base = f"Transferencia desde {fila.contraparte}"
        else:
            base = f"Transferencia a {fila.contraparte}"
        return f"{base}: {fila.nota}" if fila.nota else base
    if fila.origen == TIPO_RENDIMIENTO:
        return fila.nota or "Rendimiento"
    if fila.origen in ("ajuste_a_favor", "ajuste_en_contra"):
        return f"{ETIQUETA_DE_AJUSTE}: {fila.nota}" if fila.nota else ETIQUETA_DE_AJUSTE
    return fila.descripcion


def movimientos_de_cuentas(
    sesion: Session, cuentas: Iterable[int], hasta: date | None = None
) -> dict[int, list[MovimientoHistorial]]:
    """Lo que movió cada cuenta, del más antiguo al más reciente, en una sola lectura.

    Toda cuenta pedida tiene su lista, aunque quede vacía.
    """
    ids = list(cuentas)
    historial: dict[int, list[MovimientoHistorial]] = {cuenta_id: [] for cuenta_id in ids}
    if not ids:
        return historial
    union = union_all(*_ramas(ids, hasta)).subquery()
    filas = sesion.execute(
        select(union).order_by(union.c.fecha, union.c.orden, union.c.id)
    ).all()
    for fila in filas:
        contraparte = ""
        if fila.origen in (TIPO_ENTRADA, TIPO_SALIDA):
            contraparte = fila.contraparte or FUERA_DE_MIS_CUENTAS
        historial[fila.cuenta_id].append(
            MovimientoHistorial(
                id=fila.id,
                origen=fila.origen,
                fecha=fila.fecha,
                descripcion=_descripcion(fila),
                sentido=fila.sentido,
                monto_centavos=fila.monto_centavos,
                transferencia=fila.transferencia,
                contraparte=contraparte,
            )
        )
    return historial


def movimientos_de_cuenta(
    sesion: Session, cuenta_id: int, hasta: date | None = None
) -> list[MovimientoHistorial]:
    """Todo lo que movió la cuenta, del más antiguo al más reciente.

    Funciona también con una cuenta desactivada: su historia sigue siendo verdad.
    """
    obtener_o_error(sesion, Cuenta, cuenta_id, "la cuenta")
    return movimientos_de_cuentas(sesion, [cuenta_id], hasta)[cuenta_id]


def transferir(sesion: Session, datos: TransferenciaCrear, hoy: date | None = None) -> None:
    """Mueve dinero entre cuentas propias, o desde o hacia fuera de ellas.

    Las dos patas comparten un identificador de transferencia: se borran juntas.
    """
    if datos.origen_id is None and datos.destino_id is None:
        raise error_validacion("Elige la cuenta de origen, la de destino o las dos.")
    if datos.origen_id == datos.destino_id:
        raise error_validacion("El origen y el destino no pueden ser la misma cuenta.")
    origen = _cuenta_activa(sesion, datos.origen_id) if datos.origen_id is not None else None
    destino = (
        _cuenta_activa(sesion, datos.destino_id) if datos.destino_id is not None else None
    )

    for cuenta in (origen, destino):
        # Una pata que no cuenta, porque cae dentro del saldo inicial, movería el
        # dinero disponible con algo que no es gasto ni ingreso.
        if (
            cuenta is not None
            and cuenta.fecha_saldo_inicial is not None
            and datos.fecha <= cuenta.fecha_saldo_inicial
        ):
            raise error_validacion(
                f"La cuenta «{cuenta.nombre}» empieza con su saldo del "
                f"{cuenta.fecha_saldo_inicial.strftime('%d/%m/%Y')}: elige una fecha "
                "posterior."
            )

    if origen is not None and origen.tipo != TIPO_DEBITO:
        # Se mira el saldo de hoy o el del día de la salida, el que sea posterior: en
        # ahorro y efectivo no puede salir dinero que no está.
        fecha_hoy = hoy or hoy_local()
        saldo = _saldos_de(sesion, [origen], max(fecha_hoy, datos.fecha))[origen.id]
        if datos.monto_centavos > saldo:
            raise error_conflicto(
                f"No hay saldo suficiente en «{origen.nombre}»: tiene "
                f"{centavos_a_texto(saldo)}."
            )

    identificador = str(uuid.uuid4())
    for cuenta, tipo in ((origen, TIPO_SALIDA), (destino, TIPO_ENTRADA)):
        if cuenta is not None:
            sesion.add(
                MovimientoCuenta(
                    cuenta_id=cuenta.id,
                    fecha=datos.fecha,
                    tipo=tipo,
                    monto_centavos=datos.monto_centavos,
                    nota=datos.nota,
                    transferencia=identificador,
                )
            )
    sesion.commit()


def eliminar_transferencia(sesion: Session, transferencia: str) -> None:
    """Borra las dos patas de una transferencia: una sola descuadraría ambas cuentas."""
    patas = sesion.scalars(
        select(MovimientoCuenta).where(MovimientoCuenta.transferencia == transferencia)
    ).all()
    if not patas:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="No se encontró la transferencia."
        )
    for pata in patas:
        sesion.delete(pata)
    sesion.commit()


def _quitar_rendimiento(sesion: Session, movimiento: MovimientoCuenta) -> None:
    """Prepara el borrado de un rendimiento: su ingreso y la marca de agua.

    Se borran del más reciente al más antiguo, por la misma razón por la que se
    confirman al revés: ``ultimo_rendimiento`` es una sola marca de agua. Borrar uno
    de en medio la dejaba en el más nuevo que quedaba, y el mes borrado no volvía a
    ofrecerse: desaparecía del sistema sin aviso.
    """
    cuenta = obtener_o_error(sesion, Cuenta, movimiento.cuenta_id, "la cuenta")
    otras = sesion.scalars(
        select(MovimientoCuenta.fecha).where(
            MovimientoCuenta.cuenta_id == cuenta.id,
            MovimientoCuenta.tipo == TIPO_RENDIMIENTO,
            MovimientoCuenta.id != movimiento.id,
        )
    ).all()
    posteriores = [fecha for fecha in otras if fecha > movimiento.fecha]
    if posteriores:
        raise error_solicitud(
            f"Elimina primero el rendimiento del "
            f"{max(posteriores).strftime('%d/%m/%Y')}: se borran del más "
            "reciente al más antiguo."
        )

    # Dejar el ingreso vivo haría que un mes siguiera contando dinero pasivo que ya
    # no existe en ninguna cuenta.
    if movimiento.ingreso_id is not None:
        ingreso = sesion.get(Ingreso, movimiento.ingreso_id)
        if ingreso is not None:
            sesion.delete(ingreso)

    # La marca retrocede al anterior que quede, así el borrado vuelve a ofrecerse
    # como pendiente en vez de perderse.
    anteriores = [fecha for fecha in otras if fecha < movimiento.fecha]
    cuenta.ultimo_rendimiento = max(anteriores) if anteriores else None


def eliminar_movimiento(sesion: Session, movimiento_id: int) -> None:
    """Borra un movimiento propio de una cuenta con lo que depende de él.

    Una pata de transferencia se lleva la otra; un rendimiento, su ingreso.
    """
    movimiento = obtener_o_error(sesion, MovimientoCuenta, movimiento_id, "el movimiento")
    if movimiento.tipo == TIPO_RENDIMIENTO:
        _quitar_rendimiento(sesion, movimiento)
    if movimiento.transferencia is not None:
        eliminar_transferencia(sesion, movimiento.transferencia)
        return
    sesion.delete(movimiento)
    sesion.commit()


def ajustar(
    sesion: Session, cuenta_id: int, datos: AjusteCrear, hoy: date | None = None
) -> CuentaLeer:
    """Cuadra la cuenta con el saldo que muestra el banco en una fecha.

    Registra la diferencia como ajuste; si ya coinciden, no escribe nada. El mismo
    día del saldo inicial no hay ajuste posible, porque nada de ese día cuenta: se
    corrige el saldo inicial, ya que la cuenta no tiene historia que preservar.
    """
    cuenta = obtener_o_error(sesion, Cuenta, cuenta_id, "la cuenta")
    if not cuenta.activa:
        raise error_validacion("La cuenta está desactivada: actívala antes de ajustarla.")
    fecha_hoy = hoy or hoy_local()
    fecha = datos.fecha or fecha_hoy
    if fecha > fecha_hoy:
        raise error_validacion("No puedes ajustar el saldo de una fecha futura.")
    if cuenta.fecha_saldo_inicial is not None and fecha < cuenta.fecha_saldo_inicial:
        raise error_validacion(
            "El ajuste no puede ser anterior al saldo inicial del "
            f"{cuenta.fecha_saldo_inicial.strftime('%d/%m/%Y')}."
        )
    if cuenta.tipo != TIPO_DEBITO and datos.saldo_banco_centavos < 0:
        raise error_validacion(
            "Una cuenta de ahorro o de efectivo no puede tener saldo negativo."
        )

    if fecha == cuenta.fecha_saldo_inicial:
        _validar_saldo_inicial(cuenta.tipo, datos.saldo_banco_centavos)
        cuenta.saldo_inicial_centavos = datos.saldo_banco_centavos
        sesion.commit()
        sesion.refresh(cuenta)
        return _leer_una(sesion, cuenta, fecha_hoy)

    saldo = _saldos_de(sesion, [cuenta], fecha)[cuenta.id]
    ajuste = ajuste_para(saldo, datos.saldo_banco_centavos)
    if ajuste is not None:
        tipo, monto = ajuste
        sesion.add(
            MovimientoCuenta(cuenta_id=cuenta.id, fecha=fecha, tipo=tipo, monto_centavos=monto)
        )
        sesion.commit()
        sesion.refresh(cuenta)
    return _leer_una(sesion, cuenta, fecha_hoy)
