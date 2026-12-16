/**
 * Tipos de la API. Son el espejo de los esquemas Pydantic del backend.
 *
 * Convenciones: los montos terminan en `Centavos` y son enteros; las fechas son
 * texto ISO `AAAA-MM-DD`.
 */

export type MetodoPago = "efectivo" | "debito" | "credito";
export type TipoIngreso = "nomina" | "bono" | "trabajo_extra" | "rendimiento";

/**
 * Los tipos que admite una plantilla recurrente.
 *
 * El rendimiento queda fuera a propósito: lo genera una caja de ahorro y se
 * confirma desde ahí. Una plantilla de rendimiento sería una segunda fuente para
 * el mismo ingreso, y quien usara ambas lo vería contado dos veces.
 */
export type TipoIngresoRecurrente = "nomina" | "bono" | "trabajo_extra";
export type NivelAlerta = "normal" | "medio" | "alto";
export type NivelPresupuesto = "normal" | "alerta" | "excedido";
export type EstadoCompra = "activa" | "liquidada";
export type EstadoMeta = "activa" | "completada" | "archivada";

export interface Etiqueta {
  id: number;
  nombre: string;
  color: string;
  activa: boolean;
}

export interface Tarjeta {
  id: number;
  alias: string;
  banco: string;
  dia_corte: number;
  dia_limite_pago: number;
  limite_credito_centavos: number;
  color: string;
  activa: boolean;
  /** Cuenta de la que habitualmente sale el pago de la tarjeta. */
  cuenta_pago_id: number | null;
}

export interface ResumenTarjeta {
  tarjeta: Tarjeta;
  fecha_corte_actual: string;
  fecha_corte_anterior: string;
  inicio_periodo: string;
  fecha_limite_pago: string;
  dias_para_corte: number;
  dias_para_limite_pago: number;
  gastos_periodo_centavos: number;
  mensualidades_periodo_centavos: number;
  pagos_periodo_centavos: number;
  pago_para_no_generar_intereses_centavos: number;
  saldo_msi_pendiente_centavos: number;
  /** Facturado en cortes ya cerrados y todavía sin pagar: se debe ahora. */
  saldo_corte_anterior_centavos: number;
  fecha_limite_pago_anterior: string;
  saldo_anterior_vencido: boolean;
  /** Qué corte cerrado aporta cuánto. Suma `saldo_corte_anterior_centavos`. */
  cortes_pendientes: CorteConSaldo[];
  /** Lo que ya pasó su fecha límite, de todos los cortes cerrados. */
  saldo_vencido_centavos: number;
  /**
   * El pago pendiente más cercano que todavía no vence: de un corte cerrado si
   * queda alguno al corriente, si no del corte en curso. Nulo si no se debe nada.
   */
  proximo_pago_centavos: number | null;
  proximo_pago_fecha: string | null;
  proximo_pago_dias: number | null;
  proximo_pago_es_corte_en_curso: boolean;
  deuda_utilizada_centavos: number;
  credito_disponible_centavos: number;
  porcentaje_utilizacion: number;
  nivel_alerta: NivelAlerta;
}

export interface CorteConSaldo {
  fecha_corte: string;
  fecha_limite_pago: string;
  saldo_centavos: number;
  vencido: boolean;
}

export interface MovimientoDelPeriodo {
  tipo: "gasto" | "mensualidad_msi" | "pago";
  fecha: string;
  descripcion: string;
  monto_centavos: number;
  referencia_id: number;
  /** El gasto nació de una plantilla de gasto fijo. Cuenta igual que los demás. */
  es_recurrente: boolean;
}

export interface DetallePeriodo {
  tarjeta_id: number;
  fecha_corte: string;
  inicio_periodo: string;
  fecha_limite_pago: string;
  gastos: MovimientoDelPeriodo[];
  mensualidades: MovimientoDelPeriodo[];
  pagos: MovimientoDelPeriodo[];
  total_gastos_centavos: number;
  total_mensualidades_centavos: number;
  total_pagos_centavos: number;
  /** Lo que el corte facturó: la suma exacta de los movimientos que trae el detalle. */
  total_cargado_centavos: number;
  /** En qué se fue lo que carga al corte. No cuenta los pagos: son abonos, no gasto. */
  por_etiqueta: GastoPorEtiqueta[];
}

export interface Gasto {
  id: number;
  fecha: string;
  descripcion: string;
  monto_centavos: number;
  metodo_pago: MetodoPago;
  tarjeta_id: number | null;
  tarjeta_alias: string | null;
  /** De dónde salió el dinero. Nulo con crédito o sin cuenta. */
  cuenta_id: number | null;
  gasto_recurrente_id: number | null;
  etiquetas: Etiqueta[];
}

/** Una descripción usada antes, con lo que llevaba ese gasto (sin la fecha). */
export interface DescripcionReciente {
  descripcion: string;
  metodo_pago: MetodoPago;
  tarjeta_id: number | null;
  etiquetas: number[];
  monto_centavos: number;
}

export interface GastoEntrada {
  fecha: string;
  descripcion: string;
  monto_centavos: number;
  metodo_pago: MetodoPago;
  tarjeta_id?: number | null;
  /**
   * Al editar, ausente deja la cuenta como está y `null` la quita. Con crédito no
   * se manda: la compra no sale de ninguna cuenta.
   */
  cuenta_id?: number | null;
  etiquetas: number[];
}

export interface FiltrosGastos {
  desde?: string;
  hasta?: string;
  etiquetas?: number[];
  metodo_pago?: MetodoPago;
  tarjeta_id?: number;
  monto_min_centavos?: number;
  monto_max_centavos?: number;
  texto?: string;
  orden?: OrdenMovimientos;
  direccion?: "asc" | "desc";
  pagina?: number;
  por_pagina?: number;
}

/** Columnas por las que se ordenan los listados de gastos e ingresos. */
export type OrdenMovimientos = "fecha" | "descripcion" | "monto";

// ----------------------------------------------------------------- cuentas

export type TipoCuenta = "debito" | "ahorro" | "efectivo";

export interface Cuenta {
  id: number;
  nombre: string;
  banco: string;
  tipo: TipoCuenta;
  color: string;
  activa: boolean;
  principal: boolean;
  saldo_inicial_centavos: number;
  fecha_saldo_inicial: string | null;
  /** Calculado con todos sus movimientos al cierre de hoy. Puede ser negativo. */
  saldo_centavos: number;
  /** Presentes solo en las de ahorro. */
  tasa_anual_bps: number | null;
  periodicidad_abono: PeriodicidadAbono | null;
  dia_rendimiento: number | null;
}

export type OrigenMovimiento =
  | "ingreso"
  | "gasto"
  | "pago_tarjeta"
  | "pago_credito"
  | "abono_credito"
  | "entrada"
  | "salida"
  | "rendimiento"
  | "ajuste_a_favor"
  | "ajuste_en_contra";

/** Un renglón del historial de una cuenta, venga de la tabla que venga. */
export interface MovimientoHistorial {
  /** Identificador dentro de su origen: dos orígenes pueden repetir número. */
  id: number;
  origen: OrigenMovimiento;
  fecha: string;
  descripcion: string;
  sentido: "entrada" | "salida";
  monto_centavos: number;
  transferencia: string | null;
  /** La otra cuenta de una transferencia, o «Fuera de mis cuentas». */
  contraparte: string;
}

export interface CuentaEntrada {
  nombre: string;
  banco?: string;
  tipo: TipoCuenta;
  color?: string;
  saldo_inicial_centavos?: number;
  fecha_saldo_inicial?: string | null;
  principal?: boolean;
  tasa_anual_bps?: number;
  periodicidad_abono?: PeriodicidadAbono;
  dia_rendimiento?: number;
}

/** El tipo no se edita; lo que no se manda no cambia. */
export type CuentaEdicion = Partial<Omit<CuentaEntrada, "tipo">> & { activa?: boolean };

/** Nulo en un extremo significa «Fuera de mis cuentas». */
export interface TransferenciaCrear {
  origen_id: number | null;
  destino_id: number | null;
  fecha: string;
  monto_centavos: number;
  nota?: string;
}

export interface AjusteCrear {
  saldo_banco_centavos: number;
  /** Sin fecha, el ajuste es de hoy. */
  fecha?: string;
}

/** Lo que haría la API al eliminar una cuenta: con movimientos o referencias, desactivarla. */
export interface EliminacionCuenta {
  accion: "borrar" | "desactivar";
}

/** Lo que hay hoy en una cuenta activa, tal como lo trae el Panel. */
export interface SaldoDeCuenta {
  id: number;
  nombre: string;
  tipo: TipoCuenta;
  color: string;
  saldo_centavos: number;
}

// ------------------------------------------------------------------ ahorro

/** Los mismos tipos que guarda la cuenta: meter o sacar dinero es una transferencia. */
export type TipoMovimientoAhorro =
  | "entrada"
  | "salida"
  | "rendimiento"
  | "ajuste_a_favor"
  | "ajuste_en_contra";

export interface MovimientoAhorro {
  id: number;
  fecha: string;
  tipo: TipoMovimientoAhorro;
  monto_centavos: number;
  nota: string;
  /** Presente solo en los rendimientos confirmados: el ingreso que se creó con él. */
  ingreso_id: number | null;
}

/** Cada cuánto abona el banco. A diario el interés compone; al mes, no. */
export type PeriodicidadAbono = "mensual" | "diario";

export interface CajaAhorro {
  id: number;
  nombre: string;
  banco: string;
  tasa_anual_bps: number;
  periodicidad_abono: PeriodicidadAbono;
  dia_rendimiento: number;
  color: string;
  activa: boolean;
  ultimo_rendimiento: string | null;
  /** Suma de sus movimientos. No se guarda: se calcula. */
  saldo_centavos: number;
  total_aportado_centavos: number;
  total_retirado_centavos: number;
  total_rendimiento_centavos: number;
  /** Lo que rendiría el saldo actual el próximo mes, ya con el ISR descontado. */
  rendimiento_mensual_estimado_centavos: number;
  /** Lo generado desde el último cierre y aún sin confirmar. Solo en abono diario. */
  rendimiento_en_curso_centavos: number;
  rendimiento_en_curso_desde: string | null;
  /** Lo registrado más lo que el banco ya abonó sin capturar: lo que hay hoy allá. */
  saldo_estimado_centavos: number;
  movimientos: MovimientoAhorro[];
}

export interface RendimientoPendiente {
  caja_ahorro_id: number;
  caja_nombre: string;
  fecha: string;
  saldo_base_centavos: number;
  bruto_centavos: number;
  isr_centavos: number;
  neto_centavos: number;
}

export interface ResumenAhorro {
  cajas: CajaAhorro[];
  saldo_total_centavos: number;
  rendimiento_mensual_estimado_centavos: number;
  rendimiento_en_curso_total_centavos: number;
  saldo_estimado_total_centavos: number;
  pendientes: RendimientoPendiente[];
  tasa_isr_bps: number;
}


// --------------------------------------------------------------- simulador

export interface MesSimulado {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  ingresos_registrados_centavos: number;
  ingresos_proyectados_centavos: number;
  rendimientos_centavos: number;
  salidas_registradas_centavos: number;
  salidas_proyectadas_centavos: number;
  total_entra_centavos: number;
  total_sale_centavos: number;
  /** Lo que sobra o falta ese mes por sí solo. */
  disponible_centavos: number;
  /** La suma corrida desde hoy. */
  acumulado_centavos: number;
}

export interface Simulacion {
  hoy: string;
  meses: MesSimulado[];
  /** Colchón guardado en cajas. No entra en el flujo del mes. */
  saldo_en_ahorro_centavos: number;
  peor_mes: string;
  meses_en_negativo: number;
  tasa_isr_bps: number;
  /** Sin nómina ni ingresos fijos activos, la proyección no incluye ingresos futuros. */
  tiene_ingresos_recurrentes: boolean;
}

export interface FiltrosIngresos {
  tipo?: TipoIngreso;
  desde?: string;
  hasta?: string;
  texto?: string;
  orden?: OrdenMovimientos;
  direccion?: "asc" | "desc";
  pagina?: number;
  por_pagina?: number;
}

export interface PaginaIngresos {
  total: number;
  pagina: number;
  por_pagina: number;
  elementos: Ingreso[];
  /** Suma de **todo** el filtro, no solo de la página que se está viendo. */
  total_centavos: number;
}

export interface PaginaGastos {
  total: number;
  pagina: number;
  por_pagina: number;
  elementos: Gasto[];
  /** Suma de **todo** el filtro, no solo de la página que se está viendo. */
  total_centavos: number;
}

export interface Ingreso {
  id: number;
  fecha: string;
  tipo: TipoIngreso;
  monto_centavos: number;
  descripcion: string;
  cuenta_id: number | null;
  ingreso_recurrente_id: number | null;
}

export interface IngresoEntrada {
  fecha: string;
  tipo: TipoIngreso;
  monto_centavos: number;
  descripcion: string;
  /** Ausente deja la cuenta como está y `null` la quita. Un rendimiento no la lleva. */
  cuenta_id?: number | null;
}

export interface Mensualidad {
  id: number;
  numero: number;
  monto_centavos: number;
  fecha_corte: string;
  pagada: boolean;
  fecha_pago: string | null;
  pago_tarjeta_id: number | null;
}

export interface CompraMSI {
  id: number;
  tarjeta_id: number;
  tarjeta_alias: string | null;
  descripcion: string;
  monto_total_centavos: number;
  num_meses: number;
  fecha_compra: string;
  estado: EstadoCompra;
  etiquetas: Etiqueta[];
  mensualidad_centavos: number;
  mensualidades_pagadas: number;
  saldo_pendiente_centavos: number;
  total_pagado_centavos: number;
  fecha_liquidacion: string | null;
  mensualidades: Mensualidad[];
}

export interface CompraMSIEntrada {
  tarjeta_id: number;
  descripcion: string;
  monto_total_centavos: number;
  num_meses: number;
  fecha_compra: string;
  meses_pagados: number;
  etiquetas: number[];
}

export interface CompromisoMensual {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  total_centavos: number;
  cantidad_mensualidades: number;
}

export interface ProyeccionMSI {
  meses: CompromisoMensual[];
  total_comprometido_centavos: number;
  saldo_pendiente_total_centavos: number;
}

export interface PagoTarjeta {
  id: number;
  tarjeta_id: number;
  fecha: string;
  monto_centavos: number;
  nota: string;
  cuenta_id: number | null;
  mensualidades_cubiertas: number;
}

export interface IngresoRecurrente {
  id: number;
  descripcion: string;
  tipo: TipoIngreso;
  monto_centavos: number;
  /** Monto de la segunda quincena, cuando difiere del de la primera. */
  monto_centavos_2: number | null;
  periodicidad: "quincenal" | "mensual";
  dia_pago_1: number;
  dia_pago_2: number | null;
  fecha_inicio: string;
  ultima_confirmacion: string | null;
  activa: boolean;
  cuenta_id: number | null;
  proxima_ocurrencia: string | null;
}

export interface GastoRecurrente {
  id: number;
  descripcion: string;
  monto_centavos: number;
  periodicidad: "mensual" | "bimestral" | "anual";
  dia_cobro: number;
  mes_ancla: number | null;
  metodo_pago: MetodoPago;
  tarjeta_id: number | null;
  etiqueta_id: number | null;
  etiqueta_nombre: string | null;
  etiqueta_color: string | null;
  fecha_inicio: string;
  ultima_confirmacion: string | null;
  activa: boolean;
  cuenta_id: number | null;
  proxima_ocurrencia: string | null;
}

// ------------------------------------------------------------------- créditos

export type TipoCredito = "nomina" | "automotriz" | "personal" | "hipotecario";
export type FormaPagoCredito = "descuento_nomina" | "debito" | "efectivo";
export type PeriodicidadCredito = "quincenal" | "mensual";

export interface PagoCredito {
  id: number;
  numero: number;
  monto_centavos: number;
  /** Nulos cuando el crédito se registró sin tasa. */
  capital_centavos: number | null;
  interes_centavos: number | null;
  saldo_despues_centavos: number | null;
  fecha_programada: string;
  pagado: boolean;
  fecha_pago: string | null;
  cuenta_id: number | null;
}

export type ModoAbono = "reducir_plazo" | "reducir_mensualidad";

export interface AbonoCredito {
  id: number;
  fecha: string;
  monto_centavos: number;
  modo: ModoAbono;
  cuenta_id: number | null;
}

export interface AbonoEntrada {
  monto_centavos: number;
  modo: ModoAbono;
  fecha: string;
  /** Ausente, la cuenta de pago del crédito; `null`, ninguna. */
  cuenta_id?: number | null;
}

/** Cómo queda el crédito si se registra el abono; no guarda nada. */
export interface SimulacionAbono {
  num_pagos_restantes: number;
  pago_centavos: number;
  fecha_liquidacion: string;
  interes_ahorrado_centavos: number;
}

export interface Credito {
  id: number;
  descripcion: string;
  tipo: TipoCredito;
  institucion: string;
  monto_original_centavos: number;
  num_pagos: number;
  pago_centavos: number;
  /** Tasa anual en puntos base: 1250 = 12.50 %. */
  tasa_anual_bps: number | null;
  periodicidad: PeriodicidadCredito;
  fecha_primer_pago: string;
  dia_pago_1: number;
  dia_pago_2: number | null;
  forma_pago: FormaPagoCredito;
  /** Cuenta de la que habitualmente sale el pago del crédito. */
  cuenta_pago_id: number | null;
  estado: "activo" | "liquidado";
  etiqueta: Etiqueta | null;
  pagos_realizados: number;
  saldo_pendiente_centavos: number;
  total_pagado_centavos: number;
  total_a_pagar_centavos: number;
  interes_total_centavos: number;
  capital_pendiente_centavos: number | null;
  porcentaje_avance: number;
  fecha_liquidacion: string | null;
  proximo_pago_fecha: string | null;
  proximo_pago_centavos: number | null;
  pagos_vencidos: number;
  descuenta_de_nomina: boolean;
  pagos: PagoCredito[];
  /** Ordenados por (fecha, id): el último es el único que se puede borrar. */
  abonos: AbonoCredito[];
}

export interface CreditoEntrada {
  descripcion: string;
  tipo: TipoCredito;
  institucion: string;
  monto_original_centavos: number;
  num_pagos: number;
  pago_centavos: number;
  tasa_anual_bps: number | null;
  periodicidad: PeriodicidadCredito;
  fecha_primer_pago: string;
  dia_pago_1: number;
  dia_pago_2: number | null;
  forma_pago: FormaPagoCredito;
  pagos_realizados: number;
  etiqueta_id: number | null;
  cuenta_pago_id?: number | null;
}

export interface CompromisoCredito {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  total_centavos: number;
  cantidad_pagos: number;
}

export interface ProyeccionCreditos {
  meses: CompromisoCredito[];
  total_comprometido_centavos: number;
  saldo_pendiente_total_centavos: number;
  capital_pendiente_total_centavos: number;
}

export interface SimulacionPago {
  pago_sugerido_centavos: number;
  total_a_pagar_centavos: number;
  interes_total_centavos: number;
}

export interface SimulacionMSI {
  primera_mensualidad_centavos: number;
  demas_mensualidades_centavos: number;
  num_meses: number;
}

export interface IngresoRecurrenteEntrada {
  descripcion: string;
  tipo: TipoIngreso;
  monto_centavos: number;
  monto_centavos_2?: number | null;
  periodicidad: "quincenal" | "mensual";
  dia_pago_1: number;
  dia_pago_2: number | null;
  fecha_inicio: string;
  cuenta_id?: number | null;
}

export interface GastoRecurrenteEntrada {
  descripcion: string;
  monto_centavos: number;
  periodicidad: "mensual" | "bimestral" | "anual";
  dia_cobro: number;
  mes_ancla: number | null;
  metodo_pago: MetodoPago;
  tarjeta_id: number | null;
  etiqueta_id: number | null;
  fecha_inicio: string;
  cuenta_id?: number | null;
}

/** Un movimiento capturado a mano que parece ser la misma ocurrencia. */
export interface MovimientoParecido {
  id: number;
  fecha: string;
  descripcion: string;
  monto_centavos: number;
}

export interface OcurrenciaPendiente {
  recurrente_id: number;
  descripcion: string;
  fecha: string;
  monto_sugerido_centavos: number;
  dias_de_retraso: number;
  /** Si ya se capturó a mano algo que parece esto: confirmarlo lo duplicaría. */
  parecido: MovimientoParecido | null;
}

export interface PendientesRecurrentes {
  ingresos: OcurrenciaPendiente[];
  gastos: OcurrenciaPendiente[];
  total_ingresos_centavos: number;
  total_gastos_centavos: number;
}

export interface Presupuesto {
  etiqueta_id: number;
  etiqueta_nombre: string;
  etiqueta_color: string;
  anio: number;
  mes: number;
  monto_centavos: number;
  gastado_centavos: number;
  disponible_centavos: number;
  porcentaje: number;
  nivel_alerta: NivelPresupuesto;
}

export interface ResumenPresupuestos {
  anio: number;
  mes: number;
  presupuestos: Presupuesto[];
  total_presupuestado_centavos: number;
  total_gastado_centavos: number;
  /** Avance del mes completo, con los mismos umbrales configurados que cada etiqueta. */
  porcentaje_total: number;
  nivel_alerta: NivelPresupuesto;
  /** Indica si hay presupuestos del mes anterior disponibles para copiar. */
  hay_mes_anterior: boolean;
}

export interface CumplimientoMes {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  presupuestado_centavos: number;
  gastado_centavos: number;
  cumplido: boolean;
}

export interface Aportacion {
  id: number;
  fecha: string;
  monto_centavos: number;
  nota: string;
}

export interface Meta {
  id: number;
  nombre: string;
  monto_objetivo_centavos: number;
  fecha_objetivo: string | null;
  estado: EstadoMeta;
  total_aportado_centavos: number;
  restante_centavos: number;
  porcentaje: number;
  meses_restantes: number | null;
  ritmo_mensual_sugerido_centavos: number | null;
  aportaciones: Aportacion[];
}

/**
 * Resumen del mes. `gastos_centavos` incluye cosas que no están en la pantalla de
 * gastos, por eso viene desglosado en los cuatro componentes que lo suman.
 */
export interface ResumenDelMes {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  ingresos_centavos: number;
  gastos_centavos: number;
  gastos_directos_centavos: number;
  mensualidades_msi_centavos: number;
  pagos_credito_centavos: number;
  abonos_credito_centavos: number;
  balance_centavos: number;
  ingresos_mes_anterior_centavos: number;
  gastos_mes_anterior_centavos: number;
  variacion_gastos_porcentaje: number | null;
  variacion_ingresos_porcentaje: number | null;
}

export interface GastoPorEtiqueta {
  etiqueta_id: number | null;
  nombre: string;
  color: string;
  total_centavos: number;
  porcentaje: number;
}

export interface PuntoEvolucion {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  ingresos_centavos: number;
  gastos_centavos: number;
  balance_centavos: number;
}

export interface PagoProximo {
  tarjeta_id: number;
  tarjeta_alias: string;
  color: string;
  fecha_limite_pago: string;
  dias_restantes: number;
  monto_centavos: number;
  /** Verdadero cuando lo que se debe viene de un corte ya cerrado. */
  es_saldo_anterior: boolean;
  /** El corte del que viene, cuando es uno ya cerrado. */
  fecha_corte: string | null;
  vencido: boolean;
}

/** Un pago de crédito sin registrar que vence este mes o el siguiente. */
export interface PagoCreditoProximo {
  credito_id: number;
  descripcion: string;
  institucion: string;
  numero: number;
  num_pagos: number;
  fecha_programada: string;
  dias_restantes: number;
  monto_centavos: number;
  /** Se descuenta del sueldo: se muestra, pero no se suma a lo que hay que apartar. */
  descuenta_de_nomina: boolean;
}

export type OrigenDelGasto = "gasto" | "msi" | "credito" | "abono_credito";

export interface MovimientoDelGasto {
  origen: OrigenDelGasto;
  /** Cuándo ocurrió: la compra, o el corte al que carga la mensualidad. */
  fecha: string;
  /** Cuándo sale el dinero. Es la que sitúa el movimiento en su mes. */
  fecha_pago: string;
  descripcion: string;
  detalle: string;
  monto_centavos: number;
}

export interface MovimientoDeIngreso {
  fecha: string;
  descripcion: string;
  detalle: string;
  monto_centavos: number;
}

/** Ingreso por ingreso de lo que suma la cifra del mes. */
export interface DetalleIngresosDelMes {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  total_centavos: number;
  movimientos: MovimientoDeIngreso[];
}

/** Renglón por renglón de lo que suma el gasto de un mes. Se pide aparte del panel. */
export interface DetalleGastoDelMes {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  total_centavos: number;
  movimientos: MovimientoDelGasto[];
}

export interface Dashboard {
  hoy: string;
  /** Siempre de hoy, aunque se consulte otro mes. Solo cuentas activas. */
  cuentas: SaldoDeCuenta[];
  dinero_disponible_centavos: number;
  resumen: ResumenDelMes;
  gastos_por_etiqueta: GastoPorEtiqueta[];
  evolucion: PuntoEvolucion[];
  tarjetas: ResumenTarjeta[];
  pagos_proximos: PagoProximo[];
  pagos_creditos_proximos: PagoCreditoProximo[];
  compromisos_msi: CompromisoMensual[];
  compromisos_creditos: CompromisoCredito[];
  creditos: Credito[];
  ingresos_pendientes: OcurrenciaPendiente[];
  gastos_pendientes: OcurrenciaPendiente[];
  presupuestos_criticos: Presupuesto[];
  metas: Meta[];
  aviso_respaldo: EstadoRespaldo;
}

export interface EstadoRespaldo {
  /** ISO; nulo si nunca se hizo un respaldo desde la aplicación. */
  ultimo_respaldo: string | null;
  dias_desde_el_ultimo: number | null;
  aviso_activo: boolean;
  pospuesto_hasta: string | null;
  /** Si el Panel muestra hoy el aviso. Lo decide el servidor con la fecha de México. */
  toca_recordar: boolean;
}

/** Lo que entrega `/exportar/mis-datos` y lo que recibe la restauración. */
export interface CopiaDeDatos {
  version: number;
  generado_el: string;
  tablas: Record<string, Record<string, unknown>[]>;
}

export interface ResultadoRestauracion {
  tablas: Record<string, number>;
  generado_el: string;
}

export interface Configuracion {
  umbral_utilizacion_medio: number;
  umbral_utilizacion_alto: number;
  umbral_presupuesto_alerta: number;
  umbral_presupuesto_excedido: number;
  /** Retención sobre el capital ahorrado, en puntos base anuales. 50 = 0.50 %. */
  tasa_isr_ahorro_bps: number;
}

// ------------------------------------------------------------- apps conectadas

export type PermisoConexion = "gastos:leer" | "gastos:escribir" | "gastos:borrar";

/** Lo que una app pide al conectarse; `vence_en` es un instante con zona. */
export interface SolicitudConexion {
  id: string;
  /** El identificador con que la app se registró (o la URL de su documento de metadatos). */
  client_id?: string;
  cliente: { nombre: string; redirect_uri: string };
  permisos: string[];
  vence_en: string;
}

/** A dónde vuelve el navegador tras aceptar o rechazar: la da el Worker, nunca se arma aquí. */
export interface DecisionConexion {
  redireccion: string;
}

export interface Conexion {
  grant_id: string;
  cliente: string;
  permisos: PermisoConexion[];
  creada_en: string;
  ultimo_uso: string | null;
}

/** Una escritura o un borrado que hizo una app conectada; no guarda montos ni textos. */
export interface ActividadMcp {
  /** Clave estable de la fila. */
  id: number;
  creada_en: string;
  cliente: string;
  herramienta: string;
  metodo: "POST" | "PUT" | "DELETE";
  tipo: string;
  registro_id: number | null;
}
