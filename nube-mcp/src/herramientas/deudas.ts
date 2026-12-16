// Lectura de lo que se debe: tarjetas, estados de cuenta, compras a meses y créditos.
import { z } from "zod";
import { ErrorDeHerramienta } from "../errores";
import {
  type Objeto,
  fecha as fechaVisible,
  listado,
  lista,
  objeto,
  paginar,
  pesos,
  porcentaje,
  renglones,
  tasa,
} from "../compacto";
import {
  ANOTACIONES_LECTURA,
  consulta,
  definir,
  fecha,
  idONombre,
  leer,
  mesesDeProyeccion,
  pagina,
  porPagina,
  requerido,
} from "./esquemas";

const lineaResumenTarjeta = (r: Objeto) => {
  const t = objeto(r.tarjeta);
  return renglones(
    `${t.alias} (${t.banco}, id ${t.id}): periodo del ${fechaVisible(r.inicio_periodo)} al corte del ` +
      `${fechaVisible(r.fecha_corte_actual)}; límite de pago ${fechaVisible(r.fecha_limite_pago)}.`,
    `  Pago para no generar intereses: ${pesos(r.pago_para_no_generar_intereses_centavos)}.` +
      (r.proximo_pago_centavos !== null && r.proximo_pago_centavos !== undefined
        ? ` Próximo pago: ${pesos(r.proximo_pago_centavos)} a más tardar el ${fechaVisible(r.proximo_pago_fecha)}.`
        : " Nada por pagar."),
    r.saldo_corte_anterior_centavos > 0 &&
      `  Saldo de cortes anteriores: ${pesos(r.saldo_corte_anterior_centavos)}` +
        (r.saldo_vencido_centavos > 0 ? `, VENCIDO ${pesos(r.saldo_vencido_centavos)}.` : "."),
    `  Deuda: ${pesos(r.deuda_utilizada_centavos)} de ${pesos(t.limite_credito_centavos)} ` +
      `(${porcentaje(r.porcentaje_utilizacion)}, alerta ${r.nivel_alerta}); disponible ${pesos(r.credito_disponible_centavos)}; ` +
      `MSI pendiente ${pesos(r.saldo_msi_pendiente_centavos)}.`,
  );
};

const verTarjetas = definir({
  nombre: "ver_tarjetas",
  tipo: "lectura",
  descripcion:
    "Tarjetas de crédito con su periodo en curso: fechas de corte y de pago, pago para no generar " +
    "intereses, próximo pago, saldo vencido, deuda y crédito disponible. vista «resumen» (por omisión): " +
    "las tarjetas activas, o solo tarjeta (id o alias). vista «catalogo»: datos de cada tarjeta (días de " +
    "corte y pago, límite), con incluir_inactivas también las desactivadas.",
  esquema: z.object({
    vista: z.enum(["resumen", "catalogo"]).default("resumen"),
    tarjeta: idONombre.optional().describe("Tarjeta por id o alias (solo vista resumen)"),
    incluir_inactivas: z.boolean().optional().describe("Solo vista catalogo"),
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "resumen" && args.incluir_inactivas !== undefined) {
      throw new ErrorDeHerramienta(
        "incluir_inactivas solo vale con vista «catalogo»; el resumen muestra solo las tarjetas activas.",
      );
    }
    if (args.vista === "catalogo" && args.tarjeta !== undefined) {
      throw new ErrorDeHerramienta("tarjeta solo vale con vista «resumen»; el catálogo lista todas las tarjetas.");
    }
    if (args.tarjeta !== undefined) {
      const id = await ctx.resolver("tarjeta", args.tarjeta);
      const resumen = objeto(await leer(ctx, `/api/tarjetas/${id}/resumen`));
      return { texto: lineaResumenTarjeta(resumen), datos: resumen };
    }
    if (args.vista === "catalogo") {
      const tarjetas = lista(await leer(ctx, `/api/tarjetas${consulta([["incluir_inactivas", args.incluir_inactivas]])}`));
      return {
        texto: listado(
          tarjetas,
          (t) =>
            `${t.alias} (${t.banco}, id ${t.id}): corte día ${t.dia_corte}, pago día ${t.dia_limite_pago}, ` +
            `límite ${pesos(t.limite_credito_centavos)}${t.activa ? "" : ", inactiva"}`,
          "No hay tarjetas registradas.",
        ),
        datos: { tarjetas },
      };
    }
    const resumenes = lista(await leer(ctx, "/api/tarjetas/resumen"));
    return {
      texto: resumenes.length ? resumenes.map(lineaResumenTarjeta).join("\n") : "No hay tarjetas activas.",
      datos: { tarjetas: resumenes },
    };
  },
});

const lineaDelPeriodo = (m: Objeto) => `${fechaVisible(m.fecha)} · ${m.descripcion} · ${pesos(m.monto_centavos)}`;

const estadoDeCuenta = definir({
  nombre: "estado_de_cuenta",
  tipo: "lectura",
  descripcion:
    "Estado de cuenta de una tarjeta. vista «periodo» (por omisión): gastos, mensualidades MSI y pagos del " +
    "corte con fecha fecha_corte (ver_tarjetas da el corte actual y el anterior). vista «pagos»: los pagos " +
    "registrados a la tarjeta.",
  esquema: z.object({
    tarjeta: idONombre.describe("Tarjeta por id o alias"),
    vista: z.enum(["periodo", "pagos"]).default("periodo"),
    fecha_corte: fecha.optional().describe("Fecha del corte (AAAA-MM-DD); obligatoria en la vista periodo"),
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "pagos") {
      const id = await ctx.resolver("tarjeta", args.tarjeta);
      const pagos = lista(await leer(ctx, `/api/tarjetas/${id}/pagos`));
      const { pagina: pedazo, aviso } = paginar(pagos, args.pagina, args.por_pagina);
      return {
        texto: renglones(
          aviso,
          listado(
            pedazo,
            (p) =>
              `id ${p.id} · ${fechaVisible(p.fecha)} · ${pesos(p.monto_centavos)}${p.nota ? ` · ${p.nota}` : ""}` +
              (p.mensualidades_cubiertas ? ` · cubre ${p.mensualidades_cubiertas} mensualidades MSI` : ""),
            "No hay pagos registrados a esta tarjeta.",
          ),
        ),
        datos: { pagos: pedazo },
      };
    }
    const corte = requerido(
      args.fecha_corte,
      "Indica fecha_corte (AAAA-MM-DD); ver_tarjetas da la fecha del corte actual y la del anterior.",
    );
    const id = await ctx.resolver("tarjeta", args.tarjeta);
    const p = objeto(await leer(ctx, `/api/tarjetas/${id}/periodos/${corte}`));
    const seccion = (titulo: string, movimientos: unknown, total: unknown) => {
      const elementos = lista(movimientos ?? []);
      return elementos.length ? `${titulo} (${pesos(total)}):\n${listado(elementos, lineaDelPeriodo, "")}` : false;
    };
    const texto = renglones(
      `Corte del ${fechaVisible(p.fecha_corte)} (periodo del ${fechaVisible(p.inicio_periodo)}); límite de pago ` +
        `${fechaVisible(p.fecha_limite_pago)}. Cargado al corte: ${pesos(p.total_cargado_centavos)}.`,
      seccion("Gastos", p.gastos, p.total_gastos_centavos),
      seccion("Mensualidades MSI", p.mensualidades, p.total_mensualidades_centavos),
      seccion("Pagos", p.pagos, p.total_pagos_centavos),
    );
    return { texto, datos: p };
  },
});

const lineaCompra = (c: Objeto) =>
  `id ${c.id} · ${c.descripcion} (${c.tarjeta_alias ?? `tarjeta ${c.tarjeta_id}`}) · ${pesos(c.monto_total_centavos)} a ` +
  `${c.num_meses} meses desde el ${fechaVisible(c.fecha_compra)} · ${c.mensualidades_pagadas} pagadas · ` +
  `pendiente ${pesos(c.saldo_pendiente_centavos)} · ${c.estado}`;

/** Una proyección mensual (`meses` con `etiqueta_periodo` y `total_centavos`). */
const lineasDeProyeccion = (p: Objeto, cuenta: (m: Objeto) => string) =>
  listado(lista(p.meses ?? []), (m) => `${m.etiqueta_periodo}: ${pesos(m.total_centavos)} (${cuenta(m)})`, "Sin compromisos.");

const verMsi = definir({
  nombre: "ver_msi",
  tipo: "lectura",
  descripcion:
    "Compras a meses sin intereses. vista «lista» (por omisión): las compras con su saldo pendiente. vista " +
    "«detalle»: una compra (id o descripción) con su calendario de mensualidades. vista «proyeccion»: " +
    "cuánto toca pagar de MSI cada mes.",
  esquema: z.object({
    vista: z.enum(["lista", "detalle", "proyeccion"]).default("lista"),
    compra: idONombre.optional().describe("Compra por id o descripción (vista detalle)"),
    solo_activas: z.boolean().optional(),
    tarjeta: idONombre.optional().describe("Solo las de esta tarjeta (vista lista)"),
    meses: mesesDeProyeccion,
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "detalle") {
      const id = await ctx.resolver("compra_msi", requerido(args.compra, "Indica la compra (id o descripción)."));
      const c = objeto(await leer(ctx, `/api/msi/${id}`));
      return {
        texto: renglones(
          lineaCompra(c),
          listado(
            lista(c.mensualidades ?? []),
            (m) =>
              `id ${m.id} · ${m.numero}/${c.num_meses} · corte ${fechaVisible(m.fecha_corte)} · ` +
              `${pesos(m.monto_centavos)} · ${m.pagada ? "pagada" : "pendiente"}`,
            "Sin mensualidades.",
          ),
        ),
        datos: c,
      };
    }
    if (args.vista === "proyeccion") {
      const p = objeto(await leer(ctx, `/api/msi/proyeccion${consulta([["meses", args.meses]])}`));
      return {
        texto: renglones(
          `Comprometido: ${pesos(p.total_comprometido_centavos)}; saldo pendiente total: ${pesos(p.saldo_pendiente_total_centavos)}.`,
          lineasDeProyeccion(p, (m) => `${m.cantidad_mensualidades} mensualidades`),
        ),
        datos: p,
      };
    }
    const tarjeta = args.tarjeta === undefined ? undefined : await ctx.resolver("tarjeta", args.tarjeta);
    const compras = lista(
      await leer(ctx, `/api/msi${consulta([["solo_activas", args.solo_activas], ["tarjeta_id", tarjeta]])}`),
    );
    const { pagina: pedazo, aviso } = paginar(compras, args.pagina, args.por_pagina);
    return { texto: renglones(aviso, listado(pedazo, lineaCompra, "No hay compras a meses.")), datos: { compras: pedazo } };
  },
});

const lineaCredito = (c: Objeto) =>
  renglones(
    `id ${c.id} · ${c.descripcion} (${c.tipo}${c.institucion ? `, ${c.institucion}` : ""}) · ${c.estado} · ` +
      `${pesos(c.pago_centavos)} ${c.periodicidad} · tasa ${tasa(c.tasa_anual_bps)}` +
      (c.descuenta_de_nomina ? " · se descuenta de nómina" : ""),
    `  ${c.pagos_realizados} de ${c.num_pagos} pagos (${porcentaje(c.porcentaje_avance)}); saldo pendiente ` +
      `${pesos(c.saldo_pendiente_centavos)}` +
      (c.proximo_pago_fecha ? `; próximo pago ${pesos(c.proximo_pago_centavos)} el ${fechaVisible(c.proximo_pago_fecha)}` : "") +
      (c.pagos_vencidos ? `; ${c.pagos_vencidos} pagos VENCIDOS` : ""),
  );

const verCreditos = definir({
  nombre: "ver_creditos",
  tipo: "lectura",
  descripcion:
    "Créditos (nómina, automotriz, personal, hipotecario). vista «lista» (por omisión): cada crédito con " +
    "su avance, saldo y próximo pago. vista «detalle»: un crédito (id o descripción) con su tabla de pagos " +
    "y abonos. vista «proyeccion»: cuánto toca pagar de créditos cada mes.",
  esquema: z.object({
    vista: z.enum(["lista", "detalle", "proyeccion"]).default("lista"),
    credito: idONombre.optional().describe("Crédito por id o descripción (vista detalle)"),
    solo_activos: z.boolean().optional(),
    tipo: z.enum(["nomina", "automotriz", "personal", "hipotecario"]).optional(),
    meses: mesesDeProyeccion,
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "detalle") {
      const id = await ctx.resolver("credito", requerido(args.credito, "Indica el crédito (id o descripción)."));
      const c = objeto(await leer(ctx, `/api/creditos/${id}`));
      const pagos = lista(c.pagos ?? []);
      const abonos = lista(c.abonos ?? []);
      return {
        texto: renglones(
          lineaCredito(c),
          pagos.length > 0 &&
            `Pagos:\n${listado(
              pagos,
              (p) =>
                `id ${p.id} · ${p.numero} · ${fechaVisible(p.fecha_programada)} · ${pesos(p.monto_centavos)} · ` +
                `${p.pagado ? "pagado" : "pendiente"}`,
              "",
            )}`,
          abonos.length > 0 &&
            `Abonos a capital:\n${listado(abonos, (a) => `${fechaVisible(a.fecha)} · ${pesos(a.monto_centavos)} · ${a.modo}`, "")}`,
        ),
        datos: c,
      };
    }
    if (args.vista === "proyeccion") {
      const p = objeto(await leer(ctx, `/api/creditos/proyeccion${consulta([["meses", args.meses]])}`));
      return {
        texto: renglones(
          `Comprometido: ${pesos(p.total_comprometido_centavos)}; saldo pendiente total: ${pesos(p.saldo_pendiente_total_centavos)}.`,
          lineasDeProyeccion(p, (m) => `${m.cantidad_pagos} pagos`),
        ),
        datos: p,
      };
    }
    const creditos = lista(
      await leer(ctx, `/api/creditos${consulta([["solo_activos", args.solo_activos], ["tipo", args.tipo]])}`),
    );
    const { pagina: pedazo, aviso } = paginar(creditos, args.pagina, args.por_pagina);
    // La lista de la app trae la tabla completa de cada crédito: los datos van sin ella.
    const resumidos = pedazo.map(({ pagos: _p, abonos: _a, ...resto }) => resto);
    return {
      texto: renglones(aviso, listado(pedazo, lineaCredito, "No hay créditos registrados.")),
      datos: { creditos: resumidos },
    };
  },
});

export const HERRAMIENTAS_DEUDAS = [verTarjetas, estadoDeCuenta, verMsi, verCreditos];
