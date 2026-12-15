"""Verificación del token de acceso que emite Supabase.

El backend no confía en nada de la petición salvo en un token firmado por Supabase:
el usuario sale del ``sub`` de un token cuya firma, emisor, audiencia y vigencia se
comprobaron aquí.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any, Protocol
from uuid import UUID

import jwt
from jwt.exceptions import PyJWTError

from . import config

# Solo asimétricos. Aceptar HS256 permitiría firmar con la llave pública como secreto,
# y "none" aceptaría tokens sin firma.
ALGORITMOS = ["ES256", "RS256"]
MARGEN_SEGUNDOS = 10
VIGENCIA_CACHE_SEGUNDOS = 600
ESPERA_MAXIMA_SEGUNDOS = 5
# Entre recargas forzadas por un `kid` desconocido. Corta para que una llave recién
# rotada se reconozca pronto; suficiente para que un `kid` inventado no sature el JWKS.
ESPERA_ENTRE_RECARGAS_SEGUNDOS = 10


class SesionInvalida(Exception):
    """El token no prueba quién es el usuario: vencido, alterado o ajeno."""


class FaltaSegundoPaso(SesionInvalida):
    """El token es válido pero la sesión no pasó la verificación en dos pasos (``aal2``)."""


class LlavesInalcanzables(Exception):
    """No se pudieron obtener las llaves públicas para verificar el token."""


class ProveedorLlaves(Protocol):
    def llave_para(self, kid: str) -> Any:
        """Llave pública del ``kid``.

        Si el ``kid`` no está en caché vuelve a pedir las llaves una sola vez (salvo
        que otra recarga forzada sea demasiado reciente); si sigue sin aparecer lanza
        ``SesionInvalida``. Si no puede pedirlas lanza
        ``LlavesInalcanzables``.
        """
        ...


class ProveedorJWKS:
    """Llaves del JWKS de Supabase, a través de ``jwt.PyJWKClient``.

    Entrega el ``PyJWK`` completo para que ``jwt.decode`` exija además que el
    algoritmo del token sea el de la llave.
    """

    def __init__(
        self,
        cliente: jwt.PyJWKClient,
        *,
        espera_entre_recargas: float = ESPERA_ENTRE_RECARGAS_SEGUNDOS,
        reloj: Callable[[], float] = time.monotonic,
    ):
        self._cliente = cliente
        self._espera_entre_recargas = espera_entre_recargas
        self._reloj = reloj
        self._ultima_recarga: float | None = None
        self._candado = threading.Lock()

    def _buscar(self, kid: str, *, recargar: bool) -> jwt.PyJWK | None:
        try:
            firmantes = self._cliente.get_signing_keys(refresh=recargar)
        except (PyJWTError, ValueError, OSError) as error:
            # Sin red, cuerpo que no es JSON (ValueError), conexión cortada a media
            # lectura (OSError) o conjunto sin llaves de firma: falla de Supabase o de
            # configuración, no del token.
            raise LlavesInalcanzables(type(error).__name__) from error
        return self._cliente.match_kid(firmantes, kid)

    def llave_para(self, kid: str) -> Any:
        llave = self._buscar(kid, recargar=False)
        if llave is not None:
            return llave
        with self._candado:
            ahora = self._reloj()
            en_espera = (
                self._ultima_recarga is not None
                and ahora - self._ultima_recarga < self._espera_entre_recargas
            )
            # En espera no se descarga nada: un `kid` inventado no puede provocar una
            # descarga por petición. Otra petición pudo haber recargado mientras tanto.
            llave = self._buscar(kid, recargar=not en_espera)
            if not en_espera:
                self._ultima_recarga = ahora
        if llave is None:
            raise SesionInvalida
        return llave


def proveedor_jwks(url: str) -> ProveedorLlaves:
    """Proveedor con caché de 10 minutos sobre el JWKS de ``url``."""
    return ProveedorJWKS(
        jwt.PyJWKClient(
            url,
            lifespan=VIGENCIA_CACHE_SEGUNDOS,
            timeout=ESPERA_MAXIMA_SEGUNDOS,
        )
    )


class LlavesDelProceso:
    """Crea el proveedor real en el primer uso y lo comparte con todo el proceso.

    Perezoso para que importar la aplicación no exija ``FINANZAS_SUPABASE_URL`` ni
    toque la red.
    """

    def __init__(self) -> None:
        self._proveedor: ProveedorLlaves | None = None
        # Dos peticiones simultáneas en el primer uso crearían dos clientes, cada uno
        # con su propia caché.
        self._candado = threading.Lock()

    def _obtener(self) -> ProveedorLlaves:
        if self._proveedor is None:
            with self._candado:
                if self._proveedor is None:
                    if not config.SUPABASE_URL:
                        raise LlavesInalcanzables("Falta FINANZAS_SUPABASE_URL.")
                    try:
                        self._proveedor = proveedor_jwks(config.URL_LLAVES)
                    except (PyJWTError, ValueError) as error:
                        # Por ejemplo, una URL sin http(s)://. No se guarda nada: se
                        # vuelve a intentar en la siguiente petición.
                        raise LlavesInalcanzables(type(error).__name__) from error
        return self._proveedor

    def llave_para(self, kid: str) -> Any:
        return self._obtener().llave_para(kid)


LLAVES_DEL_PROCESO = LlavesDelProceso()


def verificar_token(
    token: str,
    *,
    llaves: ProveedorLlaves,
    emisor: str,
    audiencia: str = "authenticated",
) -> UUID:
    """Identificador del usuario dueño del token, o ``SesionInvalida``."""
    try:
        encabezado = jwt.get_unverified_header(token)
    except PyJWTError:
        raise SesionInvalida from None
    kid = encabezado.get("kid")
    if encabezado.get("alg") not in ALGORITMOS or not isinstance(kid, str) or not kid:
        raise SesionInvalida

    llave = llaves.llave_para(kid)
    try:
        datos = jwt.decode(
            token,
            llave,
            algorithms=ALGORITMOS,
            audience=audiencia,
            issuer=emisor,
            leeway=MARGEN_SEGUNDOS,
            options={"require": ["exp", "iss", "aud", "sub"]},
        )
    except (PyJWTError, TypeError, ValueError):
        # TypeError/ValueError: la llave no corresponde al algoritmo del encabezado.
        raise SesionInvalida from None

    # Los anónimos tienen sesión válida de Supabase pero no son personas invitadas.
    if datos.get("is_anonymous") is True:
        raise SesionInvalida

    if datos.get("aal") != "aal2":
        raise FaltaSegundoPaso

    sub = datos.get("sub")
    if not isinstance(sub, str):
        raise SesionInvalida
    try:
        usuario = UUID(sub)
    except ValueError:
        raise SesionInvalida from None
    # `UUID()` también acepta llaves, sin guiones o mayúsculas; Supabase no emite esas.
    if str(usuario) != sub:
        raise SesionInvalida
    return usuario
