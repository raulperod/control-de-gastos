"""Comprueba el esquema multiusuario en el Postgres de Supabase local.

Se conecta como ``postgres`` sobre la base que prepara ``conftest.py``: migrada y con
los usuarios ficticios A y B. Cada prueba revierte lo que hace.
"""

from __future__ import annotations

from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import IntegrityError, ProgrammingError

from app.base_datos import sesion_de
from app.modelos import CONFIGURACION_POR_OMISION
from app.servicios.servicio_configuracion import ETIQUETAS_INICIALES
from pruebas.conftest import UUID_A, UUID_B, crear_usuario


@pytest.fixture
def conexion(motor_postgres: Engine):
    """Conexión como ``postgres`` cuya transacción se revierte al terminar cada prueba."""
    with motor_postgres.connect() as conexion:
        transaccion = conexion.begin()
        yield conexion
        transaccion.rollback()


@pytest.fixture
def usuario_a() -> UUID:
    return UUID_A


@pytest.fixture
def usuario_b() -> UUID:
    return UUID_B


def _tablas_de_finanzas(conexion: Connection) -> list[str]:
    tablas = conexion.scalars(
        text(
            "select relname from pg_class "
            "where relnamespace = 'finanzas'::regnamespace and relkind = 'r' "
            "and relname <> 'alembic_version' order by relname"
        )
    ).all()
    assert tablas, "El esquema finanzas no tiene tablas."
    return list(tablas)


def _crear_tarjeta(conexion: Connection, usuario: UUID, alias: str) -> int:
    return conexion.execute(
        text(
            "insert into finanzas.tarjetas (usuario_id, alias, banco, dia_corte, "
            "dia_limite_pago, limite_credito_centavos, color, activa, creada_en) "
            "values (:usuario, :alias, 'Banco Ficticio', 15, 5, 5000000, '#007aff', "
            "true, now()) returning id"
        ),
        {"usuario": usuario, "alias": alias},
    ).scalar_one()


def test_toda_tabla_de_finanzas_tiene_rls(conexion):
    sin_rls = conexion.scalars(
        text(
            "select relname from pg_class "
            "where relnamespace = 'finanzas'::regnamespace and relkind = 'r' "
            "and relname <> 'alembic_version' and not relrowsecurity"
        )
    ).all()
    _tablas_de_finanzas(conexion)
    assert sin_rls == []


def test_toda_tabla_tiene_la_politica_del_dueno(conexion):
    con_politica = set(
        conexion.scalars(
            text(
                "select tablename from pg_policies "
                "where schemaname = 'finanzas' and policyname = 'dueno'"
            )
        ).all()
    )
    assert set(_tablas_de_finanzas(conexion)) - con_politica == set()


def test_los_abonos_de_credito_tienen_rls_y_sus_politicas(conexion):
    assert conexion.scalar(
        text(
            "select relrowsecurity from pg_class "
            "where relnamespace = 'finanzas'::regnamespace and relname = 'abonos_credito'"
        )
    ) is True
    politicas = conexion.scalars(
        text(
            "select policyname from pg_policies "
            "where schemaname = 'finanzas' and tablename = 'abonos_credito' "
            "order by policyname"
        )
    ).all()
    assert list(politicas) == ["dueno", "respaldo_lectura"]
    for rol, esperados in (
        ("api_finanzas", ["delete", "insert", "select", "update"]),
        ("respaldo_finanzas", ["select"]),
    ):
        privilegios = conexion.scalars(
            text(
                "select lower(privilege_type) from information_schema.role_table_grants "
                "where table_schema = 'finanzas' and table_name = 'abonos_credito' "
                "and grantee = :rol order by 1"
            ),
            {"rol": rol},
        ).all()
        assert list(privilegios) == esperados, rol


def test_la_bitacora_del_mcp_tiene_rls_y_sus_politicas(conexion):
    assert conexion.scalar(
        text(
            "select relrowsecurity from pg_class "
            "where relnamespace = 'finanzas'::regnamespace and relname = 'bitacora_mcp'"
        )
    ) is True
    politicas = conexion.scalars(
        text(
            "select policyname from pg_policies "
            "where schemaname = 'finanzas' and tablename = 'bitacora_mcp' "
            "order by policyname"
        )
    ).all()
    assert list(politicas) == ["dueno", "respaldo_lectura"]
    for rol, esperados in (
        ("api_finanzas", ["delete", "insert", "select"]),
        ("respaldo_finanzas", ["select"]),
    ):
        privilegios = conexion.scalars(
            text(
                "select lower(privilege_type) from information_schema.role_table_grants "
                "where table_schema = 'finanzas' and table_name = 'bitacora_mcp' "
                "and grantee = :rol order by 1"
            ),
            {"rol": rol},
        ).all()
        assert list(privilegios) == esperados, rol


def test_un_abono_rechaza_monto_cero_y_modo_desconocido(conexion, usuario_a):
    credito = conexion.execute(
        text(
            "insert into finanzas.creditos (usuario_id, descripcion, tipo, institucion, "
            "monto_original_centavos, num_pagos, pago_centavos, tasa_anual_bps, "
            "periodicidad, fecha_primer_pago, dia_pago_1, forma_pago, "
            "pagos_realizados_al_alta, estado, creada_en) values (:usuario, "
            "'Automóvil (ejemplo)', 'automotriz', 'Financiera Ficticia', 1000000, 12, "
            "90000, 1200, 'mensual', '2026-09-10', 10, 'debito', 0, 'activo', now()) "
            "returning id"
        ),
        {"usuario": usuario_a},
    ).scalar_one()
    insertar = text(
        "insert into finanzas.abonos_credito (usuario_id, credito_id, fecha, "
        "monto_centavos, modo, num_pagos_antes, pago_centavos_antes, "
        "capital_antes_centavos, creada_en) values (:usuario, :credito, '2026-09-01', "
        ":monto, :modo, 12, 90000, 1000000, now())"
    )
    for monto, modo in ((0, "reducir_plazo"), (100, "reducir_todo")):
        punto = conexion.begin_nested()
        with pytest.raises(IntegrityError):
            conexion.execute(
                insertar,
                {"usuario": usuario_a, "credito": credito, "monto": monto, "modo": modo},
            )
        punto.rollback()


def test_api_finanzas_no_salta_rls(conexion):
    fila = conexion.execute(
        text("select rolbypassrls, rolsuper from pg_roles where rolname = 'api_finanzas'")
    ).one_or_none()
    assert fila is not None, "No existe el rol api_finanzas."
    assert fila.rolbypassrls is False
    assert fila.rolsuper is False


def test_anon_no_alcanza_el_esquema(conexion):
    assert conexion.scalar(text("select to_regnamespace('finanzas')")) is not None
    for rol in ("anon", "authenticated"):
        assert (
            conexion.scalar(
                text("select has_schema_privilege(:rol, 'finanzas', 'usage')"),
                {"rol": rol},
            )
            is False
        )


def test_los_montos_son_bigint(conexion):
    columnas = conexion.execute(
        text(
            "select table_name, column_name, data_type from information_schema.columns "
            "where table_schema = 'finanzas' and column_name like '%\\_centavos%'"
        )
    ).all()
    assert columnas, "No hay columnas de centavos en finanzas."
    assert [c for c in columnas if c.data_type != "bigint"] == []


def test_cuenta_nueva_recibe_etiquetas_y_configuracion(conexion):
    usuario = crear_usuario(conexion, "nuevo@pruebas.invalid")

    etiquetas = conexion.execute(
        text("select nombre, color from finanzas.etiquetas where usuario_id = :u"),
        {"u": usuario},
    ).all()
    assert sorted((e.nombre, e.color) for e in etiquetas) == sorted(ETIQUETAS_INICIALES)
    assert len(etiquetas) == 10

    configuracion = conexion.execute(
        text("select clave, valor from finanzas.configuracion where usuario_id = :u"),
        {"u": usuario},
    ).all()
    assert dict((c.clave, c.valor) for c in configuracion) == CONFIGURACION_POR_OMISION


def test_referencia_cruzada_rechazada(conexion, usuario_a, usuario_b):
    tarjeta_de_b = _crear_tarjeta(conexion, usuario_b, "Tarjeta de B")
    with pytest.raises(IntegrityError):
        conexion.execute(
            text(
                "insert into finanzas.gastos (usuario_id, fecha, descripcion, "
                "monto_centavos, metodo_pago, tarjeta_id, creada_en, actualizada_en) "
                "values (:a, '2026-08-14', 'Supermercado Ejemplo', 12345, 'credito', "
                ":tarjeta, now(), now())"
            ),
            {"a": usuario_a, "tarjeta": tarjeta_de_b},
        )


def test_set_null_conserva_al_dueno(conexion, usuario_a):
    recurrente = conexion.execute(
        text(
            "insert into finanzas.gastos_recurrentes (usuario_id, descripcion, "
            "monto_centavos, periodicidad, dia_cobro, metodo_pago, fecha_inicio, "
            "activa, creada_en) values (:a, 'Servicio Ejemplo', 19900, 'mensual', 10, "
            "'debito', '2026-08-01', true, now()) returning id"
        ),
        {"a": usuario_a},
    ).scalar_one()
    gasto = conexion.execute(
        text(
            "insert into finanzas.gastos (usuario_id, fecha, descripcion, "
            "monto_centavos, metodo_pago, gasto_recurrente_id, creada_en, "
            "actualizada_en) values (:a, '2026-08-10', 'Servicio Ejemplo', 19900, "
            "'debito', :r, now(), now()) returning id"
        ),
        {"a": usuario_a, "r": recurrente},
    ).scalar_one()

    conexion.execute(
        text("delete from finanzas.gastos_recurrentes where id = :r"), {"r": recurrente}
    )

    fila = conexion.execute(
        text("select gasto_recurrente_id, usuario_id from finanzas.gastos where id = :g"),
        {"g": gasto},
    ).one()
    assert fila.gasto_recurrente_id is None
    assert fila.usuario_id == usuario_a


def test_borrar_al_usuario_arrastra_sus_datos(conexion, usuario_a):
    tarjeta = _crear_tarjeta(conexion, usuario_a, "Tarjeta de A")
    conexion.execute(
        text(
            "insert into finanzas.gastos (usuario_id, fecha, descripcion, "
            "monto_centavos, metodo_pago, tarjeta_id, creada_en, actualizada_en) "
            "values (:a, '2026-08-14', 'Supermercado Ejemplo', 12345, 'credito', "
            ":t, now(), now())"
        ),
        {"a": usuario_a, "t": tarjeta},
    )

    conexion.execute(text("delete from auth.users where id = :a"), {"a": usuario_a})

    for tabla in _tablas_de_finanzas(conexion):
        restantes = conexion.scalar(
            text(f"select count(*) from finanzas.{tabla} where usuario_id = :a"),
            {"a": usuario_a},
        )
        assert restantes == 0, tabla


def test_los_modelos_no_emiten_advertencias():
    import warnings

    from sqlalchemy.exc import SAWarning
    from sqlalchemy.orm import configure_mappers

    with warnings.catch_warnings():
        warnings.simplefilter("error", SAWarning)
        configure_mappers()


PRIVILEGIOS_DE_TABLA = ("select", "insert", "update", "delete", "truncate", "references", "trigger")


def _exigir_rol(conexion: Connection, rol: str) -> None:
    # Sin el rol, `has_*_privilege` lanza un error que no dice qué faltó.
    existe = conexion.scalar(text("select 1 from pg_roles where rolname = :rol"), {"rol": rol})
    assert existe, f"No existe el rol {rol}."


def _privilegios_en_tabla(conexion: Connection, rol: str, tabla: str) -> list[str]:
    return [
        privilegio
        for privilegio in PRIVILEGIOS_DE_TABLA
        if conexion.scalar(
            text("select has_table_privilege(:rol, :tabla, :privilegio)"),
            {"rol": rol, "tabla": f"finanzas.{tabla}", "privilegio": privilegio},
        )
    ]


def test_nadie_mas_ejecuta_preparar_cuenta(conexion):
    """Solo la llama el disparador de alta: con ella, cualquiera sembraría otra cuenta."""
    for rol in ("public", "anon", "authenticated", "service_role", "api_finanzas"):
        if rol != "public":
            _exigir_rol(conexion, rol)
        puede = conexion.scalar(
            text(
                "select has_function_privilege(:rol, 'finanzas.preparar_cuenta(uuid)', "
                "'execute')"
            ),
            {"rol": rol},
        )
        assert puede is False, rol


def test_api_finanzas_no_toca_alembic_version(conexion):
    _exigir_rol(conexion, "api_finanzas")
    assert _privilegios_en_tabla(conexion, "api_finanzas", "alembic_version") == []


def test_service_role_no_alcanza_el_esquema(conexion):
    """En Supabase `service_role` salta RLS: no debe llegar a las tablas por ningún lado."""
    _exigir_rol(conexion, "service_role")
    assert (
        conexion.scalar(text("select has_schema_privilege('service_role', 'finanzas', 'usage')"))
        is False
    )
    tablas = conexion.scalars(
        text(
            "select relname from pg_class "
            "where relnamespace = 'finanzas'::regnamespace and relkind = 'r'"
        )
    ).all()
    assert "alembic_version" in tablas
    con_privilegios = {
        tabla: privilegios
        for tabla in tablas
        if (privilegios := _privilegios_en_tabla(conexion, "service_role", tabla))
    }
    assert con_privilegios == {}


def _crear_gasto(conexion: Connection, usuario: UUID, descripcion: str) -> None:
    conexion.execute(
        text(
            "insert into finanzas.gastos (usuario_id, fecha, descripcion, monto_centavos, "
            "metodo_pago, creada_en, actualizada_en) "
            "values (:usuario, '2026-08-14', :descripcion, 12345, 'efectivo', now(), now())"
        ),
        {"usuario": usuario, "descripcion": descripcion},
    )


def _actuar_como_respaldo(conexion: Connection) -> None:
    # `postgres` no es superusuario en Supabase: sin la membresía no puede asumir el rol.
    # Se concede dentro de la transacción de la prueba y se revierte con ella.
    conexion.execute(text("grant respaldo_finanzas to current_user"))
    conexion.execute(text("set local role respaldo_finanzas"))


def test_el_rol_de_respaldo_solo_puede_leer(conexion):
    _exigir_rol(conexion, "respaldo_finanzas")
    for tabla in _tablas_de_finanzas(conexion):
        assert _privilegios_en_tabla(conexion, "respaldo_finanzas", tabla) == ["select"], tabla
    fila = conexion.execute(
        text(
            "select rolsuper, rolbypassrls, rolcanlogin, rolcreaterole, rolcreatedb "
            "from pg_roles where rolname = 'respaldo_finanzas'"
        )
    ).one()
    assert fila.rolsuper is False
    assert fila.rolbypassrls is False
    assert fila.rolcreaterole is False
    assert fila.rolcreatedb is False
    # El dueño le pone la contraseña y `login` a mano; la migración no lo hace.
    assert fila.rolcanlogin is False


def test_cada_tabla_tiene_la_politica_de_respaldo(conexion):
    politicas = conexion.execute(
        text(
            "select tablename, cmd, roles::text[] as roles, qual from pg_policies "
            "where schemaname = 'finanzas' and policyname = 'respaldo_lectura'"
        )
    ).all()
    assert {p.tablename for p in politicas} == set(_tablas_de_finanzas(conexion))
    for politica in politicas:
        assert politica.cmd == "SELECT", politica.tablename
        assert list(politica.roles) == ["respaldo_finanzas"], politica.tablename
        assert politica.qual == "true", politica.tablename


def test_cada_tabla_solo_tiene_las_politicas_dueno_y_respaldo(conexion):
    nombres = conexion.execute(
        text(
            "select tablename, array_agg(policyname order by policyname) as nombres "
            "from pg_policies where schemaname = 'finanzas' group by tablename"
        )
    ).all()
    assert {n.tablename for n in nombres} == set(_tablas_de_finanzas(conexion))
    for fila in nombres:
        assert list(fila.nombres) == ["dueno", "respaldo_lectura"], fila.tablename


def test_el_respaldo_ve_todas_las_filas(conexion, usuario_a, usuario_b):
    _crear_gasto(conexion, usuario_a, "Supermercado Ejemplo")
    _crear_gasto(conexion, usuario_b, "Papelería Ejemplo")
    esperado = conexion.scalar(text("select count(*) from finanzas.gastos"))
    _actuar_como_respaldo(conexion)
    try:
        vistos = conexion.scalar(text("select count(*) from finanzas.gastos"))
        dueños = conexion.scalar(text("select count(distinct usuario_id) from finanzas.gastos"))
    finally:
        conexion.execute(text("reset role"))
    assert vistos == esperado
    assert dueños >= 2


def test_el_respaldo_no_puede_escribir(conexion, usuario_a):
    _actuar_como_respaldo(conexion)
    with pytest.raises(ProgrammingError, match="permission denied"):
        _crear_gasto(conexion, usuario_a, "Supermercado Ejemplo")


def test_api_finanzas_sigue_sin_ver_filas_ajenas(base_limpia, motor_postgres, usuario_a, usuario_b):
    """La política de respaldo es solo para su rol: `api_finanzas` sigue viendo lo suyo."""
    with motor_postgres.begin() as conexion:
        _crear_gasto(conexion, usuario_a, "Supermercado Ejemplo")
        _crear_gasto(conexion, usuario_b, "Papelería Ejemplo")
    with sesion_de(usuario_a) as sesion:
        propietarios = set(sesion.scalars(text("select usuario_id from finanzas.gastos")).all())
    assert propietarios == {usuario_a}


def test_el_respaldo_lee_las_secuencias_sin_poder_avanzarlas(conexion):
    """`pg_dump` lee `last_value` de cada secuencia; con `nextval` alteraría los ids."""
    secuencias = conexion.scalars(
        text(
            "select format('%I.%I', schemaname, sequencename) from pg_sequences "
            "where schemaname = 'finanzas' order by sequencename"
        )
    ).all()
    assert secuencias, "El esquema finanzas no tiene secuencias."
    _exigir_rol(conexion, "respaldo_finanzas")
    for secuencia in secuencias:
        for privilegio, esperado in (("SELECT", True), ("USAGE", False), ("UPDATE", False)):
            assert (
                conexion.scalar(
                    text("select has_sequence_privilege('respaldo_finanzas', :s, :p)"),
                    {"s": secuencia, "p": privilegio},
                )
                is esperado
            ), (secuencia, privilegio)
    _actuar_como_respaldo(conexion)
    try:
        for secuencia in secuencias:
            conexion.execute(text(f"select last_value from {secuencia}"))
    finally:
        conexion.execute(text("reset role"))
