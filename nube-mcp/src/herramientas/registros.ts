// Captura de gastos, ingresos y compras a meses. Los cuerpos son los de `GastoCrear`/
// `GastoActualizar`, `IngresoCrear`/`IngresoActualizar` y `CompraMSICrear`/`CompraMSIActualizar`
// (`backend/app/esquemas/`), que rechazan cualquier campo de más.
import { z } from "zod";
import { type Objeto, fecha as fechaVisible, hoyDeLaApp, lista, objeto, pesos } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import { aCentavos } from "../moneda";
import type { ContextoHerramienta } from "../tipos";
import {
  ANOTACIONES_ESCRITURA,
  cuentaAnulable,
  cuentaDelCuerpo,
  definir,
  fecha,
  fechaDeCaptura,
  idONombre,
  idsDeEtiquetas,
  leer,
  monto,
} from "./esquemas";

type MetodoPago = "efectivo" | "debito" | "credito";

const metodoPago = z
  .enum(["efectivo", "debito", "credito"])
  .describe("efectivo, debito o credito; con tarjeta y sin método, credito");
const descripcion = z.string().trim().min(1).max(200);
const etiquetas = z.array(idONombre).max(20).describe("Etiquetas por id o nombre");
const tipoIngreso = z.enum(["nomina", "bono", "trabajo_extra", "rendimiento"]);
const idRegistro = z.number().int().positive();

const NOMBRE_METODO: Record<string, string> = { efectivo: "efectivo", debito: "débito", credito: "crédito" };
const NOMBRE_TIPO_INGRESO: Record<string, string> = {
  nomina: "nómina",
  bono: "bono",
  trabajo_extra: "trabajo extra",
  rendimiento: "rendimiento",
};

/** El método de pago y si lleva tarjeta, con las reglas de `_GastoEntrada.validar_tarjeta_segun_metodo`. */
function metodoDelGasto(metodo: MetodoPago | undefined, conTarjeta: boolean, porOmision?: MetodoPago): MetodoPago {
  const elegido = metodo ?? (conTarjeta ? "credito" : porOmision);
  if (!elegido) {
    throw new ErrorDeHerramienta("Indica metodo_pago (efectivo, debito o credito), o la tarjeta si fue a crédito.");
  }
  if (elegido !== "credito" && conTarjeta) {
    throw new ErrorDeHerramienta(`Solo un gasto a crédito lleva tarjeta; con ${NOMBRE_METODO[elegido]} no la indiques.`);
  }
  return elegido;
}

const CREDITO_SIN_CUENTA = "Un gasto a crédito no sale de una cuenta: sale el pago a la tarjeta. Quita la cuenta.";

const lineaGasto = (verbo: string, g: Objeto) => {
  const nombres = lista(g.etiquetas ?? []).map((e) => e.nombre).join(", ");
  const medio = `${NOMBRE_METODO[g.metodo_pago] ?? g.metodo_pago}${g.tarjeta_alias ? `, ${g.tarjeta_alias}` : ""}`;
  return (
    `${verbo} el gasto «${g.descripcion}» del ${fechaVisible(g.fecha)} por ${pesos(g.monto_centavos)} ` +
    `(${medio}${nombres ? `; etiquetas: ${nombres}` : ""}). id ${g.id}.`
  );
};

const registrarGasto = definir({
  nombre: "registrar_gasto",
  tipo: "escritura",
  descripcion:
    "Registra un gasto. monto en pesos como texto. Con tarjeta (id o alias) es a crédito; si no, indica " +
    "metodo_pago efectivo o debito y, si salió de una cuenta, la cuenta. etiquetas por id o nombre. Sin " +
    "fecha, hoy.",
  esquema: z.strictObject({
    monto,
    descripcion,
    fecha: fechaDeCaptura,
    metodo_pago: metodoPago.optional(),
    tarjeta: idONombre.optional().describe("Tarjeta de crédito por id o alias (solo a crédito)"),
    cuenta: idONombre.optional().describe("Cuenta de la que salió (efectivo o débito)"),
    etiquetas: etiquetas.optional(),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    const metodo_pago = metodoDelGasto(args.metodo_pago, args.tarjeta !== undefined);
    if (metodo_pago === "credito" && args.tarjeta === undefined) {
      throw new ErrorDeHerramienta("Un gasto a crédito necesita la tarjeta (id o alias).");
    }
    if (metodo_pago === "credito" && args.cuenta !== undefined) throw new ErrorDeHerramienta(CREDITO_SIN_CUENTA);
    const tarjeta_id = args.tarjeta === undefined ? null : await ctx.resolver("tarjeta", args.tarjeta);
    const cuenta = await cuentaDelCuerpo(ctx, args.cuenta);
    const cuerpo = {
      fecha: args.fecha ?? hoyDeLaApp(),
      descripcion: args.descripcion,
      monto_centavos,
      metodo_pago,
      tarjeta_id,
      ...cuenta,
      etiquetas: await idsDeEtiquetas(ctx, args.etiquetas ?? []),
    };
    const gasto = objeto((await ctx.pedir("POST", "/api/gastos", cuerpo)).datos);
    return { texto: lineaGasto("Registré", gasto), datos: gasto };
  },
});

const editarGasto = definir({
  nombre: "editar_gasto",
  tipo: "escritura",
  descripcion:
    "Corrige un gasto por su id (buscar_gastos lo da): solo los campos que mandes cambian. Pasar a efectivo " +
    "o débito quita la tarjeta; cuenta null la quita (un gasto a crédito no lleva cuenta); etiquetas reemplaza la " +
    "lista completa.",
  esquema: z.strictObject({
    id: idRegistro.describe("id del gasto"),
    monto: monto.optional(),
    descripcion: descripcion.optional(),
    fecha: fecha.optional(),
    metodo_pago: metodoPago.optional(),
    tarjeta: idONombre.optional().describe("Tarjeta por id o alias (solo a crédito)"),
    cuenta: cuentaAnulable.describe("Cuenta por id o nombre; null la quita; sin ella, se conserva"),
    etiquetas: etiquetas.optional().describe("Reemplaza las etiquetas; [] las quita"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { id, ...cambios } = args;
    if (Object.values(cambios).every((v) => v === undefined)) {
      throw new ErrorDeHerramienta("Indica al menos un campo que cambiar.");
    }
    const monto_centavos = args.monto === undefined ? undefined : aCentavos(args.monto);
    const actual = objeto(await leer(ctx, `/api/gastos/${id}`));
    const metodo_pago = metodoDelGasto(args.metodo_pago, args.tarjeta !== undefined, actual.metodo_pago);
    let tarjeta_id: number | null = null;
    if (metodo_pago === "credito") {
      tarjeta_id = args.tarjeta === undefined ? (actual.tarjeta_id ?? null) : await ctx.resolver("tarjeta", args.tarjeta);
      if (tarjeta_id === null) throw new ErrorDeHerramienta("Un gasto a crédito necesita la tarjeta (id o alias).");
      if (args.cuenta !== undefined && args.cuenta !== null) throw new ErrorDeHerramienta(CREDITO_SIN_CUENTA);
    }
    const cuerpo = {
      fecha: args.fecha ?? actual.fecha,
      descripcion: args.descripcion ?? actual.descripcion,
      monto_centavos: monto_centavos ?? actual.monto_centavos,
      metodo_pago,
      tarjeta_id,
      ...(await cuentaDelCuerpo(ctx, args.cuenta)),
      etiquetas:
        args.etiquetas === undefined
          ? lista(actual.etiquetas ?? []).map((e) => e.id as number)
          : await idsDeEtiquetas(ctx, args.etiquetas),
    };
    const gasto = objeto((await ctx.pedir("PUT", `/api/gastos/${id}`, cuerpo)).datos);
    return { texto: lineaGasto("Guardé", gasto), datos: gasto };
  },
});

const lineaIngreso = (verbo: string, i: Objeto) =>
  `${verbo} el ingreso de ${pesos(i.monto_centavos)} (${NOMBRE_TIPO_INGRESO[i.tipo] ?? i.tipo}) del ` +
  `${fechaVisible(i.fecha)}${i.descripcion ? ` «${i.descripcion}»` : ""}. id ${i.id}.`;

function sinCuentaSiRendimiento(tipo: string, cuenta: unknown): void {
  if (tipo === "rendimiento" && cuenta !== undefined && cuenta !== null) {
    throw new ErrorDeHerramienta(
      "Un ingreso de rendimiento no se liga a una cuenta: ya entra a ella por su movimiento. Usa registrar_rendimiento.",
    );
  }
}

const registrarIngreso = definir({
  nombre: "registrar_ingreso",
  tipo: "escritura",
  descripcion:
    "Registra un ingreso (nomina, bono, trabajo_extra o rendimiento). monto en pesos como texto; cuenta " +
    "(id o nombre) a la que entró. Sin fecha, hoy. El rendimiento de una caja de ahorro va con " +
    "registrar_rendimiento.",
  esquema: z.strictObject({
    monto,
    tipo: tipoIngreso,
    fecha: fechaDeCaptura,
    descripcion: z.string().trim().max(200).optional(),
    cuenta: idONombre.optional().describe("Cuenta a la que entró, por id o nombre"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    sinCuentaSiRendimiento(args.tipo, args.cuenta);
    const cuerpo = {
      fecha: args.fecha ?? hoyDeLaApp(),
      tipo: args.tipo,
      monto_centavos,
      ...(args.descripcion === undefined ? {} : { descripcion: args.descripcion }),
      ...(await cuentaDelCuerpo(ctx, args.cuenta)),
    };
    const ingreso = objeto((await ctx.pedir("POST", "/api/ingresos", cuerpo)).datos);
    return { texto: lineaIngreso("Registré", ingreso), datos: ingreso };
  },
});

const editarIngreso = definir({
  nombre: "editar_ingreso",
  tipo: "escritura",
  descripcion:
    "Corrige un ingreso por su id. Manda el registro completo (fecha, tipo, monto y descripcion, tal como " +
    "los da buscar_ingresos, con lo que cambia): la app no ofrece leer un ingreso por id, así que lo que " +
    "omitas no se puede conservar. cuenta: sin ella se conserva; null la quita.",
  esquema: z.strictObject({
    id: idRegistro.describe("id del ingreso"),
    fecha,
    tipo: tipoIngreso,
    monto,
    descripcion: z.string().trim().max(200).describe('Descripción completa; "" si no tiene'),
    cuenta: cuentaAnulable.describe("Cuenta por id o nombre; null la quita; sin ella, se conserva"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    sinCuentaSiRendimiento(args.tipo, args.cuenta);
    const cuerpo = {
      fecha: args.fecha,
      tipo: args.tipo,
      monto_centavos,
      descripcion: args.descripcion,
      ...(await cuentaDelCuerpo(ctx, args.cuenta)),
    };
    const ingreso = objeto((await ctx.pedir("PUT", `/api/ingresos/${args.id}`, cuerpo)).datos);
    return { texto: lineaIngreso("Guardé", ingreso), datos: ingreso };
  },
});

const lineaCompra = (c: Objeto) =>
  `Guardé la compra «${c.descripcion}» (${c.tarjeta_alias ?? `tarjeta ${c.tarjeta_id}`}): ` +
  `${pesos(c.monto_total_centavos)} a ${c.num_meses} meses desde el ${fechaVisible(c.fecha_compra)}; ` +
  `mensualidad ${pesos(c.mensualidad_centavos)}; ${c.mensualidades_pagadas} pagadas; pendiente ` +
  `${pesos(c.saldo_pendiente_centavos)}. id ${c.id}.`;

/** Campos de `CompraMSIActualizar` que llegaron (los demás no se mandan y no cambian). */
async function cambiosDeCompra(ctx: ContextoHerramienta, args: Objeto): Promise<Objeto> {
  const cambios: Objeto = {};
  if (args.monto_total !== undefined) cambios.monto_total_centavos = aCentavos(args.monto_total);
  if (args.tarjeta !== undefined) cambios.tarjeta_id = await ctx.resolver("tarjeta", args.tarjeta);
  if (args.descripcion !== undefined) cambios.descripcion = args.descripcion;
  if (args.num_meses !== undefined) cambios.num_meses = args.num_meses;
  if (args.fecha_compra !== undefined) cambios.fecha_compra = args.fecha_compra;
  if (args.etiquetas !== undefined) cambios.etiquetas = await idsDeEtiquetas(ctx, args.etiquetas);
  return cambios;
}

const guardarCompraMsi = definir({
  nombre: "guardar_compra_msi",
  tipo: "escritura",
  descripcion:
    "Registra o corrige una compra a meses sin intereses. Sin compra: la da de alta con tarjeta, " +
    "descripcion, monto_total y num_meses (2 a 60); fecha_compra sin ella, hoy; meses_pagados si ya iba en " +
    "curso. Con compra (id o descripción): cambia solo los campos que mandes.",
  esquema: z.strictObject({
    compra: idONombre.optional().describe("Compra a corregir, por id o descripción; sin ella, alta"),
    tarjeta: idONombre.optional().describe("Tarjeta por id o alias"),
    descripcion: descripcion.optional(),
    monto_total: monto.optional().describe('Monto total de la compra en pesos, por ejemplo "12,000"'),
    num_meses: z.number().int().min(2).max(60).optional().describe("Plazo en meses, 2 a 60"),
    fecha_compra: fecha.optional(),
    meses_pagados: z.number().int().min(0).optional().describe("Solo en el alta"),
    etiquetas: etiquetas.optional(),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    if (args.compra !== undefined) {
      if (args.meses_pagados !== undefined) {
        throw new ErrorDeHerramienta("meses_pagados solo vale en el alta; las mensualidades se marcan con marcar_mensualidad_msi.");
      }
      const { compra, ...resto } = args;
      if (Object.values(resto).every((v) => v === undefined)) throw new ErrorDeHerramienta("Indica al menos un campo que cambiar.");
      const cambios = await cambiosDeCompra(ctx, resto);
      const id = await ctx.resolver("compra_msi", compra);
      const guardada = objeto((await ctx.pedir("PUT", `/api/msi/${id}`, cambios)).datos);
      return { texto: lineaCompra(guardada), datos: guardada };
    }
    const faltan = (["tarjeta", "descripcion", "monto_total", "num_meses"] as const).filter((c) => args[c] === undefined);
    if (faltan.length) throw new ErrorDeHerramienta(`Para dar de alta la compra falta: ${faltan.join(", ")}.`);
    const monto_total_centavos = aCentavos(args.monto_total!);
    const cuerpo = {
      tarjeta_id: await ctx.resolver("tarjeta", args.tarjeta!),
      descripcion: args.descripcion,
      monto_total_centavos,
      num_meses: args.num_meses,
      fecha_compra: args.fecha_compra ?? hoyDeLaApp(),
      ...(args.meses_pagados === undefined ? {} : { meses_pagados: args.meses_pagados }),
      etiquetas: await idsDeEtiquetas(ctx, args.etiquetas ?? []),
    };
    const creada = objeto((await ctx.pedir("POST", "/api/msi", cuerpo)).datos);
    return { texto: lineaCompra(creada), datos: creada };
  },
});

export const HERRAMIENTAS_REGISTROS = [registrarGasto, editarGasto, registrarIngreso, editarIngreso, guardarCompraMsi];
