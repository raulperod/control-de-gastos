"""Servicios de aplicación.

Cada servicio orquesta la lógica pura de ``app.dominio`` con la base de datos y es
dueño de sus transacciones. Los routers de ``app.rutas`` solo validan la entrada y
delegan aquí.
"""
