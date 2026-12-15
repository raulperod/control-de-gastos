"""Catálogos del sistema: etiquetas, tarjetas de crédito y configuración."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Integer,
    PrimaryKeyConstraint,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, ConDueno, ahora_utc, referencia_con_dueno, unico_con_dueno

# Métodos de pago admitidos para un gasto.
METODO_EFECTIVO = "efectivo"
METODO_DEBITO = "debito"
METODO_CREDITO = "credito"
METODOS_PAGO = (METODO_EFECTIVO, METODO_DEBITO, METODO_CREDITO)


class Etiqueta(ConDueno, Base):
    """Etiqueta temática de un gasto (despensa, gasolina, salud...).

    Nunca se elimina: se desactiva. Así el historial conserva su clasificación.
    """

    __tablename__ = "etiquetas"
    __table_args__ = (
        unico_con_dueno(),
        UniqueConstraint("usuario_id", "nombre"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    nombre: Mapped[str] = mapped_column(String(60), nullable=False)
    color: Mapped[str] = mapped_column(String(7), nullable=False, default="#8e8e93")
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    def __repr__(self) -> str:
        return f"<Etiqueta {self.nombre}>"


class Tarjeta(ConDueno, Base):
    """Tarjeta de crédito con su ciclo de corte y su línea autorizada."""

    __tablename__ = "tarjetas"
    __table_args__ = (
        CheckConstraint("dia_corte BETWEEN 1 AND 31", name="dia_corte_valido"),
        CheckConstraint("dia_limite_pago BETWEEN 1 AND 31", name="dia_limite_valido"),
        CheckConstraint("limite_credito_centavos > 0", name="limite_positivo"),
        unico_con_dueno(),
        UniqueConstraint("usuario_id", "alias"),
        referencia_con_dueno("cuenta_pago_id", "cuentas", "RESTRICT"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    alias: Mapped[str] = mapped_column(String(60), nullable=False)
    banco: Mapped[str] = mapped_column(String(60), nullable=False)
    dia_corte: Mapped[int] = mapped_column(Integer, nullable=False)
    dia_limite_pago: Mapped[int] = mapped_column(Integer, nullable=False)
    limite_credito_centavos: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Cuenta de la que sale el pago de la tarjeta por omisión.
    cuenta_pago_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    color: Mapped[str] = mapped_column(String(7), nullable=False, default="#007aff")
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    creada_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=ahora_utc
    )

    def __repr__(self) -> str:
        return f"<Tarjeta {self.alias} ({self.banco})>"


class Configuracion(ConDueno, Base):
    """Preferencias del usuario guardadas como pares clave/valor."""

    __tablename__ = "configuracion"
    __table_args__ = (PrimaryKeyConstraint("usuario_id", "clave"),)

    clave: Mapped[str] = mapped_column(String(60), nullable=False)
    valor: Mapped[str] = mapped_column(String(200), nullable=False)

    def __repr__(self) -> str:
        return f"<Configuracion {self.clave}={self.valor}>"


# Claves de configuración conocidas y sus valores por omisión.
CONFIGURACION_POR_OMISION: dict[str, str] = {
    "umbral_utilizacion_medio": "30",
    "umbral_utilizacion_alto": "70",
    "umbral_presupuesto_alerta": "80",
    "umbral_presupuesto_excedido": "100",
    # Retención de ISR sobre el capital ahorrado, en puntos base anuales. El 0.50 %
    # es la tasa vigente en México; se deja configurable porque cambia cada año en
    # la Ley de Ingresos y nadie querrá recompilar la aplicación por eso.
    "tasa_isr_ahorro_bps": "50",
}
