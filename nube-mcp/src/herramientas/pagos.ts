// Pagos y liquidaciones: tarjeta, mensualidades MSI, pagos y abonos de créditos. Los cuerpos son los
// de `PagoTarjetaCrear`, `AbonoCrear`, `LiquidarCompra` y `LiquidarCredito` (`backend/app/esquemas/`);
// marcar pagos y mensualidades no lleva cuerpo, solo consulta. Nunca se manda `hoy`: ese parámetro es
// de las pruebas del backend.
import { z } from "zod";
import { type Objeto, fecha as fechaVisible, hoyDeLaApp, lista, objeto, pesos } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import { aCentavos } from "../moneda";
import {
  ANOTACIONES_ESCRITURA,
  consulta,
  cuentaAnulable,
  cuentaDelCuerpo,
  definir,
  fecha,
  fechaDeCaptura,
  idONombre,
  monto,
  nombreDado,
} from "./esquemas";

const idRegistro = z.number().int().positive();

const pagarTarjeta = definir({
  nombre: "pagar_tarjeta",
  tipo: "escritura",
  descripcion:
    "Registra un pago a una tarjeta de crédito (id o alias). monto en pesos como texto; sin fecha, hoy. " +
    "cuenta de la que salió: sin ella, la cuenta de pago habitual de la tarjeta; null, ninguna. Para marcar " +
    "pagadas las mensualidades MSI: marcar_mensualidades_del_corte (con fecha_corte, o el corte que cubre la " +
    "fecha del pago) o marcar_mensualidades_hasta, no ambos.",
  esquema: z.strictObject({
    tarjeta: idONombre.describe("Tarjeta por id o alias"),
    monto,
    fecha: fechaDeCaptura,
    nota: z.string().trim().max(200).optional(),
    cuenta: cuentaAnulable.describe("Cuenta de la que salió; null, ninguna; sin ella, la habitual"),
    marcar_mensualidades_del_corte: z.boolean().optional(),
    fecha_corte: fecha.optional().describe("Corte cuyas mensualidades se marcan"),
    marcar_mensualidades_hasta: fecha.optional().describe("Marca las mensualidades de todos los cortes hasta esa fecha"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    if (
      args.marcar_mensualidades_hasta !== undefined &&
      (args.fecha_corte !== undefined || args.marcar_mensualidades_del_corte)
    ) {
      throw new ErrorDeHerramienta("Elige un corte o una fecha límite para marcar mensualidades, no ambos.");
    }
    const id = await ctx.resolver("tarjeta", args.tarjeta);
    const cuerpo = {
      fecha: args.fecha ?? hoyDeLaApp(),
      monto_centavos,
      ...(args.nota === undefined ? {} : { nota: args.nota }),
      ...(await cuentaDelCuerpo(ctx, args.cuenta)),
      ...(args.marcar_mensualidades_del_corte === undefined
        ? {}
        : { marcar_mensualidades_del_corte: args.marcar_mensualidades_del_corte }),
      ...(args.fecha_corte === undefined ? {} : { fecha_corte: args.fecha_corte }),
      ...(args.marcar_mensualidades_hasta === undefined
        ? {}
        : { marcar_mensualidades_hasta: args.marcar_mensualidades_hasta }),
    };
    const pago = objeto((await ctx.pedir("POST", `/api/tarjetas/${id}/pagos`, cuerpo)).datos);
    const cubiertas = pago.mensualidades_cubiertas
      ? ` Marcó pagadas ${pago.mensualidades_cubiertas} mensualidades MSI.`
      : "";
    return {
      texto:
        `Registré el pago de ${pesos(pago.monto_centavos)} a la tarjeta ${nombreDado(args.tarjeta)} el ` +
        `${fechaVisible(pago.fecha)}.${cubiertas} id ${pago.id}.`,
      datos: pago,
    };
  },
});

const marcarMensualidadMsi = definir({
  nombre: "marcar_mensualidad_msi",
  tipo: "escritura",
  descripcion:
    "Marca una mensualidad de una compra a meses como pagada (pagada true; fecha del pago, sin ella hoy) o " +
    "deshace la marca (pagada false). El mensualidad_id lo da ver_msi en la vista detalle. Para un pago a la " +
    "tarjeta que cubre mensualidades, mejor pagar_tarjeta.",
  esquema: z.strictObject({
    mensualidad_id: idRegistro,
    pagada: z.boolean(),
    fecha: fecha.optional().describe("Fecha del pago (solo con pagada true)"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    if (!args.pagada && args.fecha !== undefined) {
      throw new ErrorDeHerramienta("fecha solo vale al marcar la mensualidad como pagada.");
    }
    const ruta = args.pagada
      ? `/api/msi/mensualidades/${args.mensualidad_id}/pagar${consulta([["fecha", args.fecha]])}`
      : `/api/msi/mensualidades/${args.mensualidad_id}/despagar`;
    const c = objeto((await ctx.pedir("POST", ruta)).datos);
    const m = lista(c.mensualidades ?? []).find((x) => x.id === args.mensualidad_id);
    const cual = m
      ? `la mensualidad ${m.numero}/${c.num_meses} (${pesos(m.monto_centavos)}, corte del ${fechaVisible(m.fecha_corte)})`
      : `la mensualidad id ${args.mensualidad_id}`;
    return {
      texto:
        `Marqué como ${args.pagada ? "pagada" : "pendiente"} ${cual} de «${c.descripcion}». Van ` +
        `${c.mensualidades_pagadas} de ${c.num_meses} pagadas; pendiente ${pesos(c.saldo_pendiente_centavos)}.`,
      datos: c,
    };
  },
});

const resumenCredito = (c: Objeto) =>
  `Saldo pendiente de «${c.descripcion}»: ${pesos(c.saldo_pendiente_centavos)}; ${c.pagos_realizados} de ` +
  `${c.num_pagos} pagos hechos` +
  (c.proximo_pago_fecha
    ? `; próximo pago ${pesos(c.proximo_pago_centavos)} el ${fechaVisible(c.proximo_pago_fecha)}.`
    : ".");

const marcarPagoCredito = definir({
  nombre: "marcar_pago_credito",
  tipo: "escritura",
  descripcion:
    "Dos formas. 1) Un pago programado de un crédito: pago_id (ver_creditos en detalle) y pagada true " +
    "(fecha del pago, sin ella hoy; cuenta de la que salió, sin ella la habitual, null ninguna) o false para " +
    "deshacer la marca. 2) credito (id o descripción) con pagos_atrasados true: marca hechos todos los pagos " +
    "programados antes de fecha (sin ella, hoy).",
  esquema: z.strictObject({
    pago_id: idRegistro.optional(),
    pagada: z.boolean().optional(),
    credito: idONombre.optional().describe("Crédito por id o descripción (forma 2)"),
    pagos_atrasados: z.literal(true).optional(),
    fecha: fecha.optional(),
    cuenta: cuentaAnulable.describe("Solo forma 1 con pagada true"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    if (args.pagos_atrasados) {
      if (args.pago_id !== undefined || args.pagada !== undefined || args.cuenta !== undefined) {
        throw new ErrorDeHerramienta("Con pagos_atrasados indica solo credito y, si quieres, fecha; sin pago_id, pagada ni cuenta.");
      }
      if (args.credito === undefined) throw new ErrorDeHerramienta("Indica el crédito (id o descripción).");
      const id = await ctx.resolver("credito", args.credito);
      const r = objeto(
        (await ctx.pedir("POST", `/api/creditos/${id}/pagos-atrasados${consulta([["fecha", args.fecha]])}`)).datos,
      );
      return {
        texto: `Marqué como hechos ${r.marcados} pagos atrasados del crédito ${nombreDado(args.credito)} por ${pesos(r.total_centavos)}.`,
        datos: r,
      };
    }
    if (args.credito !== undefined) {
      throw new ErrorDeHerramienta("credito solo vale con pagos_atrasados true; para un pago, indica pago_id y pagada.");
    }
    if (args.pago_id === undefined || args.pagada === undefined) {
      throw new ErrorDeHerramienta("Indica pago_id y pagada, o credito con pagos_atrasados true.");
    }
    let ruta: string;
    if (args.pagada) {
      const cuenta = await cuentaDelCuerpo(ctx, args.cuenta);
      const pares: Array<[string, unknown]> = [["fecha", args.fecha]];
      if (cuenta.cuenta_id === null) pares.push(["sin_cuenta", true]);
      else pares.push(["cuenta_id", cuenta.cuenta_id]);
      ruta = `/api/creditos/pagos/${args.pago_id}/pagar${consulta(pares)}`;
    } else {
      if (args.fecha !== undefined || args.cuenta !== undefined) {
        throw new ErrorDeHerramienta("fecha y cuenta solo valen al marcar el pago como hecho.");
      }
      ruta = `/api/creditos/pagos/${args.pago_id}/despagar`;
    }
    const c = objeto((await ctx.pedir("POST", ruta)).datos);
    const p = lista(c.pagos ?? []).find((x) => x.id === args.pago_id);
    const cual = p
      ? `el pago ${p.numero}/${c.num_pagos} (${pesos(p.monto_centavos)}, programado el ${fechaVisible(p.fecha_programada)})`
      : `el pago id ${args.pago_id}`;
    return {
      texto: `Marqué como ${args.pagada ? "hecho" : "pendiente"} ${cual}. ${resumenCredito(c)}`,
      datos: c,
    };
  },
});

const abonarACredito = definir({
  nombre: "abonar_a_credito",
  tipo: "escritura",
  descripcion:
    "Registra un abono a capital a un crédito (id o descripción) y recalcula los pagos pendientes. modo " +
    "reducir_plazo o reducir_mensualidad (simular con la vista abono lo compara). La fecha no puede ser " +
    "futura; sin ella, hoy. cuenta: sin ella, la habitual del crédito; null, ninguna.",
  esquema: z.strictObject({
    credito: idONombre.describe("Crédito por id o descripción"),
    monto,
    modo: z.enum(["reducir_plazo", "reducir_mensualidad"]),
    fecha: fechaDeCaptura,
    cuenta: cuentaAnulable.describe("Cuenta de la que salió; null, ninguna; sin ella, la habitual"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    const id = await ctx.resolver("credito", args.credito);
    const fechaAbono = args.fecha ?? hoyDeLaApp();
    const cuerpo = { monto_centavos, modo: args.modo, fecha: fechaAbono, ...(await cuentaDelCuerpo(ctx, args.cuenta)) };
    const c = objeto((await ctx.pedir("POST", `/api/creditos/${id}/abonos`, cuerpo)).datos);
    const modo = args.modo === "reducir_plazo" ? "reduce el plazo" : "reduce la mensualidad";
    return {
      texto: `Registré un abono a capital de ${pesos(monto_centavos)} el ${fechaVisible(fechaAbono)} (${modo}). ${resumenCredito(c)}`,
      datos: c,
    };
  },
});

const liquidar = definir({
  nombre: "liquidar",
  tipo: "escritura",
  descripcion:
    "Liquida por adelantado una compra a meses (tipo msi) o un crédito (tipo credito), por id o " +
    "descripción, en fecha (sin ella, hoy).",
  esquema: z.strictObject({
    tipo: z.enum(["msi", "credito"]),
    id: idONombre.describe("La compra o el crédito, por id o descripción"),
    fecha: fechaDeCaptura,
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const cuerpo = { fecha: args.fecha ?? hoyDeLaApp() };
    if (args.tipo === "msi") {
      const id = await ctx.resolver("compra_msi", args.id);
      const c = objeto((await ctx.pedir("POST", `/api/msi/${id}/liquidar`, cuerpo)).datos);
      return {
        texto:
          `Liquidé la compra «${c.descripcion}» el ${fechaVisible(c.fecha_liquidacion ?? cuerpo.fecha)}; ` +
          `estado ${c.estado}, pagado ${pesos(c.total_pagado_centavos)}.`,
        datos: c,
      };
    }
    const id = await ctx.resolver("credito", args.id);
    const c = objeto((await ctx.pedir("POST", `/api/creditos/${id}/liquidar`, cuerpo)).datos);
    return {
      texto:
        `Liquidé el crédito «${c.descripcion}» el ${fechaVisible(c.fecha_liquidacion ?? cuerpo.fecha)}; ` +
        `estado ${c.estado}, saldo pendiente ${pesos(c.saldo_pendiente_centavos)}.`,
      datos: c,
    };
  },
});

export const HERRAMIENTAS_PAGOS = [pagarTarjeta, marcarMensualidadMsi, marcarPagoCredito, abonarACredito, liquidar];
