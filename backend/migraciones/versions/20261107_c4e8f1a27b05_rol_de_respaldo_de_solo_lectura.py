"""Rol de respaldo de solo lectura.

Crea ``respaldo_finanzas``, el rol con el que el respaldo diario lee las tablas de
``finanzas``. Solo puede leer, y lo hace en todas las filas de todos los usuarios
mediante la política ``respaldo_lectura``; no salta RLS, la cumple. El dueño le pone
contraseña y ``login`` a mano en producción, igual que a ``api_finanzas``.

Identificador de revisión: c4e8f1a27b05
Revisión anterior: a813324534d3
Fecha de creación: 2026-11-07
"""

from typing import Sequence, Union

from alembic import op


revision: str = 'c4e8f1a27b05'
down_revision: Union[str, None] = 'a813324534d3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ESQUEMA = "finanzas"
ROL = "respaldo_finanzas"

# Copia de la lista de la revisión base: un módulo con fecha en el nombre no se puede
# importar. `pruebas/test_esquema.py` exige que toda tabla del esquema tenga la política.
TABLAS = (
    "etiquetas",
    "tarjetas",
    "configuracion",
    "gastos",
    "gasto_etiqueta",
    "ingresos",
    "ingresos_recurrentes",
    "gastos_recurrentes",
    "compras_msi",
    "compra_msi_etiqueta",
    "mensualidades_msi",
    "pagos_tarjeta",
    "creditos",
    "pagos_credito",
    "presupuestos",
    "metas_ahorro",
    "aportaciones_meta",
    "cajas_ahorro",
    "movimientos_ahorro",
)


def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    # El rol es de todo el clúster: solo se crea si falta.
    op.execute(
        f"""
        do $$
        begin
            if not exists (select 1 from pg_roles where rolname = '{ROL}') then
                create role {ROL} nologin nobypassrls nosuperuser;
            end if;
        end
        $$
        """
    )
    op.execute(f"grant usage on schema {ESQUEMA} to {ROL}")
    # `pg_dump --schema=finanzas` bloquea y copia TODAS las tablas del esquema, también
    # `alembic_version`: sin ese permiso el respaldo falla cada vez. No lleva RLS ni
    # política (no tiene `usuario_id`) y así el volcado deja anotada la revisión.
    tablas = ", ".join(f"{ESQUEMA}.{tabla}" for tabla in (*TABLAS, "alembic_version"))
    op.execute(f"grant select on {tablas} to {ROL}")
    # `pg_dump` lee `last_value` de cada secuencia. Solo `select`: sin `usage` no hay
    # `nextval`, y el respaldo no puede mover los ids.
    op.execute(f"grant select on all sequences in schema {ESQUEMA} to {ROL}")
    for tabla in TABLAS:
        op.execute(
            f"""
            create policy respaldo_lectura on {ESQUEMA}.{tabla}
                for select to {ROL}
                using (true)
            """
        )


def downgrade() -> None:
    """Revierte los cambios de esta revisión."""
    for tabla in TABLAS:
        op.execute(f"drop policy if exists respaldo_lectura on {ESQUEMA}.{tabla}")
    op.execute(
        f"""
        do $$
        begin
            if exists (select 1 from pg_roles where rolname = '{ROL}') then
                revoke all on all tables in schema {ESQUEMA} from {ROL};
                revoke all on all sequences in schema {ESQUEMA} from {ROL};
                revoke all on schema {ESQUEMA} from {ROL};
                drop role {ROL};
            end if;
        end
        $$
        """
    )
