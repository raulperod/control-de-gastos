"""Esquema multiusuario en Postgres.

Crea las tablas en el esquema ``finanzas``, cada una con su dueño, y las tres capas
de aislamiento: claves foráneas compuestas con el dueño, RLS con la política
``dueno`` y un esquema al que ni ``anon`` ni ``authenticated`` llegan. También deja
lista cada cuenta nueva con sus etiquetas y su configuración por omisión.

Identificador de revisión: a813324534d3
Revisión anterior:
Fecha de creación: 2026-11-05
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a813324534d3'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ESQUEMA = "finanzas"
ROL = "api_finanzas"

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

# Copia literal de ETIQUETAS_INICIALES y CONFIGURACION_POR_OMISION al escribir esta
# revisión. Una migración no debe cambiar cuando cambien las constantes de la
# aplicación; `pruebas/test_esquema.py` es lo que comprueba que hoy coinciden.
ETIQUETAS_INICIALES = (
    ("Despensa", "#00c7be"),
    ("Gasolina", "#ffcc00"),
    ("Salud", "#ff2d55"),
    ("Entretenimiento", "#af52de"),
    ("Hogar", "#a2845e"),
    ("Educación", "#007aff"),
    ("Transporte", "#32ade6"),
    ("Restaurantes", "#30b0c7"),
    ("Ropa", "#5856d6"),
    ("Servicios", "#8e8e93"),
)
CONFIGURACION_POR_OMISION = (
    ("umbral_utilizacion_medio", "30"),
    ("umbral_utilizacion_alto", "70"),
    ("umbral_presupuesto_alerta", "80"),
    ("umbral_presupuesto_excedido", "100"),
    ("tasa_isr_ahorro_bps", "50"),
)


def _valores(filas: tuple[tuple[str, ...], ...]) -> str:
    return ",\n        ".join(
        "(p_usuario, " + ", ".join(f"'{valor}'" for valor in fila) + ")" for fila in filas
    )


def _crear_rol_y_permisos() -> None:
    # El rol es de todo el clúster: puede sobrevivir a un `downgrade` en otra base o
    # existir de antes, así que solo se crea si falta.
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
    op.execute(f"revoke all on schema {ESQUEMA} from anon, authenticated, public")
    op.execute(f"grant usage on schema {ESQUEMA} to {ROL}")
    tablas = ", ".join(f"{ESQUEMA}.{tabla}" for tabla in TABLAS)
    op.execute(f"grant select, insert, update, delete on {tablas} to {ROL}")
    op.execute(f"grant usage on all sequences in schema {ESQUEMA} to {ROL}")
    op.execute(f"grant usage on schema auth to {ROL}")
    op.execute(f"grant execute on function auth.uid() to {ROL}")


def _activar_rls() -> None:
    for tabla in TABLAS:
        op.execute(f"alter table {ESQUEMA}.{tabla} enable row level security")
        op.execute(
            f"""
            create policy dueno on {ESQUEMA}.{tabla}
                for all to {ROL}
                using (usuario_id = (select auth.uid()))
                with check (usuario_id = (select auth.uid()))
            """
        )


def _crear_preparacion_de_cuentas() -> None:
    op.execute(
        f"""
        create function {ESQUEMA}.preparar_cuenta(p_usuario uuid)
        returns void
        language plpgsql
        security definer
        set search_path = ''
        as $$
        begin
            insert into {ESQUEMA}.etiquetas (usuario_id, nombre, color, activa, creada_en)
            select v.usuario_id, v.nombre, v.color, true, now()
            from (values
                {_valores(ETIQUETAS_INICIALES)}
            ) as v (usuario_id, nombre, color)
            on conflict do nothing;

            insert into {ESQUEMA}.configuracion (usuario_id, clave, valor)
            values
                {_valores(CONFIGURACION_POR_OMISION)}
            on conflict do nothing;
        end
        $$
        """
    )
    op.execute(
        f"""
        create function {ESQUEMA}.al_crear_usuario()
        returns trigger
        language plpgsql
        security definer
        set search_path = ''
        as $$
        begin
            perform {ESQUEMA}.preparar_cuenta(new.id);
            return new;
        end
        $$
        """
    )
    # Las funciones nacen ejecutables por `public`; nadie fuera del disparador
    # necesita llamarlas.
    for funcion in ("preparar_cuenta(uuid)", "al_crear_usuario()"):
        op.execute(
            f"revoke all on function {ESQUEMA}.{funcion} from public, anon, authenticated"
        )
    op.execute(
        f"""
        create trigger al_crear_usuario
            after insert on auth.users
            for each row execute function {ESQUEMA}.al_crear_usuario()
        """
    )


def _borrar_preparacion_de_cuentas() -> None:
    op.execute("drop trigger if exists al_crear_usuario on auth.users")
    op.execute(f"drop function if exists {ESQUEMA}.al_crear_usuario()")
    op.execute(f"drop function if exists {ESQUEMA}.preparar_cuenta(uuid)")


def _borrar_rol() -> None:
    # Un rol con privilegios no puede borrarse: primero se retira lo que esta
    # revisión le concedió fuera de las tablas, que ya se borraron con sus permisos.
    op.execute(
        f"""
        do $$
        begin
            if exists (select 1 from pg_roles where rolname = '{ROL}') then
                revoke all on schema {ESQUEMA} from {ROL};
                revoke execute on function auth.uid() from {ROL};
                revoke usage on schema auth from {ROL};
                drop role {ROL};
            end if;
        end
        $$
        """
    )



def upgrade() -> None:
    """Aplica los cambios de esta revisión."""
    # Tablas generadas con `alembic revision --autogenerate`.
    op.create_table('cajas_ahorro',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('nombre', sa.String(length=60), nullable=False),
    sa.Column('banco', sa.String(length=60), nullable=False),
    sa.Column('tasa_anual_bps', sa.Integer(), nullable=False),
    sa.Column('periodicidad_abono', sa.String(length=20), nullable=False),
    sa.Column('dia_rendimiento', sa.Integer(), nullable=False),
    sa.Column('ultimo_rendimiento', sa.Date(), nullable=True),
    sa.Column('color', sa.String(length=7), nullable=False),
    sa.Column('activa', sa.Boolean(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("periodicidad_abono IN ('mensual', 'diario')", name=op.f('ck_cajas_ahorro_periodicidad_valida')),
    sa.CheckConstraint('dia_rendimiento BETWEEN 1 AND 31', name=op.f('ck_cajas_ahorro_dia_valido')),
    sa.CheckConstraint('tasa_anual_bps >= 0', name=op.f('ck_cajas_ahorro_tasa_no_negativa')),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_cajas_ahorro_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_cajas_ahorro')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_cajas_ahorro_id_usuario_id')),
    sa.UniqueConstraint('usuario_id', 'nombre', name=op.f('uq_cajas_ahorro_usuario_id_nombre')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_cajas_ahorro_usuario_id'), 'cajas_ahorro', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('configuracion',
    sa.Column('clave', sa.String(length=60), nullable=False),
    sa.Column('valor', sa.String(length=200), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_configuracion_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('usuario_id', 'clave', name=op.f('pk_configuracion')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_configuracion_usuario_id'), 'configuracion', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('etiquetas',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('nombre', sa.String(length=60), nullable=False),
    sa.Column('color', sa.String(length=7), nullable=False),
    sa.Column('activa', sa.Boolean(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_etiquetas_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_etiquetas')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_etiquetas_id_usuario_id')),
    sa.UniqueConstraint('usuario_id', 'nombre', name=op.f('uq_etiquetas_usuario_id_nombre')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_etiquetas_usuario_id'), 'etiquetas', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('ingresos_recurrentes',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('tipo', sa.String(length=20), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('monto_centavos_2', sa.BigInteger(), nullable=True),
    sa.Column('periodicidad', sa.String(length=20), nullable=False),
    sa.Column('dia_pago_1', sa.Integer(), nullable=False),
    sa.Column('dia_pago_2', sa.Integer(), nullable=True),
    sa.Column('fecha_inicio', sa.Date(), nullable=False),
    sa.Column('ultima_confirmacion', sa.Date(), nullable=True),
    sa.Column('activa', sa.Boolean(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("periodicidad IN ('quincenal', 'mensual')", name=op.f('ck_ingresos_recurrentes_periodicidad_valida')),
    sa.CheckConstraint('dia_pago_1 BETWEEN 1 AND 31', name=op.f('ck_ingresos_recurrentes_dia_pago_1_valido')),
    sa.CheckConstraint('dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31', name=op.f('ck_ingresos_recurrentes_dia_pago_2_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_ingresos_recurrentes_monto_positivo')),
    sa.CheckConstraint('monto_centavos_2 IS NULL OR dia_pago_2 IS NOT NULL', name=op.f('ck_ingresos_recurrentes_monto_2_requiere_segundo_dia')),
    sa.CheckConstraint('monto_centavos_2 IS NULL OR monto_centavos_2 > 0', name=op.f('ck_ingresos_recurrentes_monto_2_positivo')),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_ingresos_recurrentes_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ingresos_recurrentes')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_ingresos_recurrentes_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_ingresos_recurrentes_usuario_id'), 'ingresos_recurrentes', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('metas_ahorro',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('nombre', sa.String(length=120), nullable=False),
    sa.Column('monto_objetivo_centavos', sa.BigInteger(), nullable=False),
    sa.Column('fecha_objetivo', sa.Date(), nullable=True),
    sa.Column('estado', sa.String(length=20), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("estado IN ('activa', 'completada', 'archivada')", name=op.f('ck_metas_ahorro_estado_valido')),
    sa.CheckConstraint('monto_objetivo_centavos > 0', name=op.f('ck_metas_ahorro_objetivo_positivo')),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_metas_ahorro_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_metas_ahorro')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_metas_ahorro_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_metas_ahorro_usuario_id'), 'metas_ahorro', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('tarjetas',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('alias', sa.String(length=60), nullable=False),
    sa.Column('banco', sa.String(length=60), nullable=False),
    sa.Column('dia_corte', sa.Integer(), nullable=False),
    sa.Column('dia_limite_pago', sa.Integer(), nullable=False),
    sa.Column('limite_credito_centavos', sa.BigInteger(), nullable=False),
    sa.Column('color', sa.String(length=7), nullable=False),
    sa.Column('activa', sa.Boolean(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('dia_corte BETWEEN 1 AND 31', name=op.f('ck_tarjetas_dia_corte_valido')),
    sa.CheckConstraint('dia_limite_pago BETWEEN 1 AND 31', name=op.f('ck_tarjetas_dia_limite_valido')),
    sa.CheckConstraint('limite_credito_centavos > 0', name=op.f('ck_tarjetas_limite_positivo')),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_tarjetas_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_tarjetas')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_tarjetas_id_usuario_id')),
    sa.UniqueConstraint('usuario_id', 'alias', name=op.f('uq_tarjetas_usuario_id_alias')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_tarjetas_usuario_id'), 'tarjetas', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('aportaciones_meta',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('meta_id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('nota', sa.String(length=200), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_aportaciones_meta_monto_positivo')),
    sa.ForeignKeyConstraint(['meta_id', 'usuario_id'], ['finanzas.metas_ahorro.id', 'finanzas.metas_ahorro.usuario_id'], name=op.f('fk_aportaciones_meta_meta_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_aportaciones_meta_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_aportaciones_meta')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_aportaciones_meta_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_aportaciones_meta', 'aportaciones_meta', ['meta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_aportaciones_meta_usuario_id'), 'aportaciones_meta', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('compras_msi',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tarjeta_id', sa.Integer(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('monto_total_centavos', sa.BigInteger(), nullable=False),
    sa.Column('num_meses', sa.Integer(), nullable=False),
    sa.Column('fecha_compra', sa.Date(), nullable=False),
    sa.Column('meses_pagados_al_alta', sa.Integer(), nullable=False),
    sa.Column('estado', sa.String(length=20), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("estado IN ('activa', 'liquidada')", name=op.f('ck_compras_msi_estado_valido')),
    sa.CheckConstraint('meses_pagados_al_alta >= 0 AND meses_pagados_al_alta < num_meses', name=op.f('ck_compras_msi_meses_pagados_valido')),
    sa.CheckConstraint('monto_total_centavos > 0', name=op.f('ck_compras_msi_monto_positivo')),
    sa.CheckConstraint('num_meses BETWEEN 2 AND 60', name=op.f('ck_compras_msi_plazo_valido')),
    sa.ForeignKeyConstraint(['tarjeta_id', 'usuario_id'], ['finanzas.tarjetas.id', 'finanzas.tarjetas.usuario_id'], name=op.f('fk_compras_msi_tarjeta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_compras_msi_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_compras_msi')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_compras_msi_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_compras_msi_tarjeta', 'compras_msi', ['tarjeta_id'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_compras_msi_usuario_id'), 'compras_msi', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('creditos',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('tipo', sa.String(length=20), nullable=False),
    sa.Column('institucion', sa.String(length=120), nullable=False),
    sa.Column('monto_original_centavos', sa.BigInteger(), nullable=False),
    sa.Column('num_pagos', sa.Integer(), nullable=False),
    sa.Column('pago_centavos', sa.BigInteger(), nullable=False),
    sa.Column('tasa_anual_bps', sa.Integer(), nullable=True),
    sa.Column('periodicidad', sa.String(length=20), nullable=False),
    sa.Column('fecha_primer_pago', sa.Date(), nullable=False),
    sa.Column('dia_pago_1', sa.Integer(), nullable=False),
    sa.Column('dia_pago_2', sa.Integer(), nullable=True),
    sa.Column('forma_pago', sa.String(length=20), nullable=False),
    sa.Column('pagos_realizados_al_alta', sa.Integer(), nullable=False),
    sa.Column('etiqueta_id', sa.Integer(), nullable=True),
    sa.Column('estado', sa.String(length=20), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("estado IN ('activo', 'liquidado')", name=op.f('ck_creditos_estado_valido')),
    sa.CheckConstraint("forma_pago IN ('descuento_nomina', 'debito', 'efectivo')", name=op.f('ck_creditos_forma_pago_valida')),
    sa.CheckConstraint("periodicidad <> 'quincenal' OR dia_pago_2 IS NOT NULL", name=op.f('ck_creditos_quincenal_requiere_segundo_dia')),
    sa.CheckConstraint("periodicidad IN ('quincenal', 'mensual')", name=op.f('ck_creditos_periodicidad_valida')),
    sa.CheckConstraint("tipo IN ('nomina', 'automotriz', 'personal', 'hipotecario')", name=op.f('ck_creditos_tipo_valido')),
    sa.CheckConstraint('dia_pago_1 BETWEEN 1 AND 31', name=op.f('ck_creditos_dia_pago_1_valido')),
    sa.CheckConstraint('dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31', name=op.f('ck_creditos_dia_pago_2_valido')),
    sa.CheckConstraint('monto_original_centavos > 0', name=op.f('ck_creditos_monto_positivo')),
    sa.CheckConstraint('num_pagos BETWEEN 2 AND 360', name=op.f('ck_creditos_plazo_valido')),
    sa.CheckConstraint('pago_centavos > 0', name=op.f('ck_creditos_pago_positivo')),
    sa.CheckConstraint('pagos_realizados_al_alta >= 0 AND pagos_realizados_al_alta < num_pagos', name=op.f('ck_creditos_pagos_realizados_valido')),
    sa.CheckConstraint('tasa_anual_bps IS NULL OR (tasa_anual_bps >= 0 AND tasa_anual_bps <= 20000)', name=op.f('ck_creditos_tasa_valida')),
    sa.ForeignKeyConstraint(['etiqueta_id', 'usuario_id'], ['finanzas.etiquetas.id', 'finanzas.etiquetas.usuario_id'], name=op.f('fk_creditos_etiqueta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_creditos_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_creditos')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_creditos_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_creditos_estado', 'creditos', ['estado'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_creditos_usuario_id'), 'creditos', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('gastos_recurrentes',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('periodicidad', sa.String(length=20), nullable=False),
    sa.Column('dia_cobro', sa.Integer(), nullable=False),
    sa.Column('mes_ancla', sa.Integer(), nullable=True),
    sa.Column('metodo_pago', sa.String(length=20), nullable=False),
    sa.Column('tarjeta_id', sa.Integer(), nullable=True),
    sa.Column('etiqueta_id', sa.Integer(), nullable=True),
    sa.Column('fecha_inicio', sa.Date(), nullable=False),
    sa.Column('ultima_confirmacion', sa.Date(), nullable=True),
    sa.Column('activa', sa.Boolean(), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("(metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)", name=op.f('ck_gastos_recurrentes_credito_requiere_tarjeta')),
    sa.CheckConstraint("metodo_pago IN ('efectivo', 'debito', 'credito')", name=op.f('ck_gastos_recurrentes_metodo_valido')),
    sa.CheckConstraint("periodicidad IN ('mensual', 'bimestral', 'anual')", name=op.f('ck_gastos_recurrentes_periodicidad_valida')),
    sa.CheckConstraint('dia_cobro BETWEEN 1 AND 31', name=op.f('ck_gastos_recurrentes_dia_cobro_valido')),
    sa.CheckConstraint('mes_ancla IS NULL OR mes_ancla BETWEEN 1 AND 12', name=op.f('ck_gastos_recurrentes_mes_ancla_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_gastos_recurrentes_monto_positivo')),
    sa.ForeignKeyConstraint(['etiqueta_id', 'usuario_id'], ['finanzas.etiquetas.id', 'finanzas.etiquetas.usuario_id'], name=op.f('fk_gastos_recurrentes_etiqueta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['tarjeta_id', 'usuario_id'], ['finanzas.tarjetas.id', 'finanzas.tarjetas.usuario_id'], name=op.f('fk_gastos_recurrentes_tarjeta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_gastos_recurrentes_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_gastos_recurrentes')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_gastos_recurrentes_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_gastos_recurrentes_usuario_id'), 'gastos_recurrentes', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('ingresos',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('tipo', sa.String(length=20), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('ingreso_recurrente_id', sa.Integer(), nullable=True),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("tipo IN ('nomina', 'bono', 'trabajo_extra', 'rendimiento')", name=op.f('ck_ingresos_tipo_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_ingresos_monto_positivo')),
    sa.ForeignKeyConstraint(['ingreso_recurrente_id', 'usuario_id'], ['finanzas.ingresos_recurrentes.id', 'finanzas.ingresos_recurrentes.usuario_id'], name=op.f('fk_ingresos_ingreso_recurrente_id'), ondelete='SET NULL (ingreso_recurrente_id)'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_ingresos_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ingresos')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_ingresos_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_ingresos_fecha', 'ingresos', ['fecha'], unique=False, schema='finanzas')
    op.create_index('ix_ingresos_tipo', 'ingresos', ['tipo'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_ingresos_usuario_id'), 'ingresos', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('pagos_tarjeta',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tarjeta_id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('nota', sa.String(length=200), nullable=False),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_pagos_tarjeta_monto_positivo')),
    sa.ForeignKeyConstraint(['tarjeta_id', 'usuario_id'], ['finanzas.tarjetas.id', 'finanzas.tarjetas.usuario_id'], name=op.f('fk_pagos_tarjeta_tarjeta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_pagos_tarjeta_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_pagos_tarjeta')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_pagos_tarjeta_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_pagos_tarjeta_fecha', 'pagos_tarjeta', ['tarjeta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_pagos_tarjeta_usuario_id'), 'pagos_tarjeta', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('presupuestos',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('etiqueta_id', sa.Integer(), nullable=False),
    sa.Column('anio', sa.Integer(), nullable=False),
    sa.Column('mes', sa.Integer(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('anio BETWEEN 2000 AND 2999', name=op.f('ck_presupuestos_anio_valido')),
    sa.CheckConstraint('mes BETWEEN 1 AND 12', name=op.f('ck_presupuestos_mes_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_presupuestos_monto_positivo')),
    sa.ForeignKeyConstraint(['etiqueta_id', 'usuario_id'], ['finanzas.etiquetas.id', 'finanzas.etiquetas.usuario_id'], name=op.f('fk_presupuestos_etiqueta_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_presupuestos_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_presupuestos')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_presupuestos_id_usuario_id')),
    sa.UniqueConstraint('usuario_id', 'etiqueta_id', 'anio', 'mes', name='uq_presupuesto_por_mes'),
    schema='finanzas'
    )
    op.create_index('ix_presupuestos_periodo', 'presupuestos', ['anio', 'mes'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_presupuestos_usuario_id'), 'presupuestos', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('compra_msi_etiqueta',
    sa.Column('compra_msi_id', sa.Integer(), nullable=False),
    sa.Column('etiqueta_id', sa.Integer(), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.ForeignKeyConstraint(['compra_msi_id', 'usuario_id'], ['finanzas.compras_msi.id', 'finanzas.compras_msi.usuario_id'], name=op.f('fk_compra_msi_etiqueta_compra_msi_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['etiqueta_id', 'usuario_id'], ['finanzas.etiquetas.id', 'finanzas.etiquetas.usuario_id'], name=op.f('fk_compra_msi_etiqueta_etiqueta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_compra_msi_etiqueta_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('compra_msi_id', 'etiqueta_id', name=op.f('pk_compra_msi_etiqueta')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_compra_msi_etiqueta_etiqueta_id'), 'compra_msi_etiqueta', ['etiqueta_id'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_compra_msi_etiqueta_usuario_id'), 'compra_msi_etiqueta', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('gastos',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('descripcion', sa.String(length=200), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('metodo_pago', sa.String(length=20), nullable=False),
    sa.Column('tarjeta_id', sa.Integer(), nullable=True),
    sa.Column('gasto_recurrente_id', sa.Integer(), nullable=True),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('actualizada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("(metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)", name=op.f('ck_gastos_credito_requiere_tarjeta')),
    sa.CheckConstraint("metodo_pago IN ('efectivo', 'debito', 'credito')", name=op.f('ck_gastos_metodo_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_gastos_monto_positivo')),
    sa.ForeignKeyConstraint(['gasto_recurrente_id', 'usuario_id'], ['finanzas.gastos_recurrentes.id', 'finanzas.gastos_recurrentes.usuario_id'], name=op.f('fk_gastos_gasto_recurrente_id'), ondelete='SET NULL (gasto_recurrente_id)'),
    sa.ForeignKeyConstraint(['tarjeta_id', 'usuario_id'], ['finanzas.tarjetas.id', 'finanzas.tarjetas.usuario_id'], name=op.f('fk_gastos_tarjeta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_gastos_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_gastos')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_gastos_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_gastos_fecha', 'gastos', ['fecha'], unique=False, schema='finanzas')
    op.create_index('ix_gastos_tarjeta_fecha', 'gastos', ['tarjeta_id', 'fecha'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_gastos_usuario_id'), 'gastos', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('mensualidades_msi',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('compra_msi_id', sa.Integer(), nullable=False),
    sa.Column('numero', sa.Integer(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('fecha_corte', sa.Date(), nullable=False),
    sa.Column('pagada', sa.Boolean(), nullable=False),
    sa.Column('fecha_pago', sa.Date(), nullable=True),
    sa.Column('pago_tarjeta_id', sa.Integer(), nullable=True),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_mensualidades_msi_monto_positivo')),
    sa.CheckConstraint('numero >= 1', name=op.f('ck_mensualidades_msi_numero_valido')),
    sa.ForeignKeyConstraint(['compra_msi_id', 'usuario_id'], ['finanzas.compras_msi.id', 'finanzas.compras_msi.usuario_id'], name=op.f('fk_mensualidades_msi_compra_msi_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['pago_tarjeta_id', 'usuario_id'], ['finanzas.pagos_tarjeta.id', 'finanzas.pagos_tarjeta.usuario_id'], name=op.f('fk_mensualidades_msi_pago_tarjeta_id'), ondelete='SET NULL (pago_tarjeta_id)'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_mensualidades_msi_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_mensualidades_msi')),
    sa.UniqueConstraint('compra_msi_id', 'numero', name='uq_mensualidad_por_compra'),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_mensualidades_msi_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_mensualidades_fecha_corte', 'mensualidades_msi', ['fecha_corte'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_mensualidades_msi_usuario_id'), 'mensualidades_msi', ['usuario_id'], unique=False, schema='finanzas')
    op.create_index('ix_mensualidades_pagada', 'mensualidades_msi', ['pagada'], unique=False, schema='finanzas')
    op.create_table('movimientos_ahorro',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('caja_ahorro_id', sa.Integer(), nullable=False),
    sa.Column('fecha', sa.Date(), nullable=False),
    sa.Column('tipo', sa.String(length=20), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('nota', sa.String(length=200), nullable=False),
    sa.Column('ingreso_id', sa.Integer(), nullable=True),
    sa.Column('creada_en', sa.DateTime(timezone=True), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint("tipo IN ('aportacion', 'retiro', 'rendimiento')", name=op.f('ck_movimientos_ahorro_tipo_valido')),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_movimientos_ahorro_monto_positivo')),
    sa.ForeignKeyConstraint(['caja_ahorro_id', 'usuario_id'], ['finanzas.cajas_ahorro.id', 'finanzas.cajas_ahorro.usuario_id'], name=op.f('fk_movimientos_ahorro_caja_ahorro_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['ingreso_id', 'usuario_id'], ['finanzas.ingresos.id', 'finanzas.ingresos.usuario_id'], name=op.f('fk_movimientos_ahorro_ingreso_id'), ondelete='SET NULL (ingreso_id)'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_movimientos_ahorro_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_movimientos_ahorro')),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_movimientos_ahorro_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_movimientos_ahorro_caja_fecha', 'movimientos_ahorro', ['caja_ahorro_id', 'fecha'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_movimientos_ahorro_usuario_id'), 'movimientos_ahorro', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('pagos_credito',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('credito_id', sa.Integer(), nullable=False),
    sa.Column('numero', sa.Integer(), nullable=False),
    sa.Column('monto_centavos', sa.BigInteger(), nullable=False),
    sa.Column('capital_centavos', sa.BigInteger(), nullable=True),
    sa.Column('interes_centavos', sa.BigInteger(), nullable=True),
    sa.Column('saldo_despues_centavos', sa.BigInteger(), nullable=True),
    sa.Column('fecha_programada', sa.Date(), nullable=False),
    sa.Column('pagado', sa.Boolean(), nullable=False),
    sa.Column('fecha_pago', sa.Date(), nullable=True),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.CheckConstraint('monto_centavos > 0', name=op.f('ck_pagos_credito_monto_positivo')),
    sa.CheckConstraint('numero >= 1', name=op.f('ck_pagos_credito_numero_valido')),
    sa.ForeignKeyConstraint(['credito_id', 'usuario_id'], ['finanzas.creditos.id', 'finanzas.creditos.usuario_id'], name=op.f('fk_pagos_credito_credito_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_pagos_credito_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_pagos_credito')),
    sa.UniqueConstraint('credito_id', 'numero', name='uq_pago_por_credito'),
    sa.UniqueConstraint('id', 'usuario_id', name=op.f('uq_pagos_credito_id_usuario_id')),
    schema='finanzas'
    )
    op.create_index('ix_pagos_credito_fecha', 'pagos_credito', ['fecha_programada'], unique=False, schema='finanzas')
    op.create_index('ix_pagos_credito_pagado', 'pagos_credito', ['pagado'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_pagos_credito_usuario_id'), 'pagos_credito', ['usuario_id'], unique=False, schema='finanzas')
    op.create_table('gasto_etiqueta',
    sa.Column('gasto_id', sa.Integer(), nullable=False),
    sa.Column('etiqueta_id', sa.Integer(), nullable=False),
    sa.Column('usuario_id', sa.Uuid(), server_default=sa.text('auth.uid()'), nullable=False),
    sa.ForeignKeyConstraint(['etiqueta_id', 'usuario_id'], ['finanzas.etiquetas.id', 'finanzas.etiquetas.usuario_id'], name=op.f('fk_gasto_etiqueta_etiqueta_id'), ondelete='RESTRICT'),
    sa.ForeignKeyConstraint(['gasto_id', 'usuario_id'], ['finanzas.gastos.id', 'finanzas.gastos.usuario_id'], name=op.f('fk_gasto_etiqueta_gasto_id'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['usuario_id'], ['auth.users.id'], name=op.f('fk_gasto_etiqueta_usuario_id'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('gasto_id', 'etiqueta_id', name=op.f('pk_gasto_etiqueta')),
    schema='finanzas'
    )
    op.create_index(op.f('ix_gasto_etiqueta_etiqueta_id'), 'gasto_etiqueta', ['etiqueta_id'], unique=False, schema='finanzas')
    op.create_index(op.f('ix_gasto_etiqueta_usuario_id'), 'gasto_etiqueta', ['usuario_id'], unique=False, schema='finanzas')

    _crear_rol_y_permisos()
    _activar_rls()
    _crear_preparacion_de_cuentas()


def downgrade() -> None:
    """Revierte los cambios de esta revisión.

    El esquema ``finanzas`` no se borra: guarda la tabla de versiones de Alembic,
    que debe seguir existiendo para registrar esta misma reversión. Queda vacío,
    igual que lo deja ``env.py`` antes de la primera migración.
    """
    _borrar_preparacion_de_cuentas()
    op.drop_index(op.f('ix_gasto_etiqueta_usuario_id'), table_name='gasto_etiqueta', schema='finanzas')
    op.drop_index(op.f('ix_gasto_etiqueta_etiqueta_id'), table_name='gasto_etiqueta', schema='finanzas')
    op.drop_table('gasto_etiqueta', schema='finanzas')
    op.drop_index(op.f('ix_pagos_credito_usuario_id'), table_name='pagos_credito', schema='finanzas')
    op.drop_index('ix_pagos_credito_pagado', table_name='pagos_credito', schema='finanzas')
    op.drop_index('ix_pagos_credito_fecha', table_name='pagos_credito', schema='finanzas')
    op.drop_table('pagos_credito', schema='finanzas')
    op.drop_index(op.f('ix_movimientos_ahorro_usuario_id'), table_name='movimientos_ahorro', schema='finanzas')
    op.drop_index('ix_movimientos_ahorro_caja_fecha', table_name='movimientos_ahorro', schema='finanzas')
    op.drop_table('movimientos_ahorro', schema='finanzas')
    op.drop_index('ix_mensualidades_pagada', table_name='mensualidades_msi', schema='finanzas')
    op.drop_index(op.f('ix_mensualidades_msi_usuario_id'), table_name='mensualidades_msi', schema='finanzas')
    op.drop_index('ix_mensualidades_fecha_corte', table_name='mensualidades_msi', schema='finanzas')
    op.drop_table('mensualidades_msi', schema='finanzas')
    op.drop_index(op.f('ix_gastos_usuario_id'), table_name='gastos', schema='finanzas')
    op.drop_index('ix_gastos_tarjeta_fecha', table_name='gastos', schema='finanzas')
    op.drop_index('ix_gastos_fecha', table_name='gastos', schema='finanzas')
    op.drop_table('gastos', schema='finanzas')
    op.drop_index(op.f('ix_compra_msi_etiqueta_usuario_id'), table_name='compra_msi_etiqueta', schema='finanzas')
    op.drop_index(op.f('ix_compra_msi_etiqueta_etiqueta_id'), table_name='compra_msi_etiqueta', schema='finanzas')
    op.drop_table('compra_msi_etiqueta', schema='finanzas')
    op.drop_index(op.f('ix_presupuestos_usuario_id'), table_name='presupuestos', schema='finanzas')
    op.drop_index('ix_presupuestos_periodo', table_name='presupuestos', schema='finanzas')
    op.drop_table('presupuestos', schema='finanzas')
    op.drop_index(op.f('ix_pagos_tarjeta_usuario_id'), table_name='pagos_tarjeta', schema='finanzas')
    op.drop_index('ix_pagos_tarjeta_fecha', table_name='pagos_tarjeta', schema='finanzas')
    op.drop_table('pagos_tarjeta', schema='finanzas')
    op.drop_index(op.f('ix_ingresos_usuario_id'), table_name='ingresos', schema='finanzas')
    op.drop_index('ix_ingresos_tipo', table_name='ingresos', schema='finanzas')
    op.drop_index('ix_ingresos_fecha', table_name='ingresos', schema='finanzas')
    op.drop_table('ingresos', schema='finanzas')
    op.drop_index(op.f('ix_gastos_recurrentes_usuario_id'), table_name='gastos_recurrentes', schema='finanzas')
    op.drop_table('gastos_recurrentes', schema='finanzas')
    op.drop_index(op.f('ix_creditos_usuario_id'), table_name='creditos', schema='finanzas')
    op.drop_index('ix_creditos_estado', table_name='creditos', schema='finanzas')
    op.drop_table('creditos', schema='finanzas')
    op.drop_index(op.f('ix_compras_msi_usuario_id'), table_name='compras_msi', schema='finanzas')
    op.drop_index('ix_compras_msi_tarjeta', table_name='compras_msi', schema='finanzas')
    op.drop_table('compras_msi', schema='finanzas')
    op.drop_index(op.f('ix_aportaciones_meta_usuario_id'), table_name='aportaciones_meta', schema='finanzas')
    op.drop_index('ix_aportaciones_meta', table_name='aportaciones_meta', schema='finanzas')
    op.drop_table('aportaciones_meta', schema='finanzas')
    op.drop_index(op.f('ix_tarjetas_usuario_id'), table_name='tarjetas', schema='finanzas')
    op.drop_table('tarjetas', schema='finanzas')
    op.drop_index(op.f('ix_metas_ahorro_usuario_id'), table_name='metas_ahorro', schema='finanzas')
    op.drop_table('metas_ahorro', schema='finanzas')
    op.drop_index(op.f('ix_ingresos_recurrentes_usuario_id'), table_name='ingresos_recurrentes', schema='finanzas')
    op.drop_table('ingresos_recurrentes', schema='finanzas')
    op.drop_index(op.f('ix_etiquetas_usuario_id'), table_name='etiquetas', schema='finanzas')
    op.drop_table('etiquetas', schema='finanzas')
    op.drop_index(op.f('ix_configuracion_usuario_id'), table_name='configuracion', schema='finanzas')
    op.drop_table('configuracion', schema='finanzas')
    op.drop_index(op.f('ix_cajas_ahorro_usuario_id'), table_name='cajas_ahorro', schema='finanzas')
    op.drop_table('cajas_ahorro', schema='finanzas')
    _borrar_rol()
