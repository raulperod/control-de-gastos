"""Lectura y escritura de las preferencias del usuario."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..esquemas.catalogos import ConfiguracionActualizar, ConfiguracionLeer
from ..modelos import CONFIGURACION_POR_OMISION, Configuracion
from .comunes import error_solicitud

# Catálogo inicial de etiquetas comunes. Son categorías genéricas, no datos personales.
# Los colores salen de la paleta de etiquetas del frontend (`utilidades/colores.ts`):
# los de sistema de Apple, sin el verde, el rojo ni el naranja, que ya significan
# positivo, negativo y atención.
ETIQUETAS_INICIALES: tuple[tuple[str, str], ...] = (
    ("Despensa", "#00c7be"),
    ("Gasolina", "#ffcc00"),
    ("Salud", "#ff2d55"),
    ("Entretenimiento", "#af52de"),
    ("Hogar", "#a2845e"),
    ("Educación", "#007aff"),
    ("Transporte", "#32ade6"),
    ("Restaurantes", "#30b0c7"),
    ("Ropa", "#5856d6"),
    ("Servicios", "#8e8e93"),
)


@dataclass(frozen=True)
class UmbralesConfigurados:
    """Umbrales de alerta vigentes, ya convertidos a enteros."""

    utilizacion_medio: int
    utilizacion_alto: int
    presupuesto_alerta: int
    presupuesto_excedido: int
    # Retención de ISR sobre el capital ahorrado, en puntos base anuales. Cambia
    # cada año en la Ley de Ingresos, por eso se configura y no se escribe en código.
    isr_ahorro_bps: int


def leer_valores(sesion: Session) -> dict[str, str]:
    """Configuración completa, rellenando con los valores por omisión lo que falte.

    Una sola consulta: el Panel la reparte entre los umbrales y el aviso de respaldo.
    """
    guardados = {c.clave: c.valor for c in sesion.scalars(select(Configuracion)).all()}
    return {**CONFIGURACION_POR_OMISION, **guardados}


def obtener_umbrales(sesion: Session) -> UmbralesConfigurados:
    """Umbrales de alerta vigentes."""
    return umbrales_de(leer_valores(sesion))


def umbrales_de(valores: dict[str, str]) -> UmbralesConfigurados:
    """Umbrales de alerta a partir de la configuración ya leída."""
    return UmbralesConfigurados(
        utilizacion_medio=int(valores["umbral_utilizacion_medio"]),
        utilizacion_alto=int(valores["umbral_utilizacion_alto"]),
        presupuesto_alerta=int(valores["umbral_presupuesto_alerta"]),
        presupuesto_excedido=int(valores["umbral_presupuesto_excedido"]),
        isr_ahorro_bps=int(valores["tasa_isr_ahorro_bps"]),
    )


def leer(sesion: Session) -> ConfiguracionLeer:
    """Configuración completa para la pantalla de ajustes."""
    umbrales = obtener_umbrales(sesion)
    return ConfiguracionLeer(
        umbral_utilizacion_medio=umbrales.utilizacion_medio,
        umbral_utilizacion_alto=umbrales.utilizacion_alto,
        umbral_presupuesto_alerta=umbrales.presupuesto_alerta,
        umbral_presupuesto_excedido=umbrales.presupuesto_excedido,
        tasa_isr_ahorro_bps=umbrales.isr_ahorro_bps,
    )


# Los mismos topes que `ConfiguracionActualizar`; aquí los aplica también la restauración.
RANGOS_DE_UMBRALES: dict[str, tuple[int, int]] = {
    "umbral_utilizacion_medio": (1, 100),
    "umbral_utilizacion_alto": (1, 100),
    "umbral_presupuesto_alerta": (1, 100),
    "umbral_presupuesto_excedido": (1, 200),
    "tasa_isr_ahorro_bps": (0, 2_000),
}


def error_de_umbrales(valores: dict[str, int]) -> str | None:
    """Por qué una combinación de umbrales no se puede guardar; ``None`` si es válida."""
    for clave, (minimo, maximo) in RANGOS_DE_UMBRALES.items():
        if not minimo <= valores[clave] <= maximo:
            return f"El valor de {clave} debe estar entre {minimo} y {maximo}."
    if valores["umbral_utilizacion_medio"] >= valores["umbral_utilizacion_alto"]:
        return "El umbral de utilización medio debe ser menor que el alto."
    if valores["umbral_presupuesto_alerta"] >= valores["umbral_presupuesto_excedido"]:
        return "El umbral de alerta del presupuesto debe ser menor que el de excedido."
    return None


def actualizar(sesion: Session, datos: ConfiguracionActualizar) -> ConfiguracionLeer:
    """Actualiza los umbrales configurables, validando su coherencia."""
    actuales = obtener_umbrales(sesion)
    nuevos = {
        "umbral_utilizacion_medio": datos.umbral_utilizacion_medio
        or actuales.utilizacion_medio,
        "umbral_utilizacion_alto": datos.umbral_utilizacion_alto or actuales.utilizacion_alto,
        "umbral_presupuesto_alerta": datos.umbral_presupuesto_alerta
        or actuales.presupuesto_alerta,
        "umbral_presupuesto_excedido": datos.umbral_presupuesto_excedido
        or actuales.presupuesto_excedido,
        # Se compara contra None, no por verdad: cero es un valor legítimo aquí
        # (una cuenta exenta) y `or` lo tomaría por «no lo mandaron».
        "tasa_isr_ahorro_bps": (
            actuales.isr_ahorro_bps
            if datos.tasa_isr_ahorro_bps is None
            else datos.tasa_isr_ahorro_bps
        ),
    }

    motivo = error_de_umbrales(nuevos)
    if motivo:
        raise error_solicitud(motivo)

    # Por consulta y no con `sesion.get`: la llave primaria es (usuario_id, clave) y
    # el dueño lo pone el filtro de la sesión.
    guardados = {c.clave: c for c in sesion.scalars(select(Configuracion)).all()}
    for clave, valor in nuevos.items():
        registro = guardados.get(clave)
        if registro is None:
            sesion.add(Configuracion(clave=clave, valor=str(valor)))
        else:
            registro.valor = str(valor)
    sesion.commit()
    return leer(sesion)
