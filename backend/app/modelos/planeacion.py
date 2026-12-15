"""Planeación financiera: presupuestos por etiqueta y metas de ahorro."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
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

META_ACTIVA = "activa"
META_COMPLETADA = "completada"
META_ARCHIVADA = "archivada"
ESTADOS_META = (META_ACTIVA, META_COMPLETADA, META_ARCHIVADA)


class Presupuesto(ConDueno, Base):
    """Presupuesto mensual asignado a una etiqueta.

    Se guarda una fila por etiqueta y mes para conservar el histórico real de lo
    que se presupuestó en cada periodo, no solo el valor vigente.
    """

    __tablename__ = "presupuestos"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint("mes BETWEEN 1 AND 12", name="mes_valido"),
        CheckConstraint("anio BETWEEN 2000 AND 2999", name="anio_valido"),
        UniqueConstraint(
            "usuario_id", "etiqueta_id", "anio", "mes", name="uq_presupuesto_por_mes"
        ),
        Index("ix_presupuestos_periodo", "anio", "mes"),
        unico_con_dueno(),
        referencia_con_dueno("etiqueta_id", "etiquetas", "CASCADE"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    etiqueta_id: Mapped[int] = mapped_column(Integer, nullable=False)
    anio: Mapped[int] = mapped_column(Integer, nullable=False)
    mes: Mapped[int] = mapped_column(Integer, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)

    # La unión va solo por `id`: con `usuario_id` la relación querría escribirlo.
    etiqueta: Mapped[Etiqueta] = relationship(
        primaryjoin=lambda: Presupuesto.etiqueta_id == Etiqueta.id,
        foreign_keys=lambda: [Presupuesto.etiqueta_id],
        lazy="joined",
    )

    def __repr__(self) -> str:
        return f"<Presupuesto etiqueta {self.etiqueta_id} {self.mes}/{self.anio}>"


class MetaAhorro(ConDueno, Base):
    """Meta de ahorro con aportaciones registradas manualmente."""

    __tablename__ = "metas_ahorro"
    __table_args__ = (
        CheckConstraint("monto_objetivo_centavos > 0", name="objetivo_positivo"),
        CheckConstraint(
            "estado IN ('activa', 'completada', 'archivada')", name="estado_valido"
        ),
        unico_con_dueno(),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    nombre: Mapped[str] = mapped_column(String(120), nullable=False)
    monto_objetivo_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fecha_objetivo: Mapped[date | None] = mapped_column(Date, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), nullable=False, default=META_ACTIVA)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    aportaciones: Mapped[list[AportacionMeta]] = relationship(
        back_populates="meta",
        primaryjoin=lambda: MetaAhorro.id == AportacionMeta.meta_id,
        foreign_keys=lambda: [AportacionMeta.meta_id],
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="AportacionMeta.fecha",
    )

    def __repr__(self) -> str:
        return f"<MetaAhorro {self.nombre}>"


class AportacionMeta(ConDueno, Base):
    """Una aportación hecha a una meta de ahorro."""

    __tablename__ = "aportaciones_meta"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        Index("ix_aportaciones_meta", "meta_id", "fecha"),
        unico_con_dueno(),
        referencia_con_dueno("meta_id", "metas_ahorro", "CASCADE"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    meta_id: Mapped[int] = mapped_column(Integer, nullable=False)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    nota: Mapped[str] = mapped_column(String(200), nullable=False, default="")

    meta: Mapped[MetaAhorro] = relationship(
        back_populates="aportaciones",
        primaryjoin=lambda: MetaAhorro.id == AportacionMeta.meta_id,
        foreign_keys=lambda: [AportacionMeta.meta_id],
    )

    def __repr__(self) -> str:
        return f"<AportacionMeta meta {self.meta_id} {self.fecha}>"
