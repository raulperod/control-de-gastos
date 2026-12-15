"""Cuenta en los gastos, ingresos, pagos y plantillas.

Agrega ``cuenta_id`` (nula) a los gastos, ingresos, plantillas recurrentes, pagos de
tarjeta, pagos y abonos de crédito, y ``cuenta_pago_id`` a las tarjetas y los
créditos. Cada una es una llave compuesta con el dueño y borra con ``RESTRICT``: una
cuenta con movimientos no se elimina. Un gasto a crédito no lleva cuenta, porque el
dinero sale hasta que se paga la tarjeta. Al ser nulas, lo ya capturado no cambia.

Identificador de revisión: 0956627c4560
Revisión anterior: 4a81eebd82ce
Fecha de creación: 2026-11-14
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0956627c4560'
down_revision: Union[str, None] = '4a81eebd82ce'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    op.add_column('abonos_credito', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_index('ix_abonos_credito_cuenta_fecha', 'abonos_credito', ['cuenta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_foreign_key(op.f('fk_abonos_credito_cuenta_id'), 'abonos_credito', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('creditos', sa.Column('cuenta_pago_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_foreign_key(op.f('fk_creditos_cuenta_pago_id'), 'creditos', 'cuentas', ['cuenta_pago_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('gastos', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_index('ix_gastos_cuenta_fecha', 'gastos', ['cuenta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_foreign_key(op.f('fk_gastos_cuenta_id'), 'gastos', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('gastos_recurrentes', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_foreign_key(op.f('fk_gastos_recurrentes_cuenta_id'), 'gastos_recurrentes', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('ingresos', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_index('ix_ingresos_cuenta_fecha', 'ingresos', ['cuenta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_foreign_key(op.f('fk_ingresos_cuenta_id'), 'ingresos', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('ingresos_recurrentes', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_foreign_key(op.f('fk_ingresos_recurrentes_cuenta_id'), 'ingresos_recurrentes', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('pagos_credito', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_index('ix_pagos_credito_cuenta_fecha_pago', 'pagos_credito', ['cuenta_id', 'fecha_pago'], unique=False, schema='finanzas')
    op.create_foreign_key(op.f('fk_pagos_credito_cuenta_id'), 'pagos_credito', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('pagos_tarjeta', sa.Column('cuenta_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_index('ix_pagos_tarjeta_cuenta_fecha', 'pagos_tarjeta', ['cuenta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_foreign_key(op.f('fk_pagos_tarjeta_cuenta_id'), 'pagos_tarjeta', 'cuentas', ['cuenta_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    op.add_column('tarjetas', sa.Column('cuenta_pago_id', sa.Integer(), nullable=True), schema='finanzas')
    op.create_foreign_key(op.f('fk_tarjetas_cuenta_pago_id'), 'tarjetas', 'cuentas', ['cuenta_pago_id', 'usuario_id'], ['id', 'usuario_id'], source_schema='finanzas', referent_schema='finanzas', ondelete='RESTRICT')
    for tabla in ('gastos', 'gastos_recurrentes'):
        op.create_check_constraint(op.f(f'ck_{tabla}_credito_no_lleva_cuenta'), tabla, "(metodo_pago <> 'credito') OR (cuenta_id IS NULL)", schema='finanzas')


# Cada columna que liga un registro con una cuenta, con su tabla.
COLUMNAS_DE_CUENTA = (
    ('abonos_credito', 'cuenta_id'),
    ('creditos', 'cuenta_pago_id'),
    ('gastos', 'cuenta_id'),
    ('gastos_recurrentes', 'cuenta_id'),
    ('ingresos', 'cuenta_id'),
    ('ingresos_recurrentes', 'cuenta_id'),
    ('pagos_credito', 'cuenta_id'),
    ('pagos_tarjeta', 'cuenta_id'),
    ('tarjetas', 'cuenta_pago_id'),
)


def downgrade() -> None:
    """Revierte los cambios de esta revisión.

    Se niega si algún registro está ligado a una cuenta: tirar esas columnas perdería
    el vínculo sin avisar y, al volver a subir, los saldos quedarían mal.
    """
    ligados = ' or '.join(
        f'exists (select 1 from finanzas.{tabla} where {columna} is not null)'
        for tabla, columna in COLUMNAS_DE_CUENTA
    )
    op.execute(
        f"""
        do $$
        begin
            if {ligados} then
                raise exception 'No se puede revertir: hay movimientos ligados a una cuenta.';
            end if;
        end
        $$
        """
    )
    for tabla in ('gastos_recurrentes', 'gastos'):
        op.drop_constraint(op.f(f'ck_{tabla}_credito_no_lleva_cuenta'), tabla, schema='finanzas', type_='check')
    op.drop_constraint(op.f('fk_tarjetas_cuenta_pago_id'), 'tarjetas', schema='finanzas', type_='foreignkey')
    op.drop_column('tarjetas', 'cuenta_pago_id', schema='finanzas')
    op.drop_constraint(op.f('fk_pagos_tarjeta_cuenta_id'), 'pagos_tarjeta', schema='finanzas', type_='foreignkey')
    op.drop_index('ix_pagos_tarjeta_cuenta_fecha', table_name='pagos_tarjeta', schema='finanzas')
    op.drop_column('pagos_tarjeta', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_pagos_credito_cuenta_id'), 'pagos_credito', schema='finanzas', type_='foreignkey')
    op.drop_index('ix_pagos_credito_cuenta_fecha_pago', table_name='pagos_credito', schema='finanzas')
    op.drop_column('pagos_credito', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_ingresos_recurrentes_cuenta_id'), 'ingresos_recurrentes', schema='finanzas', type_='foreignkey')
    op.drop_column('ingresos_recurrentes', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_ingresos_cuenta_id'), 'ingresos', schema='finanzas', type_='foreignkey')
    op.drop_index('ix_ingresos_cuenta_fecha', table_name='ingresos', schema='finanzas')
    op.drop_column('ingresos', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_gastos_recurrentes_cuenta_id'), 'gastos_recurrentes', schema='finanzas', type_='foreignkey')
    op.drop_column('gastos_recurrentes', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_gastos_cuenta_id'), 'gastos', schema='finanzas', type_='foreignkey')
    op.drop_index('ix_gastos_cuenta_fecha', table_name='gastos', schema='finanzas')
    op.drop_column('gastos', 'cuenta_id', schema='finanzas')
    op.drop_constraint(op.f('fk_creditos_cuenta_pago_id'), 'creditos', schema='finanzas', type_='foreignkey')
    op.drop_column('creditos', 'cuenta_pago_id', schema='finanzas')
    op.drop_constraint(op.f('fk_abonos_credito_cuenta_id'), 'abonos_credito', schema='finanzas', type_='foreignkey')
    op.drop_index('ix_abonos_credito_cuenta_fecha', table_name='abonos_credito', schema='finanzas')
    op.drop_column('abonos_credito', 'cuenta_id', schema='finanzas')
