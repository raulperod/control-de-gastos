// Lectura del dinero disponible y de la planeación: cuentas y ahorro, presupuestos, metas,
// recurrentes, etiquetas y preferencias, y los simuladores.
import { z } from "zod";
import { aCentavos } from "../moneda";
import {
  type Objeto,
  fecha as fechaVisible,
  listado,
  lista,
  mesDeHoy,
  objeto,
  paginar,
  pesos,
  porcentaje,
  renglones,
  tasa,
} from "../compacto";
import {
  ANOTACIONES_LECTURA,
  anioYMes,
  consulta,
  definir,
  fecha,
  idONombre,
  leer,
  mes,
  monto,
  pagina,
  porPagina,
  requerido,
  tasaEnPuntosBase,
} from "./esquemas";

/** `anio` y `mes` del texto `AAAA-MM`, o del mes en curso. */
const anioMes = (texto?: string) => (texto ? anioYMes(texto) : mesDeHoy());

const verCuentas = definir({
  nombre: "ver_cuentas",
  tipo: "lectura",
  descripcion:
    "Cuentas de débito, ahorro y efectivo. vista «cuentas» (por omisión): cada cuenta con su saldo de hoy. " +
    "vista «movimientos»: el historial de una cuenta hasta una fecha. vista «ahorro»: cajas de ahorro con " +
    "su rendimiento. vista «rendimiento»: lo generado por una caja hasta una fecha, para cotejarlo con el banco.",
  esquema: z.object({
    vista: z.enum(["cuentas", "movimientos", "ahorro", "rendimiento"]).default("cuentas"),
    cuenta: idONombre.optional().describe("Cuenta por id o nombre (vistas movimientos y rendimiento)"),
    hasta: fecha.optional().describe("Fecha límite (AAAA-MM-DD); hoy por omisión"),
    incluir_inactivas: z.boolean().optional(),
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "movimientos" || args.vista === "rendimiento") {
      const id = await ctx.resolver("cuenta", requerido(args.cuenta, "Indica la cuenta (id o nombre)."));
      if (args.vista === "rendimiento") {
        const r = objeto(await leer(ctx, `/api/ahorro/${id}/generado${consulta([["hasta", args.hasta]])}`));
        return {
          texto:
            `${r.caja_nombre} al ${fechaVisible(r.fecha)}: sobre ${pesos(r.saldo_base_centavos)} generó ` +
            `${pesos(r.bruto_centavos)} brutos, ISR ${pesos(r.isr_centavos)}, neto ${pesos(r.neto_centavos)}.`,
          datos: r,
        };
      }
      const movimientos = lista(await leer(ctx, `/api/cuentas/${id}/movimientos${consulta([["hasta", args.hasta]])}`));
      const { pagina: pedazo, aviso } = paginar(movimientos, args.pagina, args.por_pagina);
      return {
        texto: renglones(
          aviso,
          listado(
            pedazo,
            (m) =>
              `${fechaVisible(m.fecha)} · ${m.descripcion} · ${m.sentido === "salida" ? "-" : "+"}${pesos(m.monto_centavos)}` +
              ` · ${m.origen}${m.contraparte ? ` (${m.contraparte})` : ""}`,
            "Sin movimientos.",
          ),
        ),
        datos: { movimientos: pedazo },
      };
    }
    if (args.vista === "ahorro") {
      const a = objeto(await leer(ctx, "/api/ahorro"));
      return {
        texto: renglones(
          `Ahorro total: ${pesos(a.saldo_total_centavos)}; rendimiento mensual estimado ` +
            `${pesos(a.rendimiento_mensual_estimado_centavos)}; ISR ${tasa(a.tasa_isr_bps)}.`,
          listado(
            lista(a.cajas ?? []),
            (c) =>
              `id ${c.id} · ${c.nombre} (${c.banco}) · ${pesos(c.saldo_centavos)} · tasa ${tasa(c.tasa_anual_bps)} · ` +
              `${pesos(c.rendimiento_mensual_estimado_centavos)} al mes`,
            "No hay cajas de ahorro.",
          ),
        ),
        datos: a,
      };
    }
    const cuentas = lista(await leer(ctx, `/api/cuentas${consulta([["incluir_inactivas", args.incluir_inactivas]])}`));
    return {
      texto: listado(
        cuentas,
        (c) =>
          `id ${c.id} · ${c.nombre}${c.banco ? ` (${c.banco})` : ""} · ${c.tipo} · saldo ${pesos(c.saldo_centavos)}` +
          (c.principal ? " · principal" : "") +
          (c.activa === false ? " · inactiva" : ""),
        "No hay cuentas registradas.",
      ),
      datos: { cuentas },
    };
  },
});

const verPresupuestos = definir({
  nombre: "ver_presupuestos",
  tipo: "lectura",
  descripcion:
    "Presupuestos por etiqueta. vista «mes» (por omisión): presupuestado, gastado y disponible de cada " +
    "etiqueta en el mes, con su nivel de alerta. vista «historico»: si se cumplió el presupuesto en los " +
    "meses anteriores. Sin mes, el mes en curso.",
  esquema: z.object({
    vista: z.enum(["mes", "historico"]).default("mes"),
    mes: mes.optional(),
    meses: z.number().int().min(1).max(36).optional().describe("Meses del histórico (1 a 36); 12 por omisión"),
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const { anio, mes: numero } = anioMes(args.mes);
    if (args.vista === "historico") {
      const ruta = `/api/presupuestos/historico${consulta([["anio", anio], ["mes", numero], ["meses", args.meses]])}`;
      const meses = lista(await leer(ctx, ruta));
      return {
        texto: listado(
          meses,
          (m) =>
            `${m.etiqueta_periodo}: gastado ${pesos(m.gastado_centavos)} de ${pesos(m.presupuestado_centavos)} · ` +
            (m.cumplido ? "cumplido" : "no cumplido"),
          "Sin histórico de presupuestos.",
        ),
        datos: { meses },
      };
    }
    const r = objeto(await leer(ctx, `/api/presupuestos${consulta([["anio", anio], ["mes", numero]])}`));
    return {
      texto: renglones(
        `Presupuestos de ${String(numero).padStart(2, "0")}/${anio}: gastado ${pesos(r.total_gastado_centavos)} de ` +
          `${pesos(r.total_presupuestado_centavos)} (${porcentaje(r.porcentaje_total)}, ${r.nivel_alerta}).`,
        listado(
          lista(r.presupuestos ?? []),
          (p) =>
            `${p.etiqueta_nombre}: ${pesos(p.gastado_centavos)} de ${pesos(p.monto_centavos)}, disponible ` +
            `${pesos(p.disponible_centavos)} (${porcentaje(p.porcentaje)}, ${p.nivel_alerta})`,
          "No hay presupuestos en ese mes.",
        ),
      ),
      datos: r,
    };
  },
});

const lineaMeta = (m: Objeto) =>
  `id ${m.id} · ${m.nombre} · ${pesos(m.total_aportado_centavos)} de ${pesos(m.monto_objetivo_centavos)} ` +
  `(${porcentaje(m.porcentaje)}) · faltan ${pesos(m.restante_centavos)}` +
  (m.fecha_objetivo ? ` · para el ${fechaVisible(m.fecha_objetivo)}` : "") +
  (m.ritmo_mensual_sugerido_centavos ? ` · ${pesos(m.ritmo_mensual_sugerido_centavos)} al mes` : "") +
  ` · ${m.estado}`;

const verMetas = definir({
  nombre: "ver_metas",
  tipo: "lectura",
  descripcion:
    "Metas de ahorro con lo aportado, lo que falta y el ritmo mensual sugerido. Con meta (id o nombre), " +
    "también sus aportaciones.",
  esquema: z.object({
    meta: idONombre.optional().describe("Meta por id o nombre"),
    incluir_archivadas: z.boolean().optional(),
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.meta !== undefined) {
      const id = await ctx.resolver("meta", args.meta);
      const m = objeto(await leer(ctx, `/api/metas/${id}`));
      return {
        texto: renglones(
          lineaMeta(m),
          listado(
            lista(m.aportaciones ?? []),
            (a) => `id ${a.id} · ${fechaVisible(a.fecha)} · ${pesos(a.monto_centavos)}${a.nota ? ` · ${a.nota}` : ""}`,
            "Sin aportaciones.",
          ),
        ),
        datos: m,
      };
    }
    const metas = lista(await leer(ctx, `/api/metas${consulta([["incluir_archivadas", args.incluir_archivadas]])}`));
    const { pagina: pedazo, aviso } = paginar(metas, args.pagina, args.por_pagina);
    return { texto: renglones(aviso, listado(pedazo, lineaMeta, "No hay metas de ahorro.")), datos: { metas: pedazo } };
  },
});

const lineaPendiente = (o: Objeto) =>
  `plantilla ${o.recurrente_id} · ${o.descripcion} · ${fechaVisible(o.fecha)} · ${pesos(o.monto_sugerido_centavos)}` +
  ` · ${o.dias_de_retraso} días de retraso`;

const verRecurrentes = definir({
  nombre: "ver_recurrentes",
  tipo: "lectura",
  descripcion:
    "Gastos e ingresos recurrentes. vista «pendientes» (por omisión): ocurrencias vencidas por confirmar, " +
    "de la más antigua a la más reciente (se confirman en ese orden). vista «gastos» o «ingresos»: las " +
    "plantillas con su próxima ocurrencia. vista «comprometido»: total mensual de gastos fijos de un mes.",
  esquema: z.object({
    vista: z.enum(["pendientes", "gastos", "ingresos", "comprometido"]).default("pendientes"),
    incluir_inactivas: z.boolean().optional(),
    mes: mes.optional(),
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "comprometido") {
      const { anio, mes: numero } = anioMes(args.mes);
      const r = objeto(await leer(ctx, `/api/recurrentes/comprometido${consulta([["anio", anio], ["mes", numero]])}`));
      return {
        texto: `Gastos fijos comprometidos en ${String(numero).padStart(2, "0")}/${anio}: ${pesos(r.total_centavos)}.`,
        datos: { anio, mes: numero, ...r },
      };
    }
    if (args.vista === "gastos" || args.vista === "ingresos") {
      const ruta = `/api/${args.vista}-recurrentes${consulta([["incluir_inactivas", args.incluir_inactivas]])}`;
      const { pagina: plantillas, aviso } = paginar(lista(await leer(ctx, ruta)), args.pagina, args.por_pagina);
      return {
        texto: renglones(
          aviso,
          listado(
            plantillas,
            (p) =>
              `id ${p.id} · ${p.descripcion} · ${pesos(p.monto_centavos)} ${p.periodicidad}` +
              (p.dia_cobro ? ` (día ${p.dia_cobro})` : "") +
              (p.proxima_ocurrencia ? ` · próxima ${fechaVisible(p.proxima_ocurrencia)}` : "") +
              (p.activa === false ? " · inactiva" : ""),
            "No hay plantillas.",
          ),
        ),
        datos: { plantillas },
      };
    }
    const p = objeto(await leer(ctx, "/api/recurrentes/pendientes"));
    const porFecha = (a: Objeto, b: Objeto) => String(a.fecha).localeCompare(String(b.fecha));
    // Se ordenan antes de paginar: la primera página trae las más antiguas, las que se confirman primero.
    const gastos = paginar(lista(p.gastos ?? []).sort(porFecha), args.pagina, args.por_pagina);
    const ingresos = paginar(lista(p.ingresos ?? []).sort(porFecha), args.pagina, args.por_pagina);
    return {
      texto: renglones(
        `Gastos por confirmar (${pesos(p.total_gastos_centavos)}):`,
        gastos.aviso,
        listado(gastos.pagina, lineaPendiente, "Ninguno."),
        `Ingresos por confirmar (${pesos(p.total_ingresos_centavos)}):`,
        ingresos.aviso,
        listado(ingresos.pagina, lineaPendiente, "Ninguno."),
      ),
      datos: { ...p, gastos: gastos.pagina, ingresos: ingresos.pagina },
    };
  },
});

const verEtiquetasYPreferencias = definir({
  nombre: "ver_etiquetas_y_preferencias",
  tipo: "lectura",
  descripcion:
    "Las etiquetas (para clasificar gastos y presupuestos) y las preferencias: umbrales de alerta de " +
    "tarjetas y presupuestos y tasa de ISR del ahorro.",
  esquema: z.object({ incluir_inactivas: z.boolean().optional() }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const [etiquetasCrudas, configuracion] = await Promise.all([
      leer(ctx, `/api/etiquetas${consulta([["incluir_inactivas", args.incluir_inactivas]])}`),
      leer(ctx, "/api/configuracion"),
    ]);
    const etiquetas = lista(etiquetasCrudas);
    const c = objeto(configuracion);
    return {
      texto: renglones(
        "Etiquetas:",
        listado(etiquetas, (e) => `id ${e.id} · ${e.nombre}${e.activa === false ? " · inactiva" : ""}`, "Ninguna."),
        `Preferencias: utilización de tarjeta media desde ${c.umbral_utilizacion_medio} % y alta desde ` +
          `${c.umbral_utilizacion_alto} %; presupuesto en alerta desde ${c.umbral_presupuesto_alerta} % y excedido ` +
          `desde ${c.umbral_presupuesto_excedido} %; ISR del ahorro ${tasa(c.tasa_isr_ahorro_bps)}.`,
      ),
      datos: { etiquetas, preferencias: c },
    };
  },
});

const simular = definir({
  nombre: "simular",
  tipo: "lectura",
  descripcion:
    "Simulaciones sin guardar nada. tipo «msi»: cómo se reparte una compra (monto, num_meses). tipo " +
    "«credito»: el pago que amortiza un crédito (monto, num_pagos, tasa_anual_bps, periodicidad). tipo " +
    "«abono»: cómo queda un crédito tras un abono a capital (credito, monto, modo, fecha). tipo " +
    "«disponible»: dinero disponible mes a mes (meses, 1 a 12).",
  esquema: z.object({
    tipo: z.enum(["msi", "credito", "abono", "disponible"]),
    monto: monto.optional(),
    num_meses: z.number().int().min(2).max(60).optional().describe("Meses de la compra (2 a 60)"),
    num_pagos: z.number().int().min(2).max(360).optional().describe("Pagos del crédito (2 a 360)"),
    tasa_anual_bps: tasaEnPuntosBase(20000).optional().describe("Tasa anual en puntos base: 1250 = 12.50 %"),
    periodicidad: z.enum(["mensual", "quincenal"]).optional(),
    credito: idONombre.optional().describe("Crédito por id o descripción"),
    modo: z.enum(["reducir_plazo", "reducir_mensualidad"]).optional(),
    fecha: fecha.optional().describe("Fecha del abono (AAAA-MM-DD)"),
    meses: z.number().int().min(1).max(12).optional().describe("Meses a simular (1 a 12); 6 por omisión"),
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const montoEnCentavos = () => aCentavos(requerido(args.monto, "Indica el monto en pesos."));
    if (args.tipo === "msi") {
      const montoTotal = montoEnCentavos();
      const meses = requerido(args.num_meses, "Indica num_meses (2 a 60).");
      const s = objeto(await leer(ctx, `/api/msi/simular${consulta([["monto_total_centavos", montoTotal], ["num_meses", meses]])}`));
      return {
        texto:
          `${pesos(montoTotal)} a ${s.num_meses} meses: primera mensualidad ${pesos(s.primera_mensualidad_centavos)} y ` +
          `las demás de ${pesos(s.demas_mensualidades_centavos)}.`,
        datos: s,
      };
    }
    if (args.tipo === "credito") {
      const montoOriginal = montoEnCentavos();
      const pagos = requerido(args.num_pagos, "Indica num_pagos (2 a 360).");
      const bps = requerido(args.tasa_anual_bps, "Indica tasa_anual_bps (1250 = 12.50 %).");
      const periodicidad = args.periodicidad ?? "mensual";
      const ruta = `/api/creditos/simular${consulta([
        ["monto_original_centavos", montoOriginal],
        ["num_pagos", pagos],
        ["tasa_anual_bps", bps],
        ["periodicidad", periodicidad],
      ])}`;
      const s = objeto(await leer(ctx, ruta));
      return {
        texto:
          `${pesos(montoOriginal)} en ${pagos} pagos ${periodicidad}es al ${tasa(bps)}: pago de ` +
          `${pesos(s.pago_sugerido_centavos)}; total ${pesos(s.total_a_pagar_centavos)}, interés ${pesos(s.interes_total_centavos)}.`,
        datos: s,
      };
    }
    if (args.tipo === "abono") {
      const abono = montoEnCentavos();
      const modo = requerido(args.modo, "Indica modo: reducir_plazo o reducir_mensualidad.");
      const dia = requerido(args.fecha, "Indica la fecha del abono (AAAA-MM-DD).");
      const id = await ctx.resolver("credito", requerido(args.credito, "Indica el crédito (id o descripción)."));
      const ruta = `/api/creditos/${id}/simular-abono${consulta([["modo", modo], ["fecha", dia], ["monto_centavos", abono]])}`;
      const s = objeto(await leer(ctx, ruta));
      return {
        texto:
          `Con un abono de ${pesos(abono)} el ${fechaVisible(dia)}: quedan ${s.num_pagos_restantes} pagos de ` +
          `${pesos(s.pago_centavos)}, se liquida el ${fechaVisible(s.fecha_liquidacion)} y ahorras ` +
          `${pesos(s.interes_ahorrado_centavos)} de interés.`,
        datos: s,
      };
    }
    const s = objeto(await leer(ctx, `/api/simulador${consulta([["meses", args.meses]])}`));
    return {
      texto: renglones(
        `Dinero disponible desde hoy (${fechaVisible(s.hoy)}); peor mes: ${s.peor_mes}; meses en negativo: ${s.meses_en_negativo}.`,
        listado(
          lista(s.meses ?? []),
          (m) =>
            `${m.etiqueta_periodo}: entra ${pesos(m.total_entra_centavos)}, sale ${pesos(m.total_sale_centavos)}, ` +
            `queda ${pesos(m.disponible_centavos)} (acumulado ${pesos(m.acumulado_centavos)})`,
          "Sin meses.",
        ),
        !s.tiene_ingresos_recurrentes && "No hay ingresos recurrentes: la proyección no cuenta ingresos futuros.",
      ),
      datos: s,
    };
  },
});

export const HERRAMIENTAS_PLANEACION = [
  verCuentas,
  verPresupuestos,
  verMetas,
  verRecurrentes,
  verEtiquetasYPreferencias,
  simular,
];
