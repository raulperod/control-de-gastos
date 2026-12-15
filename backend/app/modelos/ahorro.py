"""Cuentas (débito, ahorro, efectivo) y sus movimientos propios."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Index,
    Integer,
    String,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..dominio.cuentas import TIPO_DEBITO, TIPOS_CUENTA, TIPOS_MOVIMIENTO_CUENTA
from .base import Base, ConDueno, ahora_utc, referencia_con_dueno, unico_con_dueno

TIPO_AHORRO = "ahorro"

# Qué mueve el saldo de una cuenta. El signo lo pone el tipo, nunca el monto, para que
# un monto negativo no pueda sumar por descuido.
TIPO_ENTRADA = "entrada"
TIPO_SALIDA = "salida"
TIPO_RENDIMIENTO = "rendimiento"


def _lista_sql(valores: tuple[str, ...]) -> str:
    return ", ".join(f"'{valor}'" for valor in valores)


class Cuenta(ConDueno, Base):
    """Dónde está el dinero: una cuenta de débito, de ahorro o el efectivo.

    El saldo **no se guarda aquí**: se calcula con el saldo inicial más sus
    movimientos, igual que el periodo de un gasto se calcula y no se almacena. Así,
    corregir un movimiento mal capturado no deja la cuenta descuadrada.

    La tasa, la periodicidad y el día de rendimiento solo aplican a las de ahorro.
    """

    __tablename__ = "cuentas"
    __table_args__ = (
        CheckConstraint("tasa_anual_bps >= 0", name="tasa_no_negativa"),
        CheckConstraint("dia_rendimiento BETWEEN 1 AND 31", name="dia_valido"),
        CheckConstraint(
            "periodicidad_abono IN ('mensual', 'diario')", name="periodicidad_valida"
        ),
        CheckConstraint(f"tipo IN ({_lista_sql(TIPOS_CUENTA)})", name="tipo_valido"),
        # Solo el débito admite sobregiro: en ahorro y efectivo no hay dinero que no esté.
        CheckConstraint(
            f"tipo = '{TIPO_DEBITO}' OR saldo_inicial_centavos >= 0",
            name="saldo_inicial_valido",
        ),
        CheckConstraint(
            f"(NOT principal) OR tipo = '{TIPO_DEBITO}'", name="principal_es_debito"
        ),
        Index(
            "ix_cuentas_una_principal",
            "usuario_id",
            unique=True,
            postgresql_where=text("principal"),
        ),
        unico_con_dueno(),
        UniqueConstraint("usuario_id", "nombre"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    nombre: Mapped[str] = mapped_column(String(60), nullable=False)
    banco: Mapped[str] = mapped_column(String(60), nullable=False)
    # Puntos base: 450 = 4.50 % anual. Nunca flotante.
    tasa_anual_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Cada cuánto abona el banco. Las cuentas digitales suelen pagar todos los días
    # y ahí el interés compone; una que paga una vez al mes rinde algo distinto
    # sobre el mismo saldo y la misma tasa.
    periodicidad_abono: Mapped[str] = mapped_column(
        String(20), nullable=False, default="mensual"
    )
    # Día del mes en que abona, solo cuando la periodicidad es mensual. Se recorta a
    # fin de mes igual que los días de corte de una tarjeta. Con abono diario se
    # ignora: el periodo cierra el último día de cada mes.
    dia_rendimiento: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # Hasta cuándo se confirmó el rendimiento. Es una sola marca de agua, igual que
    # en las plantillas recurrentes: por eso se confirma del más viejo al más nuevo.
    ultimo_rendimiento: Mapped[date | None] = mapped_column(Date, nullable=True)
    color: Mapped[str] = mapped_column(String(7), nullable=False, default="#007aff")
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )
    # Los valores por omisión viven también en la base: un respaldo anterior a las
    # cuentas no trae estas columnas y debe poder restaurarse tal cual.
    tipo: Mapped[str] = mapped_column(
        String(20), nullable=False, default=TIPO_AHORRO, server_default=TIPO_AHORRO
    )
    saldo_inicial_centavos: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    # Saldo al **cierre** de ese día. Nula: cuenta todo el historial, como las cajas
    # de ahorro que había antes de las cuentas.
    fecha_saldo_inicial: Mapped[date | None] = mapped_column(Date, nullable=True)
    principal: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # Las uniones van solo por `id`, que ya es único: si incluyeran `usuario_id`, cada
    # relación querría escribirlo y competirían por la misma columna.
    movimientos: Mapped[list[MovimientoCuenta]] = relationship(
        back_populates="cuenta",
        primaryjoin=lambda: Cuenta.id == MovimientoCuenta.cuenta_id,
        foreign_keys=lambda: [MovimientoCuenta.cuenta_id],
        cascade="all, delete-orphan",
        order_by="MovimientoCuenta.fecha",
    )

    def __repr__(self) -> str:
        return f"<Cuenta {self.nombre}>"


class MovimientoCuenta(ConDueno, Base):
    """Un movimiento propio de una cuenta: entrada, salida, rendimiento o ajuste.

    Una entrada y una salida **no son ingreso ni gasto**: mueven dinero propio de un
    bolsillo a otro. El rendimiento sí es ingreso, y por eso al confirmarlo se
    registra además como ``Ingreso`` de tipo rendimiento.
    """

    __tablename__ = "movimientos_cuenta"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint(
            f"tipo IN ({_lista_sql(TIPOS_MOVIMIENTO_CUENTA)})", name="tipo_valido"
        ),
        Index("ix_movimientos_cuenta_cuenta_fecha", "cuenta_id", "fecha"),
        Index("ix_movimientos_cuenta_transferencia", "transferencia"),
        unico_con_dueno(),
        referencia_con_dueno("cuenta_id", "cuentas", "CASCADE"),
        referencia_con_dueno("ingreso_id", "ingresos", "SET NULL"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    cuenta_id: Mapped[int] = mapped_column(Integer, nullable=False)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    nota: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    # El ingreso que se creó al confirmar un rendimiento. Permite borrarlo junto con
    # el movimiento y no dejar un ingreso huérfano contando en el mes.
    ingreso_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Liga las dos patas de una transferencia entre cuentas; nulo en lo demás.
    transferencia: Mapped[str | None] = mapped_column(String(36), nullable=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    cuenta: Mapped[Cuenta] = relationship(
        back_populates="movimientos",
        primaryjoin=lambda: Cuenta.id == MovimientoCuenta.cuenta_id,
        foreign_keys=lambda: [MovimientoCuenta.cuenta_id],
    )

    def __repr__(self) -> str:
        return f"<MovimientoCuenta {self.tipo} {self.fecha}>"
