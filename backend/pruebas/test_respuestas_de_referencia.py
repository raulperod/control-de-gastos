"""Las pantallas pesadas responden exactamente lo mismo que antes de optimizarlas.

Se siembra una sola vez por prueba (son unas mil altas) y se recorren todas las
rutas, juntando las diferencias en un único mensaje de fallo. Los JSON de
``referencia/`` se generaron con el código previo a la optimización y no se
regeneran.
"""

from __future__ import annotations

import json

from pruebas.escenario_referencia import (
    DIRECTORIO,
    RUTAS_DE_REFERENCIA,
    nombre_de_archivo,
    sembrar,
)

# Campos que se añadieron a las respuestas después de generar la referencia. Una
# clave con estos nombres puede **sobrar**, nunca faltar, y todo lo demás, montos
# incluidos, se sigue comparando completo. Agregar un nombre aquí es una decisión
# explícita, no una forma de callar una diferencia.
CLAVES_NUEVAS_PERMITIDAS = frozenset(
    {
        "abonos",
        "abonos_credito_centavos",
        "aviso_respaldo",
        "cuenta_id",
        "cuenta_pago_id",
        "cuentas",
        "dinero_disponible_centavos",
    }
)


def _diferencias(esperado, obtenido, ruta: str = "$") -> list[str]:
    if type(esperado) is not type(obtenido):
        return [f"{ruta}: se esperaba {esperado!r} y llegó {obtenido!r}"]
    if isinstance(esperado, dict):
        encontradas = []
        for clave in sorted(set(esperado) | set(obtenido)):
            if clave not in obtenido:
                encontradas.append(f"{ruta}.{clave}: falta")
            elif clave not in esperado:
                if clave in CLAVES_NUEVAS_PERMITIDAS:
                    continue
                encontradas.append(f"{ruta}.{clave}: sobra")
            else:
                encontradas += _diferencias(esperado[clave], obtenido[clave], f"{ruta}.{clave}")
        return encontradas
    if isinstance(esperado, list):
        if len(esperado) != len(obtenido):
            return [f"{ruta}: {len(esperado)} elementos esperados y llegaron {len(obtenido)}"]
        encontradas = []
        for posicion, (a, b) in enumerate(zip(esperado, obtenido, strict=True)):
            encontradas += _diferencias(a, b, f"{ruta}[{posicion}]")
        return encontradas
    return [] if esperado == obtenido else [f"{ruta}: se esperaba {esperado!r} y llegó {obtenido!r}"]


def test_las_respuestas_coinciden_con_la_referencia(cliente):
    sembrar(cliente, 24)
    fallos = []
    for ruta in RUTAS_DE_REFERENCIA:
        archivo = DIRECTORIO / nombre_de_archivo(ruta)
        esperado = json.loads(archivo.read_text(encoding="utf-8"))
        respuesta = cliente.get(ruta)
        if respuesta.status_code != 200:
            fallos.append(f"{ruta}: respondió {respuesta.status_code}")
            continue
        fallos += [f"{ruta} {d}" for d in _diferencias(esperado, respuesta.json())[:10]]
    assert not fallos, "\n".join(fallos)


def test_el_comparador_solo_tolera_las_claves_nuevas_permitidas():
    esperado = {"total_centavos": 100, "creditos": [{"id": 1}]}
    con_abonos = {"total_centavos": 100, "creditos": [{"id": 1, "abonos": []}]}
    con_otra = {"total_centavos": 100, "creditos": [{"id": 1, "otra": 0}]}
    otro_monto = {"total_centavos": 101, "creditos": [{"id": 1}], "abonos": []}

    assert _diferencias(esperado, con_abonos) == []
    assert _diferencias(esperado, con_otra) == ["$.creditos[0].otra: sobra"]
    assert _diferencias({**esperado, "abonos": []}, esperado) == ["$.abonos: falta"]
    assert _diferencias(esperado, otro_monto) == [
        "$.total_centavos: se esperaba 100 y llegó 101"
    ]
