"""Lógica de negocio pura del sistema de finanzas.

Los módulos de este paquete no dependen de FastAPI, SQLAlchemy ni de los modelos
de base de datos: reciben datos simples (fechas, enteros de centavos) y devuelven
resultados. Esa independencia es lo que permite probarlos exhaustivamente.
"""
