"""Movimientos de dinero: gastos, ingresos y sus plantillas recurrentes."""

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

# Tipos de ingreso admitidos.
TIPO_NOMINA = "nomina"
TIPO_BONO = "bono"
TIPO_TRABAJO_EXTRA = "trabajo_extra"
# Lo que paga una caja de ahorro. Es ingreso pasivo: no se trabaja por él, así que
# se distingue de los otros tres para poder verlo aparte.
TIPO_RENDIMIENTO = "rendimiento"
TIPOS_INGRESO = (TIPO_NOMINA, TIPO_BONO, TIPO_TRABAJO_EXTRA, TIPO_RENDIMIENTO)

# Relación N:M entre gastos y etiquetas. Al borrar un gasto se borran sus vínculos;
# una etiqueta en uso no puede eliminarse (por eso se desactiva en lugar de borrarse).
# El par basta como clave primaria porque `gasto_id` ya es único entre usuarios; el
# dueño entra en las dos referencias para que ambos extremos sean del mismo usuario.
gasto_etiqueta = Table(
    "gasto_etiqueta",
    Base.metadata,
    Column("gasto_id", Integer, primary_key=True),
    Column("etiqueta_id", Integer, primary_key=True, index=True),
    columna_dueno_de_asociacion(),
    referencia_con_dueno("gasto_id", "gastos", "CASCADE"),
    referencia_con_dueno("etiqueta_id", "etiquetas", "RESTRICT"),
)


class Gasto(ConDueno, Base):
    """Un gasto puntual. Las mensualidades MSI se modelan aparte."""

    __tablename__ = "gastos"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint(
            "metodo_pago IN ('efectivo', 'debito', 'credito')", name="metodo_valido"
        ),
        CheckConstraint(
            "(metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)",
            name="credito_requiere_tarjeta",
        ),
        # El crédito no mueve dinero de ninguna cuenta: se paga después, con el pago de la tarjeta.
        CheckConstraint(
            "(metodo_pago <> 'credito') OR (cuenta_id IS NULL)",
            name="credito_no_lleva_cuenta",
        ),
        Index("ix_gastos_fecha", "fecha"),
        Index("ix_gastos_tarjeta_fecha", "tarjeta_id", "fecha"),
        Index("ix_gastos_cuenta_fecha", "cuenta_id", "fecha"),
        unico_con_dueno(),
        referencia_con_dueno("tarjeta_id", "tarjetas", "RESTRICT"),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
        referencia_con_dueno("gasto_recurrente_id", "gastos_recurrentes", "SET NULL"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    metodo_pago: Mapped[str] = mapped_column(String(20), nullable=False)
    tarjeta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    gasto_recurrente_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )
    actualizada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc, onupdate=ahora_utc
    )

    # Las uniones van solo por `id`, que ya es único: si incluyeran `usuario_id`, cada
    # relación querría escribirlo y competirían por la misma columna.
    etiquetas: Mapped[list[Etiqueta]] = relationship(
        secondary=gasto_etiqueta,
        primaryjoin=lambda: Gasto.id == gasto_etiqueta.c.gasto_id,
        secondaryjoin=lambda: Etiqueta.id == gasto_etiqueta.c.etiqueta_id,
        lazy="selectin",
        order_by=Etiqueta.nombre,
    )
    tarjeta: Mapped[Tarjeta | None] = relationship(
        primaryjoin=lambda: Gasto.tarjeta_id == Tarjeta.id,
        foreign_keys=lambda: [Gasto.tarjeta_id],
        lazy="joined",
    )

    def __repr__(self) -> str:
        return f"<Gasto {self.fecha} {self.descripcion}>"


class Ingreso(ConDueno, Base):
    """Un ingreso recibido: nómina, bono, trabajo extra o rendimiento del ahorro."""

    __tablename__ = "ingresos"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint(
            "tipo IN ('nomina', 'bono', 'trabajo_extra', 'rendimiento')",
            name="tipo_valido",
        ),
        Index("ix_ingresos_fecha", "fecha"),
        Index("ix_ingresos_tipo", "tipo"),
        Index("ix_ingresos_cuenta_fecha", "cuenta_id", "fecha"),
        unico_con_dueno(),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
        referencia_con_dueno("ingreso_recurrente_id", "ingresos_recurrentes", "SET NULL"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fecha: Mapped[date] = mapped_column(Date, nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ingreso_recurrente_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    def __repr__(self) -> str:
        return f"<Ingreso {self.fecha} {self.tipo}>"


class IngresoRecurrente(ConDueno, Base):
    """Plantilla de un ingreso periódico, típicamente la nómina.

    No genera movimientos por su cuenta: el sistema sugiere las quincenas vencidas
    y el usuario confirma (pudiendo ajustar el monto real) antes de registrarlas.
    """

    __tablename__ = "ingresos_recurrentes"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint("periodicidad IN ('quincenal', 'mensual')", name="periodicidad_valida"),
        CheckConstraint("dia_pago_1 BETWEEN 1 AND 31", name="dia_pago_1_valido"),
        CheckConstraint(
            "dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31", name="dia_pago_2_valido"
        ),
        CheckConstraint(
            "monto_centavos_2 IS NULL OR monto_centavos_2 > 0",
            name="monto_2_positivo",
        ),
        # Un segundo monto solo significa algo si hay una segunda quincena.
        CheckConstraint(
            "monto_centavos_2 IS NULL OR dia_pago_2 IS NOT NULL",
            name="monto_2_requiere_segundo_dia",
        ),
        unico_con_dueno(),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False, default=TIPO_NOMINA)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Nulo cuando las dos quincenas se pagan igual: entonces se sugiere
    # `monto_centavos` para ambas y no hay nada que capturar dos veces.
    monto_centavos_2: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    periodicidad: Mapped[str] = mapped_column(String(20), nullable=False)
    dia_pago_1: Mapped[int] = mapped_column(Integer, nullable=False)
    dia_pago_2: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fecha_inicio: Mapped[date] = mapped_column(Date, nullable=False)
    ultima_confirmacion: Mapped[date | None] = mapped_column(Date, nullable=True)
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    def __repr__(self) -> str:
        return f"<IngresoRecurrente {self.descripcion}>"


class GastoRecurrente(ConDueno, Base):
    """Servicio o suscripción que se cobra periódicamente.

    El monto guardado es el estimado; al confirmar el cobro del periodo se puede
    ajustar al monto real (útil para servicios variables como la luz).
    """

    __tablename__ = "gastos_recurrentes"
    __table_args__ = (
        CheckConstraint("monto_centavos > 0", name="monto_positivo"),
        CheckConstraint(
            "periodicidad IN ('mensual', 'bimestral', 'anual')", name="periodicidad_valida"
        ),
        CheckConstraint("dia_cobro BETWEEN 1 AND 31", name="dia_cobro_valido"),
        CheckConstraint(
            "mes_ancla IS NULL OR mes_ancla BETWEEN 1 AND 12", name="mes_ancla_valido"
        ),
        CheckConstraint(
            "metodo_pago IN ('efectivo', 'debito', 'credito')", name="metodo_valido"
        ),
        CheckConstraint(
            "(metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)",
            name="credito_requiere_tarjeta",
        ),
        CheckConstraint(
            "(metodo_pago <> 'credito') OR (cuenta_id IS NULL)",
            name="credito_no_lleva_cuenta",
        ),
        unico_con_dueno(),
        referencia_con_dueno("tarjeta_id", "tarjetas", "RESTRICT"),
        referencia_con_dueno("etiqueta_id", "etiquetas", "RESTRICT"),
        referencia_con_dueno("cuenta_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    descripcion: Mapped[str] = mapped_column(String(200), nullable=False)
    monto_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    periodicidad: Mapped[str] = mapped_column(String(20), nullable=False)
    dia_cobro: Mapped[int] = mapped_column(Integer, nullable=False)
    mes_ancla: Mapped[int | None] = mapped_column(Integer, nullable=True)
    metodo_pago: Mapped[str] = mapped_column(String(20), nullable=False)
    tarjeta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    etiqueta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cuenta_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fecha_inicio: Mapped[date] = mapped_column(Date, nullable=False)
    ultima_confirmacion: Mapped[date | None] = mapped_column(Date, nullable=True)
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    etiqueta: Mapped[Etiqueta | None] = relationship(
        primaryjoin=lambda: GastoRecurrente.etiqueta_id == Etiqueta.id,
        foreign_keys=lambda: [GastoRecurrente.etiqueta_id],
        lazy="joined",
    )

    def __repr__(self) -> str:
        return f"<GastoRecurrente {self.descripcion}>"
