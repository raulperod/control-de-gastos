/** Funciones de acceso a cada recurso de la API, tipadas. */

import type {
  AbonoEntrada,
  AjusteCrear,
  CajaAhorro,
  CompraMSI,
  CompraMSIEntrada,
  Configuracion,
  CopiaDeDatos,
  Credito,
  CreditoEntrada,
  CumplimientoMes,
  Cuenta,
  CuentaEdicion,
  CuentaEntrada,
  Dashboard,
  EstadoRespaldo,
  DescripcionReciente,
  EliminacionCuenta,
  DetalleGastoDelMes,
  DetalleIngresosDelMes,
  DetallePeriodo,
  Etiqueta,
  FiltrosGastos,
  FiltrosIngresos,
  Gasto,
  GastoEntrada,
  GastoPorEtiqueta,
  GastoRecurrente,
  GastoRecurrenteEntrada,
  Ingreso,
  ResultadoRestauracion,
  IngresoEntrada,
  IngresoRecurrente,
  IngresoRecurrenteEntrada,
  Meta,
  ModoAbono,
  MovimientoHistorial,
  PaginaIngresos,
  PaginaGastos,
  PagoTarjeta,
  PendientesRecurrentes,
  ProyeccionCreditos,
  ProyeccionMSI,
  RendimientoPendiente,
  ResumenAhorro,
  ResumenPresupuestos,
  ResumenTarjeta,
  Simulacion,
  SimulacionAbono,
  SimulacionMSI,
  SimulacionPago,
  Tarjeta,
  TransferenciaCrear,
} from "../tipos";
import { api } from "./cliente";

export const etiquetasApi = {
  listar: (incluirInactivas = false) =>
    api.obtener<Etiqueta[]>("/etiquetas", { incluir_inactivas: incluirInactivas }),
  crear: (datos: { nombre: string; color: string }) =>
    api.crear<Etiqueta>("/etiquetas", datos),
  actualizar: (
    id: number,
    datos: { nombre?: string; color?: string; activa?: boolean },
  ) => api.reemplazar<Etiqueta>(`/etiquetas/${id}`, datos),
};

export const gastosApi = {
  listar: (filtros: FiltrosGastos) =>
    api.obtener<PaginaGastos>("/gastos", filtros as Record<string, unknown>),
  crear: (datos: GastoEntrada) => api.crear<Gasto>("/gastos", datos),
  actualizar: (id: number, datos: GastoEntrada) =>
    api.reemplazar<Gasto>(`/gastos/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/gastos/${id}`),
  descripcionesRecientes: () =>
    api.obtener<DescripcionReciente[]>("/gastos/descripciones-recientes"),
};

export const ingresosApi = {
  listar: (filtros: FiltrosIngresos) =>
    api.obtener<PaginaIngresos>("/ingresos", filtros as Record<string, unknown>),
  crear: (datos: IngresoEntrada) => api.crear<Ingreso>("/ingresos", datos),
  actualizar: (id: number, datos: IngresoEntrada) =>
    api.reemplazar<Ingreso>(`/ingresos/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/ingresos/${id}`),
};

export const tarjetasApi = {
  listar: (incluirInactivas = false) =>
    api.obtener<Tarjeta[]>("/tarjetas", { incluir_inactivas: incluirInactivas }),
  resumenDeTodas: () => api.obtener<ResumenTarjeta[]>("/tarjetas/resumen"),
  resumen: (id: number) => api.obtener<ResumenTarjeta>(`/tarjetas/${id}/resumen`),
  crear: (datos: Omit<Tarjeta, "id" | "activa" | "cuenta_pago_id"> & { cuenta_pago_id?: number | null }) => api.crear<Tarjeta>("/tarjetas", datos),
  actualizar: (
    id: number,
    datos: Partial<Tarjeta> & { reprogramar_mensualidades_pendientes?: boolean },
  ) => api.reemplazar<Tarjeta>(`/tarjetas/${id}`, datos),
  detallePeriodo: (id: number, fechaCorte: string) =>
    api.obtener<DetallePeriodo>(`/tarjetas/${id}/periodos/${fechaCorte}`),
  listarPagos: (id: number) => api.obtener<PagoTarjeta[]>(`/tarjetas/${id}/pagos`),
  registrarPago: (
    id: number,
    datos: {
      fecha: string;
      monto_centavos: number;
      nota?: string;
      /** Ausente, la cuenta de pago de la tarjeta; `null`, ninguna. */
      cuenta_id?: number | null;
      marcar_mensualidades_del_corte?: boolean;
      fecha_corte?: string | null;
      /** Marca las mensualidades MSI de todos los cortes hasta esa fecha. No se
          combina con los dos campos anteriores: el servidor lo rechaza. */
      marcar_mensualidades_hasta?: string | null;
    },
  ) => api.crear<PagoTarjeta>(`/tarjetas/${id}/pagos`, datos),
  eliminarPago: (pagoId: number) => api.eliminar(`/tarjetas/pagos/${pagoId}`),
};

export const msiApi = {
  listar: (opciones: { solo_activas?: boolean; tarjeta_id?: number } = {}) =>
    api.obtener<CompraMSI[]>("/msi", opciones),
  obtener: (id: number) => api.obtener<CompraMSI>(`/msi/${id}`),
  crear: (datos: CompraMSIEntrada) => api.crear<CompraMSI>("/msi", datos),
  actualizar: (
    id: number,
    datos: {
      descripcion?: string;
      etiquetas?: number[];
      tarjeta_id?: number;
      monto_total_centavos?: number;
      num_meses?: number;
      fecha_compra?: string;
    },
  ) => api.reemplazar<CompraMSI>(`/msi/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/msi/${id}`),
  liquidar: (id: number, fecha: string) =>
    api.crear<CompraMSI>(`/msi/${id}/liquidar`, { fecha }),
  pagarMensualidad: (mensualidadId: number, fecha: string) =>
    api.crearConParametros<CompraMSI>(`/msi/mensualidades/${mensualidadId}/pagar`, {
      fecha,
    }),
  despagarMensualidad: (mensualidadId: number) =>
    api.crearConParametros<CompraMSI>(`/msi/mensualidades/${mensualidadId}/despagar`),
  proyeccion: (meses = 12) => api.obtener<ProyeccionMSI>("/msi/proyeccion", { meses }),
  simular: (montoTotalCentavos: number, numMeses: number) =>
    api.obtener<SimulacionMSI>("/msi/simular", {
      monto_total_centavos: montoTotalCentavos,
      num_meses: numMeses,
    }),
};

export const creditosApi = {
  listar: (soloActivos = false) =>
    api.obtener<Credito[]>("/creditos", { solo_activos: soloActivos }),
  obtener: (id: number) => api.obtener<Credito>(`/creditos/${id}`),
  crear: (datos: CreditoEntrada) => api.crear<Credito>("/creditos", datos),
  actualizar: (
    id: number,
    datos: {
      descripcion?: string;
      institucion?: string;
      etiqueta_id?: number | null;
      cuenta_pago_id?: number | null;
    },
  ) => api.reemplazar<Credito>(`/creditos/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/creditos/${id}`),
  proyeccion: (meses = 12) =>
    api.obtener<ProyeccionCreditos>("/creditos/proyeccion", { meses }),
  simular: (
    montoCentavos: number,
    numPagos: number,
    tasaAnualBps: number,
    periodicidad: string,
  ) =>
    api.obtener<SimulacionPago>("/creditos/simular", {
      monto_original_centavos: montoCentavos,
      num_pagos: numPagos,
      tasa_anual_bps: tasaAnualBps,
      periodicidad,
    }),
  liquidar: (id: number, fecha: string) =>
    api.crear<Credito>(`/creditos/${id}/liquidar`, { fecha }),
  /**
   * `cuenta` ausente deja que el servidor use la habitual del crédito; `null` pide
   * «Sin cuenta». Nunca viajan las dos cosas a la vez.
   */
  pagar: (pagoId: number, fecha: string, cuenta?: number | null) =>
    api.crearConParametros<Credito>(`/creditos/pagos/${pagoId}/pagar`, {
      fecha,
      ...(typeof cuenta === "number" ? { cuenta_id: cuenta } : {}),
      ...(cuenta === null ? { sin_cuenta: true } : {}),
    }),
  despagar: (pagoId: number) =>
    api.crear<Credito>(`/creditos/pagos/${pagoId}/despagar`, {}),
  simularAbono: (id: number, montoCentavos: number, modo: ModoAbono, fecha: string) =>
    api.obtener<SimulacionAbono>(`/creditos/${id}/simular-abono`, {
      monto_centavos: montoCentavos,
      modo,
      fecha,
    }),
  abonar: (id: number, datos: AbonoEntrada) =>
    api.crear<Credito>(`/creditos/${id}/abonos`, datos),
  borrarUltimoAbono: (id: number) =>
    api.eliminar<Credito>(`/creditos/${id}/abonos/ultimo`),
  marcarAtrasados: (id: number, fecha?: string) =>
    api.crearConParametros<{ marcados: number; total_centavos: number }>(
      `/creditos/${id}/pagos-atrasados`,
      { fecha },
    ),
};

export const recurrentesApi = {
  listarIngresos: (incluirInactivas = false) =>
    api.obtener<IngresoRecurrente[]>("/ingresos-recurrentes", {
      incluir_inactivas: incluirInactivas,
    }),
  crearIngreso: (datos: IngresoRecurrenteEntrada) =>
    api.crear<IngresoRecurrente>("/ingresos-recurrentes", datos),
  actualizarIngreso: (
    id: number,
    datos: {
      descripcion?: string;
      monto_centavos?: number;
      monto_centavos_2?: number | null;
      activa?: boolean;
      /** Ausente la deja como está; `null` la quita. */
      cuenta_id?: number | null;
    },
  ) => api.reemplazar<IngresoRecurrente>(`/ingresos-recurrentes/${id}`, datos),
  eliminarIngreso: (id: number) => api.eliminar(`/ingresos-recurrentes/${id}`),
  confirmarIngreso: (id: number, datos: { fecha: string; monto_centavos: number }) =>
    api.crear<Ingreso>(`/ingresos-recurrentes/${id}/confirmar`, datos),
  omitirIngreso: (id: number, fecha: string) =>
    api.crear<void>(`/ingresos-recurrentes/${id}/omitir`, { fecha }),

  listarGastos: (incluirInactivas = false) =>
    api.obtener<GastoRecurrente[]>("/gastos-recurrentes", {
      incluir_inactivas: incluirInactivas,
    }),
  crearGasto: (datos: GastoRecurrenteEntrada) =>
    api.crear<GastoRecurrente>("/gastos-recurrentes", datos),
  actualizarGasto: (
    id: number,
    datos: {
      descripcion?: string;
      monto_centavos?: number;
      /** Ausente la deja como está; `null` la quita. */
      etiqueta_id?: number | null;
      activa?: boolean;
      /** Ausente la deja como está; `null` la quita. */
      cuenta_id?: number | null;
    },
  ) => api.reemplazar<GastoRecurrente>(`/gastos-recurrentes/${id}`, datos),
  eliminarGasto: (id: number) => api.eliminar(`/gastos-recurrentes/${id}`),
  confirmarGasto: (id: number, datos: { fecha: string; monto_centavos: number }) =>
    api.crear<Gasto>(`/gastos-recurrentes/${id}/confirmar`, datos),
  omitirGasto: (id: number, fecha: string) =>
    api.crear<void>(`/gastos-recurrentes/${id}/omitir`, { fecha }),

  pendientes: () => api.obtener<PendientesRecurrentes>("/recurrentes/pendientes"),
  comprometido: (anio: number, mes: number) =>
    api.obtener<{ total_centavos: number }>("/recurrentes/comprometido", { anio, mes }),
};

export const presupuestosApi = {
  obtenerMes: (anio: number, mes: number) =>
    api.obtener<ResumenPresupuestos>("/presupuestos", { anio, mes }),
  guardarMes: (
    anio: number,
    mes: number,
    presupuestos: { etiqueta_id: number; monto_centavos: number }[],
  ) => api.reemplazar<ResumenPresupuestos>("/presupuestos", { anio, mes, presupuestos }),
  copiarMesAnterior: (anio: number, mes: number) =>
    api.crear<ResumenPresupuestos>("/presupuestos/copiar-mes-anterior", { anio, mes }),
  historico: (anio: number, mes: number, meses = 12) =>
    api.obtener<CumplimientoMes[]>("/presupuestos/historico", { anio, mes, meses }),
  gastoPorEtiqueta: (anio: number, mes: number) =>
    api.obtener<GastoPorEtiqueta[]>("/presupuestos/gasto-por-etiqueta", { anio, mes }),
};

export const metasApi = {
  listar: (incluirArchivadas = false) =>
    api.obtener<Meta[]>("/metas", { incluir_archivadas: incluirArchivadas }),
  crear: (datos: {
    nombre: string;
    monto_objetivo_centavos: number;
    fecha_objetivo?: string | null;
  }) => api.crear<Meta>("/metas", datos),
  actualizar: (id: number, datos: Record<string, unknown>) =>
    api.reemplazar<Meta>(`/metas/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/metas/${id}`),
  aportar: (id: number, datos: { fecha: string; monto_centavos: number; nota?: string }) =>
    api.crear<Meta>(`/metas/${id}/aportaciones`, datos),
  eliminarAportacion: (aportacionId: number) =>
    api.eliminar<Meta>(`/metas/aportaciones/${aportacionId}`),
};

/**
 * Lo propio del rendimiento de las cuentas de ahorro. Darlas de alta, editarlas,
 * eliminarlas y mover su dinero se hace con `cuentasApi`.
 */
export const ahorroApi = {
  resumen: () => api.obtener<ResumenAhorro>("/ahorro"),
  generadoHasta: (id: number, hasta: string) =>
    api.obtener<RendimientoPendiente>(`/ahorro/${id}/generado`, { hasta }),
  confirmarRendimiento: (
    id: number,
    datos: { fecha: string; monto_centavos: number },
  ) => api.crear<CajaAhorro>(`/ahorro/${id}/rendimientos`, datos),
};

export const cuentasApi = {
  listar: (incluirInactivas = false) =>
    api.obtener<Cuenta[]>("/cuentas", { incluir_inactivas: incluirInactivas }),
  crear: (datos: CuentaEntrada) => api.crear<Cuenta>("/cuentas", datos),
  actualizar: (id: number, datos: CuentaEdicion) =>
    api.reemplazar<Cuenta>(`/cuentas/${id}`, datos),
  eliminar: (id: number) => api.eliminar(`/cuentas/${id}`),
  eliminacion: (id: number) => api.obtener<EliminacionCuenta>(`/cuentas/${id}/eliminacion`),
  movimientos: (id: number, hasta?: string) =>
    api.obtener<MovimientoHistorial[]>(`/cuentas/${id}/movimientos`, { hasta }),
  ajustar: (id: number, datos: AjusteCrear) =>
    api.crear<Cuenta>(`/cuentas/${id}/ajustes`, datos),
  transferir: (datos: TransferenciaCrear) => api.crear<void>("/cuentas/transferencias", datos),
  eliminarTransferencia: (transferencia: string) =>
    api.eliminar(`/cuentas/transferencias/${transferencia}`),
  eliminarMovimiento: (movimientoId: number) =>
    api.eliminar(`/cuentas/movimientos/${movimientoId}`),
};

export const simuladorApi = {
  simular: (meses: number) => api.obtener<Simulacion>("/simulador", { meses }),
};

export const sistemaApi = {
  /** Sin periodo, el mes en curso. Los pagos se cuentan siempre desde hoy. */
  dashboard: (periodo?: { anio: number; mes: number }) =>
    api.obtener<Dashboard>("/dashboard", periodo),
  detalleGastoDelMes: (anio: number, mes: number) =>
    api.obtener<DetalleGastoDelMes>("/dashboard/gasto-del-mes", { anio, mes }),
  detalleIngresosDelMes: (anio: number, mes: number) =>
    api.obtener<DetalleIngresosDelMes>("/dashboard/ingresos-del-mes", { anio, mes }),
  configuracion: () => api.obtener<Configuracion>("/configuracion"),
  actualizarConfiguracion: (datos: Partial<Configuracion>) =>
    api.reemplazar<Configuracion>("/configuracion", datos),
};

/** Clave de react-query del estado del respaldo; la comparten Ajustes y el aviso del Panel. */
export const CLAVE_RESPALDO = ["respaldo"];

export const respaldoApi = {
  estado: () => api.obtener<EstadoRespaldo>("/respaldo"),
  /** Los datos en claro, para cifrarlos en el navegador. */
  copia: () => api.obtener<CopiaDeDatos>("/exportar/mis-datos"),
  registrar: () => api.crear<EstadoRespaldo>("/respaldo/registrar", {}),
  posponer: () => api.crear<EstadoRespaldo>("/respaldo/posponer", {}),
  cambiarAviso: (activo: boolean) => api.reemplazar<EstadoRespaldo>("/respaldo/aviso", { activo }),
  restaurar: (copia: CopiaDeDatos) =>
    api.crear<ResultadoRestauracion>("/respaldo/restaurar", copia),
};
