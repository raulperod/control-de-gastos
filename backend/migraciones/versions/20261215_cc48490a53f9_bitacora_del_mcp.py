"""Bitácora del MCP.

Crea ``bitacora_mcp``: qué escribió cada app conectada (tipo y número del registro,
nunca su contenido). Como toda tabla de ``finanzas``, lleva RLS con la política
``dueno`` para ``api_finanzas`` y la de solo lectura ``respaldo_lectura`` para el
respaldo. La aplicación solo consulta, agrega y recorta filas: no se le da ``update``.

Identificador de revisión: cc48490a53f9
Revisión anterior: 0956627c4560
Fecha de creación: 2026-12-15
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'cc48490a53f9'
down_revision: Union[str, None] = '0956627c4560'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ESQUEMA = "finanzas"
TABLA = "bitacora_mcp"
ROL_API = "api_finanzas"
ROL_RESPALDO = "respaldo_finanzas"


def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    op.create_table('bitacora_mcp',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('cliente', sa.String(length=200), nullable=False),
    sa.Column('grant_id', sa.String(length=128), nullable=False),
    sa.Column('herramienta', sa.String(length=60), nullable=False),
    sa.Column('metodo', sa.String(length=6), nullable=False),
    sa.Column('tipo', sa.String(length=40), nullable=False),
    sa.Column('registro_id', sa.Integer(), nullable=True),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("metodo IN ('POST', 'PUT', 'DELETE')", name=op.f('ck_bitacora_mcp_metodo_valido')),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_bitacora_mcp_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_bitacora_mcp')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_bitacora_mcp_usuario_id'), 'bitacora_mcp', ['usuario_id'], unique=False, schema='finanzas')

    tabla = f"{ESQUEMA}.{TABLA}"
    secuencia = f"{ESQUEMA}.{TABLA}_id_seq"
    op.execute(f"grant select, insert, delete on {tabla} to {ROL_API}")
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
    op.drop_index(op.f('ix_bitacora_mcp_usuario_id'), table_name='bitacora_mcp', schema='finanzas')
    op.drop_table('bitacora_mcp', schema='finanzas')
