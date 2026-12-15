"""Copia de datos por usuario y migración desde SQLite, contra Supabase local.

Los datos son ficticios. El SQLite de cada prueba se crea con el DDL de la revisión
``216e917fa812``; nunca se toca una base real.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sqlite3
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from uuid import UUID

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.engine import make_url

from app import config as configuracion
from app.base_datos import sesion_de
from app.esquemas.movimientos import GastoCrear
from app.servicios import servicio_gastos
from pruebas.conftest import crear_usuario

RAIZ = Path(__file__).resolve().parents[2]
ESQUEMA_SQLITE = Path(__file__).parent / "datos" / "esquema_sqlite_216e917fa812.sql"


def _cargar(nombre: str):
    especificacion = importlib.util.spec_from_file_location(nombre, RAIZ / "scripts" / f"{nombre}.py")
    modulo = importlib.util.module_from_spec(especificacion)
    sys.modules[nombre] = modulo
    especificacion.loader.exec_module(modulo)
    return modulo


copia = _cargar("copia_de_datos")
migracion = _cargar("migrar_datos")

CORREO = "migracion@pruebas.invalid"
CORREO_AJENO = "ajeno@pruebas.invalid"


# ---------------------------------------------------------------------- origen SQLite


def crear_sqlite(ruta: Path, revision: str = "216e917fa812", modo_wal: bool = False) -> None:
    """Base SQLite ficticia con filas en las 19 tablas y ids que no son 1, 2, 3..."""
    conexion = sqlite3.connect(ruta)
    try:
        if modo_wal:
            conexion.execute("pragma journal_mode = wal")
        conexion.executescript(ESQUEMA_SQLITE.read_text(encoding="utf-8"))
        creada = "2026-08-14 23:30:00"
        con = conexion.execute
        con("insert into alembic_version values (?)", (revision,))
        con("insert into configuracion values ('umbral_utilizacion_medio', '35')")
        con("insert into configuracion values ('tasa_isr_ahorro_bps', '50')")
        con("insert into etiquetas values (3, 'Despensa', '#00c7be', 1, ?)", (creada,))
        con("insert into etiquetas values (8, 'Mascotas Ejemplo', '#112233', 0, ?)", (creada,))
        con("insert into etiquetas values (12, 'Viajes Ejemplo', '#445566', 1, ?)", (creada,))
        con(
            "insert into tarjetas values (2, 'Tarjeta Ejemplo', 'Banco Ficticio', 31, 20, 5000000, '#2563eb', 1, ?)",
            (creada,),
        )
        con(
            "insert into metas_ahorro values (4, 'Fondo Ejemplo', 3000000000, '2027-12-31', 'activa', ?)",
            (creada,),
        )
        con(
            "insert into cajas_ahorro values (5, 'Caja Ejemplo', 'Banco Ficticio', 500, 15, '2028-02-29', "
            "'#778899', 1, ?, 'mensual')",
            (creada,),
        )
        con(
            "insert into ingresos_recurrentes values (6, 'Sueldo Ejemplo', 'nomina', 1500000, 'quincenal', "
            "15, 30, '2026-01-15', '2026-07-30', 1, ?, 1400000)",
            (creada,),
        )
        con("insert into ingresos values (9, '2026-07-30', 'nomina', 1400000, 'Sueldo Ejemplo', 6, ?)", (creada,))
        con(
            "insert into gastos_recurrentes values (7, 'Suscripción Ejemplo', 19900, 'mensual', 5, null, "
            "'credito', 2, 3, '2026-01-05', null, 1, ?)",
            (creada,),
        )
        con(
            "insert into gastos values (10, '2028-02-29', 'Supermercado Ejemplo', 3000000000, 'efectivo', "
            "null, null, ?, ?)",
            (creada, creada),
        )
        con(
            "insert into gastos values (11, '2026-08-14', 'Suscripción Ejemplo', 19900, 'credito', 2, 7, ?, ?)",
            (creada, creada),
        )
        con("insert into gasto_etiqueta values (10, 3)")
        con("insert into gasto_etiqueta values (11, 8)")
        con(
            "insert into compras_msi values (13, 2, 'Televisor Ejemplo', 1200001, 12, '2026-06-10', 0, 'activa', ?)",
            (creada,),
        )
        con("insert into compra_msi_etiqueta values (13, 3)")
        con("insert into pagos_tarjeta values (14, 2, '2026-07-20', 100000, 'Pago Ejemplo', ?)", (creada,))
        con("insert into mensualidades_msi values (15, 13, 1, 100001, '2026-07-05', 1, '2026-07-20', 14)")
        con("insert into mensualidades_msi values (16, 13, 2, 100000, '2026-08-05', 0, null, null)")
        con(
            "insert into creditos values (17, 'Crédito Ejemplo', 'personal', 'Banco Ficticio', 2400000, 12, "
            "210000, 1250, 'mensual', '2026-03-01', 1, null, 'debito', 0, 3, 'activo', ?)",
            (creada,),
        )
        con("insert into pagos_credito values (18, 17, 1, 210000, 190000, 20000, 2210000, '2026-03-01', 1, '2026-03-01')")
        con("insert into pagos_credito values (19, 17, 2, 210000, null, null, null, '2026-04-01', 0, null)")
        con("insert into presupuestos values (20, 3, 2026, 8, 500000)")
        con("insert into aportaciones_meta values (21, 4, '2026-08-01', 250000, 'Aporte Ejemplo')")
        con("insert into movimientos_ahorro values (22, 5, '2026-08-15', 'aportacion', 50000, 'Ejemplo', 9, ?)", (creada,))
        conexion.commit()
    finally:
        conexion.close()


def _en_sqlite(tabla: str) -> str:
    """La base SQLite es de antes de las cuentas: trae los nombres viejos."""
    return copia.NOMBRES_ANTERIORES.get(tabla, tabla)


def contar_sqlite(ruta: Path) -> dict[str, int]:
    conexion = sqlite3.connect(ruta)
    try:
        return {
            t: conexion.execute(f'select count(*) from "{_en_sqlite(t)}"').fetchone()[0] for t in copia.TABLAS_EN_ORDEN
        }
    finally:
        conexion.close()


def huella(ruta: Path) -> tuple[float, str]:
    return ruta.stat().st_mtime, hashlib.sha256(ruta.read_bytes()).hexdigest()


# ---------------------------------------------------------------------- destino Postgres


@pytest.fixture
def url_migracion(motor_postgres) -> str:
    """Conexión del rol ``postgres`` (se salta RLS) en el formato de psycopg."""
    return make_url(configuracion.URL_MIGRACIONES).set(drivername="postgresql").render_as_string(
        hide_password=False
    )


@pytest.fixture
def destino(motor_postgres, url_migracion):
    """Tablas vacías y una cuenta recién creada, con lo que le pone el disparador."""
    with motor_postgres.begin() as conexion:
        conexion.execute(text("set local lock_timeout = '5s'"))
        tablas = conexion.scalars(
            text("select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'finanzas'")
        ).all()
        conexion.execute(text(f"truncate {', '.join(t for t in tablas if not t.endswith('alembic_version'))} restart identity cascade"))
        conexion.execute(text("delete from auth.users where email in (:a, :b)"), {"a": CORREO, "b": CORREO_AJENO})
        usuario = crear_usuario(conexion, CORREO)
    yield usuario
    with motor_postgres.begin() as conexion:
        conexion.execute(text("delete from auth.users where email in (:a, :b)"), {"a": CORREO, "b": CORREO_AJENO})


@pytest.fixture
def origen(tmp_path) -> Path:
    ruta = tmp_path / "origen.db"
    crear_sqlite(ruta)
    return ruta


def contar_destino(url: str, usuario: UUID | None = None) -> dict[str, int]:
    with psycopg.connect(url) as conexion:
        conteos = {}
        for tabla in copia.TABLAS_EN_ORDEN:
            filtro = "" if usuario is None else f" where usuario_id = '{usuario}'"
            conteos[tabla] = conexion.execute(f"select count(*) from finanzas.{tabla}{filtro}").fetchone()[0]
        return conteos


def migrar_de(origen: Path, url: str, ensayar: bool = False, correo: str = CORREO) -> dict[str, int]:
    with psycopg.connect(url) as conexion:
        return migracion.migrar(copia.LectorSqlite(origen), conexion, correo, ensayar)


# ---------------------------------------------------------------------- pruebas de forma


def test_las_tablas_en_orden_son_las_del_esquema_de_sqlite():
    conexion = sqlite3.connect(":memory:")
    conexion.executescript(ESQUEMA_SQLITE.read_text(encoding="utf-8"))
    tablas = {
        fila[0]
        for fila in conexion.execute(
            "select name from sqlite_master where type = 'table' "
            "and name not like 'sqlite_%' and name <> 'alembic_version'"
        )
    }
    en_sqlite = [_en_sqlite(t) for t in copia.TABLAS_EN_ORDEN]
    assert len(copia.TABLAS_EN_ORDEN) == 19
    assert set(en_sqlite) == tablas
    # Cada clave foránea apunta a una tabla que se copia antes.
    for posicion, tabla in enumerate(en_sqlite):
        for padre in {f[2] for f in conexion.execute(f'pragma foreign_key_list("{tabla}")')}:
            assert en_sqlite.index(padre) < posicion, f"{tabla} se copia antes que {padre}"


def test_la_revision_esperada_es_la_del_ddl_guardado():
    assert migracion.REVISION_SQLITE_ESPERADA == "216e917fa812"
    assert "216e917fa812" in ESQUEMA_SQLITE.name


# ---------------------------------------------------------------------- copia


def test_copia_todas_las_tablas_con_sus_ids(origen, destino, url_migracion):
    usuario = destino
    copiadas = migrar_de(origen, url_migracion)

    esperado = contar_sqlite(origen)
    assert copiadas == esperado
    assert all(cantidad > 0 for cantidad in esperado.values())
    assert contar_destino(url_migracion, usuario) == esperado
    with psycopg.connect(url_migracion) as conexion:
        assert [f[0] for f in conexion.execute("select id from finanzas.etiquetas order by id")] == [3, 8, 12]
        assert [f[0] for f in conexion.execute("select id from finanzas.gastos order by id")] == [10, 11]
        assert conexion.execute(
            "select compra_msi_id, etiqueta_id from finanzas.compra_msi_etiqueta"
        ).fetchall() == [(13, 3)]
        assert conexion.execute(
            "select pago_tarjeta_id from finanzas.mensualidades_msi where id = 15"
        ).fetchone() == (14,)


def test_las_marcas_se_leen_en_hora_de_mexico(origen, destino, url_migracion):
    migrar_de(origen, url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        marca = conexion.execute("select creada_en from finanzas.gastos where id = 10").fetchone()[0]
    assert marca == datetime(2026, 8, 15, 5, 30, tzinfo=timezone.utc)
    assert copia.ZONA_DE_LAS_MARCAS.key == "America/Mexico_City"


def test_fechas_booleanos_y_montos_grandes(origen, destino, url_migracion):
    migrar_de(origen, url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        # 2026 no es bisiesto: la prueba usa 2028-02-29 para el 29 de febrero.
        fecha, monto = conexion.execute("select fecha, monto_centavos from finanzas.gastos where id = 10").fetchone()
        activas = dict(conexion.execute("select id, activa from finanzas.etiquetas").fetchall())
        pagadas = dict(conexion.execute("select id, pagada from finanzas.mensualidades_msi").fetchall())
        ultimo = conexion.execute("select ultimo_rendimiento from finanzas.cuentas").fetchone()[0]
        nula = conexion.execute("select fecha_pago from finanzas.mensualidades_msi where id = 16").fetchone()[0]
        objetivo = conexion.execute("select monto_objetivo_centavos from finanzas.metas_ahorro").fetchone()[0]
    assert fecha == date(2028, 2, 29)
    assert monto == 3_000_000_000
    assert objetivo == 3_000_000_000
    assert activas == {3: True, 8: False, 12: True}
    assert pagadas == {15: True, 16: False}
    assert ultimo == date(2028, 2, 29)
    assert nula is None


def test_las_cajas_de_sqlite_llegan_como_cuentas_de_ahorro(origen, destino, url_migracion):
    migrar_de(origen, url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        cuenta = conexion.execute(
            "select id, tipo, saldo_inicial_centavos, fecha_saldo_inicial, principal from finanzas.cuentas"
        ).fetchall()
        movimiento = conexion.execute(
            "select id, cuenta_id, tipo, monto_centavos from finanzas.movimientos_cuenta"
        ).fetchall()
    assert cuenta == [(5, "ahorro", 0, None, False)]
    assert movimiento == [(22, 5, "entrada", 50_000)]


def test_despues_de_migrar_un_alta_normal_funciona(origen, destino, url_migracion):
    usuario = destino
    migrar_de(origen, url_migracion)
    with sesion_de(usuario) as sesion:
        gasto = servicio_gastos.crear(
            sesion,
            GastoCrear(
                fecha=date(2026, 9, 1),
                descripcion="Supermercado Ejemplo",
                monto_centavos=45_000,
                metodo_pago="efectivo",
                etiquetas=[3],
            ),
        )
    assert gasto.id > 11
    with psycopg.connect(url_migracion) as conexion:
        for tabla, maximo in (("etiquetas", 12), ("tarjetas", 2), ("pagos_credito", 19)):
            secuencia = conexion.execute(f"select pg_get_serial_sequence('finanzas.{tabla}', 'id')").fetchone()[0]
            assert conexion.execute(f"select nextval('{secuencia}')").fetchone()[0] == maximo + 1


def test_reemplaza_las_etiquetas_y_la_configuracion_del_disparador(origen, destino, url_migracion):
    usuario = destino
    assert contar_destino(url_migracion, usuario)["etiquetas"] == 10  # las del disparador
    migrar_de(origen, url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        nombres = sorted(f[0] for f in conexion.execute("select nombre from finanzas.etiquetas"))
        configuracion_final = dict(conexion.execute("select clave, valor from finanzas.configuracion").fetchall())
    assert nombres == ["Despensa", "Mascotas Ejemplo", "Viajes Ejemplo"]
    assert configuracion_final == {"umbral_utilizacion_medio": "35", "tasa_isr_ahorro_bps": "50"}


def test_una_columna_sin_destino_detiene_la_migracion(tmp_path, destino, url_migracion):
    ruta = tmp_path / "con_columna_de_mas.db"
    crear_sqlite(ruta)
    conexion = sqlite3.connect(ruta)
    conexion.execute("alter table tarjetas add column apodo_extra text")
    conexion.commit()
    conexion.close()
    antes = contar_destino(url_migracion)
    with pytest.raises(copia.ErrorDeCopia) as error:
        migrar_de(ruta, url_migracion)
    assert "tarjetas" in str(error.value) and "apodo_extra" in str(error.value)
    assert contar_destino(url_migracion) == antes


def test_una_fecha_invalida_detiene_la_migracion_con_su_columna(tmp_path, destino, url_migracion):
    ruta = tmp_path / "fecha_mala.db"
    crear_sqlite(ruta)
    conexion = sqlite3.connect(ruta)
    conexion.execute("update gastos set fecha = '2026-02-29' where id = 10")
    conexion.commit()
    conexion.close()
    with pytest.raises(copia.ErrorDeCopia) as error:
        migrar_de(ruta, url_migracion)
    assert "gastos.fecha" in str(error.value)


def _modificar_sqlite(ruta: Path, instruccion: str) -> None:
    conexion = sqlite3.connect(ruta)
    conexion.execute(instruccion)
    conexion.commit()
    conexion.close()


@pytest.mark.parametrize(
    ("instruccion", "referencia"),
    [
        ("update gastos set monto_centavos = 1999.5 where id = 10", "gastos.monto_centavos"),
        ("update etiquetas set activa = 2 where id = 3", "etiquetas.activa"),
    ],
)
def test_un_valor_que_no_cabe_en_la_columna_detiene_la_migracion(
    tmp_path, destino, url_migracion, instruccion, referencia
):
    """SQLite guarda un REAL en una columna INTEGER; Postgres lo redondearía en silencio."""
    ruta = tmp_path / "valor_malo.db"
    crear_sqlite(ruta)
    _modificar_sqlite(ruta, instruccion)
    antes = contar_destino(url_migracion)
    with pytest.raises(copia.ErrorDeCopia) as error:
        migrar_de(ruta, url_migracion)
    assert referencia in str(error.value)
    assert "1999" not in str(error.value)
    assert contar_destino(url_migracion) == antes
    assert contar_destino(url_migracion, destino)["etiquetas"] == 10


def test_una_columna_obligatoria_sin_origen_detiene_la_migracion(tmp_path, destino, url_migracion):
    ruta = tmp_path / "sin_color.db"
    crear_sqlite(ruta)
    _modificar_sqlite(ruta, "alter table tarjetas drop column color")
    antes = contar_destino(url_migracion)
    with pytest.raises(copia.ErrorDeCopia) as error:
        migrar_de(ruta, url_migracion)
    assert "tarjetas" in str(error.value) and "color" in str(error.value)
    assert contar_destino(url_migracion) == antes


def test_si_los_conteos_no_cuadran_se_deshace_todo(origen, destino, url_migracion):
    """El origen entrega una fila menos en la segunda lectura, como si cambiara mientras se copia."""

    class LectorQueCambia(copia.LectorSqlite):
        def __init__(self, ruta):
            super().__init__(ruta)
            self.lecturas = 0

        def filas(self, tabla):
            filas = list(super().filas(tabla))
            if tabla == "gastos":
                self.lecturas += 1
                if self.lecturas > 1:
                    filas = filas[:-1]
            return iter(filas)

    antes = contar_destino(url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        with pytest.raises(migracion.ErrorDeMigracion, match="no cuadran"):
            migracion.migrar(LectorQueCambia(origen), conexion, CORREO, ensayar=False)
    assert contar_destino(url_migracion) == antes
    assert contar_destino(url_migracion, destino)["etiquetas"] == 10


def test_si_el_destino_no_cuadra_con_lo_copiado_se_deshace_todo(origen, destino, url_migracion, monkeypatch):
    """Recuenta en la base: lo que ``copiar_usuario`` dice haber copiado no basta."""
    monkeypatch.setattr(
        migracion, "_contar_destino", lambda conexion, usuario: {t: 0 for t in copia.TABLAS_EN_ORDEN}
    )
    antes = contar_destino(url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        with pytest.raises(migracion.ErrorDeMigracion, match="no cuadran"):
            migracion.migrar(copia.LectorSqlite(origen), conexion, CORREO, ensayar=False)
    assert contar_destino(url_migracion) == antes


def test_un_fallo_a_la_mitad_no_deja_filas(origen, destino, url_migracion):
    usuario = destino

    class LectorQueFalla(copia.LectorSqlite):
        def filas(self, tabla):
            if tabla == copia.TABLAS_EN_ORDEN[9]:
                raise RuntimeError("fallo simulado")
            return super().filas(tabla)

    antes = contar_destino(url_migracion)
    with psycopg.connect(url_migracion) as conexion:
        with pytest.raises(RuntimeError):
            migracion.migrar(LectorQueFalla(origen), conexion, CORREO, ensayar=False)
    assert contar_destino(url_migracion) == antes
    assert contar_destino(url_migracion, usuario)["etiquetas"] == 10


# ---------------------------------------------------------------------- main


@pytest.fixture
def entorno(monkeypatch, url_migracion):
    monkeypatch.setenv("FINANZAS_URL_MIGRACION", url_migracion)
    monkeypatch.setattr("builtins.input", lambda *_: "MIGRAR")


def test_main_migra_con_la_confirmacion(origen, destino, url_migracion, entorno, capsys):
    usuario = destino
    assert migracion.main(["--origen", str(origen), "--correo", CORREO]) == 0
    salida = capsys.readouterr()
    assert contar_destino(url_migracion, usuario) == contar_sqlite(origen)
    assert "gastos: 2" in salida.out
    assert url_migracion not in salida.out + salida.err


def test_main_cancela_si_no_se_escribe_migrar(origen, destino, url_migracion, entorno, monkeypatch):
    monkeypatch.setattr("builtins.input", lambda *_: "no")
    antes = contar_destino(url_migracion)
    assert migracion.main(["--origen", str(origen), "--correo", CORREO]) == 1
    assert contar_destino(url_migracion) == antes


def test_se_niega_si_el_usuario_ya_tiene_datos(origen, destino, url_migracion, entorno, monkeypatch, capsys):
    usuario = destino
    with psycopg.connect(url_migracion) as conexion:
        conexion.execute(
            "insert into finanzas.gastos (fecha, descripcion, monto_centavos, metodo_pago, creada_en, "
            "actualizada_en, usuario_id) values ('2026-08-01', 'Previo Ejemplo', 100, 'efectivo', now(), now(), %s)",
            (usuario,),
        )
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("no debió pedir confirmación"))
    antes = contar_destino(url_migracion)
    assert migracion.main(["--origen", str(origen), "--correo", CORREO]) == 1
    assert contar_destino(url_migracion) == antes
    assert "gastos" in capsys.readouterr().err


def test_se_niega_si_otra_cuenta_tiene_filas(origen, destino, url_migracion, entorno, motor_postgres, capsys):
    with motor_postgres.begin() as conexion:
        crear_usuario(conexion, CORREO_AJENO)  # el disparador le pone etiquetas
    antes = contar_destino(url_migracion)
    assert migracion.main(["--origen", str(origen), "--correo", CORREO]) == 1
    assert contar_destino(url_migracion) == antes
    assert "Otra cuenta" in capsys.readouterr().err


def test_se_niega_si_el_correo_no_existe(origen, destino, entorno, capsys):
    assert migracion.main(["--origen", str(origen), "--correo", "nadie@pruebas.invalid"]) == 1
    assert "No existe una cuenta" in capsys.readouterr().err


def test_se_niega_con_otra_revision_de_sqlite(tmp_path, destino, url_migracion, entorno, monkeypatch, capsys):
    ruta = tmp_path / "otra_revision.db"
    crear_sqlite(ruta, revision="000000000000")
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("no debió pedir confirmación"))
    antes = contar_destino(url_migracion)
    assert migracion.main(["--origen", str(ruta), "--correo", CORREO]) == 1
    assert contar_destino(url_migracion) == antes
    assert "otra revisión" in capsys.readouterr().err


def test_ensayar_no_escribe(origen, destino, url_migracion, entorno, monkeypatch, capsys):
    usuario = destino
    monkeypatch.setattr("builtins.input", lambda *_: pytest.fail("--ensayar no pide confirmación"))
    antes = contar_destino(url_migracion)
    assert migracion.main(["--origen", str(origen), "--correo", CORREO, "--ensayar"]) == 0
    salida = capsys.readouterr().out
    assert "gastos: 2" in salida and "etiquetas: 3" in salida
    assert contar_destino(url_migracion) == antes
    assert contar_destino(url_migracion, usuario)["etiquetas"] == 10
    with psycopg.connect(url_migracion) as conexion:
        assert "Despensa" in {f[0] for f in conexion.execute("select nombre from finanzas.etiquetas")}


def test_el_origen_no_cambia(tmp_path, destino, url_migracion, entorno):
    """Con el origen en modo WAL y una escritura aún sin volcar, como la base viva."""
    ruta = tmp_path / "vivo.db"
    crear_sqlite(ruta, modo_wal=True)
    vivo = sqlite3.connect(ruta)
    vivo.execute("pragma wal_autocheckpoint = 0")
    vivo.execute("insert into etiquetas values (30, 'Reciente Ejemplo', '#abcdef', 1, '2026-08-14 10:00:00')")
    vivo.commit()
    archivos = [ruta, ruta.with_name("vivo.db-wal")]
    antes = [huella(a) for a in archivos if a.exists()]
    try:
        assert migracion.main(["--origen", str(ruta), "--correo", CORREO]) == 0
        assert [huella(a) for a in archivos if a.exists()] == antes
        with psycopg.connect(url_migracion) as conexion:
            assert conexion.execute("select count(*) from finanzas.etiquetas where id = 30").fetchone() == (1,)
    finally:
        vivo.close()


# ---------------------------------------------------------------------- lector de Postgres


def test_lector_postgres_entrega_solo_las_filas_del_usuario(origen, destino, url_migracion, motor_postgres):
    usuario = destino
    migrar_de(origen, url_migracion)
    with motor_postgres.begin() as conexion:
        otro = crear_usuario(conexion, CORREO_AJENO)  # etiquetas y configuración propias
    with psycopg.connect(url_migracion) as conexion:
        lector = copia.LectorPostgres(conexion, usuario)
        lector_otro = copia.LectorPostgres(conexion, otro)
        # `cuenta_pago_id` nació en línea: la base SQLite no la trae.
        assert [c for c in lector.columnas("tarjetas") if c != "cuenta_pago_id"] == copia.LectorSqlite(origen).columnas("tarjetas")
        assert "usuario_id" not in lector.columnas("gastos")
        etiquetas = list(lector.filas("etiquetas"))
        assert [e["id"] for e in etiquetas] == [3, 8, 12]
        assert all("usuario_id" not in e for e in etiquetas)
        assert {g["descripcion"] for g in lector.filas("gastos")} == {"Supermercado Ejemplo", "Suscripción Ejemplo"}
        assert list(lector.filas("gasto_etiqueta")) == [
            {"gasto_id": 10, "etiqueta_id": 3},
            {"gasto_id": 11, "etiqueta_id": 8},
        ]
        assert len(list(lector_otro.filas("etiquetas"))) == 10
        assert list(lector_otro.filas("gastos")) == []
