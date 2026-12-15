"""Presupuestos mensuales por etiqueta, con alertas y histórico de cumplimiento."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..dominio.calendario import sumar_meses
from ..esquemas.catalogos import GastoPorEtiqueta
from ..esquemas.planeacion import (
    CumplimientoMes,
    PresupuestoLeer,
    PresupuestosGuardarLote,
    ResumenPresupuestos,
)
from ..modelos import Etiqueta, Presupuesto
from .comunes import (
    error_conflicto,
    error_solicitud,
    etiqueta_periodo,
    obtener_o_error,
    rango_del_mes,
)
from .consultas import (
    SalidaDeDinero,
    gastado_por_etiqueta_de,
    gastos_por_etiqueta_del_mes,
    por_etiqueta_de,
    salidas_de_dinero,
    salidas_del_mes_de,
)
from .servicio_configuracion import UmbralesConfigurados, obtener_umbrales

NIVEL_NORMAL = "normal"
NIVEL_ALERTA = "alerta"
NIVEL_EXCEDIDO = "excedido"


def _nivel(porcentaje: float, umbral_alerta: int, umbral_excedido: int) -> str:
    """Clasifica el avance de un presupuesto según los umbrales configurados."""
    if porcentaje >= umbral_excedido:
        return NIVEL_EXCEDIDO
    if porcentaje >= umbral_alerta:
        return NIVEL_ALERTA
    return NIVEL_NORMAL


def _presupuestos_de(sesion: Session, anio: int, mes: int) -> list[Presupuesto]:
    """Filas de presupuesto guardadas para un mes concreto."""
    return list(
        sesion.scalars(
            select(Presupuesto).where(Presupuesto.anio == anio, Presupuesto.mes == mes)
        )
        .unique()
        .all()
    )


def _presupuestos_por_mes(
    sesion: Session, desde: tuple[int, int], hasta: tuple[int, int]
) -> dict[tuple[int, int], list[Presupuesto]]:
    """Presupuestos de todos los meses del rango, leídos con una sola consulta."""
    indice = Presupuesto.anio * 12 + Presupuesto.mes
    filas = (
        sesion.scalars(
            select(Presupuesto).where(
                indice >= desde[0] * 12 + desde[1], indice <= hasta[0] * 12 + hasta[1]
            )
        )
        .unique()
        .all()
    )
    por_mes: dict[tuple[int, int], list[Presupuesto]] = {}
    for fila in filas:
        por_mes.setdefault((fila.anio, fila.mes), []).append(fila)
    return por_mes


def _gastado_del_mes(salidas: list[SalidaDeDinero], anio: int, mes: int) -> dict[int, int]:
    """``{etiqueta_id: gastado}`` de un mes, a partir de las salidas ya leídas."""
    return gastado_por_etiqueta_de(
        por_etiqueta_de(salidas_del_mes_de(salidas, anio, mes))
    )


def copiar_del_mes_anterior(sesion: Session, anio: int, mes: int) -> ResumenPresupuestos:
    """Replica en este mes los presupuestos del mes anterior.

    Es una acción **explícita** del usuario, no un efecto de consultar el mes: así,
    borrar los presupuestos de un mes es una decisión que se respeta. Se copian en
    lugar de heredarse para que el histórico conserve lo que se presupuestó en cada
    periodo, aunque después se ajuste.
    """
    if _presupuestos_de(sesion, anio, mes):
        raise error_conflicto(
            "Este mes ya tiene presupuestos. Edítalos en lugar de copiarlos."
        )

    anio_anterior, mes_anterior = sumar_meses(anio, mes, -1)
    anteriores = _presupuestos_de(sesion, anio_anterior, mes_anterior)
    if not anteriores:
        raise error_solicitud("El mes anterior no tiene presupuestos que copiar.")

    for previo in anteriores:
        sesion.add(
            Presupuesto(
                etiqueta_id=previo.etiqueta_id,
                anio=anio,
                mes=mes,
                monto_centavos=previo.monto_centavos,
            )
        )
    sesion.commit()
    return obtener_mes(sesion, anio, mes)


def _renglones(
    presupuestos: list[Presupuesto],
    anio: int,
    mes: int,
    gastado: dict[int, int],
    umbrales: UmbralesConfigurados,
) -> list[PresupuestoLeer]:
    """Un renglón por presupuesto con su gasto real, del más cercano a agotarse."""
    renglones: list[PresupuestoLeer] = []
    for presupuesto in presupuestos:
        gastado_etiqueta = gastado.get(presupuesto.etiqueta_id, 0)
        porcentaje = (
            round(gastado_etiqueta * 100 / presupuesto.monto_centavos, 2)
            if presupuesto.monto_centavos
            else 0.0
        )
        renglones.append(
            PresupuestoLeer(
                etiqueta_id=presupuesto.etiqueta_id,
                etiqueta_nombre=presupuesto.etiqueta.nombre,
                etiqueta_color=presupuesto.etiqueta.color,
                anio=anio,
                mes=mes,
                monto_centavos=presupuesto.monto_centavos,
                gastado_centavos=gastado_etiqueta,
                disponible_centavos=max(
                    0, presupuesto.monto_centavos - gastado_etiqueta
                ),
                porcentaje=porcentaje,
                nivel_alerta=_nivel(
                    porcentaje, umbrales.presupuesto_alerta, umbrales.presupuesto_excedido
                ),
            )
        )

    renglones.sort(key=lambda r: r.porcentaje, reverse=True)
    return renglones


def obtener_mes(sesion: Session, anio: int, mes: int) -> ResumenPresupuestos:
    """Presupuestos de un mes con el gasto real de cada etiqueta.

    Es una consulta pura: nunca escribe en la base de datos.
    """
    anio_anterior, mes_anterior = sumar_meses(anio, mes, -1)
    por_mes = _presupuestos_por_mes(sesion, (anio_anterior, mes_anterior), (anio, mes))
    presupuestos = por_mes.get((anio, mes), [])
    hay_mes_anterior = bool(por_mes.get((anio_anterior, mes_anterior)))

    umbrales = obtener_umbrales(sesion)
    primero, ultimo = rango_del_mes(anio, mes)
    gastado = _gastado_del_mes(salidas_de_dinero(sesion, primero, ultimo), anio, mes)
    renglones = _renglones(presupuestos, anio, mes, gastado, umbrales)

    total_presupuestado = sum(r.monto_centavos for r in renglones)
    total_gastado = sum(r.gastado_centavos for r in renglones)
    porcentaje_total = (
        round(total_gastado * 100 / total_presupuestado, 2) if total_presupuestado else 0.0
    )

    return ResumenPresupuestos(
        anio=anio,
        mes=mes,
        presupuestos=renglones,
        total_presupuestado_centavos=total_presupuestado,
        total_gastado_centavos=total_gastado,
        porcentaje_total=porcentaje_total,
        # El nivel del total se clasifica aquí, con los mismos umbrales que cada
        # renglón. Calcularlo en la pantalla obligaba a repetir la regla, y la copia
        # traía los umbrales fijos en vez de los que el usuario configuró: su barra
        # total avisaba antes o después que sus propias etiquetas.
        nivel_alerta=_nivel(
            porcentaje_total, umbrales.presupuesto_alerta, umbrales.presupuesto_excedido
        ),
        hay_mes_anterior=hay_mes_anterior,
    )


def gasto_por_etiqueta(sesion: Session, anio: int, mes: int) -> list[GastoPorEtiqueta]:
    """Gasto del mes por etiqueta, de mayor a menor: el mismo desglose del panel.

    Lo usa «El mes pasado» del editor, que solo necesita esta cifra y no el panel
    entero.
    """
    return [
        GastoPorEtiqueta.model_validate(total)
        for total in gastos_por_etiqueta_del_mes(sesion, anio, mes)
    ]


def guardar_mes(sesion: Session, datos: PresupuestosGuardarLote) -> ResumenPresupuestos:
    """Reemplaza los presupuestos de un mes con los enviados."""
    identificadores = [p.etiqueta_id for p in datos.presupuestos]
    if len(identificadores) != len(set(identificadores)):
        raise error_solicitud("Hay etiquetas repetidas en la lista de presupuestos.")

    for entrada in datos.presupuestos:
        obtener_o_error(sesion, Etiqueta, entrada.etiqueta_id, "la etiqueta")

    existentes = {p.etiqueta_id: p for p in _presupuestos_de(sesion, datos.anio, datos.mes)}

    enviados = {p.etiqueta_id for p in datos.presupuestos}
    for etiqueta_id, presupuesto in existentes.items():
        if etiqueta_id not in enviados:
            sesion.delete(presupuesto)

    for entrada in datos.presupuestos:
        presupuesto = existentes.get(entrada.etiqueta_id)
        if presupuesto is None:
            sesion.add(
                Presupuesto(
                    etiqueta_id=entrada.etiqueta_id,
                    anio=datos.anio,
                    mes=datos.mes,
                    monto_centavos=entrada.monto_centavos,
                )
            )
        else:
            presupuesto.monto_centavos = entrada.monto_centavos

    sesion.commit()
    return obtener_mes(sesion, datos.anio, datos.mes)


def historico(
    sesion: Session, anio_final: int, mes_final: int, meses: int = 12
) -> list[CumplimientoMes]:
    """Cumplimiento de presupuestos de los últimos meses, del más antiguo al reciente.

    Lee una sola vez los presupuestos y las salidas de todo el rango: pedirlos mes
    por mes multiplicaba las consultas por el número de meses.
    """
    anio_inicial, mes_inicial = sumar_meses(anio_final, mes_final, -(meses - 1))
    por_mes = _presupuestos_por_mes(
        sesion, (anio_inicial, mes_inicial), (anio_final, mes_final)
    )
    primero, _ = rango_del_mes(anio_inicial, mes_inicial)
    _, ultimo = rango_del_mes(anio_final, mes_final)
    salidas = salidas_de_dinero(sesion, primero, ultimo)

    resultado: list[CumplimientoMes] = []
    for desplazamiento in range(meses - 1, -1, -1):
        anio, mes = sumar_meses(anio_final, mes_final, -desplazamiento)
        presupuestos = por_mes.get((anio, mes), [])
        presupuestado = sum(p.monto_centavos for p in presupuestos)
        if presupuestado == 0:
            continue
        gastado = _gastado_del_mes(salidas, anio, mes)
        total_gastado = sum(gastado.get(p.etiqueta_id, 0) for p in presupuestos)
        resultado.append(
            CumplimientoMes(
                anio=anio,
                mes=mes,
                etiqueta_periodo=etiqueta_periodo(anio, mes),
                presupuestado_centavos=presupuestado,
                gastado_centavos=total_gastado,
                cumplido=total_gastado <= presupuestado,
            )
        )
    return resultado


def criticos(
    sesion: Session,
    anio: int,
    mes: int,
    cantidad: int = 3,
    *,
    gastado: dict[int, int],
    umbrales: UmbralesConfigurados,
) -> list[PresupuestoLeer]:
    """Los presupuestos más cercanos a agotarse, para el panel principal.

    Recibe lo gastado y los umbrales ya calculados: el panel los tiene de sobra y
    pedirlos otra vez repetiría las cuatro consultas de las salidas de dinero.
    """
    presupuestos = _presupuestos_de(sesion, anio, mes)
    return _renglones(presupuestos, anio, mes, gastado, umbrales)[:cantidad]
