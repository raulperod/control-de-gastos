"""Créditos con pagos fijos (nómina, automotriz, personal) y su calendario."""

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
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, ConDueno, ahora_utc, referencia_con_dueno, unico_con_dueno
from .catalogos import Etiqueta

CREDITO_ACTIVO = "activo"
CREDITO_LIQUIDADO = "liquidado"
ESTADOS_CREDITO = (CREDITO_ACTIVO, CREDITO_LIQUIDADO)


class Credito(ConDueno, Base):
    """Un crédito que se paga en abonos fijos.

    A diferencia de una compra a meses sin intereses, no cuelga de una tarjeta:
    tiene su propio calendario y puede generar intereses. Puede darse de alta ya en
    curso indicando cuántos pagos se llevan hechos, que es la vía de migración desde
    el control anterior en Excel.
    """

    __tablename__ = "creditos"
    __table_args__ = (
        CheckConstraint("monto_original_centavos > 0", name="monto_positivo"),
        CheckConstraint("pago_centavos > 0", name="pago_positivo"),
        CheckConstraint("num_pagos BETWEEN 2 AND 360", name="plazo_valido"),
        CheckConstraint(
            "pagos_realizados_al_alta >= 0 AND pagos_realizados_al_alta < num_pagos",
            name="pagos_realizados_valido",
        ),
        CheckConstraint(
            "tasa_anual_bps IS NULL OR (tasa_anual_bps >= 0 AND tasa_anual_bps <= 20000)",
            name="tasa_valida",
        ),
        CheckConstraint(
            "tipo IN ('nomina', 'automotriz', 'personal', 'hipotecario')",
            name="tipo_valido",
        ),
        CheckConstraint(
            "forma_pago IN ('descuento_nomina', 'debito', 'efectivo')",
            name="forma_pago_valida",
        ),
        CheckConstraint(
            "periodicidad IN ('quincenal', 'mensual')", name="periodicidad_valida"
        ),
        CheckConstraint("dia_pago_1 BETWEEN 1 AND 31", name="dia_pago_1_valido"),
        CheckConstraint(
            "dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31", name="dia_pago_2_valido"
        ),
        CheckConstraint(
            "periodicidad <> 'quincenal' OR dia_pago_2 IS NOT NULL",
            name="quincenal_requiere_segundo_dia",
        ),
        CheckConstraint("estado IN ('activo', 'liquidado')", name="estado_valido"),
        Index("ix_creditos_estado", "estado"),
        unico_con_dueno(),
        referencia_con_dueno("etiqueta_id", "etiquetas", "RESTRICT"),
        referencia_con_dueno("cuenta_pago_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False)
    institucion: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    monto_original_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    num_pagos: Mapped[int] = mapped_column(Integer, nullable=False)
    pago_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Tasa anual en puntos base: 1250 = 12.50 %. Nula si no se capturó, en cuyo caso
    # no se desglosa capital e interés.
    tasa_anual_bps: Mapped[int | None] = mapped_column(Integer, nullable=True)
    periodicidad: Mapped[str] = mapped_column(String(20), nullable=False)
    fecha_primer_pago: Mapped[date] = mapped_column(Date, nullable=False)
    dia_pago_1: Mapped[int] = mapped_column(Integer, nullable=False)
    dia_pago_2: Mapped[int | None] = mapped_column(Integer, nullable=True)
    forma_pago: Mapped[str] = mapped_column(String(20), nullable=False)
    # Cuenta de la que sale el pago por omisión; cada pago puede llevar la suya.
    cuenta_pago_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pagos_realizados_al_alta: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )
    etiqueta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default=CREDITO_ACTIVO)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    # Las uniones van solo por `id`, que ya es único: si incluyeran `usuario_id`, cada
    # relación querría escribirlo y competirían por la misma columna.
    pagos: Mapped[list[PagoCredito]] = relationship(
        back_populates="credito",
        primaryjoin=lambda: Credito.id == PagoCredito.credito_id,
        foreign_keys=lambda: [PagoCredito.credito_id],
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="PagoCredito.numero",
    )
    abonos: Mapped[list[AbonoCredito]] = relationship(
        back_populates="credito",
        primaryjoin=lambda: Credito.id == AbonoCredito.credito_id,
        foreign_keys=lambda: [AbonoCredito.credito_id],
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by=lambda: (AbonoCredito.fecha, AbonoCredito.id),
    )
    etiqueta: Mapped[Etiqueta | None] = relationship(
        primaryjoin=lambda: Credito.etiqueta_id == Etiqueta.id,
        foreign_keys=lambda: [Credito.etiqueta_id],
        lazy="joined",
    )

    def __repr__(self) -> str:
        return f"<Credito {self.descripcion} ({self.tipo}) a {self.num_pagos} pagos>"


class PagoCredito(ConDueno, Base):
    """Un pago del calendario de un crédito.

    ``capital_centavos`` e ``interes_centavos`` son nulos cuando el crédito se
    registró sin tasa: en ese caso no hay forma de separar uno de otro.
    """

    __tablename__ = "pagos_credito"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint("numero >= 1", name="numero_valido"),
        UniqueConstraint("credito_id", "numero", name="uq_pago_por_credito"),
        Index("ix_pagos_credito_fecha", "fecha_programada"),
        Index("ix_pagos_credito_pagado", "pagado"),
        Index("ix_pagos_credito_cuenta_fecha_pago", "cuenta_id", "fecha_pago"),
        unico_con_dueno(),
        referencia_con_dueno("credito_id", "creditos", "CASCADE"),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    credito_id: Mapped[int] = mapped_column(Integer, nullable=False)
    numero: Mapped[int] = mapped_column(Integer, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    capital_centavos: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    interes_centavos: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    saldo_despues_centavos: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    fecha_programada: Mapped[date] = mapped_column(Date, nullable=False)
    pagado: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fecha_pago: Mapped[date | None] = mapped_column(Date, nullable=True)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)

    credito: Mapped[Credito] = relationship(
        back_populates="pagos",
        primaryjoin=lambda: Credito.id == PagoCredito.credito_id,
        foreign_keys=lambda: [PagoCredito.credito_id],
    )

    def __repr__(self) -> str:
        return f"<PagoCredito {self.numero} del {self.fecha_programada}>"


class AbonoCredito(ConDueno, Base):
    """Un pago extraordinario que va directo al capital de un crédito.

    Guarda el estado del calendario justo antes del abono: con él, borrar el último
    abono regenera exactamente los pagos que había, sin aproximar.
    """

    __tablename__ = "abonos_credito"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint(
            "modo IN ('reducir_plazo', 'reducir_mensualidad')", name="modo_valido"
        ),
        CheckConstraint("num_pagos_antes BETWEEN 2 AND 360", name="plazo_antes_valido"),
        CheckConstraint("pago_centavos_antes > 0", name="pago_antes_positivo"),
        CheckConstraint("capital_antes_centavos > 0", name="capital_antes_positivo"),
        Index("ix_abonos_credito_credito_id", "credito_id"),
        Index("ix_abonos_credito_cuenta_fecha", "cuenta_id", "fecha"),
        unico_con_dueno(),
        referencia_con_dueno("credito_id", "creditos", "CASCADE"),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    credito_id: Mapped[int] = mapped_column(Integer, nullable=False)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    modo: Mapped[str] = mapped_column(String(20), nullable=False)
    num_pagos_antes: Mapped[int] = mapped_column(Integer, nullable=False)
    pago_centavos_antes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    capital_antes_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    credito: Mapped[Credito] = relationship(
        back_populates="abonos",
        primaryjoin=lambda: Credito.id == AbonoCredito.credito_id,
        foreign_keys=lambda: [AbonoCredito.credito_id],
    )

    def __repr__(self) -> str:
        return f"<AbonoCredito {self.monto_centavos} del {self.fecha}>"
