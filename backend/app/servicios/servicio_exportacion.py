"""Exportación de movimientos a CSV y Excel, y de todos los datos del usuario a JSON.

Los archivos se generan en memoria y se descargan; nunca se escriben en disco ni
salen del equipo.
"""

from __future__ import annotations

import csv
import io
from datetime import date
from uuid import UUID

from sqlalchemy import Table, select
from sqlalchemy.orm import Session, selectinload

from ..dominio.creditos import FORMA_DESCUENTO_NOMINA
from ..dominio.moneda import centavos_a_decimal
from ..modelos import (
    AbonoCredito,
    CompraMSI,
    Credito,
    Cuenta,
    Gasto,
    Ingreso,
    MensualidadMSI,
    PagoCredito,
    PagoTarjeta,
)
from ..modelos.base import Base
from .comunes import error_solicitud, hoy_local

ENCABEZADOS = (
    "Fecha",
    "Tipo",
    "Descripción",
    "Monto",
    "Método de pago",
    "Tarjeta",
    "Cuenta",
    "Etiquetas",
)

# Caracteres con los que Excel interpretaría el contenido de una celda como fórmula.
_INICIOS_PELIGROSOS = ("=", "+", "-", "@", "\t", "\r")


def _neutralizar_formula(texto: str) -> str:
    """Evita que una descripción escrita por el usuario se ejecute como fórmula.

    Una descripción que empieza con ``=`` es texto legítimo aquí, pero Excel la
    evaluaría al abrir el archivo. Anteponer un apóstrofo la mantiene como texto.
    """
    if texto and texto[0] in _INICIOS_PELIGROSOS:
        return "'" + texto
    return texto


def _renglones(sesion: Session, desde: date, hasta: date) -> list[tuple]:
    """Todos los movimientos del periodo, ordenados por fecha."""
    if desde > hasta:
        raise error_solicitud("La fecha inicial no puede ser posterior a la final.")

    renglones: list[tuple] = []
    # Una sola lectura para los nombres: las cuentas son pocas y así ningún renglón
    # dispara su propia consulta. Las desactivadas entran: su historia sigue ahí.
    cuentas = dict(sesion.execute(select(Cuenta.id, Cuenta.nombre)).all())

    def cuenta(cuenta_id: int | None) -> str:
        return cuentas.get(cuenta_id, "") if cuenta_id is not None else ""

    gastos = sesion.scalars(
        select(Gasto).where(Gasto.fecha >= desde, Gasto.fecha <= hasta)
    ).unique().all()
    for gasto in gastos:
        renglones.append(
            (
                gasto.fecha,
                "Gasto",
                gasto.descripcion,
                -gasto.monto_centavos,
                gasto.metodo_pago,
                gasto.tarjeta.alias if gasto.tarjeta else "",
                cuenta(gasto.cuenta_id),
                ", ".join(e.nombre for e in gasto.etiquetas),
            )
        )

    ingresos = sesion.scalars(
        select(Ingreso).where(Ingreso.fecha >= desde, Ingreso.fecha <= hasta)
    ).all()
    for ingreso in ingresos:
        renglones.append(
            (
                ingreso.fecha,
                "Ingreso",
                ingreso.descripcion or ingreso.tipo,
                ingreso.monto_centavos,
                ingreso.tipo,
                "",
                cuenta(ingreso.cuenta_id),
                "",
            )
        )

    mensualidades = sesion.scalars(
        select(MensualidadMSI)
        .join(CompraMSI, MensualidadMSI.compra_msi_id == CompraMSI.id)
        .options(selectinload(MensualidadMSI.compra).selectinload(CompraMSI.etiquetas))
        .where(MensualidadMSI.fecha_corte >= desde, MensualidadMSI.fecha_corte <= hasta)
    ).unique().all()
    for mensualidad in mensualidades:
        compra = mensualidad.compra
        renglones.append(
            (
                mensualidad.fecha_corte,
                "Mensualidad MSI",
                f"{compra.descripcion} — {mensualidad.numero} de {compra.num_meses}",
                -mensualidad.monto_centavos,
                "credito",
                compra.tarjeta.alias if compra.tarjeta else "",
                "",
                ", ".join(e.nombre for e in compra.etiquetas),
            )
        )

    # Los pagos de crédito se incluyen **todos**, incluidos los que se descuentan de
    # la nómina. La exportación es un registro de movimientos, no el cálculo del
    # gasto del mes: omitirlos escondería dinero que sí salió. Se distinguen por su
    # forma de pago, para que quien cuadre el mes en Excel pueda excluirlos igual
    # que lo hace el panel.
    pagos_credito = sesion.scalars(
        select(PagoCredito)
        .join(Credito, PagoCredito.credito_id == Credito.id)
        .options(selectinload(PagoCredito.credito).selectinload(Credito.etiqueta))
        .where(
            PagoCredito.fecha_programada >= desde,
            PagoCredito.fecha_programada <= hasta,
        )
    ).unique().all()
    for pago_credito in pagos_credito:
        credito = pago_credito.credito
        marca = (
            " (descuento de nómina)"
            if credito.forma_pago == FORMA_DESCUENTO_NOMINA
            else ""
        )
        renglones.append(
            (
                pago_credito.fecha_programada,
                "Pago de crédito",
                f"{credito.descripcion} — {pago_credito.numero} de "
                f"{credito.num_pagos}{marca}",
                -pago_credito.monto_centavos,
                credito.forma_pago,
                "",
                cuenta(pago_credito.cuenta_id),
                credito.etiqueta.nombre if credito.etiqueta else "",
            )
        )

    # Los abonos a capital salen del bolsillo aun en un crédito de nómina: no se marcan.
    abonos = sesion.scalars(
        select(AbonoCredito)
        .options(selectinload(AbonoCredito.credito).selectinload(Credito.etiqueta))
        .where(AbonoCredito.fecha >= desde, AbonoCredito.fecha <= hasta)
    ).all()
    for abono in abonos:
        credito = abono.credito
        renglones.append(
            (
                abono.fecha,
                "Abono a capital",
                credito.descripcion,
                -abono.monto_centavos,
                "abono",
                "",
                cuenta(abono.cuenta_id),
                credito.etiqueta.nombre if credito.etiqueta else "",
            )
        )

    pagos = sesion.scalars(
        select(PagoTarjeta).where(PagoTarjeta.fecha >= desde, PagoTarjeta.fecha <= hasta)
    ).all()
    for pago in pagos:
        renglones.append(
            (
                pago.fecha,
                "Pago a tarjeta",
                pago.nota or "Pago a la tarjeta",
                -pago.monto_centavos,
                "pago",
                "",
                cuenta(pago.cuenta_id),
                "",
            )
        )

    # El renglón completo desempata los del mismo día: el orden en que la base devuelve
    # las filas no está garantizado y SQLite y Postgres lo dan distinto.
    return sorted(renglones)


def exportar_csv(sesion: Session, desde: date, hasta: date) -> bytes:
    """Genera un CSV del periodo, legible por Excel en español."""
    buffer = io.StringIO(newline="")
    escritor = csv.writer(buffer, delimiter=",", quoting=csv.QUOTE_MINIMAL)
    escritor.writerow(ENCABEZADOS)

    for fecha, tipo, descripcion, monto, metodo, tarjeta, cuenta, etiquetas in _renglones(
        sesion, desde, hasta
    ):
        escritor.writerow(
            [
                fecha.strftime("%d/%m/%Y"),
                tipo,
                _neutralizar_formula(descripcion),
                f"{centavos_a_decimal(monto)}",
                metodo,
                _neutralizar_formula(tarjeta),
                _neutralizar_formula(cuenta),
                _neutralizar_formula(etiquetas),
            ]
        )

    # El BOM hace que Excel en Windows detecte UTF-8 y muestre bien los acentos.
    return "﻿".encode() + buffer.getvalue().encode("utf-8")


def exportar_excel(sesion: Session, desde: date, hasta: date) -> bytes:
    """Genera un archivo .xlsx del periodo con formato de moneda mexicana."""
    # Aquí y no arriba: openpyxl pesa y solo lo necesita quien exporta a Excel.
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font
    from openpyxl.utils import get_column_letter

    libro = Workbook()
    hoja = libro.active
    hoja.title = "Movimientos"

    hoja.append(list(ENCABEZADOS))
    for celda in hoja[1]:
        celda.font = Font(bold=True)
        celda.alignment = Alignment(horizontal="center")

    for fecha, tipo, descripcion, monto, metodo, tarjeta, cuenta, etiquetas in _renglones(
        sesion, desde, hasta
    ):
        # Se neutralizan todas las columnas de texto libre, no solo la descripción:
        # el alias de una tarjeta, el nombre de una cuenta y el de una etiqueta
        # también los escribe el usuario y openpyxl los guardaría como fórmulas.
        hoja.append(
            [
                fecha,
                tipo,
                _neutralizar_formula(descripcion),
                centavos_a_decimal(monto),
                metodo,
                _neutralizar_formula(tarjeta),
                _neutralizar_formula(cuenta),
                _neutralizar_formula(etiquetas),
            ]
        )

    for fila in hoja.iter_rows(min_row=2):
        fila[0].number_format = "DD/MM/YYYY"
        fila[3].number_format = '"$"#,##0.00'

    anchos = (12, 16, 45, 14, 16, 18, 18, 30)
    for indice, ancho in enumerate(anchos, start=1):
        hoja.column_dimensions[get_column_letter(indice)].width = ancho
    hoja.freeze_panes = "A2"

    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


def nombre_archivo(desde: date, hasta: date, extension: str) -> str:
    """Nombre sugerido para la descarga, generado por el servidor."""
    return f"movimientos_{desde:%Y%m%d}_{hasta:%Y%m%d}.{extension}"


VERSION_DE_LA_COPIA = 1


def tablas_con_dueno() -> list[Table]:
    """Las tablas que guardan datos de cada usuario, asociaciones incluidas.

    Se derivan del esquema para que una tabla nueva entre sola a la descarga: lo que
    las distingue es la columna del dueño.
    """
    return [t for t in Base.metadata.sorted_tables if "usuario_id" in t.c]


def _serializar(valor):
    # `datetime` es subclase de `date`: ambos salen en ISO 8601, el segundo con zona.
    if isinstance(valor, date):
        return valor.isoformat()
    if isinstance(valor, UUID):
        return str(valor)
    return valor


def exportar_todo(sesion: Session, usuario_id: UUID, hoy: date | None = None) -> dict:
    """Todo lo que el usuario ha registrado, en un solo documento.

    El filtro por dueño es explícito aunque la sesión ya aplique RLS: la descarga no
    debe depender de una sola barrera. El ``usuario_id`` no viaja en las filas.
    """
    hoy = hoy or hoy_local()
    tablas: dict[str, list[dict]] = {}
    for tabla in sorted(tablas_con_dueno(), key=lambda t: t.name):
        columnas = [c for c in tabla.c if c.name != "usuario_id"]
        orden = [tabla.c.id] if "id" in tabla.c else columnas
        consulta = (
            select(*columnas).where(tabla.c.usuario_id == usuario_id).order_by(*orden)
        )
        tablas[tabla.name] = [
            {c.name: _serializar(fila[c.name]) for c in columnas}
            for fila in sesion.execute(consulta).mappings()
        ]
    return {"version": VERSION_DE_LA_COPIA, "generado_el": hoy.isoformat(), "tablas": tablas}
