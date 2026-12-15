"""Capa 1 de aislamiento: el filtro por dueño que el ORM agrega a cada consulta.

Cada prueba corre dos veces. ``con_rls`` usa la conexión real de la aplicación
(``api_finanzas``), donde RLS también filtra. ``sin_rls`` usa ``postgres``, dueño de
las tablas, al que RLS no aplica: ahí solo el ORM separa a A de B, así que una
falla del filtro se nota aunque RLS la tape en producción.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from uuid import UUID

import pytest
from sqlalchemy import delete, event, func, select, text, update
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session, lazyload

from app.base_datos import SesionLocal, sesion_de
from app.esquemas.catalogos import TarjetaCrear
from app.esquemas.movimientos import GastoCrear
from app.modelos import Etiqueta, Gasto, Tarjeta
from app.servicios import servicio_gastos, servicio_tarjetas
from pruebas.conftest import UUID_A, UUID_B

MONTOS = {UUID_A: (12_345, 50_000), UUID_B: (70_000, 9_900)}


def _sembrar(usuario: UUID) -> dict:
    """Una tarjeta y dos gastos a crédito, registrados por los servicios."""
    with sesion_de(usuario) as sesion:
        tarjeta = servicio_tarjetas.crear(
            sesion,
            TarjetaCrear(
                alias="Tarjeta Ejemplo",
                banco="Banco Ficticio",
                dia_corte=15,
                dia_limite_pago=5,
                limite_credito_centavos=5_000_000,
            ),
        )
        etiqueta = sesion.scalars(select(Etiqueta).where(Etiqueta.nombre == "Despensa")).one()
        gastos = [
            servicio_gastos.crear(
                sesion,
                GastoCrear(
                    fecha=date(2026, 8, 14),
                    descripcion="Supermercado Ejemplo",
                    monto_centavos=monto,
                    metodo_pago="credito",
                    tarjeta_id=tarjeta.id,
                    etiquetas=[etiqueta.id],
                ),
            )
            for monto in MONTOS[usuario]
        ]
    return {"tarjeta": tarjeta.id, "gastos": {g.id for g in gastos}}


@pytest.fixture
def sembrado(base_limpia) -> dict:  # noqa: ARG001
    return {UUID_A: _sembrar(UUID_A), UUID_B: _sembrar(UUID_B)}


@pytest.fixture(params=["con_rls", "sin_rls"])
def abrir(request, motor_postgres) -> Callable[[UUID], Session]:
    """Abre una sesión con dueño, con o sin RLS detrás."""
    if request.param == "con_rls":
        return sesion_de

    def _sin_rls(usuario: UUID) -> Session:
        sesion = SesionLocal(bind=motor_postgres)
        sesion.info["usuario_id"] = usuario
        return sesion

    return _sin_rls


@pytest.fixture
def sql_emitido(motor_postgres):
    """Registra las sentencias y parámetros que llegan a cualquiera de los dos motores."""
    from app.base_datos import motor

    registro: list[tuple[str, object]] = []

    def registrar(_conexion, _cursor, sentencia, parametros, _contexto, _varios):
        registro.append((sentencia, parametros))

    for destino in (motor, motor_postgres):
        event.listen(destino, "before_cursor_execute", registrar)
    yield registro
    for destino in (motor, motor_postgres):
        event.remove(destino, "before_cursor_execute", registrar)


def _parametros_incluyen(parametros, valor) -> bool:
    if isinstance(parametros, dict):
        return valor in parametros.values()
    return valor in tuple(parametros or ())


def test_sin_rls_de_verdad_se_salta_rls(sembrado, motor_postgres):
    """Valida el arnés: si ``postgres`` respetara RLS, ``sin_rls`` no probaría nada."""
    with SesionLocal(bind=motor_postgres) as sesion:
        sesion.info["usuario_id"] = UUID_A
        assert sesion.scalar(text("select count(*) from finanzas.gastos")) == 4


def test_cada_quien_lista_lo_suyo(sembrado, abrir):
    with abrir(UUID_A) as sesion:
        gastos = sesion.scalars(select(Gasto)).all()
    assert {g.id for g in gastos} == sembrado[UUID_A]["gastos"]
    assert {g.usuario_id for g in gastos} == {UUID_A}


def test_get_de_otro_usuario_es_none(sembrado, abrir):
    with abrir(UUID_A) as sesion:
        assert sesion.get(Tarjeta, sembrado[UUID_B]["tarjeta"]) is None
        assert sesion.get(Tarjeta, sembrado[UUID_A]["tarjeta"]) is not None


def test_la_suma_solo_cuenta_lo_propio(sembrado, abrir):  # noqa: ARG001
    with abrir(UUID_A) as sesion:
        assert sesion.scalar(select(func.sum(Gasto.monto_centavos))) == sum(MONTOS[UUID_A])
        assert sesion.scalar(select(func.count()).select_from(Gasto)) == 2
    # La misma sentencia con otro usuario: el valor no se queda en la caché de SQL.
    with abrir(UUID_B) as sesion:
        assert sesion.scalar(select(func.sum(Gasto.monto_centavos))) == sum(MONTOS[UUID_B])


def test_update_y_delete_no_alcanzan_lo_ajeno(sembrado, abrir):  # noqa: ARG001
    with abrir(UUID_A) as sesion:
        sesion.execute(update(Gasto).values(descripcion="Cambiado por A"))
        sesion.execute(delete(Gasto).where(Gasto.monto_centavos == 70_000))
        sesion.execute(delete(Gasto).where(Gasto.monto_centavos == 12_345))
        sesion.commit()

    with sesion_de(UUID_B) as sesion:
        gastos_b = sesion.scalars(select(Gasto)).all()
    assert sorted(g.monto_centavos for g in gastos_b) == sorted(MONTOS[UUID_B])
    assert {g.descripcion for g in gastos_b} == {"Supermercado Ejemplo"}

    with sesion_de(UUID_A) as sesion:
        gastos_a = sesion.scalars(select(Gasto)).all()
    assert [(g.monto_centavos, g.descripcion) for g in gastos_a] == [(50_000, "Cambiado por A")]


def test_las_cargas_de_relaciones_llevan_el_filtro(sembrado, abrir, sql_emitido):
    """``joined`` (tarjeta), ``selectin`` (etiquetas) y ``select`` perezosa."""
    id_gasto = min(sembrado[UUID_A]["gastos"])
    with abrir(UUID_A) as sesion:
        gasto = sesion.get(Gasto, id_gasto)
        assert gasto.tarjeta.id == sembrado[UUID_A]["tarjeta"]
        assert [e.nombre for e in gasto.etiquetas] == ["Despensa"]
        sesion.expunge_all()
        sql_emitido.clear()

        gasto = sesion.scalars(
            select(Gasto).where(Gasto.id == id_gasto).options(lazyload(Gasto.tarjeta))
        ).one()
        sql_emitido.clear()
        assert gasto.tarjeta.id == sembrado[UUID_A]["tarjeta"]

    perezosas = [(s, p) for s, p in sql_emitido if "FROM finanzas.tarjetas" in s]
    assert len(perezosas) == 1
    sentencia, parametros = perezosas[0]
    assert "tarjetas.usuario_id = " in sentencia
    assert _parametros_incluyen(parametros, UUID_A)


def test_joined_y_selectin_llevan_el_filtro(sembrado, abrir, sql_emitido):
    with abrir(UUID_A) as sesion:
        sql_emitido.clear()
        sesion.scalars(select(Gasto)).unique().all()

    principal = next(s for s, _ in sql_emitido if "FROM finanzas.gastos" in s)
    # La unión ansiosa a la tarjeta lleva el dueño en su ON.
    assert "tarjetas_1.usuario_id = " in principal
    selectin = [(s, p) for s, p in sql_emitido if "JOIN finanzas.etiquetas" in s]
    assert len(selectin) == 1
    assert "etiquetas.usuario_id = " in selectin[0][0]
    assert _parametros_incluyen(selectin[0][1], UUID_A)


def test_lo_nuevo_queda_a_nombre_de_la_sesion(base_limpia, abrir, sql_emitido):  # noqa: ARG001
    with abrir(UUID_A) as sesion:
        etiqueta = Etiqueta(nombre="Mascotas", color="#007aff")
        sesion.add(etiqueta)
        sesion.commit()
        # El valor viaja en el INSERT: no depende del `auth.uid()` del servidor.
        inserciones = [p for s, p in sql_emitido if s.startswith("INSERT INTO finanzas.etiquetas")]
        assert len(inserciones) == 1
        assert _parametros_incluyen(inserciones[0], UUID_A)
        identificador = etiqueta.id

    with sesion_de(UUID_A) as sesion:
        assert sesion.get(Etiqueta, identificador).usuario_id == UUID_A


def test_sesion_sin_usuario_no_consulta(base_limpia):  # noqa: ARG001
    with SesionLocal() as sesion:
        with pytest.raises(RuntimeError, match="Consulta sin usuario"):
            sesion.scalars(select(Gasto))
        with pytest.raises(RuntimeError, match="Consulta sin usuario"):
            sesion.scalar(select(func.sum(Gasto.monto_centavos)))
        with pytest.raises(RuntimeError, match="Consulta sin usuario"):
            sesion.get(Tarjeta, 1)
        with pytest.raises(RuntimeError, match="Consulta sin usuario"):
            sesion.execute(delete(Gasto))


def test_descripciones_recientes_sin_usuario_no_consulta(sembrado, motor_postgres):  # noqa: ARG001
    """La consulta sale de una subconsulta y de Core: el candado del ORM no la ve.

    Sin RLS detrás, omitir el dueño entregaría las descripciones de todos.
    """
    with SesionLocal(bind=motor_postgres) as sesion:
        with pytest.raises(RuntimeError, match="Consulta sin usuario"):
            servicio_gastos.descripciones_recientes(sesion)


def test_sin_dueno_explicito_si_consulta(sembrado, motor_postgres):  # noqa: ARG001
    """Los scripts de administración lo piden a propósito; RLS no aplica a ``postgres``."""
    with SesionLocal(bind=motor_postgres) as sesion:
        sesion.info["sin_dueno"] = True
        assert len(sesion.scalars(select(Gasto)).all()) == 4


def test_texto_crudo_sin_usuario_no_ve_nada(sembrado):  # noqa: ARG001
    """El candado es del ORM; el texto crudo queda a cargo de RLS, y RLS no deja ver nada."""
    with SesionLocal() as sesion:
        assert sesion.scalar(text("select count(*) from finanzas.gastos")) == 0
        assert sesion.scalar(text("select count(*) from finanzas.etiquetas")) == 0


def test_sesion_sin_usuario_no_escribe_filas_huerfanas(base_limpia, motor_postgres):  # noqa: ARG001
    """`auth.uid()` es nulo y el WITH CHECK de RLS rechaza la fila."""
    with SesionLocal() as sesion:
        sesion.add(Etiqueta(nombre="Huérfana", color="#007aff"))
        with pytest.raises(ProgrammingError, match="row-level security"):
            sesion.commit()
    with motor_postgres.connect() as conexion:
        assert (
            conexion.scalar(
                text("select count(*) from finanzas.etiquetas where nombre = 'Huérfana'")
            )
            == 0
        )


@pytest.mark.parametrize(
    ("variable", "url"),
    [
        ("FINANZAS_URL_MIGRACIONES", "postgresql+psycopg://postgres:x@db.ejemplo.invalid/postgres"),
        ("FINANZAS_URL_BASE_DATOS", "postgresql+psycopg://api_finanzas:x@10.0.0.5/postgres"),
        ("FINANZAS_URL_MIGRACIONES", ""),
    ],
)
def test_las_pruebas_se_niegan_a_una_base_que_no_es_local(variable, url):
    from pruebas.conftest import exigir_base_local

    with pytest.raises(RuntimeError, match=f"solo corren contra Supabase local: {variable}"):
        exigir_base_local(variable, url)


def test_las_pruebas_aceptan_la_base_local():
    from pruebas.conftest import exigir_base_local

    exigir_base_local("FINANZAS_URL_BASE_DATOS", "postgresql+psycopg://u:p@localhost/postgres")
    exigir_base_local("FINANZAS_URL_MIGRACIONES", "postgresql+psycopg://u:p@127.0.0.1/postgres")


def test_rls_respalda_al_orm(sembrado, sesion):  # noqa: ARG001
    assert sesion.scalar(text("select count(*) from finanzas.gastos")) == 2


def test_cada_cliente_ve_lo_suyo(cliente, cliente_b, tarjeta_ejemplo):
    assert [t["id"] for t in cliente.get("/api/tarjetas").json()] == [tarjeta_ejemplo["id"]]
    assert cliente_b.get("/api/tarjetas").json() == []
    resumen = f"/api/tarjetas/{tarjeta_ejemplo['id']}/resumen"
    assert cliente.get(resumen).status_code == 200
    assert cliente_b.get(resumen).status_code == 404


def test_sin_encabezado_no_hay_usuario(base_limpia):  # noqa: ARG001
    from fastapi.testclient import TestClient

    from app.main import aplicacion

    respuesta = TestClient(aplicacion).get("/api/tarjetas")
    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "Inicia sesión para continuar."

