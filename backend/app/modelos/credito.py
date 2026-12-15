"""Compras a Meses Sin Intereses, sus mensualidades y los pagos a tarjeta."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Index,
    Integer,
    String,
    Table,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import (
    Base,
    ConDueno,
    ahora_utc,
    columna_dueno_de_asociacion,
    referencia_con_dueno,
    unico_con_dueno,
)
from .catalogos import Etiqueta, Tarjeta

ESTADO_ACTIVA = "activa"
ESTADO_LIQUIDADA = "liquidada"
ESTADOS_COMPRA = (ESTADO_ACTIVA, ESTADO_LIQUIDADA)

# Relación N:M entre compras a MSI y etiquetas. Igual que `gasto_etiqueta`: el par es
# la clave primaria y el dueño entra en las dos referencias.
compra_msi_etiqueta = Table(
    "compra_msi_etiqueta",
    Base.metadata,
    Column("compra_msi_id", Integer, primary_key=True),
    Column("etiqueta_id", Integer, primary_key=True, index=True),
    columna_dueno_de_asociacion(),
    referencia_con_dueno("compra_msi_id", "compras_msi", "CASCADE"),
    referencia_con_dueno("etiqueta_id", "etiquetas", "RESTRICT"),
)


class CompraMSI(ConDueno, Base):
    """Una compra diferida a meses sin intereses.

    Puede darse de alta ya en curso indicando cuántas mensualidades se llevan
    pagadas: es la vía de migración desde el control anterior en Excel.
    """

    __tablename__ = "compras_msi"
    __table_args__ = (
        CheckConstraint("monto_total_centavos > 0", name="monto_positivo"),
        CheckConstraint("num_meses BETWEEN 2 AND 60", name="plazo_valido"),
        CheckConstraint(
            "meses_pagados_al_alta >= 0 AND meses_pagados_al_alta < num_meses",
            name="meses_pagados_valido",
        ),
        CheckConstraint("estado IN ('activa', 'liquidada')", name="estado_valido"),
        Index("ix_compras_msi_tarjeta", "tarjeta_id"),
        unico_con_dueno(),
        referencia_con_dueno("tarjeta_id", "tarjetas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tarjeta_id: Mapped[int] = mapped_column(Integer, nullable=False)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False)
    monto_total_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    num_meses: Mapped[int] = mapped_column(Integer, nullable=False)
    fecha_compra: Mapped[date] = mapped_column(Date, nullable=False)
    meses_pagados_al_alta: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default=ESTADO_ACTIVA)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    # Las uniones van solo por `id`, que ya es único: si incluyeran `usuario_id`, cada
    # relación querría escribirlo y competirían por la misma columna.
    mensualidades: Mapped[list[MensualidadMSI]] = relationship(
        back_populates="compra",
        primaryjoin=lambda: CompraMSI.id == MensualidadMSI.compra_msi_id,
        foreign_keys=lambda: [MensualidadMSI.compra_msi_id],
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="MensualidadMSI.numero",
    )
    etiquetas: Mapped[list[Etiqueta]] = relationship(
        secondary=compra_msi_etiqueta,
        primaryjoin=lambda: CompraMSI.id == compra_msi_etiqueta.c.compra_msi_id,
        secondaryjoin=lambda: Etiqueta.id == compra_msi_etiqueta.c.etiqueta_id,
        lazy="selectin",
        order_by=Etiqueta.nombre,
    )
    tarjeta: Mapped[Tarjeta] = relationship(
        primaryjoin=lambda: CompraMSI.tarjeta_id == Tarjeta.id,
        foreign_keys=lambda: [CompraMSI.tarjeta_id],
        lazy="joined",
    )

    def __repr__(self) -> str:
        return f"<CompraMSI {self.descripcion} a {self.num_meses} meses>"


class MensualidadMSI(ConDueno, Base):
    """Una mensualidad del calendario de una compra a MSI.

    El calendario completo se materializa al dar de alta la compra: así se puede
    marcar cada mensualidad como pagada, ligarla al pago del corte y proyectar los
    compromisos futuros con consultas simples.
    """

    __tablename__ = "mensualidades_msi"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint("numero >= 1", name="numero_valido"),
        UniqueConstraint("compra_msi_id", "numero", name="uq_mensualidad_por_compra"),
        Index("ix_mensualidades_fecha_corte", "fecha_corte"),
        Index("ix_mensualidades_pagada", "pagada"),
        unico_con_dueno(),
        referencia_con_dueno("compra_msi_id", "compras_msi", "CASCADE"),
        referencia_con_dueno("pago_tarjeta_id", "pagos_tarjeta", "SET NULL"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    compra_msi_id: Mapped[int] = mapped_column(Integer, nullable=False)
    numero: Mapped[int] = mapped_column(Integer, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fecha_corte: Mapped[date] = mapped_column(Date, nullable=False)
    pagada: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fecha_pago: Mapped[date | None] = mapped_column(Date, nullable=True)
    pago_tarjeta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)

    compra: Mapped[CompraMSI] = relationship(
        back_populates="mensualidades",
        primaryjoin=lambda: CompraMSI.id == MensualidadMSI.compra_msi_id,
        foreign_keys=lambda: [MensualidadMSI.compra_msi_id],
    )

    def __repr__(self) -> str:
        return f"<MensualidadMSI {self.numero} corte {self.fecha_corte}>"


class PagoTarjeta(ConDueno, Base):
    """Un pago realizado a una tarjeta de crédito.

    Un pago puede cubrir varias mensualidades MSI: la relación se guarda en
    ``mensualidades_msi.pago_tarjeta_id``, no en una tabla intermedia.
    """

    __tablename__ = "pagos_tarjeta"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        Index("ix_pagos_tarjeta_fecha", "tarjeta_id", "fecha"),
        Index("ix_pagos_tarjeta_cuenta_fecha", "cuenta_id", "fecha"),
        unico_con_dueno(),
        referencia_con_dueno("tarjeta_id", "tarjetas", "RESTRICT"),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tarjeta_id: Mapped[int] = mapped_column(Integer, nullable=False)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    nota: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    def __repr__(self) -> str:
        return f"<PagoTarjeta {self.fecha} tarjeta {self.tarjeta_id}>"
