"""Las cajas de ahorro pasan a ser cuentas: migración, reversa y respaldos anteriores.

Los datos son ficticios. Cada base de esta prueba es aparte de la de siempre, en el
mismo Supabase local, con un ``auth`` mínimo: una se queda en la revisión anterior,
como un respaldo de antes de las cuentas, y otra se siembra ahí y se migra.
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from datetime import date
from pathlib import Path
from uuid import UUID

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from app import config as configuracion
from app.dominio.ahorro import saldo_desde_movimientos
from app.dominio.cuentas import (
    SENTIDO_POR_TIPO,
    TIPOS_MOVIMIENTO_CUENTA,
    MovimientoDeSaldo,
    saldo_de_cuenta,
)
from pruebas.conftest import UUID_A, UUID_B, USUARIOS_DE_PRUEBA

RAIZ = Path(__file__).resolve().parents[2]
REVISION_ANTERIOR = "b22ae4d63853"
BASE_MIGRADA = "migracion_cuentas_pruebas"
BASE_RESPALDO_VIEJO = "respaldo_viejo_pruebas"
UUID_VIEJO_A = UUID("00000000-0000-4000-8000-0000000000c1")
UUID_VIEJO_B = UUID("00000000-0000-4000-8000-0000000000c2")
# Lejos en el futuro: el saldo de una caja contaba todos sus movimientos, sin fecha tope.
SIN_TOPE = date(2100, 1, 1)


def _cargar(nombre: str):
    especificacion = importlib.util.spec_from_file_location(nombre, RAIZ / "scripts" / f"{nombre}.py")
    modulo = importlib.util.module_from_spec(especificacion)
    sys.modules[nombre] = modulo
    especificacion.loader.exec_module(modulo)
    return modulo


copia = _cargar("copia_de_datos")
restauracion = _cargar("restaurar_usuario")
carga = _cargar("cargar_respaldo_local")


def _url(base: str, driver: str = "postgresql") -> str:
    return (
        make_url(configuracion.URL_MIGRACIONES)
        .set(drivername=driver, database=base)
        .render_as_string(hide_password=False)
    )


def _alembic(base: str, *argumentos: str) -> subprocess.CompletedProcess:
    entorno = dict(os.environ, FINANZAS_URL_MIGRACIONES=_url(base, "postgresql+psycopg"))
    return subprocess.run(
        [sys.executable, "-m", "alembic", *argumentos],
        cwd=configuracion.DIRECTORIO_BACKEND, env=entorno, capture_output=True, text=True,
    )


def _exigir_alembic(base: str, *argumentos: str) -> None:
    resultado = _alembic(base, *argumentos)
    assert resultado.returncode == 0, resultado.stderr


def _crear_base(base: str) -> None:
    with psycopg.connect(_url("postgres"), autocommit=True) as conexion:
        conexion.execute(f"drop database if exists {base} with (force)")
        conexion.execute(f"create database {base}")
    with psycopg.connect(_url(base), autocommit=True) as conexion:
        conexion.execute(carga.PREPARAR_AUTH_SQL)


def _borrar_base(base: str) -> None:
    with psycopg.connect(_url("postgres"), autocommit=True) as conexion:
        conexion.execute(f"drop database if exists {base} with (force)")


def _sembrar_cajas(url: str) -> None:
    """Dos cuentas con cajas, aportaciones, retiros y un rendimiento con su ingreso."""
    with psycopg.connect(url) as conexion:
        for usuario, correo in ((UUID_VIEJO_A, "viejo-a@pruebas.invalid"), (UUID_VIEJO_B, "viejo-b@pruebas.invalid")):
            conexion.execute(
                "insert into auth.users (id, email, aud, role) values (%s, %s, 'authenticated', 'authenticated')",
                (usuario, correo),
            )

        def caja(usuario: UUID, nombre: str, activa: bool = True) -> int:
            return conexion.execute(
                "insert into finanzas.cajas_ahorro (nombre, banco, tasa_anual_bps, periodicidad_abono, "
                "dia_rendimiento, ultimo_rendimiento, color, activa, creada_en, usuario_id) "
                "values (%s, 'Banco Ficticio', 450, 'mensual', 15, '2026-08-15', '#007aff', %s, now(), %s) "
                "returning id",
                (nombre, activa, usuario),
            ).fetchone()[0]

        def movimiento(usuario: UUID, caja_id: int, fecha: str, tipo: str, monto: int, ingreso: int | None = None):
            conexion.execute(
                "insert into finanzas.movimientos_ahorro (caja_ahorro_id, fecha, tipo, monto_centavos, nota, "
                "ingreso_id, creada_en, usuario_id) values (%s, %s, %s, %s, 'Ejemplo', %s, now(), %s)",
                (caja_id, fecha, tipo, monto, ingreso, usuario),
            )

        principal = caja(UUID_VIEJO_A, "Caja Ejemplo")
        movimiento(UUID_VIEJO_A, principal, "2026-07-01", "aportacion", 500_000)
        movimiento(UUID_VIEJO_A, principal, "2026-07-20", "retiro", 120_001)
        ingreso = conexion.execute(
            "insert into finanzas.ingresos (fecha, tipo, monto_centavos, descripcion, creada_en, usuario_id) "
            "values ('2026-08-15', 'rendimiento', 3_456, 'Rendimiento de Caja Ejemplo', now(), %s) returning id",
            (UUID_VIEJO_A,),
        ).fetchone()[0]
        movimiento(UUID_VIEJO_A, principal, "2026-08-15", "rendimiento", 3_456, ingreso)
        movimiento(UUID_VIEJO_A, principal, "2026-12-31", "aportacion", 10_000)
        apartada = caja(UUID_VIEJO_A, "Caja Apartada Ejemplo", activa=False)
        movimiento(UUID_VIEJO_A, apartada, "2026-02-28", "aportacion", 1_000)
        de_b = caja(UUID_VIEJO_B, "Caja de B Ejemplo")
        movimiento(UUID_VIEJO_B, de_b, "2028-02-29", "aportacion", 777)
        movimiento(UUID_VIEJO_B, de_b, "2028-03-01", "retiro", 77)
        conexion.commit()


def _saldos_viejos(url: str) -> dict[tuple[UUID, str], int]:
    """Saldo de cada caja con el cálculo de antes: aportaciones y rendimientos menos retiros."""
    with psycopg.connect(url) as conexion:
        cajas = conexion.execute("select id, usuario_id, nombre from finanzas.cajas_ahorro").fetchall()
        saldos = {}
        for caja_id, usuario, nombre in cajas:
            movimientos = conexion.execute(
                "select tipo, monto_centavos from finanzas.movimientos_ahorro where caja_ahorro_id = %s",
                (caja_id,),
            ).fetchall()
            saldos[(usuario, nombre)] = saldo_desde_movimientos([tuple(m) for m in movimientos])
    return saldos


def _saldos_nuevos(url: str) -> dict[tuple[UUID, str], int]:
    with psycopg.connect(url) as conexion:
        cuentas = conexion.execute(
            "select id, usuario_id, nombre, saldo_inicial_centavos, fecha_saldo_inicial from finanzas.cuentas"
        ).fetchall()
        saldos = {}
        for cuenta_id, usuario, nombre, inicial, fecha_inicial in cuentas:
            movimientos = [
                MovimientoDeSaldo(fecha, monto, SENTIDO_POR_TIPO[tipo])
                for fecha, tipo, monto in conexion.execute(
                    "select fecha, tipo, monto_centavos from finanzas.movimientos_cuenta where cuenta_id = %s",
                    (cuenta_id,),
                )
            ]
            saldos[(usuario, nombre)] = saldo_de_cuenta(inicial, fecha_inicial, movimientos, SIN_TOPE)
    return saldos


@pytest.fixture(scope="module")
def respaldo_viejo(motor_postgres):  # noqa: ARG001
    """Una base en la revisión anterior a las cuentas, como un respaldo de entonces."""
    _crear_base(BASE_RESPALDO_VIEJO)
    _exigir_alembic(BASE_RESPALDO_VIEJO, "upgrade", REVISION_ANTERIOR)
    _sembrar_cajas(_url(BASE_RESPALDO_VIEJO))
    yield _url(BASE_RESPALDO_VIEJO)
    _borrar_base(BASE_RESPALDO_VIEJO)


@pytest.fixture(scope="module")
def base_migrada(motor_postgres):  # noqa: ARG001
    """Sembrada en la revisión anterior y migrada; entrega su URL y los saldos de antes."""
    _crear_base(BASE_MIGRADA)
    _exigir_alembic(BASE_MIGRADA, "upgrade", REVISION_ANTERIOR)
    url = _url(BASE_MIGRADA)
    _sembrar_cajas(url)
    antes = _saldos_viejos(url)
    _exigir_alembic(BASE_MIGRADA, "upgrade", "head")
    yield url, antes
    _borrar_base(BASE_MIGRADA)


# ---------------------------------------------------------------------- la migración


def test_migracion_conserva_saldos(base_migrada):
    url, antes = base_migrada
    assert len(antes) == 3 and antes[(UUID_VIEJO_A, "Caja Ejemplo")] == 393_455
    assert _saldos_nuevos(url) == antes


def test_aportacion_y_retiro_pasan_a_entrada_y_salida(base_migrada):
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        tipos = dict(
            conexion.execute("select tipo, count(*) from finanzas.movimientos_cuenta group by tipo").fetchall()
        )
        rendimiento = conexion.execute(
            "select ingreso_id from finanzas.movimientos_cuenta where tipo = 'rendimiento'"
        ).fetchone()[0]
        transferencias = conexion.execute(
            "select count(*) from finanzas.movimientos_cuenta where transferencia is not null"
        ).fetchone()[0]
    assert tipos == {"entrada": 4, "salida": 2, "rendimiento": 1}
    assert rendimiento is not None
    assert transferencias == 0


def test_cajas_migradas_son_ahorro_sin_fecha_inicial(base_migrada):
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        cuentas = conexion.execute(
            "select nombre, tipo, saldo_inicial_centavos, fecha_saldo_inicial, principal, activa, "
            "tasa_anual_bps, ultimo_rendimiento from finanzas.cuentas order by nombre"
        ).fetchall()
    assert cuentas == [
        ("Caja Apartada Ejemplo", "ahorro", 0, None, False, False, 450, date(2026, 8, 15)),
        ("Caja de B Ejemplo", "ahorro", 0, None, False, True, 450, date(2026, 8, 15)),
        ("Caja Ejemplo", "ahorro", 0, None, False, True, 450, date(2026, 8, 15)),
    ]


def test_la_migracion_renombra_lo_que_llevaba_el_nombre_viejo(base_migrada):
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        viejos = conexion.execute(
            "select relname from pg_class where relnamespace = 'finanzas'::regnamespace "
            "and relname ~ '(cajas_ahorro|movimientos_ahorro|caja_ahorro)' "
            "union all select conname from pg_constraint where connamespace = 'finanzas'::regnamespace "
            "and conname ~ '(cajas_ahorro|movimientos_ahorro|caja_ahorro)' "
            "union all select column_name from information_schema.columns where table_schema = 'finanzas' "
            "and column_name ~ 'caja'"
        ).fetchall()
        objetos = {
            f[0]
            for f in conexion.execute(
                "select relname from pg_class where relnamespace = 'finanzas'::regnamespace "
                "union all select conname from pg_constraint where connamespace = 'finanzas'::regnamespace"
            )
        }
    assert viejos == []
    assert {
        "cuentas", "cuentas_id_seq", "pk_cuentas", "uq_cuentas_id_usuario_id", "uq_cuentas_usuario_id_nombre",
        "ix_cuentas_usuario_id", "fk_cuentas_usuario_id", "ck_cuentas_tipo_valido",
        "ck_cuentas_principal_es_debito", "ix_cuentas_una_principal",
        "movimientos_cuenta", "movimientos_cuenta_id_seq", "pk_movimientos_cuenta",
        "uq_movimientos_cuenta_id_usuario_id", "fk_movimientos_cuenta_cuenta_id",
        "fk_movimientos_cuenta_ingreso_id", "ix_movimientos_cuenta_cuenta_fecha",
        "ix_movimientos_cuenta_transferencia", "ck_movimientos_cuenta_tipo_valido",
        "ck_movimientos_cuenta_monto_positivo",
    } <= objetos


def test_la_migracion_conserva_rls_politicas_y_permisos(base_migrada):
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        for tabla in ("cuentas", "movimientos_cuenta"):
            assert conexion.execute(
                "select relrowsecurity from pg_class where oid = %s::regclass", (f"finanzas.{tabla}",)
            ).fetchone() == (True,)
            politicas = {
                f[0] for f in conexion.execute(
                    "select policyname from pg_policies where schemaname = 'finanzas' and tablename = %s", (tabla,)
                )
            }
            assert politicas == {"dueno", "respaldo_lectura"}
            for permiso in ("select", "insert", "update", "delete"):
                assert conexion.execute(
                    "select has_table_privilege('api_finanzas', %s, %s)", (f"finanzas.{tabla}", permiso)
                ).fetchone() == (True,)
            assert conexion.execute(
                "select has_table_privilege('respaldo_finanzas', %s, 'select'), "
                "has_table_privilege('respaldo_finanzas', %s, 'insert')",
                (f"finanzas.{tabla}", f"finanzas.{tabla}"),
            ).fetchone() == (True, False)
            secuencia = f"finanzas.{tabla}_id_seq"
            assert conexion.execute(
                "select has_sequence_privilege('api_finanzas', %s, 'usage'), "
                "has_sequence_privilege('respaldo_finanzas', %s, 'select'), "
                "has_sequence_privilege('respaldo_finanzas', %s, 'usage')",
                (secuencia, secuencia, secuencia),
            ).fetchone() == (True, True, False)
            assert conexion.execute(
                "select pg_get_serial_sequence(%s, 'id')", (f"finanzas.{tabla}",)
            ).fetchone() == (secuencia,)


def test_bajar_y_volver_a_subir(base_migrada):
    url, antes = base_migrada
    try:
        _exigir_alembic(BASE_MIGRADA, "downgrade", REVISION_ANTERIOR)
        assert _saldos_viejos(url) == antes
        with psycopg.connect(url) as conexion:
            tipos = {f[0] for f in conexion.execute("select distinct tipo from finanzas.movimientos_ahorro")}
            restos = conexion.execute(
                "select count(*) from pg_class where relnamespace = 'finanzas'::regnamespace "
                "and relname ~ '(^cuentas|movimientos_cuenta)'"
            ).fetchone()[0]
            secuencia = conexion.execute("select pg_get_serial_sequence('finanzas.cajas_ahorro', 'id')").fetchone()[0]
        assert tipos == {"aportacion", "retiro", "rendimiento"}
        assert restos == 0
        assert secuencia == "finanzas.cajas_ahorro_id_seq"
    finally:
        _exigir_alembic(BASE_MIGRADA, "upgrade", "head")
    assert _saldos_nuevos(url) == antes


def test_bajar_se_niega_si_hay_datos_que_la_revision_anterior_no_admite(base_migrada):
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        conexion.execute("update finanzas.cuentas set tipo = 'debito' where nombre = 'Caja de B Ejemplo'")
        conexion.commit()
    try:
        resultado = _alembic(BASE_MIGRADA, "downgrade", REVISION_ANTERIOR)
        assert resultado.returncode != 0
        assert "no se puede revertir" in resultado.stderr.lower()
        with psycopg.connect(url) as conexion:
            assert conexion.execute("select count(*) from finanzas.cuentas").fetchone() == (3,)
    finally:
        with psycopg.connect(url) as conexion:
            conexion.execute("update finanzas.cuentas set tipo = 'ahorro' where nombre = 'Caja de B Ejemplo'")
            conexion.commit()


def test_bajar_se_niega_si_hay_movimientos_ligados_a_una_cuenta(base_migrada):
    """Tirar ``cuenta_id`` perdería el vínculo sin avisar, aunque la cuenta sea una caja."""
    url, _ = base_migrada
    with psycopg.connect(url) as conexion:
        conexion.execute(
            "update finanzas.ingresos set cuenta_id = (select id from finanzas.cuentas "
            "where nombre = 'Caja Ejemplo') where tipo = 'rendimiento'"
        )
        conexion.commit()
    try:
        resultado = _alembic(BASE_MIGRADA, "downgrade", "4a81eebd82ce")
        assert resultado.returncode != 0
        assert "no se puede revertir" in resultado.stderr.lower()
        with psycopg.connect(url) as conexion:
            assert conexion.execute(
                "select count(*) from finanzas.ingresos where cuenta_id is not null"
            ).fetchone() == (1,)
    finally:
        _exigir_alembic(BASE_MIGRADA, "upgrade", "head")
        with psycopg.connect(url) as conexion:
            conexion.execute("update finanzas.ingresos set cuenta_id = null")
            conexion.commit()


# ---------------------------------------------------------------------- restricciones nuevas


@pytest.fixture
def conexion(motor_postgres):
    """Conexión como ``postgres`` a la base de siempre; se revierte al terminar."""
    with motor_postgres.connect() as conexion:
        transaccion = conexion.begin()
        yield conexion
        transaccion.rollback()


def _cuenta(conexion, usuario: UUID, nombre: str, tipo: str = "debito", principal: bool = False) -> int:
    return conexion.execute(
        text(
            "insert into finanzas.cuentas (usuario_id, nombre, banco, tasa_anual_bps, periodicidad_abono, "
            "dia_rendimiento, color, activa, creada_en, tipo, principal) values (:u, :n, 'Banco Ficticio', 0, "
            "'mensual', 1, '#007aff', true, now(), :t, :p) returning id"
        ),
        {"u": usuario, "n": nombre, "t": tipo, "p": principal},
    ).scalar_one()


def test_una_sola_principal_por_usuario(conexion):
    _cuenta(conexion, UUID_A, "Nómina Ejemplo", principal=True)
    _cuenta(conexion, UUID_A, "Otra Ejemplo", principal=False)
    _cuenta(conexion, UUID_B, "Nómina de B Ejemplo", principal=True)
    with pytest.raises(IntegrityError, match="ix_cuentas_una_principal"):
        with conexion.begin_nested():
            _cuenta(conexion, UUID_A, "Segunda principal Ejemplo", principal=True)


def test_solo_una_cuenta_de_debito_puede_ser_principal(conexion):
    for tipo in ("ahorro", "efectivo"):
        with pytest.raises(IntegrityError, match="ck_cuentas_principal_es_debito"):
            with conexion.begin_nested():
                _cuenta(conexion, UUID_A, f"Principal {tipo} Ejemplo", tipo=tipo, principal=True)


def test_tipo_de_cuenta_y_saldo_inicial(conexion):
    with pytest.raises(IntegrityError, match="ck_cuentas_tipo_valido"):
        with conexion.begin_nested():
            _cuenta(conexion, UUID_A, "Inventada Ejemplo", tipo="inversion")
    cuenta = _cuenta(conexion, UUID_A, "Sobregiro Ejemplo")
    conexion.execute(text("update finanzas.cuentas set saldo_inicial_centavos = -500 where id = :c"), {"c": cuenta})
    with pytest.raises(IntegrityError, match="ck_cuentas_saldo_inicial_valido"):
        with conexion.begin_nested():
            conexion.execute(
                text("update finanzas.cuentas set tipo = 'efectivo' where id = :c"), {"c": cuenta}
            )


def test_tipos_de_movimiento_nuevos_y_viejos(conexion):
    cuenta = _cuenta(conexion, UUID_A, "Movimientos Ejemplo")
    insertar = text(
        "insert into finanzas.movimientos_cuenta (usuario_id, cuenta_id, fecha, tipo, monto_centavos, nota, "
        "creada_en, transferencia) values (:u, :c, '2026-11-14', :t, 100, '', now(), :tr)"
    )
    for tipo in TIPOS_MOVIMIENTO_CUENTA:
        conexion.execute(insertar, {"u": UUID_A, "c": cuenta, "t": tipo, "tr": None})
    conexion.execute(
        insertar, {"u": UUID_A, "c": cuenta, "t": "salida", "tr": "0b8f3c1e-5d2a-4e7f-9a61-2c4d8e0f1a3b"}
    )
    for viejo in ("aportacion", "retiro"):
        with pytest.raises(IntegrityError, match="ck_movimientos_cuenta_tipo_valido"):
            with conexion.begin_nested():
                conexion.execute(insertar, {"u": UUID_A, "c": cuenta, "t": viejo, "tr": None})


# ---------------------------------------------------------------------- respaldo anterior


def test_restaurar_respaldo_con_nombres_viejos(respaldo_viejo, cliente):
    """Review Focus 5: un respaldo con cajas_ahorro y aportacion/retiro da los mismos saldos."""
    antes = {nombre: saldo for (usuario, nombre), saldo in _saldos_viejos(respaldo_viejo).items() if usuario == UUID_VIEJO_A}
    with psycopg.connect(_url(make_url(configuracion.URL_MIGRACIONES).database)) as destino, psycopg.connect(
        respaldo_viejo
    ) as origen:
        conteos = restauracion.restaurar(origen, destino, USUARIOS_DE_PRUEBA[UUID_A], UUID_VIEJO_A)
    assert conteos["cuentas"] == 2 and conteos["movimientos_cuenta"] == 5
    assert "cajas_ahorro" not in conteos

    resumen = cliente.get("/api/ahorro", params={"hoy": "2027-01-15"}).json()
    assert {c["nombre"]: c["saldo_centavos"] for c in resumen["cajas"]} == antes
    caja = next(c for c in resumen["cajas"] if c["nombre"] == "Caja Ejemplo")
    assert caja["total_aportado_centavos"] == 510_000
    assert caja["total_retirado_centavos"] == 120_001
    # La API ya no traduce: lo que llega es lo que guardó la restauración.
    assert {m["tipo"] for m in caja["movimientos"]} == {"entrada", "salida", "rendimiento"}


def test_cargar_un_respaldo_viejo_lista_sus_cuentas(respaldo_viejo):
    with psycopg.connect(respaldo_viejo) as conexion:
        presentes, faltantes = copia.tablas_del_respaldo(conexion, carga.ErrorDeCarga)
    # El respaldo viejo es anterior a la bitácora del MCP, que nació en línea.
    assert faltantes == ("bitacora_mcp",)
    assert presentes == tuple(t for t in copia.TABLAS_DE_RESTAURACION if t != "bitacora_mcp")
    assert carga._insertar_usuarios_de_relleno(respaldo_viejo) == 0
    resumen = carga.resumir_usuarios(respaldo_viejo)
    assert resumen[UUID_VIEJO_A]["cuentas"] == 2
    assert resumen[UUID_VIEJO_A]["movimientos_cuenta"] == 5
    assert resumen[UUID_VIEJO_B]["cuentas"] == 1


def test_el_lector_traduce_un_respaldo_viejo(respaldo_viejo):
    with psycopg.connect(respaldo_viejo) as conexion:
        lector = copia.LectorPostgres(conexion, UUID_VIEJO_A)
        assert "cuenta_id" in lector.columnas("movimientos_cuenta")
        assert "caja_ahorro_id" not in lector.columnas("movimientos_cuenta")
        tipos = sorted(m["tipo"] for m in lector.filas("movimientos_cuenta"))
    assert tipos == ["entrada", "entrada", "entrada", "rendimiento", "salida"]
