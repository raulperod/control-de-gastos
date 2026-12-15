"""Simulador de dinero disponible mes a mes.

Responde a «¿con cuánto voy a quedarme?» sumando lo que entra y restando lo que
sale, mes por mes, hacia adelante.

**El riesgo de esta pantalla es contar dos veces**, y por eso conviene enunciar de
dónde sale cada cifra:

- Las salidas vienen enteras de ``salidas_de_dinero()``, que ya sitúa cada gasto en
  el mes en que se paga. Un gasto con tarjeta ya está ahí, en el mes de la fecha
  límite de su corte. **Sumar además los pagos registrados a la tarjeta contaría el
  mismo dinero otra vez**: el pago a la tarjeta no es un gasto nuevo, es la forma de
  liquidar gastos que ya se contaron.
- Lo que ya se confirmó existe como movimiento y entra por la consulta. Lo que no,
  se proyecta desde su plantilla. Cada proyección arranca **después** de la marca de
  confirmación correspondiente, así que un movimiento nunca puede aparecer por las
  dos vías.
- Un gasto fijo a crédito se proyecta en el mes en que **se paga**, no en el que se
  cobra, igual que haría al confirmarse. Si no, la proyección contradiría a la
  realidad en cuanto el usuario lo confirmara.

Aportar a una caja de ahorro o retirar de ella no aparece aquí: mueve dinero propio
de un bolsillo a otro y no cambia cuánto tienes.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..dominio.calendario import sumar_meses
from ..dominio.periodos import (
    MESES_MAXIMOS_HASTA_EL_COBRO,
    salida_de_compra_a_credito,
)
from ..dominio.recurrencias import ocurrencias_entre
from ..esquemas.simulador import MesSimulado, Simulacion
from ..modelos import (
    METODO_CREDITO,
    Cuenta,
    Gasto,
    GastoRecurrente,
    Ingreso,
    IngresoRecurrente,
)
from .comunes import etiqueta_periodo, hoy_local, rango_del_mes
from .consultas import (
    dias_de_tarjetas,
    gastos_por_mes_de,
    salidas_e_ingresos_por_mes,
)
from .servicio_ahorro import _cajas, _estimar, _fechas_de_rendimiento, _Historia, _saldo
from .servicio_configuracion import obtener_umbrales
from .servicio_recurrentes import (
    monto_sugerido_de_ingreso,
    movimientos_parecidos,
    regla_de_gasto,
    regla_de_ingreso,
)

# Cuántos meses proyecta el simulador. Doce cubre un año completo, que es el
# horizonte con el que se decide si una compra a meses cabe o no.
MESES_POR_OMISION = 6
MESES_MAXIMO = 12


@dataclass
class _Acumulado:
    """Lo que suma un mes mientras se arma."""

    ingresos_registrados: int = 0
    ingresos_proyectados: int = 0
    rendimientos: int = 0
    salidas_registradas: int = 0
    salidas_proyectadas: int = 0


def _desde_para_proyectar(inicio: date, ultima_confirmacion: date | None) -> date:
    """Primer día que se puede proyectar sin repetir lo ya confirmado."""
    if ultima_confirmacion is None:
        return inicio
    return max(inicio, ultima_confirmacion + timedelta(days=1))


def _ingresos_proyectados(
    sesion: Session, desde: date, hasta: date, hoy: date
) -> tuple[dict[tuple[int, int], int], bool]:
    """Ocurrencias de nómina y bonos que aún no se confirman, por (año, mes).

    Devuelve también si hay plantillas activas, para no repetir su consulta.

    Una ocurrencia ya vencida que se parece a un ingreso capturado a mano no se
    proyecta: ese ingreso ya está en «registrados», y sumarla otra vez inflaba
    lo que entra justo en la pantalla con que se planea. Es el mismo parecido que
    Fijos y nómina señala con «Parece que ya lo capturaste».
    """
    # Las ocurrencias vencidas se comparan con los ingresos capturados en una sola
    # consulta; hacerlo una por una crecía con el número de plantillas.
    candidatas: list[tuple[date, int, str]] = []
    plantillas = sesion.scalars(
        select(IngresoRecurrente).where(IngresoRecurrente.activa.is_(True))
    ).all()
    for plantilla in plantillas:
        inicio = _desde_para_proyectar(plantilla.fecha_inicio, plantilla.ultima_confirmacion)
        for fecha in ocurrencias_entre(
            regla_de_ingreso(plantilla), max(inicio, desde), hasta
        ):
            sugerido = monto_sugerido_de_ingreso(plantilla, fecha)
            candidatas.append((fecha, sugerido, plantilla.descripcion))

    vencidas = [c for c in candidatas if c[0] <= hoy]
    parecidos = iter(
        movimientos_parecidos(sesion, Ingreso, Ingreso.ingreso_recurrente_id, vencidas)
    )
    proyeccion: dict[tuple[int, int], int] = {}
    for fecha, sugerido, _ in candidatas:
        if fecha <= hoy and next(parecidos):
            continue
        clave = (fecha.year, fecha.month)
        proyeccion[clave] = proyeccion.get(clave, 0) + sugerido
    return proyeccion, bool(plantillas)


def _salidas_proyectadas(
    sesion: Session,
    desde: date,
    hasta: date,
    hoy: date,
    tarjetas: dict[int, tuple[int, int]],
) -> dict[tuple[int, int], int]:
    """Gastos fijos aún no confirmados, situados en el mes en que se pagan.

    Como en los ingresos: un cobro vencido que ya se capturó a mano no se suma
    otra vez.
    """
    plantillas = sesion.scalars(
        select(GastoRecurrente).where(GastoRecurrente.activa.is_(True))
    ).unique().all()
    candidatas: list[tuple[date, date, int, str]] = []

    for plantilla in plantillas:
        inicio = _desde_para_proyectar(plantilla.fecha_inicio, plantilla.ultima_confirmacion)
        # Se busca desde antes del rango: un gasto fijo a crédito cobrado en enero
        # puede pagarse en marzo, y mirar solo desde marzo lo perdería. La cota es
        # la del dominio, no un 2 escrito aquí: si algún día cambia, repetirla
        # haría que este cálculo perdiera gastos en silencio.
        anio_atras, mes_atras = sumar_meses(
            desde.year, desde.month, -MESES_MAXIMOS_HASTA_EL_COBRO
        )
        primer_dia_atras, _ = rango_del_mes(anio_atras, mes_atras)
        for fecha in ocurrencias_entre(
            regla_de_gasto(plantilla), max(inicio, primer_dia_atras), hasta
        ):
            dias = tarjetas.get(plantilla.tarjeta_id or -1)
            if plantilla.metodo_pago == METODO_CREDITO and dias:
                fecha_salida = salida_de_compra_a_credito(fecha, dias[0], dias[1])
            else:
                fecha_salida = fecha
            if not desde <= fecha_salida <= hasta:
                continue
            candidatas.append(
                (fecha, fecha_salida, plantilla.monto_centavos, plantilla.descripcion)
            )

    vencidas = [(f, m, d) for f, _, m, d in candidatas if f <= hoy]
    parecidos = iter(
        movimientos_parecidos(sesion, Gasto, Gasto.gasto_recurrente_id, vencidas)
    )
    proyeccion: dict[tuple[int, int], int] = {}
    for fecha, fecha_salida, monto, _ in candidatas:
        if fecha <= hoy and next(parecidos):
            continue
        clave = (fecha_salida.year, fecha_salida.month)
        proyeccion[clave] = proyeccion.get(clave, 0) + monto
    return proyeccion


def _rendimientos_proyectados(
    cajas: list[tuple[Cuenta, _Historia]], desde: date, hasta: date, tasa_isr_bps: int
) -> dict[tuple[int, int], int]:
    """Rendimiento neto que rendirá cada caja, por (año, mes).

    Arranca después de ``ultimo_rendimiento`` para no sumar el que ya se confirmó,
    que existe como ingreso y por tanto ya está contado.
    """
    proyeccion: dict[tuple[int, int], int] = {}
    for caja, historia in cajas:
        if not caja.activa:
            continue
        # Los abonos ya vencidos y sin confirmar cuentan con el saldo de su fecha.
        for fecha in _fechas_de_rendimiento(caja, historia, hasta):
            if not desde <= fecha <= hasta:
                continue
            # Por `_estimar`, que es el único que sabe si la caja abona a diario o
            # una vez al mes: repetir la decisión aquí las haría discrepar.
            neto = _estimar(caja, historia, fecha, tasa_isr_bps).neto_centavos
            clave = (fecha.year, fecha.month)
            proyeccion[clave] = proyeccion.get(clave, 0) + neto
    return proyeccion


def simular(
    sesion: Session, meses: int = MESES_POR_OMISION, hoy: date | None = None
) -> Simulacion:
    """Dinero disponible mes a mes, del actual hacia adelante."""
    if meses < 1 or meses > MESES_MAXIMO:
        raise ValueError(f"Los meses a simular deben estar entre 1 y {MESES_MAXIMO}.")

    fecha_hoy = hoy or hoy_local()
    tasa_isr = obtener_umbrales(sesion).isr_ahorro_bps

    primer_dia, _ = rango_del_mes(fecha_hoy.year, fecha_hoy.month)
    anio_final, mes_final = sumar_meses(fecha_hoy.year, fecha_hoy.month, meses - 1)
    _, ultimo_dia = rango_del_mes(anio_final, mes_final)

    ingresos_proyectados, tiene_ingresos_recurrentes = _ingresos_proyectados(
        sesion, primer_dia, ultimo_dia, fecha_hoy
    )
    tarjetas = dias_de_tarjetas(sesion)
    salidas_proyectadas = _salidas_proyectadas(
        sesion, primer_dia, ultimo_dia, fecha_hoy, tarjetas
    )
    # Solo las de ahorro rinden; débito y efectivo no entran a esta cifra.
    cajas = _cajas(sesion)
    rendimientos = _rendimientos_proyectados(cajas, primer_dia, ultimo_dia, tasa_isr)

    salidas, ingresos_registrados = salidas_e_ingresos_por_mes(
        sesion, primer_dia, ultimo_dia, tarjetas
    )
    salidas_registradas = gastos_por_mes_de(salidas)

    acumulados: dict[tuple[int, int], _Acumulado] = {}
    for desplazamiento in range(meses):
        anio, mes = sumar_meses(fecha_hoy.year, fecha_hoy.month, desplazamiento)
        clave = (anio, mes)
        acumulados[clave] = _Acumulado(
            ingresos_registrados=ingresos_registrados.get(clave, 0),
            ingresos_proyectados=ingresos_proyectados.get(clave, 0),
            rendimientos=rendimientos.get(clave, 0),
            salidas_registradas=salidas_registradas.get(clave, 0),
            salidas_proyectadas=salidas_proyectadas.get(clave, 0),
        )

    meses_simulados: list[MesSimulado] = []
    acumulado_corrido = 0
    for desplazamiento in range(meses):
        anio, mes = sumar_meses(fecha_hoy.year, fecha_hoy.month, desplazamiento)
        datos = acumulados[(anio, mes)]
        entra = (
            datos.ingresos_registrados + datos.ingresos_proyectados + datos.rendimientos
        )
        sale = datos.salidas_registradas + datos.salidas_proyectadas
        acumulado_corrido += entra - sale
        meses_simulados.append(
            MesSimulado(
                anio=anio,
                mes=mes,
                etiqueta_periodo=etiqueta_periodo(anio, mes),
                ingresos_registrados_centavos=datos.ingresos_registrados,
                ingresos_proyectados_centavos=datos.ingresos_proyectados,
                rendimientos_centavos=datos.rendimientos,
                salidas_registradas_centavos=datos.salidas_registradas,
                salidas_proyectadas_centavos=datos.salidas_proyectadas,
                total_entra_centavos=entra,
                total_sale_centavos=sale,
                disponible_centavos=entra - sale,
                acumulado_centavos=acumulado_corrido,
            )
        )

    saldo_ahorro = sum(max(0, _saldo(historia, fecha_hoy)) for _, historia in cajas)

    return Simulacion(
        hoy=fecha_hoy,
        meses=meses_simulados,
        saldo_en_ahorro_centavos=saldo_ahorro,
        peor_mes=min(meses_simulados, key=lambda m: m.disponible_centavos).etiqueta_periodo
        if meses_simulados
        else "",
        meses_en_negativo=sum(1 for m in meses_simulados if m.disponible_centavos < 0),
        tasa_isr_bps=tasa_isr,
        tiene_ingresos_recurrentes=tiene_ingresos_recurrentes,
    )
