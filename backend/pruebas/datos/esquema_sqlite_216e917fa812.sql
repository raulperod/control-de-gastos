CREATE TABLE alembic_version (
	version_num VARCHAR(32) NOT NULL, 
	CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);

CREATE TABLE configuracion (
	clave VARCHAR(60) NOT NULL, 
	valor VARCHAR(200) NOT NULL, 
	CONSTRAINT pk_configuracion PRIMARY KEY (clave)
);

CREATE TABLE etiquetas (
	id INTEGER NOT NULL, 
	nombre VARCHAR(60) NOT NULL, 
	color VARCHAR(7) NOT NULL, 
	activa BOOLEAN NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_etiquetas PRIMARY KEY (id), 
	CONSTRAINT uq_etiquetas_nombre UNIQUE (nombre)
);

CREATE TABLE metas_ahorro (
	id INTEGER NOT NULL, 
	nombre VARCHAR(120) NOT NULL, 
	monto_objetivo_centavos INTEGER NOT NULL, 
	fecha_objetivo DATE, 
	estado VARCHAR(20) NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_metas_ahorro PRIMARY KEY (id), 
	CONSTRAINT ck_metas_ahorro_estado_valido CHECK (estado IN ('activa', 'completada', 'archivada')), 
	CONSTRAINT ck_metas_ahorro_objetivo_positivo CHECK (monto_objetivo_centavos > 0)
);

CREATE TABLE tarjetas (
	id INTEGER NOT NULL, 
	alias VARCHAR(60) NOT NULL, 
	banco VARCHAR(60) NOT NULL, 
	dia_corte INTEGER NOT NULL, 
	dia_limite_pago INTEGER NOT NULL, 
	limite_credito_centavos INTEGER NOT NULL, 
	color VARCHAR(7) NOT NULL, 
	activa BOOLEAN NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_tarjetas PRIMARY KEY (id), 
	CONSTRAINT ck_tarjetas_dia_corte_valido CHECK (dia_corte BETWEEN 1 AND 31), 
	CONSTRAINT ck_tarjetas_dia_limite_valido CHECK (dia_limite_pago BETWEEN 1 AND 31), 
	CONSTRAINT ck_tarjetas_limite_positivo CHECK (limite_credito_centavos > 0), 
	CONSTRAINT uq_tarjetas_alias UNIQUE (alias)
);

CREATE TABLE aportaciones_meta (
	id INTEGER NOT NULL, 
	meta_id INTEGER NOT NULL, 
	fecha DATE NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	nota VARCHAR(200) NOT NULL, 
	CONSTRAINT pk_aportaciones_meta PRIMARY KEY (id), 
	CONSTRAINT ck_aportaciones_meta_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_aportaciones_meta_meta_id FOREIGN KEY(meta_id) REFERENCES metas_ahorro (id) ON DELETE CASCADE
);

CREATE INDEX ix_aportaciones_meta ON aportaciones_meta (meta_id, fecha);

CREATE TABLE compras_msi (
	id INTEGER NOT NULL, 
	tarjeta_id INTEGER NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	monto_total_centavos INTEGER NOT NULL, 
	num_meses INTEGER NOT NULL, 
	fecha_compra DATE NOT NULL, 
	meses_pagados_al_alta INTEGER NOT NULL, 
	estado VARCHAR(20) NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_compras_msi PRIMARY KEY (id), 
	CONSTRAINT ck_compras_msi_estado_valido CHECK (estado IN ('activa', 'liquidada')), 
	CONSTRAINT ck_compras_msi_meses_pagados_valido CHECK (meses_pagados_al_alta >= 0 AND meses_pagados_al_alta < num_meses), 
	CONSTRAINT ck_compras_msi_monto_positivo CHECK (monto_total_centavos > 0), 
	CONSTRAINT ck_compras_msi_plazo_valido CHECK (num_meses BETWEEN 2 AND 60), 
	CONSTRAINT fk_compras_msi_tarjeta_id FOREIGN KEY(tarjeta_id) REFERENCES tarjetas (id) ON DELETE RESTRICT
);

CREATE INDEX ix_compras_msi_tarjeta ON compras_msi (tarjeta_id);

CREATE TABLE gastos_recurrentes (
	id INTEGER NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	periodicidad VARCHAR(20) NOT NULL, 
	dia_cobro INTEGER NOT NULL, 
	mes_ancla INTEGER, 
	metodo_pago VARCHAR(20) NOT NULL, 
	tarjeta_id INTEGER, 
	etiqueta_id INTEGER, 
	fecha_inicio DATE NOT NULL, 
	ultima_confirmacion DATE, 
	activa BOOLEAN NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_gastos_recurrentes PRIMARY KEY (id), 
	CONSTRAINT ck_gastos_recurrentes_credito_requiere_tarjeta CHECK ((metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)), 
	CONSTRAINT ck_gastos_recurrentes_metodo_valido CHECK (metodo_pago IN ('efectivo', 'debito', 'credito')), 
	CONSTRAINT ck_gastos_recurrentes_periodicidad_valida CHECK (periodicidad IN ('mensual', 'bimestral', 'anual')), 
	CONSTRAINT ck_gastos_recurrentes_dia_cobro_valido CHECK (dia_cobro BETWEEN 1 AND 31), 
	CONSTRAINT ck_gastos_recurrentes_mes_ancla_valido CHECK (mes_ancla IS NULL OR mes_ancla BETWEEN 1 AND 12), 
	CONSTRAINT ck_gastos_recurrentes_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_gastos_recurrentes_etiqueta_id FOREIGN KEY(etiqueta_id) REFERENCES etiquetas (id) ON DELETE RESTRICT, 
	CONSTRAINT fk_gastos_recurrentes_tarjeta_id FOREIGN KEY(tarjeta_id) REFERENCES tarjetas (id) ON DELETE RESTRICT
);

CREATE TABLE pagos_tarjeta (
	id INTEGER NOT NULL, 
	tarjeta_id INTEGER NOT NULL, 
	fecha DATE NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	nota VARCHAR(200) NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_pagos_tarjeta PRIMARY KEY (id), 
	CONSTRAINT ck_pagos_tarjeta_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_pagos_tarjeta_tarjeta_id FOREIGN KEY(tarjeta_id) REFERENCES tarjetas (id) ON DELETE RESTRICT
);

CREATE INDEX ix_pagos_tarjeta_fecha ON pagos_tarjeta (tarjeta_id, fecha);

CREATE TABLE presupuestos (
	id INTEGER NOT NULL, 
	etiqueta_id INTEGER NOT NULL, 
	anio INTEGER NOT NULL, 
	mes INTEGER NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	CONSTRAINT pk_presupuestos PRIMARY KEY (id), 
	CONSTRAINT ck_presupuestos_anio_valido CHECK (anio BETWEEN 2000 AND 2999), 
	CONSTRAINT ck_presupuestos_mes_valido CHECK (mes BETWEEN 1 AND 12), 
	CONSTRAINT ck_presupuestos_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_presupuestos_etiqueta_id FOREIGN KEY(etiqueta_id) REFERENCES etiquetas (id) ON DELETE CASCADE, 
	CONSTRAINT uq_presupuesto_por_mes UNIQUE (etiqueta_id, anio, mes)
);

CREATE INDEX ix_presupuestos_periodo ON presupuestos (anio, mes);

CREATE TABLE compra_msi_etiqueta (
	compra_msi_id INTEGER NOT NULL, 
	etiqueta_id INTEGER NOT NULL, 
	CONSTRAINT pk_compra_msi_etiqueta PRIMARY KEY (compra_msi_id, etiqueta_id), 
	CONSTRAINT fk_compra_msi_etiqueta_compra_msi_id FOREIGN KEY(compra_msi_id) REFERENCES compras_msi (id) ON DELETE CASCADE, 
	CONSTRAINT fk_compra_msi_etiqueta_etiqueta_id FOREIGN KEY(etiqueta_id) REFERENCES etiquetas (id) ON DELETE RESTRICT
);

CREATE INDEX ix_compra_msi_etiqueta_etiqueta_id ON compra_msi_etiqueta (etiqueta_id);

CREATE TABLE gastos (
	id INTEGER NOT NULL, 
	fecha DATE NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	metodo_pago VARCHAR(20) NOT NULL, 
	tarjeta_id INTEGER, 
	gasto_recurrente_id INTEGER, 
	creada_en DATETIME NOT NULL, 
	actualizada_en DATETIME NOT NULL, 
	CONSTRAINT pk_gastos PRIMARY KEY (id), 
	CONSTRAINT ck_gastos_credito_requiere_tarjeta CHECK ((metodo_pago <> 'credito') OR (tarjeta_id IS NOT NULL)), 
	CONSTRAINT ck_gastos_metodo_valido CHECK (metodo_pago IN ('efectivo', 'debito', 'credito')), 
	CONSTRAINT ck_gastos_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_gastos_gasto_recurrente_id FOREIGN KEY(gasto_recurrente_id) REFERENCES gastos_recurrentes (id) ON DELETE SET NULL, 
	CONSTRAINT fk_gastos_tarjeta_id FOREIGN KEY(tarjeta_id) REFERENCES tarjetas (id) ON DELETE RESTRICT
);

CREATE INDEX ix_gastos_fecha ON gastos (fecha);

CREATE INDEX ix_gastos_tarjeta_fecha ON gastos (tarjeta_id, fecha);

CREATE TABLE mensualidades_msi (
	id INTEGER NOT NULL, 
	compra_msi_id INTEGER NOT NULL, 
	numero INTEGER NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	fecha_corte DATE NOT NULL, 
	pagada BOOLEAN NOT NULL, 
	fecha_pago DATE, 
	pago_tarjeta_id INTEGER, 
	CONSTRAINT pk_mensualidades_msi PRIMARY KEY (id), 
	CONSTRAINT ck_mensualidades_msi_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT ck_mensualidades_msi_numero_valido CHECK (numero >= 1), 
	CONSTRAINT fk_mensualidades_msi_compra_msi_id FOREIGN KEY(compra_msi_id) REFERENCES compras_msi (id) ON DELETE CASCADE, 
	CONSTRAINT fk_mensualidades_msi_pago_tarjeta_id FOREIGN KEY(pago_tarjeta_id) REFERENCES pagos_tarjeta (id) ON DELETE SET NULL, 
	CONSTRAINT uq_mensualidad_por_compra UNIQUE (compra_msi_id, numero)
);

CREATE INDEX ix_mensualidades_fecha_corte ON mensualidades_msi (fecha_corte);

CREATE INDEX ix_mensualidades_pagada ON mensualidades_msi (pagada);

CREATE TABLE gasto_etiqueta (
	gasto_id INTEGER NOT NULL, 
	etiqueta_id INTEGER NOT NULL, 
	CONSTRAINT pk_gasto_etiqueta PRIMARY KEY (gasto_id, etiqueta_id), 
	CONSTRAINT fk_gasto_etiqueta_etiqueta_id FOREIGN KEY(etiqueta_id) REFERENCES etiquetas (id) ON DELETE RESTRICT, 
	CONSTRAINT fk_gasto_etiqueta_gasto_id FOREIGN KEY(gasto_id) REFERENCES gastos (id) ON DELETE CASCADE
);

CREATE INDEX ix_gasto_etiqueta_etiqueta_id ON gasto_etiqueta (etiqueta_id);

CREATE TABLE creditos (
	id INTEGER NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	tipo VARCHAR(20) NOT NULL, 
	institucion VARCHAR(120) NOT NULL, 
	monto_original_centavos INTEGER NOT NULL, 
	num_pagos INTEGER NOT NULL, 
	pago_centavos INTEGER NOT NULL, 
	tasa_anual_bps INTEGER, 
	periodicidad VARCHAR(20) NOT NULL, 
	fecha_primer_pago DATE NOT NULL, 
	dia_pago_1 INTEGER NOT NULL, 
	dia_pago_2 INTEGER, 
	forma_pago VARCHAR(20) NOT NULL, 
	pagos_realizados_al_alta INTEGER NOT NULL, 
	etiqueta_id INTEGER, 
	estado VARCHAR(20) NOT NULL, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_creditos PRIMARY KEY (id), 
	CONSTRAINT ck_creditos_estado_valido CHECK (estado IN ('activo', 'liquidado')), 
	CONSTRAINT ck_creditos_forma_pago_valida CHECK (forma_pago IN ('descuento_nomina', 'debito', 'efectivo')), 
	CONSTRAINT ck_creditos_quincenal_requiere_segundo_dia CHECK (periodicidad <> 'quincenal' OR dia_pago_2 IS NOT NULL), 
	CONSTRAINT ck_creditos_periodicidad_valida CHECK (periodicidad IN ('quincenal', 'mensual')), 
	CONSTRAINT ck_creditos_tipo_valido CHECK (tipo IN ('nomina', 'automotriz', 'personal', 'hipotecario')), 
	CONSTRAINT ck_creditos_dia_pago_1_valido CHECK (dia_pago_1 BETWEEN 1 AND 31), 
	CONSTRAINT ck_creditos_dia_pago_2_valido CHECK (dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31), 
	CONSTRAINT ck_creditos_monto_positivo CHECK (monto_original_centavos > 0), 
	CONSTRAINT ck_creditos_plazo_valido CHECK (num_pagos BETWEEN 2 AND 360), 
	CONSTRAINT ck_creditos_pago_positivo CHECK (pago_centavos > 0), 
	CONSTRAINT ck_creditos_pagos_realizados_valido CHECK (pagos_realizados_al_alta >= 0 AND pagos_realizados_al_alta < num_pagos), 
	CONSTRAINT ck_creditos_tasa_valida CHECK (tasa_anual_bps IS NULL OR (tasa_anual_bps >= 0 AND tasa_anual_bps <= 20000)), 
	CONSTRAINT fk_creditos_etiqueta_id FOREIGN KEY(etiqueta_id) REFERENCES etiquetas (id) ON DELETE RESTRICT
);

CREATE INDEX ix_creditos_estado ON creditos (estado);

CREATE TABLE pagos_credito (
	id INTEGER NOT NULL, 
	credito_id INTEGER NOT NULL, 
	numero INTEGER NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	capital_centavos INTEGER, 
	interes_centavos INTEGER, 
	saldo_despues_centavos INTEGER, 
	fecha_programada DATE NOT NULL, 
	pagado BOOLEAN NOT NULL, 
	fecha_pago DATE, 
	CONSTRAINT pk_pagos_credito PRIMARY KEY (id), 
	CONSTRAINT ck_pagos_credito_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT ck_pagos_credito_numero_valido CHECK (numero >= 1), 
	CONSTRAINT fk_pagos_credito_credito_id FOREIGN KEY(credito_id) REFERENCES creditos (id) ON DELETE CASCADE, 
	CONSTRAINT uq_pago_por_credito UNIQUE (credito_id, numero)
);

CREATE INDEX ix_pagos_credito_fecha ON pagos_credito (fecha_programada);

CREATE INDEX ix_pagos_credito_pagado ON pagos_credito (pagado);

CREATE TABLE "ingresos_recurrentes" (
	id INTEGER NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	tipo VARCHAR(20) NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	periodicidad VARCHAR(20) NOT NULL, 
	dia_pago_1 INTEGER NOT NULL, 
	dia_pago_2 INTEGER, 
	fecha_inicio DATE NOT NULL, 
	ultima_confirmacion DATE, 
	activa BOOLEAN NOT NULL, 
	creada_en DATETIME NOT NULL, 
	monto_centavos_2 INTEGER, 
	CONSTRAINT pk_ingresos_recurrentes PRIMARY KEY (id), 
	CONSTRAINT ck_ingresos_recurrentes_dia_pago_2_valido CHECK (dia_pago_2 IS NULL OR dia_pago_2 BETWEEN 1 AND 31), 
	CONSTRAINT ck_ingresos_recurrentes_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT ck_ingresos_recurrentes_dia_pago_1_valido CHECK (dia_pago_1 BETWEEN 1 AND 31), 
	CONSTRAINT ck_ingresos_recurrentes_periodicidad_valida CHECK (periodicidad IN ('quincenal', 'mensual')), 
	CONSTRAINT ck_ingresos_recurrentes_monto_2_positivo CHECK (monto_centavos_2 IS NULL OR monto_centavos_2 > 0), 
	CONSTRAINT ck_ingresos_recurrentes_monto_2_requiere_segundo_dia CHECK (monto_centavos_2 IS NULL OR dia_pago_2 IS NOT NULL)
);

CREATE TABLE movimientos_ahorro (
	id INTEGER NOT NULL, 
	caja_ahorro_id INTEGER NOT NULL, 
	fecha DATE NOT NULL, 
	tipo VARCHAR(20) NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	nota VARCHAR(200) NOT NULL, 
	ingreso_id INTEGER, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_movimientos_ahorro PRIMARY KEY (id), 
	CONSTRAINT ck_movimientos_ahorro_tipo_valido CHECK (tipo IN ('aportacion', 'retiro', 'rendimiento')), 
	CONSTRAINT ck_movimientos_ahorro_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_movimientos_ahorro_caja_ahorro_id FOREIGN KEY(caja_ahorro_id) REFERENCES cajas_ahorro (id) ON DELETE CASCADE, 
	CONSTRAINT fk_movimientos_ahorro_ingreso_id FOREIGN KEY(ingreso_id) REFERENCES ingresos (id) ON DELETE SET NULL
);

CREATE INDEX ix_movimientos_ahorro_caja_fecha ON movimientos_ahorro (caja_ahorro_id, fecha);

CREATE TABLE "ingresos" (
	id INTEGER NOT NULL, 
	fecha DATE NOT NULL, 
	tipo VARCHAR(20) NOT NULL, 
	monto_centavos INTEGER NOT NULL, 
	descripcion VARCHAR(200) NOT NULL, 
	ingreso_recurrente_id INTEGER, 
	creada_en DATETIME NOT NULL, 
	CONSTRAINT pk_ingresos PRIMARY KEY (id), 
	CONSTRAINT ck_ingresos_monto_positivo CHECK (monto_centavos > 0), 
	CONSTRAINT fk_ingresos_ingreso_recurrente_id FOREIGN KEY(ingreso_recurrente_id) REFERENCES ingresos_recurrentes (id) ON DELETE SET NULL, 
	CONSTRAINT ck_ingresos_tipo_valido CHECK (tipo IN ('nomina', 'bono', 'trabajo_extra', 'rendimiento'))
);

CREATE INDEX ix_ingresos_fecha ON ingresos (fecha);

CREATE INDEX ix_ingresos_tipo ON ingresos (tipo);

CREATE TABLE "cajas_ahorro" (
	id INTEGER NOT NULL, 
	nombre VARCHAR(60) NOT NULL, 
	banco VARCHAR(60) NOT NULL, 
	tasa_anual_bps INTEGER NOT NULL, 
	dia_rendimiento INTEGER NOT NULL, 
	ultimo_rendimiento DATE, 
	color VARCHAR(7) NOT NULL, 
	activa BOOLEAN NOT NULL, 
	creada_en DATETIME NOT NULL, 
	periodicidad_abono VARCHAR(20) DEFAULT 'mensual' NOT NULL, 
	CONSTRAINT pk_cajas_ahorro PRIMARY KEY (id), 
	CONSTRAINT ck_cajas_ahorro_tasa_no_negativa CHECK (tasa_anual_bps >= 0), 
	CONSTRAINT uq_cajas_ahorro_nombre UNIQUE (nombre), 
	CONSTRAINT ck_cajas_ahorro_dia_valido CHECK (dia_rendimiento BETWEEN 1 AND 31), 
	CONSTRAINT ck_cajas_ahorro_periodicidad_valida CHECK (periodicidad_abono IN ('mensual', 'diario'))
);
