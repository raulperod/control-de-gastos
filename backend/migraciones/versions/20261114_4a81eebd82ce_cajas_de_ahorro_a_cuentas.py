"""Las cajas de ahorro pasan a ser cuentas.

Renombra ``cajas_ahorro`` a ``cuentas`` y ``movimientos_ahorro`` a
``movimientos_cuenta`` con ``ALTER ... RENAME``: los datos, los ids, RLS, las
políticas ``dueno`` y ``respaldo_lectura`` y los permisos de ``api_finanzas`` y
``respaldo_finanzas`` cuelgan del objeto y no de su nombre, así que se conservan
tal cual. Se renombran también la columna ``caja_ahorro_id`` y las secuencias,
índices y restricciones que llevaban el nombre viejo.

Las cuentas ganan ``tipo``, ``saldo_inicial_centavos``, ``fecha_saldo_inicial`` y
``principal``; las cajas existentes quedan de ahorro, con saldo inicial 0 y sin
fecha, así su saldo sigue saliendo de todo su historial. Los movimientos pasan de
``aportacion``/``retiro`` a ``entrada``/``salida`` y ganan ``transferencia``.

Identificador de revisión: 4a81eebd82ce
Revisión anterior: b22ae4d63853
Fecha de creación: 2026-11-14
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '4a81eebd82ce'
down_revision: Union[str, None] = 'b22ae4d63853'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ESQUEMA = "finanzas"

# Copia literal de TIPOS_CUENTA y TIPOS_MOVIMIENTO_CUENTA al escribir esta revisión:
# una migración no debe cambiar cuando cambien las constantes de la aplicación.
TIPOS_CUENTA = "'debito', 'ahorro', 'efectivo'"
TIPOS_MOVIMIENTO = "'entrada', 'salida', 'rendimiento', 'ajuste_a_favor', 'ajuste_en_contra'"
TIPOS_MOVIMIENTO_ANTERIORES = "'aportacion', 'retiro', 'rendimiento'"

# (nombre viejo, nombre nuevo) de cada tabla, con sus restricciones, índices y
# secuencia. Las restricciones únicas y la llave primaria renombran su índice solas.
TABLAS = (("cajas_ahorro", "cuentas"), ("movimientos_ahorro", "movimientos_cuenta"))
RESTRICCIONES = {
    "cuentas": (
        ("pk_cajas_ahorro", "pk_cuentas"),
        ("uq_cajas_ahorro_id_usuario_id", "uq_cuentas_id_usuario_id"),
        ("uq_cajas_ahorro_usuario_id_nombre", "uq_cuentas_usuario_id_nombre"),
        ("ck_cajas_ahorro_periodicidad_valida", "ck_cuentas_periodicidad_valida"),
        ("ck_cajas_ahorro_dia_valido", "ck_cuentas_dia_valido"),
        ("ck_cajas_ahorro_tasa_no_negativa", "ck_cuentas_tasa_no_negativa"),
        ("fk_cajas_ahorro_usuario_id", "fk_cuentas_usuario_id"),
    ),
    "movimientos_cuenta": (
        ("pk_movimientos_ahorro", "pk_movimientos_cuenta"),
        ("uq_movimientos_ahorro_id_usuario_id", "uq_movimientos_cuenta_id_usuario_id"),
        ("ck_movimientos_ahorro_monto_positivo", "ck_movimientos_cuenta_monto_positivo"),
        ("fk_movimientos_ahorro_caja_ahorro_id", "fk_movimientos_cuenta_cuenta_id"),
        ("fk_movimientos_ahorro_ingreso_id", "fk_movimientos_cuenta_ingreso_id"),
        ("fk_movimientos_ahorro_usuario_id", "fk_movimientos_cuenta_usuario_id"),
    ),
}
INDICES = (
    ("ix_cajas_ahorro_usuario_id", "ix_cuentas_usuario_id"),
    ("ix_movimientos_ahorro_usuario_id", "ix_movimientos_cuenta_usuario_id"),
    ("ix_movimientos_ahorro_caja_fecha", "ix_movimientos_cuenta_cuenta_fecha"),
)
SECUENCIAS = (
    ("cajas_ahorro_id_seq", "cuentas_id_seq"),
    ("movimientos_ahorro_id_seq", "movimientos_cuenta_id_seq"),
)


def _renombrar(hacia_adelante: bool) -> None:
    def par(viejo: str, nuevo: str) -> tuple[str, str]:
        return (viejo, nuevo) if hacia_adelante else (nuevo, viejo)

    for viejo, nuevo in TABLAS:
        desde, hacia = par(viejo, nuevo)
        op.execute(f"alter table {ESQUEMA}.{desde} rename to {hacia}")
    desde, hacia = par("caja_ahorro_id", "cuenta_id")
    tabla = "movimientos_cuenta" if hacia_adelante else "movimientos_ahorro"
    op.execute(f"alter table {ESQUEMA}.{tabla} rename column {desde} to {hacia}")
    for nueva, restricciones in RESTRICCIONES.items():
        tabla = nueva if hacia_adelante else dict((n, v) for v, n in TABLAS)[nueva]
        for viejo, nuevo in restricciones:
            desde, hacia = par(viejo, nuevo)
            op.execute(f"alter table {ESQUEMA}.{tabla} rename constraint {desde} to {hacia}")
    for viejo, nuevo in INDICES:
        desde, hacia = par(viejo, nuevo)
        op.execute(f"alter index {ESQUEMA}.{desde} rename to {hacia}")
    for viejo, nuevo in SECUENCIAS:
        desde, hacia = par(viejo, nuevo)
        op.execute(f"alter sequence {ESQUEMA}.{desde} rename to {hacia}")


def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    _renombrar(hacia_adelante=True)

    # Los valores por omisión se quedan en la base: llenan las cajas existentes y
    # dejan restaurar un respaldo anterior, que no trae estas columnas.
    op.add_column('cuentas', sa.Column('tipo', sa.String(length=20), server_default='ahorro', nullable=False), schema='finanzas')
    op.add_column('cuentas', sa.Column('saldo_inicial_centavos', sa.BigInteger(), server_default='0', nullable=False), schema='finanzas')
    op.add_column('cuentas', sa.Column('fecha_saldo_inicial', sa.Date(), nullable=True), schema='finanzas')
    op.add_column('cuentas', sa.Column('principal', sa.Boolean(), server_default=sa.false(), nullable=False), schema='finanzas')
    op.create_check_constraint(op.f('ck_cuentas_tipo_valido'), 'cuentas', f"tipo IN ({TIPOS_CUENTA})", schema='finanzas')
    op.create_check_constraint(op.f('ck_cuentas_saldo_inicial_valido'), 'cuentas', "tipo = 'debito' OR saldo_inicial_centavos >= 0", schema='finanzas')
    op.create_check_constraint(op.f('ck_cuentas_principal_es_debito'), 'cuentas', "(NOT principal) OR tipo = 'debito'", schema='finanzas')
    op.create_index('ix_cuentas_una_principal', 'cuentas', ['usuario_id'], unique=True, schema='finanzas', postgresql_where=sa.text('principal'))

    # El tipo cambia antes que la restricción: la vieja no admite `entrada` ni la
    # nueva `aportacion`.
    op.drop_constraint(op.f('ck_movimientos_ahorro_tipo_valido'), 'movimientos_cuenta', schema='finanzas', type_='check')
    op.execute(f"update {ESQUEMA}.movimientos_cuenta set tipo = 'entrada' where tipo = 'aportacion'")
    op.execute(f"update {ESQUEMA}.movimientos_cuenta set tipo = 'salida' where tipo = 'retiro'")
    op.create_check_constraint(op.f('ck_movimientos_cuenta_tipo_valido'), 'movimientos_cuenta', f"tipo IN ({TIPOS_MOVIMIENTO})", schema='finanzas')
    op.add_column('movimientos_cuenta', sa.Column('transferencia', sa.String(length=36), nullable=True), schema='finanzas')
    op.create_index('ix_movimientos_cuenta_transferencia', 'movimientos_cuenta', ['transferencia'], unique=False, schema='finanzas')


def downgrade() -> None:
    """Revierte los cambios de esta revisión.

    Se niega si ya hay algo que la revisión anterior no sabe guardar (una cuenta que
    no es de ahorro o con saldo inicial, un ajuste, una transferencia): borrar esas
    columnas cambiaría saldos sin avisar.
    """
    op.execute(
        f"""
        do $$
        begin
            if exists (
                select 1 from {ESQUEMA}.cuentas
                where tipo <> 'ahorro' or saldo_inicial_centavos <> 0
                   or fecha_saldo_inicial is not null or principal
            ) or exists (
                select 1 from {ESQUEMA}.movimientos_cuenta
                where tipo not in ('entrada', 'salida', 'rendimiento') or transferencia is not null
            ) then
                raise exception 'No se puede revertir: hay cuentas o movimientos que la revisión anterior no admite.';
            end if;
        end
        $$
        """
    )
    op.drop_index('ix_movimientos_cuenta_transferencia', table_name='movimientos_cuenta', schema='finanzas')
    op.drop_column('movimientos_cuenta', 'transferencia', schema='finanzas')
    op.drop_constraint(op.f('ck_movimientos_cuenta_tipo_valido'), 'movimientos_cuenta', schema='finanzas', type_='check')
    op.execute(f"update {ESQUEMA}.movimientos_cuenta set tipo = 'aportacion' where tipo = 'entrada'")
    op.execute(f"update {ESQUEMA}.movimientos_cuenta set tipo = 'retiro' where tipo = 'salida'")
    op.create_check_constraint(op.f('ck_movimientos_ahorro_tipo_valido'), 'movimientos_cuenta', f"tipo IN ({TIPOS_MOVIMIENTO_ANTERIORES})", schema='finanzas')

    op.drop_index('ix_cuentas_una_principal', table_name='cuentas', schema='finanzas')
    op.drop_constraint(op.f('ck_cuentas_principal_es_debito'), 'cuentas', schema='finanzas', type_='check')
    op.drop_constraint(op.f('ck_cuentas_saldo_inicial_valido'), 'cuentas', schema='finanzas', type_='check')
    op.drop_constraint(op.f('ck_cuentas_tipo_valido'), 'cuentas', schema='finanzas', type_='check')
    op.drop_column('cuentas', 'principal', schema='finanzas')
    op.drop_column('cuentas', 'fecha_saldo_inicial', schema='finanzas')
    op.drop_column('cuentas', 'saldo_inicial_centavos', schema='finanzas')
    op.drop_column('cuentas', 'tipo', schema='finanzas')

    _renombrar(hacia_adelante=False)
