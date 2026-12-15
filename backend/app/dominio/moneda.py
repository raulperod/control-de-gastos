"""Conversión y formato de montos en pesos mexicanos.

Regla del sistema: **el dinero se guarda y se opera siempre como enteros de
centavos**. Los decimales solo aparecen al presentar un monto al usuario o al
exportarlo a una hoja de cálculo. Nunca se usan flotantes binarios para dinero.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENTAVOS_POR_PESO = 100

# Caracteres que se ignoran al interpretar un monto escrito por una persona.
_CARACTERES_A_LIMPIAR = ("$", " ", " ", "MXN", "mxn")


def centavos_a_decimal(centavos: int) -> Decimal:
    """Convierte centavos a un Decimal exacto con dos posiciones (para exportar)."""
    return (Decimal(centavos) / Decimal(CENTAVOS_POR_PESO)).quantize(Decimal("0.01"))


def centavos_a_texto(centavos: int, con_simbolo: bool = True) -> str:
    """Formatea centavos como moneda mexicana: ``$1,234.56`` (o ``-$1,234.56``)."""
    negativo = centavos < 0
    pesos, resto = divmod(abs(centavos), CENTAVOS_POR_PESO)
    texto = f"{pesos:,}.{resto:02d}"
    if con_simbolo:
        texto = f"${texto}"
    return f"-{texto}" if negativo else texto


def texto_a_centavos(texto: str) -> int:
    """Interpreta un monto escrito por una persona y lo convierte a centavos.

    Acepta ``1234.5``, ``$1,234.56`` y ``1 234,56``. Redondea a dos decimales con
    redondeo comercial (medio hacia arriba).
    """
    if isinstance(texto, int) and not isinstance(texto, bool):
        return texto * CENTAVOS_POR_PESO
    if not isinstance(texto, str):
        raise TypeError("El monto debe ser texto.")

    limpio = texto.strip()
    for caracter in _CARACTERES_A_LIMPIAR:
        limpio = limpio.replace(caracter, "")

    # La coma puede ser separador de miles ("1,234.56") o decimal ("1234,56").
    # Se considera decimal solo si es la única coma, no hay punto y le siguen
    # exactamente dos dígitos; en cualquier otro caso es separador de miles.
    if "," in limpio:
        antes, _, despues = limpio.rpartition(",")
        es_decimal = "." not in limpio and "," not in antes and len(despues) == 2
        limpio = f"{antes}.{despues}" if es_decimal else limpio.replace(",", "")

    if not limpio:
        raise ValueError("El monto está vacío.")

    try:
        valor = Decimal(limpio)
    except InvalidOperation as error:
        raise ValueError(f"El monto '{texto}' no es un número válido.") from error

    centavos = (valor * CENTAVOS_POR_PESO).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(centavos)


def validar_monto_positivo(centavos: int, nombre_campo: str = "monto") -> int:
    """Valida que un monto en centavos sea un entero mayor a cero."""
    if not isinstance(centavos, int) or isinstance(centavos, bool):
        raise TypeError(f"El {nombre_campo} debe ser un entero de centavos.")
    if centavos <= 0:
        raise ValueError(f"El {nombre_campo} debe ser mayor a cero.")
    return centavos
