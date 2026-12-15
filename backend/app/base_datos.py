"""Conexión a Postgres y sesión de SQLAlchemy con la identidad del usuario."""

from __future__ import annotations

import json
import re
import threading
import time
from uuid import UUID

import psycopg
from psycopg.conninfo import conninfo_to_dict
from sqlalchemy import Engine, create_engine, event, exc, text
from sqlalchemy.orm import ORMExecuteState, Session, sessionmaker, with_loader_criteria

from . import config
from .modelos.base import Base, ConDueno

__all__ = ["Base", "crear_motor", "motor", "SesionLocal", "sesion_de"]


# `pool_pre_ping` comprobaba la conexión en cada préstamo y costaba un viaje a la base
# por petición. El pooler de Supabase o la red cortan las conexiones que llevan rato
# sin uso, así que solo esas se comprueban. Renovar por edad cuesta una reconexión
# (unos 5 viajes): el contenedor que se duerme ya se lleva su grupo de conexiones.
OCIOSA_TRAS_SEGUNDOS = 30.0
RECICLAR_TRAS_SEGUNDOS = 1800

# Una conexión que la red tiró sin avisar no responde ni con error: sin estos límites,
# la comprobación de una ociosa esperaría minutos a que el sistema la diera por muerta.
LIMITES_DE_RED = {"keepalives": 1, "keepalives_idle": 30, "tcp_user_timeout": 5000}

# Supabase local y el contenedor de prueba hablan sin TLS. "" es el valor por omisión de
# libpq: esta misma máquina.
HOSTS_SIN_TLS = {"", "127.0.0.1", "localhost", "::1", "host.docker.internal"}


def ajustes_tls(url: str) -> dict[str, str]:
    """TLS que verifica el certificado y el nombre del servidor, salvo en una base local.

    Va en los argumentos de conexión y no en la cadena: así pisa cualquier ``sslmode``
    que traiga el secreto. Sin él psycopg usaría ``prefer``, que no verifica a quién le
    habla y acepta bajar a texto plano.

    Lee la cadena como libpq, no como SQLAlchemy: un ``host`` o ``hostaddr`` en el query
    reemplaza al servidor de la cadena, y ``service`` lo trae de otro archivo.
    """
    conninfo = re.sub(r"^postgresql\+\w+://", "postgresql://", url)
    try:
        datos = conninfo_to_dict(conninfo)
    except psycopg.Error:
        raise RuntimeError("La cadena de conexión a Postgres no tiene un formato válido.") from None
    hosts = str(datos.get("host") or "").lower().split(",")
    if all(h in HOSTS_SIN_TLS for h in hosts) and not {"hostaddr", "service"} & datos.keys():
        return {}
    if not config.CERTIFICADO_BASE_DATOS.is_file():
        raise RuntimeError(
            "Falta el certificado raíz de Supabase (backend/certificados/supabase-raiz.crt): "
            "sin él no se puede verificar la conexión a la base."
        )
    return {"sslmode": "verify-full", "sslrootcert": str(config.CERTIFICADO_BASE_DATOS)}


def crear_motor(url: str | None = None) -> Engine:
    """Crea un motor de SQLAlchemy hacia Postgres."""
    destino = url or config.URL_BASE_DATOS
    if not destino:
        raise RuntimeError("Falta FINANZAS_URL_BASE_DATOS: la cadena de conexión a Postgres.")
    motor = create_engine(
        destino,
        pool_size=2,
        max_overflow=2,
        pool_recycle=RECICLAR_TRAS_SEGUNDOS,
        connect_args={**LIMITES_DE_RED, **ajustes_tls(destino)},
        future=True,
    )
    _comprobar_las_ociosas(motor)
    return motor


def _comprobar_las_ociosas(motor: Engine) -> None:
    @event.listens_for(motor, "checkin")
    def _al_devolver(_conexion_dbapi, registro) -> None:
        registro.info["devuelta_en"] = time.monotonic()

    @event.listens_for(motor, "checkout")
    def _al_prestar(conexion_dbapi, registro, _proxy) -> None:
        devuelta_en = registro.info.get("devuelta_en")
        if devuelta_en is None or time.monotonic() - devuelta_en < OCIOSA_TRAS_SEGUNDOS:
            return
        try:
            motor.dialect.do_ping(conexion_dbapi)
        except motor.dialect.loaded_dbapi.Error as error:
            # El grupo descarta esta conexión y presta otra nueva.
            raise exc.DisconnectionError("La conexión ociosa ya no responde.") from error


_motor: Engine | None = None
# Dos peticiones simultáneas en el primer uso crearían dos motores, cada uno con su
# propio grupo de conexiones.
_candado = threading.Lock()


def _obtener_motor() -> Engine:
    global _motor
    if _motor is None:
        with _candado:
            if _motor is None:
                _motor = crear_motor()
    return _motor


class _FabricaDeSesiones(sessionmaker):
    """Enlaza la sesión al motor en el primer uso, no al importar el módulo."""

    def __call__(self, **local_kw):
        if "bind" not in local_kw and self.kw.get("bind") is None:
            motor_compartido = _obtener_motor()
            with _candado:
                if self.kw.get("bind") is None:
                    self.configure(bind=motor_compartido)
        return super().__call__(**local_kw)


SesionLocal = _FabricaDeSesiones(autoflush=False, expire_on_commit=False, future=True)


def __getattr__(nombre: str):
    # `motor` se construye al pedirlo por primera vez, así importar el módulo no exige
    # la variable de entorno.
    if nombre == "motor":
        return _obtener_motor()
    raise AttributeError(nombre)


@event.listens_for(Session, "after_begin")
def _fijar_identidad(sesion: Session, _transaccion, conexion) -> None:
    """Reaplica la identidad en cada transacción.

    `set_config(..., true)` dura una sola transacción; sin repetirlo, `auth.uid()`
    devolvería nulo tras el primer `commit`.
    """
    usuario_id = sesion.info.get("usuario_id")
    if usuario_id is None:
        return
    reclamos = json.dumps({"sub": str(usuario_id), "role": "authenticated"})
    conexion.execute(
        text("select set_config('request.jwt.claims', :reclamos, true)"),
        {"reclamos": reclamos},
    )


def sesion_de(usuario_id: UUID) -> Session:
    """Abre una sesión cuyas transacciones se ejecutan como ese usuario."""
    sesion = SesionLocal()
    sesion.info["usuario_id"] = usuario_id
    return sesion


MENSAJE_SIN_USUARIO = "Consulta sin usuario: abre la sesión con sesion_de(usuario_id)."


@event.listens_for(Session, "do_orm_execute")
def _filtrar_por_dueno(estado: ORMExecuteState) -> None:
    """Capa 1 de aislamiento: toda consulta del ORM ve solo lo del usuario de la sesión.

    Cubre `select`, `session.get`, las cargas de relaciones y los `update`/`delete`
    del ORM. No llevan este filtro, y ahí solo protege RLS: el SQL en texto
    (`text()`), las sentencias de Core sobre las tablas de asociación
    (`gasto_etiqueta`, `compra_msi_etiqueta`), el `insert()` del ORM y las sentencias
    que emite el flush de la unidad de trabajo (su dueño lo pone `_asignar_dueno`).
    """
    usuario_id = estado.session.info.get("usuario_id")
    if usuario_id is None:
        if estado.session.info.get("sin_dueno"):
            return
        if any(issubclass(m.class_, ConDueno) for m in estado.all_mappers):
            raise RuntimeError(MENSAJE_SIN_USUARIO)
        return
    # También en las cargas de relaciones y de columnas: un objeto que llegó a la
    # sesión por otra vía no trae el criterio de la consulta original.
    if estado.is_select or estado.is_update or estado.is_delete:
        estado.statement = estado.statement.options(
            with_loader_criteria(
                ConDueno,
                lambda clase: clase.usuario_id == usuario_id,
                include_aliases=True,
            )
        )


@event.listens_for(Session, "before_flush")
def _asignar_dueno(sesion: Session, _contexto, _instancias) -> None:
    """Lo nuevo nace a nombre del usuario de la sesión, sin esperar a `auth.uid()`."""
    usuario_id = sesion.info.get("usuario_id")
    if usuario_id is None:
        return
    for objeto in sesion.new:
        if isinstance(objeto, ConDueno) and objeto.usuario_id is None:
            objeto.usuario_id = usuario_id
