"""Créditos con pagos fijos: nómina, automotriz, personal e hipotecario.

A diferencia de una compra a meses sin intereses, un crédito **no cuelga de una
tarjeta**: tiene su propio calendario de pagos, puede generar intereses y suele
liquidarse por descuento de nómina o por cargo a una cuenta.

Reglas del sistema:

1. Todos los montos son enteros de **centavos**.
2. La tasa se guarda en **puntos base** (``1250`` = 12.50 % anual), nunca como
   flotante. Solo se usa ``Decimal`` de forma intermedia para calcular intereses,
   y el resultado se redondea a centavos enteros.
3. Si se captura la tasa, cada pago se desglosa en **capital e interés** con
   amortización francesa sobre saldos insolutos, y la suma de los capitales es
   exactamente el monto original. Sin tasa solo se lleva el control de pagos fijos
   y el interés total se reporta como la diferencia entre lo que pagarás y lo que
   te prestaron.
4. El calendario avanza con aritmética de (año, mes) y recorte a fin de mes, igual
   que el resto del sistema: nunca sumando días.
5. Un crédito puede darse de alta **ya en curso** (migración desde Excel): los
   primeros ``pagos_realizados`` nacen marcados como pagados.

Este módulo es lógica pura: no importa FastAPI, SQLAlchemy ni modelos.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from .calendario import fecha_con_dia_recortado, sumar_meses, validar_dia_del_mes

# Tipos de crédito que reconoce el sistema. Todos comparten el mismo cálculo; el
# tipo solo describe su origen y ayuda a agruparlos en los reportes.
TIPO_NOMINA = "nomina"
TIPO_AUTOMOTRIZ = "automotriz"
TIPO_PERSONAL = "personal"
TIPO_HIPOTECARIO = "hipotecario"
TIPOS_CREDITO = (TIPO_NOMINA, TIPO_AUTOMOTRIZ, TIPO_PERSONAL, TIPO_HIPOTECARIO)

# Cómo se liquida cada pago. El descuento de nómina no cuenta como gasto del mes:
# el sueldo ya llega neto y contarlo otra vez duplicaría la cifra.
FORMA_DESCUENTO_NOMINA = "descuento_nomina"
FORMA_DEBITO = "debito"
FORMA_EFECTIVO = "efectivo"
FORMAS_PAGO = (FORMA_DESCUENTO_NOMINA, FORMA_DEBITO, FORMA_EFECTIVO)

PERIODICIDAD_QUINCENAL = "quincenal"
PERIODICIDAD_MENSUAL = "mensual"
PERIODICIDADES = (PERIODICIDAD_QUINCENAL, PERIODICIDAD_MENSUAL)

PAGOS_POR_ANIO = {PERIODICIDAD_QUINCENAL: 24, PERIODICIDAD_MENSUAL: 12}

# Rango razonable de plazos: desde 2 pagos hasta 360 (30 años de mensualidades).
PAGOS_MINIMO = 2
PAGOS_MAXIMO = 360

# Tope de tasa anual en puntos base (200 %). Cubre con holgura el CAT de un crédito
# de nómina y descarta capturas equivocadas como escribir 1250 pensando en 12.5.
TASA_MAXIMA_BPS = 20_000

PUNTOS_BASE_POR_UNIDAD = Decimal(10_000)


@dataclass(frozen=True)
class PagoCalculado:
    """Un pago del calendario de un crédito.

    ``capital_centavos`` e ``interes_centavos`` valen ``None`` cuando el crédito se
    registró sin tasa: en ese caso no hay forma honesta de repartir el interés.
    """

    numero: int
    monto_centavos: int
    fecha_programada: date
    pagado: bool
    capital_centavos: int | None = None
    interes_centavos: int | None = None
    saldo_despues_centavos: int | None = None


def _centavos(valor: Decimal) -> int:
    """Redondea a centavos enteros con la regla del medio hacia arriba."""
    return int(valor.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def validar_parametros(
    monto_original_centavos: int,
    num_pagos: int,
    pago_centavos: int,
    pagos_realizados: int = 0,
    tasa_anual_bps: int | None = None,
) -> None:
    """Valida los datos de alta de un crédito."""
    if not isinstance(monto_original_centavos, int) or isinstance(
        monto_original_centavos, bool
    ):
        raise TypeError("El monto del crédito debe ser un entero de centavos.")
    if monto_original_centavos <= 0:
        raise ValueError("El monto del crédito debe ser mayor a cero.")

    if not isinstance(num_pagos, int) or isinstance(num_pagos, bool):
        raise TypeError("El número de pagos debe ser un entero.")
    if num_pagos < PAGOS_MINIMO or num_pagos > PAGOS_MAXIMO:
        raise ValueError(
            f"El número de pagos debe estar entre {PAGOS_MINIMO} y {PAGOS_MAXIMO}."
        )

    if not isinstance(pago_centavos, int) or isinstance(pago_centavos, bool):
        raise TypeError("El monto del pago debe ser un entero de centavos.")
    if pago_centavos <= 0:
        raise ValueError("El monto del pago debe ser mayor a cero.")

    if not isinstance(pagos_realizados, int) or isinstance(pagos_realizados, bool):
        raise TypeError("Los pagos realizados deben ser un entero.")
    if pagos_realizados < 0:
        raise ValueError("Los pagos realizados no pueden ser negativos.")
    if pagos_realizados >= num_pagos:
        raise ValueError(
            "Los pagos realizados deben ser menores al plazo total; si ya los "
            "cubriste todos, el crédito está liquidado."
        )

    if tasa_anual_bps is not None:
        if not isinstance(tasa_anual_bps, int) or isinstance(tasa_anual_bps, bool):
            raise TypeError("La tasa anual debe ser un entero en puntos base.")
        if tasa_anual_bps < 0 or tasa_anual_bps > TASA_MAXIMA_BPS:
            raise ValueError(
                "La tasa anual debe estar entre 0 % y "
                f"{TASA_MAXIMA_BPS // 100} %."
            )


def validar_periodicidad(periodicidad: str) -> str:
    """Valida la periodicidad de pago del crédito."""
    if periodicidad not in PERIODICIDADES:
        raise ValueError("La periodicidad debe ser quincenal o mensual.")
    return periodicidad


def tasa_por_periodo(tasa_anual_bps: int, periodicidad: str) -> Decimal:
    """Tasa efectiva de cada periodo, como fracción.

    Se divide la tasa anual entre el número de pagos del año, que es como la
    calculan los créditos de nómina y automotrices en México.
    """
    validar_periodicidad(periodicidad)
    anual = Decimal(tasa_anual_bps) / PUNTOS_BASE_POR_UNIDAD
    return anual / Decimal(PAGOS_POR_ANIO[periodicidad])


def pago_sugerido(
    monto_original_centavos: int,
    num_pagos: int,
    tasa_anual_bps: int,
    periodicidad: str,
) -> int:
    """Pago fijo que amortiza el crédito en el plazo dado (anualidad vencida).

    Sirve para proponer el monto en la interfaz; el usuario puede sobrescribirlo con
    el que realmente le cobran, que suele diferir por redondeos del banco.
    """
    tasa = tasa_por_periodo(tasa_anual_bps, periodicidad)
    monto = Decimal(monto_original_centavos)
    if tasa == 0:
        return _centavos(monto / Decimal(num_pagos))

    factor = Decimal(1) + tasa
    return _centavos(monto * tasa / (Decimal(1) - factor ** -num_pagos))


def fechas_de_pago(
    periodicidad: str,
    fecha_primer_pago: date,
    num_pagos: int,
    dia_pago_1: int,
    dia_pago_2: int | None = None,
) -> list[date]:
    """Fechas programadas de los pagos, empezando en la primera del calendario.

    Para créditos quincenales se usan dos días de cobro al mes (por omisión 15 y
    último). Los días se recortan a fin de mes, así que un día 31 cae el 28 de
    febrero sin desalinear el resto del calendario.
    """
    validar_periodicidad(periodicidad)
    validar_dia_del_mes(dia_pago_1, "día de pago")
    dias = [dia_pago_1]
    if periodicidad == PERIODICIDAD_QUINCENAL:
        if dia_pago_2 is None:
            raise ValueError("Un crédito quincenal necesita sus dos días de pago.")
        validar_dia_del_mes(dia_pago_2, "segundo día de pago")
        dias.append(dia_pago_2)

    fechas: list[date] = []
    anio, mes = fecha_primer_pago.year, fecha_primer_pago.month
    while len(fechas) < num_pagos:
        # El conjunto elimina duplicados cuando dos días se recortan al mismo:
        # con días 30 y 31, febrero tiene un solo cobro.
        candidatas = sorted({fecha_con_dia_recortado(anio, mes, d) for d in dias})
        for candidata in candidatas:
            if candidata >= fecha_primer_pago and len(fechas) < num_pagos:
                fechas.append(candidata)
        anio, mes = sumar_meses(anio, mes, 1)
    return fechas


def generar_calendario(
    monto_original_centavos: int,
    num_pagos: int,
    pago_centavos: int,
    periodicidad: str,
    fecha_primer_pago: date,
    dia_pago_1: int,
    dia_pago_2: int | None = None,
    tasa_anual_bps: int | None = None,
    pagos_realizados: int = 0,
) -> list[PagoCalculado]:
    """Genera el calendario completo de pagos de un crédito.

    Con tasa se amortiza sobre saldos insolutos y el último pago absorbe el ajuste,
    de modo que el saldo termina exactamente en cero.

    Sin tasa **todos** los pagos valen igual, incluido el último: no hay ajuste ni
    invariante de que la suma dé el monto original. No puede haberla, porque sin
    tasa el interés se infiere justo de esa diferencia, y repartirlo sería inventar
    un dato que el usuario nunca capturó.
    """
    validar_parametros(
        monto_original_centavos, num_pagos, pago_centavos, pagos_realizados, tasa_anual_bps
    )
    fechas = fechas_de_pago(
        periodicidad, fecha_primer_pago, num_pagos, dia_pago_1, dia_pago_2
    )

    if tasa_anual_bps is None:
        return [
            PagoCalculado(
                numero=indice + 1,
                monto_centavos=pago_centavos,
                fecha_programada=fechas[indice],
                pagado=indice < pagos_realizados,
            )
            for indice in range(num_pagos)
        ]

    tasa = tasa_por_periodo(tasa_anual_bps, periodicidad)
    saldo = monto_original_centavos
    calendario: list[PagoCalculado] = []

    for indice in range(num_pagos):
        if saldo <= 0:
            raise ValueError(
                "El pago liquida el crédito antes de completar el plazo: revisa el "
                "monto del pago o el número de pagos."
            )
        interes = _centavos(Decimal(saldo) * tasa)
        es_ultimo = indice == num_pagos - 1
        if es_ultimo:
            # El último pago liquida lo que reste: así el saldo cierra en cero
            # aunque los redondeos hayan dejado unos centavos de diferencia.
            capital = saldo
        else:
            capital = min(pago_centavos - interes, saldo)
            if capital <= 0:
                raise ValueError(
                    "El pago no alcanza a cubrir los intereses del periodo: revisa "
                    "el monto del pago o la tasa capturada."
                )
        saldo -= capital
        calendario.append(
            PagoCalculado(
                numero=indice + 1,
                monto_centavos=capital + interes,
                fecha_programada=fechas[indice],
                pagado=indice < pagos_realizados,
                capital_centavos=capital,
                interes_centavos=interes,
                saldo_despues_centavos=saldo,
            )
        )

    return calendario


def saldo_pendiente(calendario: list[PagoCalculado]) -> int:
    """Suma en centavos de los pagos que aún no se hacen."""
    return sum(p.monto_centavos for p in calendario if not p.pagado)


def capital_pendiente(calendario: list[PagoCalculado]) -> int | None:
    """Capital que falta por amortizar: la deuda real ante el acreedor.

    Devuelve ``None`` cuando el crédito no tiene tasa capturada, porque sin ella no
    hay forma de separar el capital del interés.
    """
    pendientes = [p for p in calendario if not p.pagado]
    if not pendientes:
        return 0
    if any(p.capital_centavos is None for p in pendientes):
        return None
    return sum(p.capital_centavos or 0 for p in pendientes)


def total_pagado(calendario: list[PagoCalculado]) -> int:
    """Suma en centavos de los pagos ya realizados."""
    return sum(p.monto_centavos for p in calendario if p.pagado)


def pagos_realizados(calendario: list[PagoCalculado]) -> int:
    """Cantidad de pagos marcados como hechos."""
    return sum(1 for p in calendario if p.pagado)


def total_a_pagar(calendario: list[PagoCalculado]) -> int:
    """Suma de todo el calendario: lo que costará el crédito de principio a fin."""
    return sum(p.monto_centavos for p in calendario)


def interes_total(calendario: list[PagoCalculado], monto_original_centavos: int) -> int:
    """Intereses de todo el crédito: lo que pagarás de más sobre lo que te prestaron."""
    return max(0, total_a_pagar(calendario) - monto_original_centavos)


def fecha_liquidacion(calendario: list[PagoCalculado]) -> date | None:
    """Fecha del último pago: cuándo termina de pagarse el crédito."""
    if not calendario:
        return None
    return max(p.fecha_programada for p in calendario)


def proximo_pago(calendario: list[PagoCalculado]) -> PagoCalculado | None:
    """Primer pago pendiente del calendario, que es el que sigue por cubrir."""
    pendientes = [p for p in calendario if not p.pagado]
    if not pendientes:
        return None
    return min(pendientes, key=lambda p: (p.fecha_programada, p.numero))


def pagos_vencidos(calendario: list[PagoCalculado], hoy: date) -> list[PagoCalculado]:
    """Pagos pendientes con fecha anterior a ``hoy``, del más antiguo al más reciente.

    El de hoy todavía no está atrasado: se puede pagar en el transcurso del día.
    """
    return sorted(
        (p for p in calendario if not p.pagado and p.fecha_programada < hoy),
        key=lambda p: (p.fecha_programada, p.numero),
    )


MODO_REDUCIR_PLAZO = "reducir_plazo"
MODO_REDUCIR_MENSUALIDAD = "reducir_mensualidad"
MODOS_ABONO = (MODO_REDUCIR_PLAZO, MODO_REDUCIR_MENSUALIDAD)
_MENSAJE_SALDO_CHICO = (
    "El abono deja un saldo demasiado chico para repartirlo en los pagos "
    "restantes; abona un poco menos o usa Liquidar anticipadamente."
)


@dataclass(frozen=True)
class ResultadoAbono:
    """Vista previa de un abono a capital.

    ``num_pagos`` es el total del calendario nuevo, pagados incluidos, y
    ``pago_centavos`` el pago normal de los pendientes (el primero de ellos).
    """

    calendario: list[PagoCalculado]
    num_pagos: int
    pago_centavos: int
    fecha_liquidacion: date
    interes_ahorrado_centavos: int


def _formato_fecha(fecha: date) -> str:
    return f"{fecha.day:02d}/{fecha.month:02d}/{fecha.year:04d}"


def recalcular_tras_abono(
    calendario: list[PagoCalculado],
    abono_centavos: int,
    modo: str,
    fecha_abono: date,
    tasa_anual_bps: int | None,
    periodicidad: str,
) -> list[PagoCalculado]:
    """Regenera los pagos no pagados tras un abono a capital.

    Los pagados quedan intactos. Los pendientes conservan sus fechas: un abono no
    inventa fechas nuevas. Con ``reducir_plazo`` se mantiene el pago y se usan solo
    las primeras fechas que hagan falta; con ``reducir_mensualidad`` se mantiene el
    número de pagos y se recalcula el pago. En ambos el último pago absorbe el
    ajuste y el saldo cierra en cero, así que
    ``suma(capital) + suma(abonos) == monto_original``.
    """
    if tasa_anual_bps is None:
        raise ValueError("Sin tasa no se puede recalcular el calendario.")
    if modo not in MODOS_ABONO:
        raise ValueError("El modo del abono debe ser reducir plazo o reducir mensualidad.")
    if not isinstance(abono_centavos, int) or isinstance(abono_centavos, bool):
        raise TypeError("El abono debe ser un entero de centavos.")
    if abono_centavos <= 0:
        raise ValueError("El abono debe ser mayor a cero.")

    pagados = [p for p in calendario if p.pagado]
    pendientes = sorted(
        (p for p in calendario if not p.pagado), key=lambda p: p.numero
    )
    if not pendientes:
        raise ValueError("El crédito ya está liquidado.")
    if any(p.capital_centavos is None for p in pendientes):
        raise ValueError("Sin tasa no se puede recalcular el calendario.")

    atrasados = [p for p in pendientes if p.fecha_programada <= fecha_abono]
    if atrasados:
        ultima = max(p.fecha_programada for p in atrasados)
        raise ValueError(
            f"Registra primero los pagos con fecha hasta el {_formato_fecha(ultima)}."
        )

    # Se toma la suma del capital pendiente y no el saldo del último pagado: tras
    # un abono anterior, ese saldo ya no refleja lo que se debe.
    capital = sum(p.capital_centavos or 0 for p in pendientes)
    if abono_centavos >= capital:
        raise ValueError(
            "El abono debe ser menor que el capital pendiente; para pagar todo usa "
            "Liquidar anticipadamente."
        )
    saldo = capital - abono_centavos
    tasa = tasa_por_periodo(tasa_anual_bps, periodicidad)

    if modo == MODO_REDUCIR_PLAZO:
        pago = pendientes[0].monto_centavos
    else:
        pago = pago_sugerido(saldo, len(pendientes), tasa_anual_bps, periodicidad)

    nuevos: list[PagoCalculado] = []
    for indice, original in enumerate(pendientes):
        interes = _centavos(Decimal(saldo) * tasa)
        es_ultimo = indice == len(pendientes) - 1
        if es_ultimo or (modo == MODO_REDUCIR_PLAZO and saldo + interes <= pago):
            capital_pago = saldo
        else:
            capital_pago = min(pago - interes, saldo)
            if capital_pago <= 0:
                # El pago sugerido siempre cubre el interés; si no lo hace es que el
                # saldo es tan chico que el pago redondea a nada.
                if modo == MODO_REDUCIR_MENSUALIDAD:
                    raise ValueError(_MENSAJE_SALDO_CHICO)
                raise ValueError(
                    "El pago no alcanza a cubrir los intereses del periodo: revisa "
                    "el monto del abono o la tasa capturada."
                )
        saldo -= capital_pago
        nuevos.append(
            PagoCalculado(
                numero=original.numero,
                monto_centavos=capital_pago + interes,
                fecha_programada=original.fecha_programada,
                pagado=False,
                capital_centavos=capital_pago,
                interes_centavos=interes,
                saldo_despues_centavos=saldo,
            )
        )
        if saldo == 0:
            break

    if modo == MODO_REDUCIR_MENSUALIDAD and len(nuevos) < len(pendientes):
        raise ValueError(_MENSAJE_SALDO_CHICO)
    if saldo != 0:
        raise ValueError(
            "El pago no alcanza a cubrir los intereses del periodo: revisa "
            "el monto del abono o la tasa capturada."
        )
    if len(pagados) + len(nuevos) < PAGOS_MINIMO:
        raise ValueError(
            f"El crédito debe conservar al menos {PAGOS_MINIMO} pagos; para pagar "
            "todo usa Liquidar anticipadamente."
        )
    return sorted(pagados + nuevos, key=lambda p: p.numero)


def simular_abono(
    calendario: list[PagoCalculado],
    abono_centavos: int,
    modo: str,
    fecha_abono: date,
    tasa_anual_bps: int | None,
    periodicidad: str,
) -> ResultadoAbono:
    """Calcula el calendario tras el abono y lo que cambia: plazo, pago e interés."""
    nuevo = recalcular_tras_abono(
        calendario, abono_centavos, modo, fecha_abono, tasa_anual_bps, periodicidad
    )
    interes_antes = sum(p.interes_centavos or 0 for p in calendario if not p.pagado)
    pendientes = [p for p in nuevo if not p.pagado]
    interes_despues = sum(p.interes_centavos or 0 for p in pendientes)
    return ResultadoAbono(
        calendario=nuevo,
        num_pagos=len(nuevo),
        pago_centavos=pendientes[0].monto_centavos,
        fecha_liquidacion=max(p.fecha_programada for p in nuevo),
        interes_ahorrado_centavos=interes_antes - interes_despues,
    )


def restaurar_pendientes(
    capital_centavos: int,
    pago_centavos: int,
    fechas: list[date],
    primer_numero: int,
    tasa_anual_bps: int | None,
    periodicidad: str,
) -> list[PagoCalculado]:
    """Los pagos pendientes que amortizan ``capital_centavos`` en las ``fechas`` dadas.

    Sirve para deshacer un abono a partir del estado que se guardó al registrarlo:
    el capital y el pago de antes, y tantas fechas como pagos pendientes había. Es el
    mismo cálculo del alta y del recálculo (cada pago es ``pago_centavos`` y el último
    absorbe el ajuste), así que devuelve exactamente los pagos que había.
    """
    if tasa_anual_bps is None:
        raise ValueError("Sin tasa no se puede recalcular el calendario.")
    if not fechas:
        raise ValueError("No hay pagos pendientes que restaurar.")
    for valor in (capital_centavos, pago_centavos, primer_numero):
        if not isinstance(valor, int) or isinstance(valor, bool):
            raise TypeError("El capital, el pago y el número por restaurar deben ser enteros.")
    if primer_numero < 1:
        raise ValueError("El número del primer pago por restaurar debe ser al menos 1.")
    if capital_centavos <= 0 or pago_centavos <= 0:
        raise ValueError("El capital y el pago por restaurar deben ser mayores a cero.")

    tasa = tasa_por_periodo(tasa_anual_bps, periodicidad)
    saldo = capital_centavos
    pagos: list[PagoCalculado] = []
    for indice, fecha in enumerate(fechas):
        interes = _centavos(Decimal(saldo) * tasa)
        if indice == len(fechas) - 1:
            capital = saldo
        else:
            capital = min(pago_centavos - interes, saldo)
            if capital <= 0 or capital == saldo:
                raise ValueError(
                    "El estado guardado del abono no reproduce el calendario: no se "
                    "puede deshacer."
                )
        saldo -= capital
        pagos.append(
            PagoCalculado(
                numero=primer_numero + indice,
                monto_centavos=capital + interes,
                fecha_programada=fecha,
                pagado=False,
                capital_centavos=capital,
                interes_centavos=interes,
                saldo_despues_centavos=saldo,
            )
        )
    return pagos


def proyeccion_mensual(calendario: list[PagoCalculado]) -> dict[tuple[int, int], int]:
    """Compromiso pendiente por (año, mes) según la fecha programada de cada pago.

    Un crédito quincenal aporta dos pagos al mismo mes, que es justo lo que hay que
    ver para saber cuánto del ingreso futuro ya está comprometido.
    """
    proyeccion: dict[tuple[int, int], int] = {}
    for pago in calendario:
        if pago.pagado:
            continue
        clave = (pago.fecha_programada.year, pago.fecha_programada.month)
        proyeccion[clave] = proyeccion.get(clave, 0) + pago.monto_centavos
    return proyeccion
