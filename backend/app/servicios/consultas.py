"""Consultas agregadas compartidas por presupuestos, reportes y el panel principal.

Criterio del sistema: **el gasto de un mes es el dinero que sale del bolsillo ese
mes**, no lo que se compró en él.

Una compra a crédito no cuesta nada el día que se hace: entra a un corte y se
liquida en la fecha límite de ese corte, que casi siempre cae en otro mes. Contarla
el día de la compra infla el mes en curso y vacía el siguiente, que es cuando de
verdad hay que tener el dinero. Lo mismo vale para las mensualidades MSI: la que
carga a un corte del 28 de agosto se paga a mediados de septiembre.

Los gastos en efectivo o débito sí cuentan el día de su fecha, porque ahí el dinero
sale en el acto. Los pagos de crédito ya se guardan con la fecha en que toca
pagarlos, así que tampoco se desplazan.

Excepción deliberada: los créditos que se liquidan por **descuento de nómina** no
cuentan como gasto. El sueldo ya llega neto, así que sumarlos duplicaría la cifra.
Un abono a capital sí cuenta aun en esos créditos: ese dinero no sale del sueldo.

Un gasto con varias etiquetas reparte su monto entre ellas (el residuo se suma a la
primera), de modo que la suma por etiquetas cuadra exactamente con el total gastado.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import (
    BigInteger,
    ColumnElement,
    Integer,
    Select,
    String,
    cast,
    func,
    literal,
    null,
    select,
    union_all,
)
from sqlalchemy.orm import Session

from ..dominio.calendario import sumar_meses
from ..dominio.creditos import FORMA_DESCUENTO_NOMINA
from ..dominio.periodos import (
    MESES_MAXIMOS_HASTA_EL_COBRO,
    fecha_limite_pago,
    salida_de_compra_a_credito,
)
from ..modelos import (
    AbonoCredito,
    CompraMSI,
    Credito,
    Etiqueta,
    Gasto,
    Ingreso,
    MensualidadMSI,
    PagoCredito,
    Tarjeta,
)
from ..modelos.credito import compra_msi_etiqueta
from ..modelos.movimientos import gasto_etiqueta
from .comunes import rango_del_mes, repartir_entre_etiquetas

SIN_ETIQUETA_NOMBRE = "Sin etiqueta"
SIN_ETIQUETA_COLOR = "#a09689"

METODO_CREDITO = "credito"

ORIGEN_GASTO = "gasto"
ORIGEN_MSI = "msi"
ORIGEN_CREDITO = "credito"
ORIGEN_ABONO_CREDITO = "abono_credito"
ORIGENES_DE_SALIDAS = (ORIGEN_GASTO, ORIGEN_MSI, ORIGEN_CREDITO, ORIGEN_ABONO_CREDITO)
# Solo viaja en la unión con las salidas; nunca se vuelve una SalidaDeDinero.
_ORIGEN_INGRESO = "ingreso"

ETIQUETAS_METODO_PAGO = {
    "efectivo": "Efectivo",
    "debito": "Débito",
    "credito": "Crédito",
}


def suma_centavos(columna) -> ColumnElement[int]:
    """Suma de una columna de centavos que llega a Python como ``int``.

    En Postgres ``sum`` sobre ``bigint`` devuelve ``numeric``, que psycopg entrega
    como ``Decimal``; sin filas devuelve nulo. Todo ``sum`` de montos pasa por aquí.
    """
    return cast(func.coalesce(func.sum(columna), 0), BigInteger)


@dataclass
class TotalPorEtiqueta:
    """Acumulado de gasto de una etiqueta en un periodo."""

    etiqueta_id: int | None
    nombre: str
    color: str
    total_centavos: int
    porcentaje: float = 0.0


def repartir_por_etiqueta(
    movimientos: Iterable[tuple[Sequence[EtiquetaSimple], int]],
) -> list[TotalPorEtiqueta]:
    """Acumula montos por etiqueta, de mayor a menor, con su porcentaje.

    Un movimiento con varias etiquetas reparte su monto entre ellas, así que la
    suma por etiquetas cuadra exactamente con el total y la dona no miente. Lo que
    no trae ninguna cae en un grupo aparte en vez de desaparecer.
    """
    acumulado: dict[int | None, TotalPorEtiqueta] = {}

    def acumular(etiqueta_id, nombre, color, monto) -> None:
        registro = acumulado.get(etiqueta_id)
        if registro is None:
            acumulado[etiqueta_id] = TotalPorEtiqueta(etiqueta_id, nombre, color, monto)
        else:
            registro.total_centavos += monto

    for etiquetas, monto in movimientos:
        if not etiquetas:
            acumular(None, SIN_ETIQUETA_NOMBRE, SIN_ETIQUETA_COLOR, monto)
            continue
        for etiqueta, parte in zip(etiquetas, repartir_entre_etiquetas(monto, len(etiquetas))):
            acumular(etiqueta.id, etiqueta.nombre, etiqueta.color, parte)

    total_general = sum(t.total_centavos for t in acumulado.values())
    for registro in acumulado.values():
        registro.porcentaje = (
            round(registro.total_centavos * 100 / total_general, 2) if total_general else 0.0
        )

    return sorted(acumulado.values(), key=lambda t: t.total_centavos, reverse=True)


@dataclass(frozen=True)
class EtiquetaSimple:
    """Lo que el desglose necesita de una etiqueta, sin tocar el ORM."""

    id: int
    nombre: str
    color: str


@dataclass
class SalidaDeDinero:
    """Un movimiento situado en el día en que el dinero sale de verdad.

    ``fecha`` es cuándo ocurrió (la compra, o el corte de la mensualidad) y
    ``fecha_pago`` cuándo se cobra. Coinciden en efectivo y débito; en crédito
    pueden separarse hasta dos meses.
    """

    origen: str
    fecha_pago: date
    fecha: date
    descripcion: str
    detalle: str
    monto_centavos: int
    etiquetas: list[EtiquetaSimple] = field(default_factory=list)


def total_ingresos_del_mes(sesion: Session, anio: int, mes: int) -> int:
    """Suma de los ingresos registrados en un mes calendario."""
    primero, ultimo = rango_del_mes(anio, mes)
    total = sesion.scalar(
        select(suma_centavos(Ingreso.monto_centavos)).where(
            Ingreso.fecha >= primero, Ingreso.fecha <= ultimo
        )
    )
    return int(total or 0)


ETIQUETAS_TIPO_INGRESO = {
    "nomina": "Nómina",
    "bono": "Bono",
    "trabajo_extra": "Trabajo extra",
}


@dataclass
class MovimientoDeIngreso:
    """Un renglón de los ingresos del mes."""

    fecha: date
    descripcion: str
    detalle: str
    monto_centavos: int


def detalle_ingresos_del_mes(
    sesion: Session, anio: int, mes: int
) -> list[MovimientoDeIngreso]:
    """Cada ingreso del mes, del más reciente al más antiguo."""
    primero, ultimo = rango_del_mes(anio, mes)
    ingresos = sesion.scalars(
        select(Ingreso)
        .where(Ingreso.fecha >= primero, Ingreso.fecha <= ultimo)
        .order_by(Ingreso.fecha.desc(), Ingreso.id.desc())
    ).all()
    return [
        MovimientoDeIngreso(
            fecha=ingreso.fecha,
            # Sin descripción el tipo es lo único que lo identifica, y quedarse en
            # blanco haría la lista inútil justo en la nómina, que casi nunca la trae.
            descripcion=ingreso.descripcion
            or ETIQUETAS_TIPO_INGRESO.get(ingreso.tipo, ingreso.tipo),
            detalle=ETIQUETAS_TIPO_INGRESO.get(ingreso.tipo, ingreso.tipo),
            monto_centavos=ingreso.monto_centavos,
        )
        for ingreso in ingresos
    ]


def dias_de(tarjetas: Iterable[Tarjeta]) -> dict[int, tuple[int, int]]:
    """Lo mismo que :func:`dias_de_tarjetas`, de tarjetas ya leídas."""
    return {t.id: (t.dia_corte, t.dia_limite_pago) for t in tarjetas}


def dias_de_tarjetas(sesion: Session) -> dict[int, tuple[int, int]]:
    """``{tarjeta_id: (dia_corte, dia_limite_pago)}``, incluidas las desactivadas.

    Las inactivas hacen falta: una tarjeta que se dio de baja sigue teniendo gastos
    viejos, y sin sus días no se puede saber cuándo se pagaron.
    """
    return {
        id_: (dia_corte, dia_limite)
        for id_, dia_corte, dia_limite in sesion.execute(
            select(Tarjeta.id, Tarjeta.dia_corte, Tarjeta.dia_limite_pago)
        ).all()
    }


def _inicio_de_captura(desde: date) -> date:
    """Desde qué fecha hay que mirar compras para no perder ninguna del rango.

    Una compra tarda como mucho ``MESES_MAXIMOS_HASTA_EL_COBRO`` meses en cobrarse,
    así que buscar solo dentro del mes dejaría fuera justo las que lo llenan.
    """
    anio, mes = sumar_meses(desde.year, desde.month, -MESES_MAXIMOS_HASTA_EL_COBRO)
    primero, _ = rango_del_mes(anio, mes)
    return primero


def _sin_valor(tipo) -> ColumnElement:
    """Columna nula con tipo, para las ramas de una unión que no la tienen."""
    return cast(null(), tipo)


def _o_nulo(columna, tipo) -> ColumnElement:
    return columna if columna is not None else _sin_valor(tipo)


def _rama_de_salidas(
    orden: int,
    origen: str,
    *,
    id_,
    fecha,
    descripcion,
    monto,
    metodo_pago=None,
    tarjeta_id=None,
    alias=None,
    numero=None,
    de_total=None,
    institucion=None,
    con_etiqueta: bool = True,
) -> Select:
    """Un ``select`` con las columnas comunes a todas las ramas de la unión de salidas."""
    if con_etiqueta:
        etiqueta = (Etiqueta.id, Etiqueta.nombre, Etiqueta.color)
    else:
        etiqueta = (_sin_valor(Integer), _sin_valor(String), _sin_valor(String))
    return select(
        literal(orden, Integer).label("orden"),
        literal(origen, String).label("origen"),
        id_.label("id"),
        fecha.label("fecha"),
        descripcion.label("descripcion"),
        monto.label("monto_centavos"),
        _o_nulo(metodo_pago, String).label("metodo_pago"),
        _o_nulo(tarjeta_id, Integer).label("tarjeta_id"),
        _o_nulo(alias, String).label("alias"),
        _o_nulo(numero, Integer).label("numero"),
        _o_nulo(de_total, Integer).label("de_total"),
        _o_nulo(institucion, String).label("institucion"),
        etiqueta[0].label("etiqueta_id"),
        etiqueta[1].label("etiqueta_nombre"),
        etiqueta[2].label("etiqueta_color"),
    )


def _ramas_de_salidas(desde: date, hasta: date) -> list[Select]:
    """Gastos, mensualidades MSI, pagos y abonos de crédito, con columnas normalizadas.

    Las etiquetas viajan en la misma consulta (unión externa) y se seleccionan
    columnas de ``Etiqueta`` para que el filtro por dueño del ORM se aplique: las
    tablas de asociación no lo llevan.
    """
    inicio = _inicio_de_captura(desde)
    gastos = (
        _rama_de_salidas(
            0,
            ORIGEN_GASTO,
            id_=Gasto.id,
            fecha=Gasto.fecha,
            descripcion=Gasto.descripcion,
            monto=Gasto.monto_centavos,
            metodo_pago=Gasto.metodo_pago,
            tarjeta_id=Gasto.tarjeta_id,
            alias=Tarjeta.alias,
        )
        .select_from(Gasto)
        .outerjoin(Tarjeta, Gasto.tarjeta_id == Tarjeta.id)
        .outerjoin(gasto_etiqueta, Gasto.id == gasto_etiqueta.c.gasto_id)
        .outerjoin(Etiqueta, Etiqueta.id == gasto_etiqueta.c.etiqueta_id)
        .where(Gasto.fecha >= inicio, Gasto.fecha <= hasta)
    )
    mensualidades = (
        _rama_de_salidas(
            1,
            ORIGEN_MSI,
            id_=MensualidadMSI.id,
            fecha=MensualidadMSI.fecha_corte,
            descripcion=CompraMSI.descripcion,
            monto=MensualidadMSI.monto_centavos,
            tarjeta_id=CompraMSI.tarjeta_id,
            alias=Tarjeta.alias,
            numero=MensualidadMSI.numero,
            de_total=CompraMSI.num_meses,
        )
        .select_from(MensualidadMSI)
        .join(CompraMSI, MensualidadMSI.compra_msi_id == CompraMSI.id)
        .outerjoin(Tarjeta, CompraMSI.tarjeta_id == Tarjeta.id)
        .outerjoin(compra_msi_etiqueta, CompraMSI.id == compra_msi_etiqueta.c.compra_msi_id)
        .outerjoin(Etiqueta, Etiqueta.id == compra_msi_etiqueta.c.etiqueta_id)
        .where(
            MensualidadMSI.fecha_corte >= inicio,
            MensualidadMSI.fecha_corte <= hasta,
        )
    )
    pagos_credito = (
        _rama_de_salidas(
            2,
            ORIGEN_CREDITO,
            id_=PagoCredito.id,
            fecha=PagoCredito.fecha_programada,
            descripcion=Credito.descripcion,
            monto=PagoCredito.monto_centavos,
            numero=PagoCredito.numero,
            de_total=Credito.num_pagos,
            institucion=Credito.institucion,
        )
        .select_from(PagoCredito)
        .join(Credito, PagoCredito.credito_id == Credito.id)
        .outerjoin(Etiqueta, Credito.etiqueta_id == Etiqueta.id)
        .where(
            PagoCredito.fecha_programada >= desde,
            PagoCredito.fecha_programada <= hasta,
            Credito.forma_pago != FORMA_DESCUENTO_NOMINA,
        )
    )
    # Sin excluir el descuento de nómina: el abono se paga aparte del sueldo.
    abonos_credito = (
        _rama_de_salidas(
            4,
            ORIGEN_ABONO_CREDITO,
            id_=AbonoCredito.id,
            fecha=AbonoCredito.fecha,
            descripcion=literal("Abono a capital: ", String) + Credito.descripcion,
            monto=AbonoCredito.monto_centavos,
            institucion=Credito.institucion,
        )
        .select_from(AbonoCredito)
        .join(Credito, AbonoCredito.credito_id == Credito.id)
        .outerjoin(Etiqueta, Credito.etiqueta_id == Etiqueta.id)
        .where(AbonoCredito.fecha >= desde, AbonoCredito.fecha <= hasta)
    )
    return [gastos, mensualidades, pagos_credito, abonos_credito]


def _rama_de_ingresos(desde: date, hasta: date) -> Select:
    return _rama_de_salidas(
        3,
        _ORIGEN_INGRESO,
        id_=Ingreso.id,
        fecha=Ingreso.fecha,
        descripcion=Ingreso.descripcion,
        monto=Ingreso.monto_centavos,
        con_etiqueta=False,
    ).where(Ingreso.fecha >= desde, Ingreso.fecha <= hasta)


def _leer_ramas(sesion: Session, ramas: list[Select]):
    """Ejecuta las ramas de la unión en un solo viaje a la base.

    Las filas llegan por rama y, dentro de cada movimiento, con sus etiquetas por
    nombre, como en la relación del modelo: de ese orden depende el residuo del
    reparto entre etiquetas.
    """
    union = union_all(*ramas).subquery()
    return sesion.execute(
        select(union).order_by(
            union.c.orden, union.c.etiqueta_nombre, union.c.etiqueta_id, union.c.id
        )
    ).all()


def _salidas_de_filas(
    filas, desde: date, hasta: date, tarjetas: dict[int, tuple[int, int]]
) -> list[SalidaDeDinero]:
    """Sitúa cada movimiento de la unión en el día en que el dinero sale."""
    # La unión con etiquetas es externa: un movimiento sin etiquetas llega una vez
    # con la etiqueta nula, y uno con varias, una vez por etiqueta.
    agrupadas: dict[tuple[str, int], tuple[object, list[EtiquetaSimple]]] = {}
    for fila in filas:
        if fila.origen not in ORIGENES_DE_SALIDAS:
            continue
        _, etiquetas = agrupadas.setdefault((fila.origen, fila.id), (fila, []))
        if fila.etiqueta_id is not None:
            etiquetas.append(
                EtiquetaSimple(fila.etiqueta_id, fila.etiqueta_nombre, fila.etiqueta_color)
            )

    salidas: list[SalidaDeDinero] = []
    for fila, etiquetas in agrupadas.values():
        if fila.origen == ORIGEN_GASTO:
            if fila.metodo_pago == METODO_CREDITO and fila.tarjeta_id in tarjetas:
                dia_corte, dia_limite = tarjetas[fila.tarjeta_id]
                fecha_pago = salida_de_compra_a_credito(fila.fecha, dia_corte, dia_limite)
            else:
                fecha_pago = fila.fecha
            metodo = ETIQUETAS_METODO_PAGO.get(fila.metodo_pago, fila.metodo_pago)
            alias = fila.alias or ""
            detalle = f"{metodo} · {alias}" if alias else metodo
        elif fila.origen == ORIGEN_MSI:
            dias = tarjetas.get(fila.tarjeta_id)
            # Sin los días de la tarjeta no hay forma de saber cuándo se paga;
            # contarla en su corte es la aproximación menos mala y nunca pierde el
            # monto.
            fecha_pago = fecha_limite_pago(fila.fecha, dias[1]) if dias else fila.fecha
            detalle = f"Mensualidad {fila.numero} de {fila.de_total}"
            if fila.alias:
                detalle += f" · {fila.alias}"
        elif fila.origen == ORIGEN_ABONO_CREDITO:
            fecha_pago = fila.fecha
            detalle = "Pago extraordinario"
            if fila.institucion:
                detalle += f" · {fila.institucion}"
        else:
            # Ya se guarda con la fecha en que toca pagarlo: no se desplaza.
            fecha_pago = fila.fecha
            detalle = f"Pago {fila.numero} de {fila.de_total}"
            if fila.institucion:
                detalle += f" · {fila.institucion}"
        if not desde <= fecha_pago <= hasta:
            continue
        salidas.append(
            SalidaDeDinero(
                origen=fila.origen,
                fecha_pago=fecha_pago,
                fecha=fila.fecha,
                descripcion=fila.descripcion,
                detalle=detalle,
                monto_centavos=fila.monto_centavos,
                etiquetas=etiquetas,
            )
        )

    return sorted(
        salidas, key=lambda s: (s.fecha_pago, s.fecha, s.descripcion), reverse=True
    )


def salidas_de_dinero(
    sesion: Session,
    desde: date,
    hasta: date,
    tarjetas: dict[int, tuple[int, int]] | None = None,
) -> list[SalidaDeDinero]:
    """Todo el dinero que sale entre dos fechas, de lo más reciente a lo más antiguo.

    Es la consulta de la que dependen el total del mes, el desglose por etiqueta, la
    evolución y el detalle: todos tienen que contar exactamente lo mismo, o el panel
    vuelve a discrepar de las demás pantallas.

    Lee por columnas, en una sola consulta y sin objetos del ORM. ``tarjetas``
    permite reutilizar los días ya leídos con ``dias_de_tarjetas`` cuando quien
    llama también los necesita.
    """
    if tarjetas is None:
        tarjetas = dias_de_tarjetas(sesion)
    filas = _leer_ramas(sesion, _ramas_de_salidas(desde, hasta))
    return _salidas_de_filas(filas, desde, hasta, tarjetas)


def salidas_e_ingresos_por_mes(
    sesion: Session,
    desde: date,
    hasta: date,
    tarjetas: dict[int, tuple[int, int]] | None = None,
) -> tuple[list[SalidaDeDinero], dict[tuple[int, int], int]]:
    """:func:`salidas_de_dinero` e :func:`ingresos_por_mes` del mismo rango, en un viaje.

    Las salidas salen de las mismas filas y el mismo cálculo que en
    ``salidas_de_dinero``; los ingresos solo se agregan por mes.
    """
    if tarjetas is None:
        tarjetas = dias_de_tarjetas(sesion)
    filas = _leer_ramas(
        sesion, [*_ramas_de_salidas(desde, hasta), _rama_de_ingresos(desde, hasta)]
    )
    ingresos: dict[tuple[int, int], int] = {}
    for fila in filas:
        if fila.origen == _ORIGEN_INGRESO:
            clave = (fila.fecha.year, fila.fecha.month)
            ingresos[clave] = ingresos.get(clave, 0) + fila.monto_centavos
    return _salidas_de_filas(filas, desde, hasta, tarjetas), ingresos


def _salidas_del_mes(sesion: Session, anio: int, mes: int) -> list[SalidaDeDinero]:
    primero, ultimo = rango_del_mes(anio, mes)
    return salidas_de_dinero(sesion, primero, ultimo)


def salidas_del_mes_de(
    salidas: list[SalidaDeDinero], anio: int, mes: int
) -> list[SalidaDeDinero]:
    """Las salidas que se pagan dentro de un mes, de una lista ya calculada."""
    primero, ultimo = rango_del_mes(anio, mes)
    return [s for s in salidas if primero <= s.fecha_pago <= ultimo]


def sumar_salidas(salidas: list[SalidaDeDinero], origen: str | None = None) -> int:
    """Suma de los montos, de un solo origen o de todos."""
    return sum(
        s.monto_centavos for s in salidas if origen is None or s.origen == origen
    )


def gastos_por_mes_de(salidas: list[SalidaDeDinero]) -> dict[tuple[int, int], int]:
    """Gasto de cada mes, según el mes en que se paga cada salida."""
    gastos: dict[tuple[int, int], int] = {}
    for salida in salidas:
        clave = (salida.fecha_pago.year, salida.fecha_pago.month)
        gastos[clave] = gastos.get(clave, 0) + salida.monto_centavos
    return gastos


def por_etiqueta_de(salidas: list[SalidaDeDinero]) -> list[TotalPorEtiqueta]:
    """Desglose por etiqueta de una lista de salidas, de mayor a menor."""
    return repartir_por_etiqueta((s.etiquetas, s.monto_centavos) for s in salidas)


def gastado_por_etiqueta_de(totales: list[TotalPorEtiqueta]) -> dict[int, int]:
    """``{etiqueta_id: gastado_centavos}`` de un desglose, sin el grupo sin etiqueta."""
    return {t.etiqueta_id: t.total_centavos for t in totales if t.etiqueta_id is not None}


def total_gastos_directos_del_mes(sesion: Session, anio: int, mes: int) -> int:
    """Gastos capturados que se pagan dentro del mes."""
    return sumar_salidas(_salidas_del_mes(sesion, anio, mes), ORIGEN_GASTO)


def total_mensualidades_del_mes(sesion: Session, anio: int, mes: int) -> int:
    """Mensualidades MSI cuya fecha límite de pago cae dentro del mes."""
    return sumar_salidas(_salidas_del_mes(sesion, anio, mes), ORIGEN_MSI)


def total_gastos_del_mes(sesion: Session, anio: int, mes: int) -> int:
    """Gasto total del mes: todo el dinero que sale en él."""
    return sumar_salidas(_salidas_del_mes(sesion, anio, mes))


@dataclass
class MovimientoDelGasto:
    """Un renglón del gasto del mes, ya identificable por el usuario."""

    origen: str
    fecha: date
    fecha_pago: date
    descripcion: str
    detalle: str
    monto_centavos: int


def detalle_gastos_del_mes(
    sesion: Session, anio: int, mes: int
) -> list[MovimientoDelGasto]:
    """Cada movimiento que compone el gasto del mes, del más reciente al más antiguo.

    Los mismos tres orígenes que suma ``total_gastos_del_mes``, uno por uno. Existe
    porque el total incluye mensualidades MSI y pagos de crédito que no aparecen en
    la pantalla de gastos: sin poder verlos renglón por renglón, la cifra no se puede
    comprobar contra nada.
    """
    return [
        MovimientoDelGasto(
            origen=s.origen,
            fecha=s.fecha,
            fecha_pago=s.fecha_pago,
            descripcion=s.descripcion,
            detalle=s.detalle,
            monto_centavos=s.monto_centavos,
        )
        for s in _salidas_del_mes(sesion, anio, mes)
    ]


@dataclass
class TotalesDelMes:
    """Ingresos y gastos acumulados de un mes."""

    ingresos_centavos: int = 0
    gastos_centavos: int = 0


def ingresos_por_mes(
    sesion: Session, desde: date, hasta: date
) -> dict[tuple[int, int], int]:
    """Ingresos de cada mes del rango, agrupados en la base en una sola consulta."""
    clave_ingreso = func.to_char(Ingreso.fecha, "YYYY-MM")
    return {
        (int(clave[:4]), int(clave[5:7])): int(total or 0)
        for clave, total in sesion.execute(
            select(clave_ingreso, suma_centavos(Ingreso.monto_centavos))
            .where(Ingreso.fecha >= desde, Ingreso.fecha <= hasta)
            .group_by(clave_ingreso)
        ).all()
    }


def totales_por_mes(
    sesion: Session, desde: date, hasta: date
) -> dict[tuple[int, int], TotalesDelMes]:
    """Ingresos y gastos de cada mes del rango.

    Los ingresos se agrupan en la base; los gastos no pueden, porque el mes en que
    cuentan depende de los días de corte y de pago de cada tarjeta, y eso es lógica
    del dominio y no una columna.
    """
    ingresos = ingresos_por_mes(sesion, desde, hasta)
    gastos = gastos_por_mes_de(salidas_de_dinero(sesion, desde, hasta))
    return {
        clave: TotalesDelMes(
            ingresos_centavos=ingresos.get(clave, 0),
            gastos_centavos=gastos.get(clave, 0),
        )
        for clave in set(ingresos) | set(gastos)
    }


def gastos_por_etiqueta_del_mes(
    sesion: Session, anio: int, mes: int
) -> list[TotalPorEtiqueta]:
    """Desglose del gasto del mes por etiqueta, de mayor a menor.

    Incluye las mensualidades MSI, que heredan las etiquetas de su compra, y los
    pagos de crédito, que llevan la de su crédito.
    """
    return por_etiqueta_de(_salidas_del_mes(sesion, anio, mes))


def gastado_por_etiqueta(sesion: Session, anio: int, mes: int) -> dict[int, int]:
    """Diccionario ``{etiqueta_id: gastado_centavos}`` del mes indicado."""
    return gastado_por_etiqueta_de(gastos_por_etiqueta_del_mes(sesion, anio, mes))
