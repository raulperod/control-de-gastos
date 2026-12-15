"""Cuenta los envíos reales del cliente a la base, con un proxy TCP de por medio.

Contar sentencias de SQLAlchemy no basta: `BEGIN`, `ROLLBACK` y la comprobación de
la conexión también son viajes de ida y vuelta, y en la nube cada uno cuesta decenas
de milisegundos. El proxy cuenta lo que de verdad cruza el cable.
"""

from __future__ import annotations

import socket
import threading
from collections.abc import Iterator
from contextlib import contextmanager

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.engine import make_url

import app.base_datos as base_datos


class ProxyContador:
    """Reenvía a la base y cuenta cada bloque que manda el cliente.

    El cliente espera la respuesta antes de mandar lo siguiente, así que cada
    bloque recibido es un viaje.
    """

    def __init__(self, host: str, puerto: int) -> None:
        self.destino = (host, puerto)
        self.envios = 0
        self.sentencias = 0
        self._candado = threading.Lock()
        self._servidor = socket.socket()
        self._servidor.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._servidor.bind(("127.0.0.1", 0))
        self._servidor.listen()
        self.puerto = self._servidor.getsockname()[1]
        self._enchufes: list[socket.socket] = []
        threading.Thread(target=self._aceptar, daemon=True).start()

    def _aceptar(self) -> None:
        while True:
            try:
                cliente, _ = self._servidor.accept()
            except OSError:
                return
            base = socket.create_connection(self.destino)
            self._enchufes += [cliente, base]
            threading.Thread(target=self._tubo, args=(cliente, base, True), daemon=True).start()
            threading.Thread(target=self._tubo, args=(base, cliente, False), daemon=True).start()

    def _tubo(self, origen: socket.socket, destino: socket.socket, del_cliente: bool) -> None:
        try:
            while datos := origen.recv(65536):
                if del_cliente:
                    with self._candado:
                        self.envios += 1
                destino.sendall(datos)
        except OSError:
            pass
        finally:
            for enchufe in (origen, destino):
                try:
                    enchufe.close()
                except OSError:
                    pass

    def cerrar(self) -> None:
        self._servidor.close()
        for enchufe in self._enchufes:
            try:
                enchufe.close()
            except OSError:
                pass


@contextmanager
def aplicacion_tras_proxy() -> Iterator[ProxyContador]:
    """La aplicación habla con la base a través del proxy, con el motor de producción."""
    url = make_url(base_datos.config.URL_BASE_DATOS)
    proxy = ProxyContador(url.host, url.port)
    motor = base_datos.crear_motor(
        url.set(host="127.0.0.1", port=proxy.puerto).render_as_string(hide_password=False)
    )

    def _contar_sentencia(*_argumentos) -> None:
        proxy.sentencias += 1

    event.listen(motor, "before_cursor_execute", _contar_sentencia)
    anterior = base_datos.SesionLocal.kw.get("bind")
    base_datos.SesionLocal.configure(bind=motor)
    try:
        yield proxy
    finally:
        base_datos.SesionLocal.configure(bind=anterior)
        motor.dispose()
        proxy.cerrar()


def contar_envios(cliente: TestClient, ruta: str) -> tuple[int, int]:
    """``(envíos, sentencias)`` de una petición GET, tras una de calentamiento."""
    with aplicacion_tras_proxy() as proxy:
        cliente.get(ruta)
        envios, sentencias = proxy.envios, proxy.sentencias
        respuesta = cliente.get(ruta)
        envios, sentencias = proxy.envios - envios, proxy.sentencias - sentencias
    assert respuesta.status_code == 200, f"{ruta}: {respuesta.status_code} {respuesta.text}"
    return envios, sentencias
