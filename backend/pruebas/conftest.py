"""Configuración común de las pruebas, sobre el Postgres de Supabase local.

La aplicación se conecta como ``api_finanzas``, igual que en producción, así que RLS
filtra de verdad. La preparación y la limpieza van como ``postgres``: truncar y
llamar a ``preparar_cuenta`` no le corresponden al rol de la aplicación.

Los usuarios son ficticios y viven en ``auth.users`` con correos ``@pruebas.invalid``.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import tomllib
from pathlib import Path
from uuid import UUID

# Las variables se fijan ANTES de importar la aplicación, porque ``app.config`` las
# lee al importarse. `setdefault` deja apuntar a otra base desde el entorno.
os.environ.setdefault(
    "FINANZAS_URL_BASE_DATOS",
    "postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres",
)
os.environ.setdefault(
    "FINANZAS_URL_MIGRACIONES",
    "postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres",
)
import jwt  # noqa: E402
import pytest  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from fastapi import HTTPException, Request  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.engine import Connection, Engine, make_url  # noqa: E402

from app import config as configuracion  # noqa: E402
from app.base_datos import sesion_de  # noqa: E402
from app.main import aplicacion  # noqa: E402
from app.rutas.dependencias import MENSAJE_DOS_ENCABEZADOS, usuario_actual, usuario_mcp  # noqa: E402

UUID_A = UUID("00000000-0000-4000-8000-00000000000a")
UUID_B = UUID("00000000-0000-4000-8000-00000000000b")
USUARIOS_DE_PRUEBA = {UUID_A: "a@pruebas.invalid", UUID_B: "b@pruebas.invalid"}

ENCABEZADO_USUARIO = "X-Usuario-Prueba"
ENCABEZADO_MCP = "X-Gastos-Mcp"


def borrar_usuarios_de_prueba(conexion: Connection) -> None:
    """Borrar al usuario arrastra en cascada todos sus datos."""
    conexion.execute(text("delete from auth.users where email like '%@pruebas.invalid'"))


def crear_usuario(conexion: Connection, correo: str, usuario: UUID | None = None) -> UUID:
    """Alta en ``auth.users``; el disparador ``al_crear_usuario`` prepara la cuenta."""
    return conexion.execute(
        text(
            "insert into auth.users (id, email, aud, role) "
            "values (coalesce(cast(:id as uuid), gen_random_uuid()), :correo, "
            "'authenticated', 'authenticated') returning id"
        ),
        {"id": usuario, "correo": correo},
    ).scalar_one()


HOSTS_LOCALES = {"127.0.0.1", "localhost"}


def exigir_base_local(variable: str, url: str) -> None:
    """Se niega a seguir si la URL no apunta a esta máquina.

    La preparación cambia la contraseña de `api_finanzas`, borra usuarios y trunca
    todas las tablas: contra un proyecto en la nube sería destructiva.
    """
    host = make_url(url).host if url else None
    if host not in HOSTS_LOCALES:
        raise RuntimeError(
            f"Las pruebas solo corren contra Supabase local: {variable} apunta a {host}."
        )


RAIZ_DEL_REPOSITORIO = Path(__file__).resolve().parents[2]


def leer_id_del_proyecto() -> str:
    configuracion_supabase = RAIZ_DEL_REPOSITORIO / "supabase" / "config.toml"
    with configuracion_supabase.open("rb") as archivo:
        return tomllib.load(archivo)["project_id"]


def es_contenedor_de_este_proyecto(contenedor: str, id_proyecto: str) -> bool:
    """Solo la base de Supabase de este proyecto es válida; vacío no lo es."""
    return contenedor.strip() == f"supabase_db_{id_proyecto}"


def _proyecto_del_contenedor(contenedor: str) -> str:
    return contenedor.removeprefix("supabase_db_")


def exigir_base_de_este_proyecto(url: str) -> None:
    """Se niega a seguir si el puerto de la base lo publica otro proyecto.

    Dos Supabase locales con los puertos de omisión se pisan: al arrancar la de otro
    proyecto, esta suite migró y vació tablas en una base ajena. Se pregunta a Docker
    quién publica el puerto antes de tocar nada.
    """
    puerto = make_url(url).port
    id_proyecto = leer_id_del_proyecto()
    arranque = (
        f"Arranca la de este proyecto con `npx supabase start` desde {RAIZ_DEL_REPOSITORIO} "
        f"(proyecto «{id_proyecto}»)."
    )
    entorno = dict(os.environ)
    carpeta_docker = os.environ.get("FINANZAS_DOCKER_BIN")
    if carpeta_docker:
        entorno["PATH"] = carpeta_docker + os.pathsep + entorno.get("PATH", "")
    docker = shutil.which("docker", path=entorno.get("PATH")) or "docker"
    try:
        resultado = subprocess.run(
            [docker, "ps", "--filter", f"publish={puerto}", "--format", "{{.Names}}"],
            env=entorno,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        pytest.exit(
            f"No se pudo consultar Docker para verificar quién publica el puerto {puerto}, "
            f"así que las pruebas no corren. Abre Docker Desktop o fija FINANZAS_DOCKER_BIN. {arranque}",
            returncode=2,
        )
    contenedores = [linea.strip() for linea in resultado.stdout.splitlines() if linea.strip()]
    if any(es_contenedor_de_este_proyecto(nombre, id_proyecto) for nombre in contenedores):
        return
    if not contenedores:
        pytest.exit(
            f"Ningún contenedor de Docker publica el puerto {puerto}; las pruebas no corren. {arranque}",
            returncode=2,
        )
    ajenos = ", ".join(
        f"{nombre} (proyecto «{_proyecto_del_contenedor(nombre)}»)" for nombre in contenedores
    )
    pytest.exit(
        f"El puerto {puerto} lo publica {ajenos}, que no es de este proyecto; las pruebas "
        f"se niegan a migrar o vaciar tablas ahí. {arranque}",
        returncode=2,
    )


def _aplicar_migraciones() -> None:
    # En un proceso aparte: `env.py` reconfigura el registro de Python y aquí
    # desarmaría la captura de pytest.
    resultado = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=configuracion.DIRECTORIO_BACKEND,
        env=dict(os.environ),
        capture_output=True,
        text=True,
    )
    assert resultado.returncode == 0, resultado.stderr


@pytest.fixture(scope="session")
def motor_postgres() -> Engine:
    """Base migrada, ``api_finanzas`` con acceso local y los usuarios A y B listos.

    Entrega un motor conectado como ``postgres`` para preparar y limpiar.
    """
    exigir_base_local("FINANZAS_URL_MIGRACIONES", configuracion.URL_MIGRACIONES)
    exigir_base_local("FINANZAS_URL_BASE_DATOS", configuracion.URL_BASE_DATOS)
    exigir_base_de_este_proyecto(configuracion.URL_MIGRACIONES)
    exigir_base_de_este_proyecto(configuracion.URL_BASE_DATOS)
    _aplicar_migraciones()
    motor = create_engine(configuracion.URL_MIGRACIONES)
    with motor.begin() as conexion:
        # Solo en esta base local: en la nube la contraseña la fija quien administra.
        conexion.execute(text("alter role api_finanzas login password 'pruebas-locales'"))
        borrar_usuarios_de_prueba(conexion)
        for usuario, correo in USUARIOS_DE_PRUEBA.items():
            crear_usuario(conexion, correo, usuario)
    yield motor
    with motor.begin() as conexion:
        borrar_usuarios_de_prueba(conexion)
    motor.dispose()


@pytest.fixture
def base_limpia(motor_postgres: Engine):
    """Vacía las tablas de ``finanzas`` y deja A y B como cuentas recién creadas.

    No es automática a propósito: las pruebas del dominio son lógica pura y no
    deben tocar la base de datos.
    """
    with motor_postgres.begin() as conexion:
        # Una sesión olvidada abierta bloquearía el `truncate` sin avisar.
        conexion.execute(text("set local lock_timeout = '5s'"))
        tablas = conexion.scalars(
            text(
                "select format('%I.%I', schemaname, tablename) from pg_tables "
                "where schemaname = 'finanzas' and tablename <> 'alembic_version'"
            )
        ).all()
        conexion.execute(text(f"truncate {', '.join(tablas)} restart identity cascade"))
        for usuario in USUARIOS_DE_PRUEBA:
            conexion.execute(text("select finanzas.preparar_cuenta(:u)"), {"u": usuario})
    yield


@pytest.fixture
def sesion(base_limpia):  # noqa: ARG001
    """Sesión de base de datos de A, para probar servicios directamente."""
    with sesion_de(UUID_A) as sesion_activa:
        yield sesion_activa


def _usuario_del_encabezado(peticion: Request) -> UUID:
    """Sustituye la verificación del token: el usuario llega en un encabezado.

    Con ``X-Gastos-Mcp`` delega en la dependencia real del MCP, para que A por MCP y B
    por el encabezado de prueba convivan en la misma prueba.
    """
    if ENCABEZADO_MCP in peticion.headers:
        if "Authorization" in peticion.headers:
            raise HTTPException(status_code=401, detail=MENSAJE_DOS_ENCABEZADOS)
        return usuario_mcp(peticion)
    try:
        return UUID(peticion.headers.get(ENCABEZADO_USUARIO))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Inicia sesión para continuar.") from None


aplicacion.dependency_overrides[usuario_actual] = _usuario_del_encabezado


def _cliente_de(usuario: UUID) -> TestClient:
    # No se usa como gestor de contexto a propósito: así no se dispara el ciclo de
    # vida de la aplicación y el esquema lo controla la propia prueba.
    return TestClient(aplicacion, headers={ENCABEZADO_USUARIO: str(usuario)})


@pytest.fixture
def cliente(base_limpia) -> TestClient:  # noqa: ARG001
    """Cliente HTTP de pruebas, como el usuario A."""
    return _cliente_de(UUID_A)


@pytest.fixture
def cliente_b(base_limpia) -> TestClient:  # noqa: ARG001
    """Cliente HTTP de pruebas, como el usuario B."""
    return _cliente_de(UUID_B)


LLAVE_PRIVADA_MCP = Ed25519PrivateKey.generate()


def firmar_token_mcp(permisos: set[str], usuario: UUID, **cambios) -> str:
    """Token interno del MCP firmado con la llave de prueba."""
    ahora = int(time.time())
    cuerpo = {
        "iss": "gastos-mcp",
        "aud": "gastos-api",
        "sub": str(usuario),
        "permisos": sorted(permisos),
        "grant": "grant-ejemplo",
        "cliente": "Cliente Ejemplo",
        "herramienta": "herramienta_ejemplo",
        "iat": ahora,
        "exp": ahora + 60,
    }
    cuerpo.update(cambios)
    return jwt.encode(
        cuerpo, LLAVE_PRIVADA_MCP, algorithm="EdDSA", headers={"typ": "gastos-mcp+jwt"}
    )


@pytest.fixture
def cliente_mcp(base_limpia, monkeypatch):  # noqa: ARG001
    """Fábrica de clientes que llegan como app conectada por el MCP.

    No quita la sustitución de ``usuario_actual``: esta delega en ``usuario_mcp`` cuando
    llega ``X-Gastos-Mcp``. Solo fija la llave pública con la que se verifica.
    """
    monkeypatch.setattr(
        configuracion,
        "LLAVE_PUBLICA_MCP",
        jwt.algorithms.OKPAlgorithm.to_jwk(LLAVE_PRIVADA_MCP.public_key()),
    )

    def crear(permisos: set[str], usuario: UUID = UUID_A) -> TestClient:
        return TestClient(
            aplicacion, headers={ENCABEZADO_MCP: firmar_token_mcp(permisos, usuario)}
        )

    return crear


@pytest.fixture
def etiqueta_despensa(cliente) -> dict:
    """Identificador de una etiqueta del catálogo inicial."""
    etiquetas = cliente.get("/api/etiquetas").json()
    return next(e for e in etiquetas if e["nombre"] == "Despensa")


@pytest.fixture
def etiqueta_transporte(cliente) -> dict:
    """Segunda etiqueta del catálogo inicial, para repartos entre varias."""
    etiquetas = cliente.get("/api/etiquetas").json()
    return next(e for e in etiquetas if e["nombre"] == "Transporte")


@pytest.fixture
def tarjeta_ejemplo(cliente) -> dict:
    """Tarjeta ficticia con corte el 31 y pago el 20, límite de $50,000.00."""
    respuesta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Ejemplo",
            "banco": "Banco Ficticio",
            "dia_corte": 31,
            "dia_limite_pago": 20,
            "limite_credito_centavos": 5_000_000,
            "color": "#2563eb",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


@pytest.fixture
def tarjeta_que_paga_el_mismo_mes(cliente) -> dict:
    """Tarjeta ficticia que corta el 5 y paga el 20: el cobro no cambia de mes.

    Existe para separar los dos casos. Con ``tarjeta_ejemplo`` (corte 31, pago 20)
    todo se cobra al mes siguiente, así que sin esta no se podría probar que un
    movimiento que sí se paga dentro del mes se queda en él.
    """
    respuesta = cliente.post(
        "/api/tarjetas",
        json={
            "alias": "Tarjeta Ficticia Puntual",
            "banco": "Banco Ficticio",
            "dia_corte": 5,
            "dia_limite_pago": 20,
            "limite_credito_centavos": 5_000_000,
            "color": "#7d3350",
        },
    )
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()


def pytest_sessionfinish(session, exitstatus):  # noqa: ARG001
    """Cierra las conexiones al terminar."""
    import app.base_datos as base_datos

    if base_datos._motor is not None:
        base_datos._motor.dispose()
