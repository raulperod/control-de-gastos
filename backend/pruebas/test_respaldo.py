"""Respaldo diario (flujo de GitHub Actions) y restauración por usuario.

Los datos son ficticios. La restauración se prueba con dos bases reales de Supabase
local: el destino (la de siempre) y un origen aparte, ``respaldo_pruebas``, que hace
las veces del respaldo cargado.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import shutil
import subprocess
import sys
from pathlib import Path
from uuid import UUID

import psycopg
import pytest
import yaml
from sqlalchemy import text
from sqlalchemy.engine import make_url

from app import config as configuracion
from pruebas.conftest import crear_usuario
from pruebas.test_migrar_datos import crear_sqlite

RAIZ = Path(__file__).resolve().parents[2]
FLUJO = RAIZ / ".github" / "workflows" / "respaldo.yml"


def _cargar(nombre: str):
    especificacion = importlib.util.spec_from_file_location(nombre, RAIZ / "scripts" / f"{nombre}.py")
    modulo = importlib.util.module_from_spec(especificacion)
    sys.modules[nombre] = modulo
    especificacion.loader.exec_module(modulo)
    return modulo


copia = _cargar("copia_de_datos")
restauracion = _cargar("restaurar_usuario")
carga = _cargar("cargar_respaldo_local")

CORREO_A = "restaura-a@pruebas.invalid"
CORREO_B = "restaura-b@pruebas.invalid"
BASE_ORIGEN = "respaldo_pruebas"


# ---------------------------------------------------------------------- el flujo


@pytest.fixture(scope="module")
def flujo() -> dict:
    return yaml.safe_load(FLUJO.read_text(encoding="utf-8"))


def _pasos(flujo: dict) -> list[dict]:
    return flujo["jobs"]["respaldo"]["steps"]


def _paso_con(flujo: dict, fragmento: str) -> dict:
    return next(p for p in _pasos(flujo) if fragmento in p.get("run", ""))


def test_el_flujo_cifra_antes_de_subir(flujo):
    volcado = _paso_con(flujo, "pg_dump")["run"]
    linea = next(l for l in volcado.splitlines() if "pg_dump" in l)
    assert "| age -r " in linea and linea.index("pg_dump") < linea.index("| age -r ")
    assert '> "$archivo"' in linea and 'archivo="respaldo-$(date -u +%F).dump.age"' in volcado
    subida = next(p for p in _pasos(flujo) if str(p.get("uses", "")).startswith("actions/upload-artifact@"))
    assert subida["with"]["path"] == "respaldo-*.dump.age"
    # Nada en claro toca el disco: no hay redirecciones de pg_dump a un archivo.
    assert "pg_dump" not in volcado.replace(linea, "")
    assert subida["with"]["if-no-files-found"] == "error"


def test_el_flujo_usa_row_security_y_retiene_30_dias(flujo):
    volcado = _paso_con(flujo, "pg_dump")["run"]
    for opcion in ("--schema=finanzas", "--enable-row-security", "--no-owner", "--no-privileges", "-Fc"):
        assert opcion in volcado
    subida = next(p for p in _pasos(flujo) if str(p.get("uses", "")).startswith("actions/upload-artifact@"))
    assert subida["with"]["retention-days"] == 30
    assert flujo["permissions"] == {"contents": "read"}
    assert flujo[True]["schedule"] == [{"cron": "17 9 * * *"}]  # PyYAML lee «on» como True
    assert "workflow_dispatch" in flujo[True]
    assert flujo["jobs"]["respaldo"]["runs-on"] == "ubuntu-24.04"


def test_el_flujo_no_imprime_secretos(flujo):
    for paso in _pasos(flujo):
        assert "secrets." not in paso.get("run", "")
        assert "secrets." not in str(paso.get("with", ""))
    paso = _paso_con(flujo, "pg_dump")
    assert paso["env"]["FINANZAS_URL_RESPALDO"] == "${{ secrets.FINANZAS_URL_RESPALDO }}"
    assert "vars.LLAVE_PUBLICA_AGE" in paso["env"]["LLAVE_PUBLICA_AGE"]
    assert "set -x" not in paso["run"]
    # La URL solo se usa como argumento de pg_dump, nunca en un echo.
    assert not [l for l in paso["run"].splitlines() if "echo" in l and "FINANZAS_URL_RESPALDO" in l]


def test_el_flujo_usa_las_herramientas_de_postgres_17(flujo):
    # El ejecutor trae PostgreSQL 16 y su pg_wrapper elige esa versión aunque se instale la
    # 17; pg_dump 16 se niega a volcar un servidor 17. Las de 17 deben ir primero en el PATH.
    instalacion = _paso_con(flujo, "postgresql-client-17")["run"]
    assert 'echo "/usr/lib/postgresql/17/bin" >> "$GITHUB_PATH"' in instalacion
    indice_instalacion = _pasos(flujo).index(_paso_con(flujo, "postgresql-client-17"))
    assert indice_instalacion < _pasos(flujo).index(_paso_con(flujo, "psql"))
    assert indice_instalacion < _pasos(flujo).index(_paso_con(flujo, "pg_dump --schema"))


@pytest.mark.parametrize("modulo", ["restaurar_usuario", "migrar_datos"])
def test_los_scripts_verifican_el_certificado_de_supabase(modulo, monkeypatch):
    # Se conectan con psycopg directo, sin pasar por crear_motor: usan `copia.conectar`.
    recibido = {}

    def connect_falso(url, **opciones):
        recibido.update(opciones)
        raise psycopg.OperationalError("alto")

    monkeypatch.setattr(psycopg, "connect", connect_falso)
    fuente = (RAIZ / "scripts" / f"{modulo}.py").read_text(encoding="utf-8")
    assert "psycopg.connect(" not in fuente and "conectar(url)" in fuente
    with pytest.raises(psycopg.OperationalError):
        copia.conectar("postgresql://u:ficticia@aws-1-ejemplo.pooler.supabase.com:5432/postgres")
    assert recibido == {"sslmode": "verify-full", "sslrootcert": str(configuracion.CERTIFICADO_BASE_DATOS)}


def test_el_flujo_verifica_el_certificado_de_supabase(flujo):
    # Sin esto psql y pg_dump usan `prefer`: no verifican a quién le hablan y aceptan texto plano.
    preparacion = _paso_con(flujo, "PGSSLROOTCERT")
    assert 'echo "PGSSLMODE=verify-full" >> "$GITHUB_ENV"' in preparacion["run"]
    assert 'echo "PGSSLROOTCERT=$RUNNER_TEMP/supabase-raiz.crt" >> "$GITHUB_ENV"' in preparacion["run"]
    # La raíz escrita en el flujo es la misma que usa el backend.
    raiz = configuracion.CERTIFICADO_BASE_DATOS.read_text(encoding="utf-8").strip()
    assert raiz in preparacion["run"]
    indice = _pasos(flujo).index(preparacion)
    assert indice < _pasos(flujo).index(_paso_con(flujo, "psql"))
    assert indice < _pasos(flujo).index(_paso_con(flujo, "pg_dump --schema"))


GUARDIA_SIN_PARAMETROS = 'case "$FINANZAS_URL_RESPALDO" in *\\?*)'
GUARDIA_DE_URL = 'case "$FINANZAS_URL_RESPALDO" in postgresql://*|postgres://*) ;; *)'


@pytest.mark.parametrize("comando", ["psql ", "pg_dump "])
def test_el_flujo_rechaza_parametros_en_la_cadena(flujo, comando):
    # Un parámetro de la cadena (sslmode, host, service, aun %-codificado) ganaría sobre
    # PGSSLMODE: los dos pasos que se conectan cortan antes.
    paso = next(p for p in _pasos(flujo) if comando in p.get("run", ""))
    lineas = paso["run"].splitlines()
    guardia = next(i for i, l in enumerate(lineas) if l.strip() == GUARDIA_SIN_PARAMETROS)
    assert "exit 1" in lineas[guardia + 1]
    assert guardia < next(i for i, l in enumerate(lineas) if comando in l)


def test_el_flujo_exige_una_url(flujo):
    # Una cadena `host=... sslmode=...` no lleva `?` y esquivaría la otra guardia.
    lineas = _paso_con(flujo, "psql ")["run"].splitlines()
    guardia = next(i for i, l in enumerate(lineas) if l.strip() == GUARDIA_DE_URL)
    assert "exit 1" in lineas[guardia + 1]


def test_el_flujo_falla_si_pg_dump_falla(flujo):
    paso = _paso_con(flujo, "pg_dump")
    # El shell por omisión de Actions no trae pipefail: sin él, age cifraría la nada y el trabajo saldría en verde.
    assert paso.get("shell") == "bash"
    assert "pipefail" in paso["run"]
    assert "wc -c" in paso["run"] and "test " in paso["run"] and "-ge" in paso["run"]
    assert "exit 1" in paso["run"]


def test_el_flujo_comprueba_que_el_rol_ve_filas_antes_de_volcar(flujo):
    """Un volcado válido pero sin filas (falta la política o el rol es otro) pesaría más de 4096 bytes."""
    pasos = _pasos(flujo)
    guarda = _paso_con(flujo, "psql")
    volcado = _paso_con(flujo, "pg_dump")
    assert pasos.index(guarda) < pasos.index(volcado)
    assert guarda is not volcado
    assert guarda["env"]["FINANZAS_URL_RESPALDO"] == "${{ secrets.FINANZAS_URL_RESPALDO }}"
    assert guarda.get("shell") == "bash" and "pipefail" in guarda["run"]
    ejecucion = guarda["run"]
    assert '"$FINANZAS_URL_RESPALDO"' in ejecucion
    assert "finanzas.configuracion" in ejecucion and "finanzas.etiquetas" in ejecucion
    assert "-Atc" in ejecucion or "-At" in ejecucion
    assert '-gt 0' in ejecucion and "exit 1" in ejecucion
    # Solo se imprime el conteo, nunca la conexión.
    assert not [l for l in ejecucion.splitlines() if "echo" in l and "FINANZAS_URL_RESPALDO" in l]


def test_el_flujo_documenta_el_pooler_en_modo_sesion():
    texto = FLUJO.read_text(encoding="utf-8")
    assert "Supavisor" in texto and "5432" in texto and "6543" in texto


def test_el_flujo_instala_el_cliente_17_desde_pgdg_y_fija_versiones(flujo):
    instalacion = _paso_con(flujo, "apt-get install")["run"]
    assert "apt.postgresql.org" in instalacion and "postgresql-client-17" in instalacion
    for paso in _pasos(flujo):
        if "uses" in paso:
            assert "@" in paso["uses"] and not paso["uses"].endswith("@main")


VERSION_AGE = "v1.4.0"
# SHA-256 que GitHub publica para age-v1.4.0-linux-amd64.tar.gz.
RESUMEN_AGE = "63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd"


def test_el_flujo_instala_age_poscuantico_con_resumen_fijo(flujo):
    # El age de apt en Ubuntu 24.04 es 1.1.1: no conoce los destinatarios `age1pq1`.
    for paso in _pasos(flujo):
        for linea in paso.get("run", "").splitlines():
            if "apt-get install" in linea:
                assert " age" not in linea.replace("ca-certificates", "")
    instalacion = _paso_con(flujo, "age-v")["run"]
    url = f"https://github.com/FiloSottile/age/releases/download/{VERSION_AGE}/age-{VERSION_AGE}-linux-amd64.tar.gz"
    assert url in instalacion
    assert f"{RESUMEN_AGE}  age.tar.gz" in instalacion and "sha256sum -c" in instalacion
    lineas = instalacion.splitlines()
    comprobar = next(i for i, l in enumerate(lineas) if "sha256sum -c" in l)
    desempacar = next(i for i, l in enumerate(lineas) if "tar " in l)
    assert comprobar < desempacar
    assert "set -euo pipefail" in instalacion
    indice = _pasos(flujo).index(_paso_con(flujo, "age-v"))
    assert indice < _pasos(flujo).index(_paso_con(flujo, "pg_dump --schema"))


def test_el_flujo_solo_cifra_con_llave_poscuantica(flujo):
    # Una llave X25519 sola (`age1...` sin `pq1`) se podría descifrar con una computadora
    # cuántica: el respaldo se corta antes de volcar.
    lineas = _paso_con(flujo, "pg_dump --schema")["run"].splitlines()
    guardia = next(i for i, l in enumerate(lineas) if l.strip() == 'case "$LLAVE_PUBLICA_AGE" in age1pq1*) ;; *)')
    assert "exit 1" in lineas[guardia + 1]
    assert guardia < next(i for i, l in enumerate(lineas) if "pg_dump " in l)


def test_el_flujo_mantiene_activo_el_proyecto(flujo):
    paso = _paso_con(flujo, "/auth/v1/health")
    assert paso["env"]["FINANZAS_SUPABASE_URL"] == "${{ vars.FINANZAS_SUPABASE_URL }}"
    assert "vars." in paso["env"]["FINANZAS_SUPABASE_CLAVE_PUBLICABLE"]
    assert "secrets." not in str(paso)


# ---------------------------------------------------------------------- la restauración


def _url(base: str) -> str:
    return (
        make_url(configuracion.URL_MIGRACIONES)
        .set(drivername="postgresql", database=base)
        .render_as_string(hide_password=False)
    )


@pytest.fixture(scope="module")
def base_de_origen(motor_postgres):
    """Segunda base en el mismo Supabase local: ``finanzas`` migrada y un ``auth`` mínimo."""
    with psycopg.connect(_url("postgres"), autocommit=True) as conexion:
        conexion.execute(f"drop database if exists {BASE_ORIGEN} with (force)")
        conexion.execute(f"create database {BASE_ORIGEN}")
    with psycopg.connect(_url(BASE_ORIGEN), autocommit=True) as conexion:
        conexion.execute(carga.PREPARAR_AUTH_SQL)
    entorno = dict(os.environ, FINANZAS_URL_MIGRACIONES=make_url(configuracion.URL_MIGRACIONES).set(database=BASE_ORIGEN).render_as_string(hide_password=False))
    resultado = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=configuracion.DIRECTORIO_BACKEND, env=entorno, capture_output=True, text=True,
    )
    assert resultado.returncode == 0, resultado.stderr
    yield _url(BASE_ORIGEN)
    with psycopg.connect(_url("postgres"), autocommit=True) as conexion:
        conexion.execute(f"drop database if exists {BASE_ORIGEN} with (force)")


def _vaciar(conexion: psycopg.Connection) -> None:
    tablas = [f"finanzas.{t}" for t in copia.TABLAS_DE_RESTAURACION]
    conexion.execute(f"truncate {', '.join(tablas)} restart identity cascade")
    conexion.execute("delete from auth.users")


def _cargar_cuenta(conexion: psycopg.Connection, usuario: UUID, correo: str, ruta_sqlite: Path) -> None:
    """Alta de la cuenta y copia de los datos de SQLite, como si la hubiera migrado."""
    conexion.execute(
        "insert into auth.users (id, email, aud, role) values (%s, %s, 'authenticated', 'authenticated')",
        (usuario, correo),
    )
    for tabla in ("etiquetas", "configuracion"):
        conexion.execute(f'delete from finanzas."{tabla}" where usuario_id = %s', (usuario,))
    copia.copiar_usuario(copia.LectorSqlite(ruta_sqlite), conexion, usuario)


def _huella(conexion: psycopg.Connection, usuario: UUID) -> dict[str, list]:
    resultado = {}
    for tabla in copia.TABLAS_DE_RESTAURACION:
        filas = conexion.execute(
            f'select t::text from finanzas."{tabla}" t where usuario_id = %s order by 1', (usuario,)
        ).fetchall()
        resultado[tabla] = [f[0] for f in filas]
    return resultado


UUID_RA = UUID("00000000-0000-4000-8000-0000000000a1")
UUID_RB = UUID("00000000-0000-4000-8000-0000000000b1")


@pytest.fixture
def mundo(tmp_path, base_de_origen, motor_postgres):
    """Destino con A (datos de hoy) y B (otros ids); origen con un respaldo de A distinto."""
    url_destino = _url(make_url(configuracion.URL_MIGRACIONES).database)
    sqlite_a = tmp_path / "a.db"
    crear_sqlite(sqlite_a)

    with motor_postgres.begin() as conexion:
        conexion.execute(text("set local lock_timeout = '5s'"))
        # Los ids se conservan y son globales: las filas que dejen otras pruebas chocarían.
        tablas = conexion.scalars(
            text(
                "select format('%I.%I', schemaname, tablename) from pg_tables "
                "where schemaname = 'finanzas' and tablename <> 'alembic_version'"
            )
        ).all()
        conexion.execute(text(f"truncate {', '.join(tablas)} restart identity cascade"))
        conexion.execute(text("delete from auth.users where email in (:a, :b)"), {"a": CORREO_A, "b": CORREO_B})
    with psycopg.connect(url_destino) as destino:
        _cargar_cuenta(destino, UUID_RA, CORREO_A, sqlite_a)
        destino.execute(
            "insert into auth.users (id, email, aud, role) values (%s, %s, 'authenticated', 'authenticated')",
            (UUID_RB, CORREO_B),
        )
        destino.execute(
            "insert into finanzas.tarjetas (alias, banco, dia_corte, dia_limite_pago, limite_credito_centavos, "
            "color, activa, creada_en, usuario_id) values ('Tarjeta de B Ejemplo', 'Banco Ficticio', 10, 28, "
            "900000, '#abcdef', true, now(), %s)",
            (UUID_RB,),
        )
        destino.execute(
            "insert into finanzas.gastos (fecha, descripcion, monto_centavos, metodo_pago, creada_en, "
            "actualizada_en, usuario_id) values ('2026-09-09', 'Compra de B Ejemplo', 12345, 'efectivo', "
            "now(), now(), %s)",
            (UUID_RB,),
        )
        destino.commit()

    # El respaldo: la cuenta A como estaba, pero con un gasto cambiado y otro que ya no existe.
    with psycopg.connect(base_de_origen) as origen:
        _vaciar(origen)
        _cargar_cuenta(origen, UUID_RA, CORREO_A, sqlite_a)
        origen.execute("update finanzas.gastos set descripcion = 'Gasto del respaldo Ejemplo' where id = 10")
        origen.execute("delete from finanzas.gasto_etiqueta where gasto_id = 11")
        origen.execute("delete from finanzas.gastos where id = 11")
        origen.commit()

    yield url_destino, base_de_origen

    with psycopg.connect(base_de_origen) as origen:
        _vaciar(origen)
        origen.commit()
    with motor_postgres.begin() as conexion:
        conexion.execute(text("delete from auth.users where email in (:a, :b)"), {"a": CORREO_A, "b": CORREO_B})


def test_restaurar_no_toca_a_otro_usuario(mundo):
    url_destino, url_origen = mundo
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        antes_b = _huella(destino, UUID_RB)
        antes_a = _huella(destino, UUID_RA)
        esperada_a = _huella(origen, UUID_RA)
        assert antes_a != esperada_a and any(antes_b.values())

        conteos = restauracion.restaurar(origen, destino, CORREO_A)

        assert _huella(destino, UUID_RB) == antes_b
        assert _huella(destino, UUID_RA) == esperada_a
        assert conteos["gastos"] == 1
    with psycopg.connect(url_destino) as destino:
        descripciones = {f[0] for f in destino.execute("select descripcion from finanzas.gastos where usuario_id = %s", (UUID_RA,))}
        assert descripciones == {"Gasto del respaldo Ejemplo"}


def test_restaurar_trae_los_abonos_a_capital(mundo):
    url_destino, url_origen = mundo
    with psycopg.connect(url_origen) as origen:
        credito = origen.execute(
            "select id from finanzas.creditos where usuario_id = %s order by id limit 1", (UUID_RA,)
        ).fetchone()[0]
        origen.execute(
            "insert into finanzas.abonos_credito (credito_id, fecha, monto_centavos, modo, "
            "num_pagos_antes, pago_centavos_antes, capital_antes_centavos, creada_en, usuario_id) "
            "values (%s, '2026-03-05', 123457, 'reducir_plazo', 12, 210000, 2210000, now(), %s)",
            (credito, UUID_RA),
        )
        origen.commit()
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        conteos = restauracion.restaurar(origen, destino, CORREO_A)
        assert conteos["abonos_credito"] == 1
        assert _huella(destino, UUID_RA) == _huella(origen, UUID_RA)


@contextlib.contextmanager
def _sin_tabla(url_origen: str, tabla: str):
    """El origen sin ``tabla``, como un respaldo que no la trae; al salir, la regresa."""
    with psycopg.connect(url_origen) as origen:
        origen.execute(f"alter table finanzas.{tabla} rename to {tabla}_oculta")
        origen.commit()
    try:
        yield
    finally:
        with psycopg.connect(url_origen) as origen:
            origen.execute(f"alter table finanzas.{tabla}_oculta rename to {tabla}")
            origen.commit()


def test_restaurar_un_respaldo_anterior_a_los_abonos(mundo):
    """Un respaldo de antes de la migración no tiene la tabla: se restaura lo que trae."""
    url_destino, url_origen = mundo
    with _sin_tabla(url_origen, "abonos_credito"):
        with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
            conteos = restauracion.restaurar(origen, destino, CORREO_A)
            assert "abonos_credito" not in conteos and conteos["gastos"] == 1


def test_restaurar_se_niega_si_al_respaldo_le_falta_otra_tabla(mundo):
    """Sin `gastos` en el respaldo, restaurar los borraría todos sin decir nada."""
    url_destino, url_origen = mundo
    with _sin_tabla(url_origen, "gastos"):
        with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
            antes = (_huella(destino, UUID_RA), _huella(destino, UUID_RB))
            with pytest.raises(
                restauracion.ErrorDeRestauracion, match="no trae las tablas gastos"
            ):
                restauracion.restaurar(origen, destino, CORREO_A)
    with psycopg.connect(url_destino) as destino:
        assert (_huella(destino, UUID_RA), _huella(destino, UUID_RB)) == antes


def test_cargar_rechaza_un_respaldo_al_que_le_falta_una_tabla(mundo):
    _, url_origen = mundo
    with _sin_tabla(url_origen, "gastos"), psycopg.connect(url_origen) as origen:
        with pytest.raises(carga.ErrorDeCarga, match="no trae las tablas gastos"):
            copia.tablas_del_respaldo(origen, carga.ErrorDeCarga)
    with psycopg.connect(url_origen) as origen:
        presentes, faltantes = copia.tablas_del_respaldo(origen, carga.ErrorDeCarga)
    assert presentes == copia.TABLAS_DE_RESTAURACION and faltantes == ()


def test_la_restauracion_cubre_todas_las_tablas_con_dueno(motor_postgres):
    """Una tabla nueva de finanzas que no se agregue a la lista se perdería al restaurar."""
    with motor_postgres.connect() as conexion:
        con_dueno = set(
            conexion.scalars(
                text(
                    "select c.table_name from information_schema.columns c "
                    "join information_schema.tables t using (table_schema, table_name) "
                    "where c.table_schema = 'finanzas' and c.column_name = 'usuario_id' "
                    "and t.table_type = 'BASE TABLE'"
                )
            ).all()
        )
        padres = conexion.execute(
            text(
                "select hija.relname, padre.relname from pg_constraint r "
                "join pg_class hija on hija.oid = r.conrelid "
                "join pg_class padre on padre.oid = r.confrelid "
                "where r.contype = 'f' and hija.relnamespace = 'finanzas'::regnamespace "
                "and padre.relnamespace = 'finanzas'::regnamespace"
            )
        ).all()
    assert set(copia.TABLAS_DE_RESTAURACION) == con_dueno
    assert len(copia.TABLAS_DE_RESTAURACION) == len(set(copia.TABLAS_DE_RESTAURACION))
    orden = copia.TABLAS_DE_RESTAURACION
    for hija, padre in padres:
        if hija != padre:
            assert orden.index(padre) < orden.index(hija), f"{hija} se restaura antes que {padre}"


def test_restaurar_deshace_todo_si_algo_falla(mundo, monkeypatch):
    url_destino, url_origen = mundo

    def fallar(*_):
        raise copia.ErrorDeCopia("falla simulada")

    monkeypatch.setattr(restauracion, "copiar_usuario", fallar)
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        antes = (_huella(destino, UUID_RA), _huella(destino, UUID_RB))
        with pytest.raises(copia.ErrorDeCopia):
            restauracion.restaurar(origen, destino, CORREO_A)
    with psycopg.connect(url_destino) as destino:
        assert (_huella(destino, UUID_RA), _huella(destino, UUID_RB)) == antes


def test_restaurar_se_niega_si_el_respaldo_no_trae_la_cuenta(mundo):
    url_destino, url_origen = mundo
    with psycopg.connect(url_origen) as origen:
        origen.execute("delete from auth.users where id = %s", (UUID_RA,))  # cascada
        origen.commit()
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        antes = _huella(destino, UUID_RA)
        with pytest.raises(restauracion.ErrorDeRestauracion, match="no trae datos"):
            restauracion.restaurar(origen, destino, CORREO_A)
        assert _huella(destino, UUID_RA) == antes


def _huella_sin_dueno(conexion: psycopg.Connection, usuario: UUID) -> dict[str, list]:
    resultado = {}
    for tabla in copia.TABLAS_DE_RESTAURACION:
        filas = conexion.execute(
            f"select (to_jsonb(t) - 'usuario_id')::text from finanzas.\"{tabla}\" t where usuario_id = %s order by 1",
            (usuario,),
        ).fetchall()
        resultado[tabla] = [f[0] for f in filas]
    return resultado


UUID_RA_NUEVO = UUID("00000000-0000-4000-8000-0000000000a2")


def _recrear_cuenta_a(url_destino: str) -> None:
    """Borra a A (cascada) y la da de alta otra vez con otro UUID, como tras volver a invitarla."""
    with psycopg.connect(url_destino) as destino:
        destino.execute("delete from auth.users where id = %s", (UUID_RA,))
        destino.execute(
            "insert into auth.users (id, email, aud, role) values (%s, %s, 'authenticated', 'authenticated')",
            (UUID_RA_NUEVO, CORREO_A),
        )
        destino.commit()


def test_restaurar_a_una_cuenta_recreada_con_otro_uuid(mundo):
    url_destino, url_origen = mundo
    _recrear_cuenta_a(url_destino)
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        antes_b = _huella(destino, UUID_RB)
        with pytest.raises(restauracion.ErrorDeRestauracion, match="no trae datos"):
            restauracion.restaurar(origen, destino, CORREO_A)
        esperada = _huella_sin_dueno(origen, UUID_RA)
        conteos = restauracion.restaurar(origen, destino, CORREO_A, usuario_respaldo=UUID_RA)
        assert conteos["gastos"] == 1
        assert _huella_sin_dueno(destino, UUID_RA_NUEVO) == esperada
        assert _huella(destino, UUID_RB) == antes_b
        assert not any(_huella(destino, UUID_RA).values())


def test_ensayar_no_escribe_nada_y_devuelve_los_conteos(mundo):
    url_destino, url_origen = mundo
    with psycopg.connect(url_destino) as destino, psycopg.connect(url_origen) as origen:
        antes = (_huella(destino, UUID_RA), _huella(destino, UUID_RB))
        conteos = restauracion.restaurar(origen, destino, CORREO_A, ensayar=True)
        assert conteos["gastos"] == 1
    with psycopg.connect(url_destino) as destino:
        assert (_huella(destino, UUID_RA), _huella(destino, UUID_RB)) == antes


def test_main_con_usuario_del_respaldo_y_ensayar(entorno, monkeypatch, capsys):
    url_destino, url_origen = entorno
    _recrear_cuenta_a(url_destino)
    monkeypatch.setattr("builtins.input", lambda *_: f"RESTAURAR {CORREO_A}")
    base = ["--origen", url_origen, "--correo", CORREO_A]
    assert restauracion.main(base + ["--usuario-del-respaldo", str(UUID_RA), "--ensayar"]) == 0
    salida = capsys.readouterr().out
    assert "ensayo" in salida.lower() and "gastos: 1" in salida
    with psycopg.connect(url_destino) as destino:
        assert not any(_huella_sin_dueno(destino, UUID_RA_NUEVO)[t] for t in ("gastos", "tarjetas"))
    assert restauracion.main(base + ["--usuario-del-respaldo", str(UUID_RA)]) == 0
    capsys.readouterr()
    with psycopg.connect(url_destino) as destino:
        assert _huella_sin_dueno(destino, UUID_RA_NUEVO)["gastos"]
    assert restauracion.main(base + ["--usuario-del-respaldo", "no-es-uuid"]) == 1
    assert "UUID" in capsys.readouterr().err


def test_main_muestra_actual_y_respaldo_por_tabla_antes_de_pedir_la_frase(entorno, monkeypatch, capsys):
    _, url_origen = entorno
    monkeypatch.setattr("builtins.input", lambda *_: "no")
    restauracion.main(["--origen", url_origen, "--correo", CORREO_A])
    salida = capsys.readouterr().out
    assert "gastos: 2 → 1" in salida


def test_main_avisa_de_la_tabla_que_el_respaldo_no_trae(entorno, monkeypatch, capsys):
    url_destino, url_origen = entorno
    with psycopg.connect(url_destino) as destino:
        credito = destino.execute(
            "select id from finanzas.creditos where usuario_id = %s order by id limit 1", (UUID_RA,)
        ).fetchone()[0]
        destino.execute(
            "insert into finanzas.abonos_credito (credito_id, fecha, monto_centavos, modo, "
            "num_pagos_antes, pago_centavos_antes, capital_antes_centavos, creada_en, usuario_id) "
            "values (%s, '2026-03-05', 123457, 'reducir_plazo', 12, 210000, 2210000, now(), %s)",
            (credito, UUID_RA),
        )
        destino.commit()
    monkeypatch.setattr("builtins.input", lambda *_: "no")
    with _sin_tabla(url_origen, "abonos_credito"):
        restauracion.main(["--origen", url_origen, "--correo", CORREO_A])
    salida = capsys.readouterr().out
    assert "abonos_credito: 1 → 0 (el respaldo no trae la tabla)" in salida
    assert "gastos: 2 → 1" in salida


def test_main_no_se_cae_en_una_consola_cp1252(entorno, monkeypatch):
    # Con la salida redirigida, Python en Windows escribe en cp1252, que no tiene «→».
    _, url_origen = entorno
    monkeypatch.setattr("builtins.input", lambda *_: "no")
    crudo = io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(crudo, encoding="cp1252"))
    restauracion.main(["--origen", url_origen, "--correo", CORREO_A])
    sys.stdout.flush()
    assert "gastos: 2" in crudo.getvalue().decode("cp1252")


def test_restaurar_se_niega_con_un_origen_que_no_es_local(entorno, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda *_: "RESTAURAR x")
    codigo = restauracion.main(["--origen", "postgresql://postgres:secreto@10.0.0.5:5432/x", "--correo", CORREO_A])
    salida = capsys.readouterr()
    assert codigo == 1 and "en esta máquina" in salida.err and "secreto" not in salida.out + salida.err


@pytest.fixture
def entorno(monkeypatch, mundo):
    monkeypatch.setenv("FINANZAS_URL_MIGRACION", mundo[0])
    return mundo


def test_restaurar_pide_confirmacion(entorno, monkeypatch, capsys):
    url_destino, url_origen = entorno
    for respuesta in ("no", "RESTAURAR otro@pruebas.invalid", ""):
        monkeypatch.setattr("builtins.input", lambda *_, r=respuesta: r)
        with psycopg.connect(url_destino) as destino:
            antes = (_huella(destino, UUID_RA), _huella(destino, UUID_RB))
        assert restauracion.main(["--origen", url_origen, "--correo", CORREO_A]) == 1
        with psycopg.connect(url_destino) as destino:
            assert (_huella(destino, UUID_RA), _huella(destino, UUID_RB)) == antes
    assert "no se escribió nada" in capsys.readouterr().out


def test_main_restaura_con_la_frase_y_no_imprime_conexiones(entorno, monkeypatch, capsys):
    url_destino, url_origen = entorno
    frases = []
    monkeypatch.setattr("builtins.input", lambda mensaje="": frases.append(mensaje) or f"RESTAURAR {CORREO_A}")
    assert restauracion.main(["--origen", url_origen, "--correo", CORREO_A]) == 0
    salida = capsys.readouterr()
    assert "gastos: 1" in salida.out
    assert f"RESTAURAR {CORREO_A}" in frases[0]
    for secreto in (url_destino, url_origen, "postgres:postgres"):
        assert secreto not in salida.out + salida.err
    with psycopg.connect(url_origen) as origen, psycopg.connect(url_destino) as destino:
        assert _huella(destino, UUID_RA) == _huella(origen, UUID_RA)


def test_main_explica_los_errores_sin_traza(entorno, monkeypatch, capsys):
    url_destino, url_origen = entorno
    monkeypatch.setattr("builtins.input", lambda *_: "RESTAURAR nadie@pruebas.invalid")
    assert restauracion.main(["--origen", url_origen, "--correo", "nadie@pruebas.invalid"]) == 1
    assert "No existe una cuenta" in capsys.readouterr().err
    assert restauracion.main(["--origen", "postgresql://x:y@127.0.0.1:1/z", "--correo", CORREO_A]) == 1
    err = capsys.readouterr().err
    assert "No se pudo conectar a la base de origen" in err and "x:y" not in err
    monkeypatch.delenv("FINANZAS_URL_MIGRACION")
    assert restauracion.main(["--origen", url_origen, "--correo", CORREO_A]) == 1
    assert "Falta la variable" in capsys.readouterr().err


# ---------------------------------------------------------------------- permisos del rol de respaldo


def test_el_rol_de_respaldo_lee_todas_las_tablas_del_esquema(motor_postgres):
    """``pg_dump --schema=finanzas`` hace ``lock`` y ``copy`` de TODAS, también ``alembic_version``."""
    with motor_postgres.connect() as conexion:
        sin_acceso = conexion.scalars(
            text(
                "select tablename from pg_tables where schemaname = 'finanzas' "
                "and not has_table_privilege('respaldo_finanzas', format('finanzas.%I', tablename), 'select')"
            )
        ).all()
    assert sin_acceso == []


# ---------------------------------------------------------------------- cargar un respaldo real y restaurar


BASE_CARGADA = "respaldo_cargado_pruebas"
CLAVE_TEMPORAL = "respaldo-pruebas-locales"


def test_cargar_se_niega_con_un_servidor_que_no_es_local(tmp_path, monkeypatch, capsys):
    archivo = tmp_path / "x.dump"
    archivo.write_bytes(b"x")
    with pytest.raises(carga.ErrorDeCarga, match="en esta máquina"):
        carga.cargar(archivo, "postgresql://postgres:secreto@db.ejemplo.supabase.co:5432/postgres")
    monkeypatch.setenv("FINANZAS_URL_LOCAL", "postgresql://postgres:secreto@10.0.0.5:5432/postgres")
    assert carga.main([str(archivo)]) == 1
    salida = capsys.readouterr()
    assert "en esta máquina" in salida.err and "secreto" not in salida.out + salida.err


def test_cargar_se_niega_si_la_base_ya_existe_sin_reemplazar(tmp_path, base_de_origen):
    archivo = tmp_path / "x.dump"
    archivo.write_bytes(b"x")
    with pytest.raises(carga.ErrorDeCarga, match="--reemplazar"):
        carga.cargar(archivo, _url("postgres"), base=BASE_ORIGEN)


@pytest.mark.parametrize("nombre", ["postgres", "template0", "template1"])
def test_cargar_rechaza_bases_reservadas(tmp_path, nombre):
    archivo = tmp_path / "x.dump"
    archivo.write_bytes(b"x")
    with pytest.raises(carga.ErrorDeCarga, match="nombre reservado"):
        carga.cargar(archivo, _url("postgres"), base=nombre, reemplazar=True)


def test_cargar_rechaza_la_base_de_la_propia_conexion(tmp_path):
    archivo = tmp_path / "x.dump"
    archivo.write_bytes(b"x")
    with pytest.raises(carga.ErrorDeCarga, match="nombre reservado"):
        carga.cargar(archivo, _url(BASE_ORIGEN), base=BASE_ORIGEN, reemplazar=True)


def test_el_origen_se_imprime_como_url_sin_contrasena(monkeypatch, capsys, tmp_path):
    archivo = tmp_path / "x.dump"
    archivo.write_bytes(b"x")
    monkeypatch.setenv("FINANZAS_URL_LOCAL", "postgresql://postgres:secreto@127.0.0.1:55322/postgres")
    monkeypatch.setattr(carga, "cargar", lambda *a, **k: "postgresql://postgres@127.0.0.1:55322/respaldo_cargado")
    monkeypatch.setattr(carga, "resumir_usuarios", lambda *a, **k: {})
    assert carga.main([str(archivo)]) == 0
    salida = capsys.readouterr().out
    assert "postgresql://postgres@127.0.0.1:55322/respaldo_cargado" in salida
    assert "postgres:<contraseña>@" in salida and "secreto" not in salida


def _ejecutar_pg_dump(tmp_path: Path) -> Path:
    """``pg_dump`` real como ``respaldo_finanzas``, igual que el flujo; devuelve el volcado en claro."""
    datos = carga.exigir_servidor_local(_url("postgres"))
    banderas = ["--schema=finanzas", "--enable-row-security", "--no-owner", "--no-privileges", "-Fc", "-U", "respaldo_finanzas", "-d", "postgres"]
    entorno = dict(os.environ, PGPASSWORD=CLAVE_TEMPORAL)
    salida = tmp_path / "respaldo.dump"
    if shutil.which("pg_dump"):
        comando = ["pg_dump", *banderas, "-h", datos["host"], "-p", str(datos.get("port", 5432)), "-f", str(salida)]
        resultado = subprocess.run(comando, env=entorno, capture_output=True, text=True)
    else:
        if shutil.which("docker") is None:
            pytest.skip("No hay pg_dump en el PATH ni Docker para usar el del contenedor")
        contenedor = carga.Herramientas._buscar_contenedor(str(datos.get("port", 5432)))
        dentro = "/tmp/respaldo_de_pruebas.dump"
        resultado = subprocess.run(
            ["docker", "exec", "-e", "PGPASSWORD", contenedor, "pg_dump", *banderas, "-h", "127.0.0.1", "-p", "5432", "-f", dentro],
            env=entorno, capture_output=True, text=True,
        )
        if resultado.returncode == 0:
            subprocess.run(["docker", "cp", f"{contenedor}:{dentro}", str(salida)], check=True, capture_output=True)
        subprocess.run(["docker", "exec", contenedor, "rm", "-f", dentro], capture_output=True)
    assert resultado.returncode == 0, resultado.stderr
    return salida


@pytest.fixture
def rol_de_respaldo_con_acceso(motor_postgres):
    """Le da ``login`` y clave al rol solo mientras dura la prueba."""
    with motor_postgres.begin() as conexion:
        conexion.execute(text(f"alter role respaldo_finanzas login password '{CLAVE_TEMPORAL}'"))
    yield
    with motor_postgres.begin() as conexion:
        conexion.execute(text("alter role respaldo_finanzas nologin password null"))


def test_de_punta_a_punta_pg_dump_cargar_y_restaurar(tmp_path, mundo, rol_de_respaldo_con_acceso):
    """Volcado real como ``respaldo_finanzas`` -> carga local -> restaurar a A sin tocar a B."""
    url_destino, _ = mundo
    volcado = _ejecutar_pg_dump(tmp_path)
    assert volcado.stat().st_size > 4096

    url_cargada = None
    try:
        url_cargada = _url(BASE_CARGADA)
        carga.cargar(volcado, _url("postgres"), base=BASE_CARGADA, reemplazar=True)
        resumen = carga.resumir_usuarios(_url(BASE_CARGADA))
        assert set(resumen) == {UUID_RA, UUID_RB}
        assert resumen[UUID_RA]["gastos"] == 2 and "etiquetas" in resumen[UUID_RA]
        with psycopg.connect(url_destino) as destino:
            # Lo que el respaldo guardó de cada cuenta, y el cambio posterior que se quiere deshacer.
            guardado_a = _huella(destino, UUID_RA)
            guardado_b = _huella(destino, UUID_RB)
            assert any(guardado_a.values()) and any(guardado_b.values())
            destino.execute("update finanzas.gastos set descripcion = 'Cambiado después' where usuario_id = %s", (UUID_RA,))
            destino.execute("delete from finanzas.gasto_etiqueta where gasto_id = 10")
            destino.execute("delete from finanzas.gastos where id = 11")
            destino.commit()
            cambiado_a = _huella(destino, UUID_RA)
            assert cambiado_a != guardado_a
            with psycopg.connect(url_cargada) as origen:
                assert _huella(origen, UUID_RA) == guardado_a
                assert _huella(origen, UUID_RB) == guardado_b
                restauracion.restaurar(origen, destino, CORREO_A)
            assert _huella(destino, UUID_RA) == guardado_a
            assert _huella(destino, UUID_RB) == guardado_b
    finally:
        carga._eliminar_base(_url("postgres"), BASE_CARGADA)
