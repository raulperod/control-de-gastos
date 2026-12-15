"""Abonos a capital de créditos.

Crea ``abonos_credito``: cada pago extraordinario que va directo al capital de un
crédito, con el estado del calendario de antes para poder deshacerlo exacto. Como
toda tabla de ``finanzas``, lleva RLS con la política ``dueno`` para
``api_finanzas`` y la de solo lectura ``respaldo_lectura`` para el respaldo.

Identificador de revisión: b22ae4d63853
Revisión anterior: c4e8f1a27b05
Fecha de creación: 2026-11-10
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'b22ae4d63853'
down_revision: Union[str, None] = 'c4e8f1a27b05'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ESQUEMA = "finanzas"
TABLA = "abonos_credito"
ROL_API = "api_finanzas"
ROL_RESPALDO = "respaldo_finanzas"


def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    op.create_table('abonos_credito',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('credito_id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('modo', sa.String(length=20), nullable=False),
    sa.Column('num_pagos_antes', sa.Integer(), nullable=False),
    sa.Column('pago_centavos_antes', sa.BigInteger(), nullable=False),
    sa.Column('capital_antes_centavos', sa.BigInteger(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("modo IN ('reducir_plazo', 'reducir_mensualidad')", name=op.f('ck_abonos_credito_modo_valido')),
    sa.CheckConstraint('capital_antes_centavos > 0', name=op.f('ck_abonos_credito_capital_antes_positivo')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_abonos_credito_monto_positivo')),
    sa.CheckConstraint('num_pagos_antes BETWEEN 2 AND 360', name=op.f('ck_abonos_credito_plazo_antes_valido')),
    sa.CheckConstraint('pago_centavos_antes > 0', name=op.f('ck_abonos_credito_pago_antes_positivo')),
    sa.ForeignKeyConstraint(['credito_id', 'usuario_id'], ['finanzas.creditos.id', 'finanzas.creditos.usuario_id'], name=op.f('fk_abonos_credito_credito_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_abonos_credito_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_abonos_credito')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_abonos_credito_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_abonos_credito_credito_id', 'abonos_credito', ['credito_id'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_abonos_credito_usuario_id'), 'abonos_credito', ['usuario_id'], unique=False, schema='finanzas')

    tabla = f"{ESQUEMA}.{TABLA}"
    secuencia = f"{ESQUEMA}.{TABLA}_id_seq"
    op.execute(f"grant select, insert, update, delete on {tabla} to {ROL_API}")
    # Los permisos sobre secuencias de las revisiones anteriores solo alcanzaron a las
    # que ya existían: sin este, el alta de un abono falla al pedir su id.
    op.execute(f"grant usage on sequence {secuencia} to {ROL_API}")
    op.execute(f"alter table {tabla} enable row level security")
    op.execute(
        f"""
        create policy dueno on {tabla}
            for all to {ROL_API}
            using (usuario_id = (select auth.uid()))
            with check (usuario_id = (select auth.uid()))
        """
    )
    # El rol de respaldo lo crea la revisión anterior, así que aquí ya existe.
    op.execute(f"grant select on {tabla} to {ROL_RESPALDO}")
    op.execute(f"grant select on sequence {secuencia} to {ROL_RESPALDO}")
    op.execute(
        f"""
        create policy respaldo_lectura on {tabla}
            for select to {ROL_RESPALDO}
            using (true)
        """
    )


def downgrade() -> None:
    """Revierte los cambios de esta revisión."""
    # Las políticas y los permisos se van con la tabla.
    op.drop_index(op.f('ix_abonos_credito_usuario_id'), table_name='abonos_credito', schema='finanzas')
    op.drop_index('ix_abonos_credito_credito_id', table_name='abonos_credito', schema='finanzas')
    op.drop_table('abonos_credito', schema='finanzas')
