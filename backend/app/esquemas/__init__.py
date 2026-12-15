"""Esquemas de entrada y salida de la API (Pydantic v2).

Convenciones:

- Los montos siempre se llaman ``*_centavos`` y son enteros mayores a cero.
- Las fechas viajan como ISO ``AAAA-MM-DD``; el formato ``dd/mm/aaaa`` es cosa de
  la interfaz.
- Los esquemas de entrada rechazan campos desconocidos para detectar errores pronto.
"""
