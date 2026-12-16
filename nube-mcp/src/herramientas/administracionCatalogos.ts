// Alta y edición de tarjetas, créditos, cuentas y etiquetas. Sin el registro → POST; con él (id o
// nombre) → PUT con solo los campos que llegaron, porque los esquemas de edición de la app
// (`TarjetaActualizar`, `CreditoActualizar`, `CuentaEditar`, `CajaAhorroActualizar`,
// `EtiquetaActualizar`) dejan intacto lo que no se manda. Los de alta son `TarjetaCrear`,
// `CreditoCrear`, `CuentaCrear` y `EtiquetaCrear`; todos rechazan campos de más.
import { z } from "zod";
import { type Objeto, objeto, pesos, tasa } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import { aCentavos, saldoACentavos } from "../moneda";
import {
  ANOTACIONES_ESCRITURA,
  INACTIVOS,
  consulta,
  cuentaAnulable,
  definidos,
  definir,
  exigirAlgunCambio,
  exigirCampos,
  fecha,
  idONombre,
  leer,
  monto,
  referenciaDelCuerpo,
  rechazarCampos,
  tasaEnPuntosBase,
} from "./esquemas";

const diaDelMes = z.number().int().min(1).max(31);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "El color va en formato #rrggbb").describe("Color #rrggbb");
const nombreCorto = z.string().trim().min(1).max(60);

const montoOpcional = (texto: string | undefined) => (texto === undefined ? undefined : aCentavos(texto));

// --------------------------------------------------------------------------------- tarjetas

const lineaTarjeta = (t: Objeto) =>
  `Guardé la tarjeta «${t.alias}» (${t.banco}): corte el día ${t.dia_corte}, pago límite el día ` +
  `${t.dia_limite_pago}, límite de crédito ${pesos(t.limite_credito_centavos)}` +
  `${t.activa === false ? "; desactivada" : ""}. id ${t.id}.`;

const guardarTarjeta = definir({
  nombre: "guardar_tarjeta",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige una tarjeta de crédito. Sin tarjeta: alta con alias, banco, dia_corte, " +
    "dia_limite_pago y limite_credito (pesos como texto); color y cuenta_pago (cuenta de la que sale el pago) " +
    "opcionales. Con tarjeta (id o alias): cambia solo los campos que mandes; cuenta_pago null la quita; " +
    "activa false la desactiva. Cambiar dia_corte con compras a meses en curso exige " +
    "reprogramar_mensualidades_pendientes true, que mueve sus mensualidades pendientes: confírmalo antes con la persona.",
  esquema: z.strictObject({
    tarjeta: idONombre.optional().describe("Tarjeta a corregir, por id o alias; sin ella, alta"),
    alias: nombreCorto.optional(),
    banco: nombreCorto.optional(),
    dia_corte: diaDelMes.optional(),
    dia_limite_pago: diaDelMes.optional(),
    limite_credito: monto.optional().describe('Límite de crédito en pesos, por ejemplo "50,000"'),
    color: color.optional(),
    cuenta_pago: cuentaAnulable.describe("Cuenta de pago por id o nombre; null la quita"),
    activa: z.boolean().optional().describe("Solo al corregir"),
    reprogramar_mensualidades_pendientes: z.boolean().optional().describe("Solo al corregir el día de corte"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { tarjeta, limite_credito, cuenta_pago, ...resto } = args;
    const limite_credito_centavos = montoOpcional(limite_credito);
    if (tarjeta === undefined) {
      rechazarCampos(args, ["activa", "reprogramar_mensualidades_pendientes"], "Al dar de alta no se usa");
      exigirCampos(args, ["alias", "banco", "dia_corte", "dia_limite_pago", "limite_credito"], "Para dar de alta la tarjeta");
      const cuerpo = {
        ...definidos(resto),
        limite_credito_centavos,
        ...(await referenciaDelCuerpo(ctx, "cuenta", cuenta_pago, "cuenta_pago_id")),
      };
      const creada = objeto((await ctx.pedir("POST", "/api/tarjetas", cuerpo)).datos);
      return { texto: lineaTarjeta(creada), datos: creada };
    }
    exigirAlgunCambio({ ...resto, limite_credito, cuenta_pago });
    const id = await ctx.resolver("tarjeta", tarjeta, INACTIVOS);
    const cuerpo = {
      ...definidos({ ...resto, limite_credito_centavos }),
      ...(await referenciaDelCuerpo(ctx, "cuenta", cuenta_pago, "cuenta_pago_id")),
    };
    const guardada = objeto((await ctx.pedir("PUT", `/api/tarjetas/${id}`, cuerpo)).datos);
    return { texto: lineaTarjeta(guardada), datos: guardada };
  },
});

// --------------------------------------------------------------------------------- créditos

const EDITABLES_CREDITO = ["descripcion", "institucion", "etiqueta", "cuenta_pago"] as const;
const CALENDARIO_CREDITO = [
  "tipo",
  "monto_original",
  "num_pagos",
  "pago",
  "tasa_anual_bps",
  "periodicidad",
  "fecha_primer_pago",
  "dia_pago_1",
  "dia_pago_2",
  "forma_pago",
  "pagos_realizados",
] as const;

const lineaCredito = (c: Objeto) =>
  `Guardé el crédito «${c.descripcion}»${c.institucion ? ` (${c.institucion})` : ""}: ${c.num_pagos} pagos ` +
  `${c.periodicidad === "quincenal" ? "quincenales" : "mensuales"} de ${pesos(c.pago_centavos)}, tasa ` +
  `${tasa(c.tasa_anual_bps)}; saldo pendiente ${pesos(c.saldo_pendiente_centavos)}. id ${c.id}.`;

const guardarCredito = definir({
  nombre: "guardar_credito",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige un crédito de pagos fijos (nómina, automotriz, personal, hipotecario). Sin credito: " +
    "alta con descripcion, tipo, monto_original y pago (pesos como texto), num_pagos (2 a 360), periodicidad, " +
    "fecha_primer_pago, dia_pago_1 (y dia_pago_2 si es quincenal) y forma_pago; tasa_anual_bps en puntos " +
    "base (1250 = 12.50 %) opcional; pagos_realizados si ya iba en curso. Con credito (id o descripción): " +
    "solo cambian descripcion, institucion, etiqueta y cuenta_pago (null las quita); el calendario no se edita.",
  esquema: z.strictObject({
    credito: idONombre.optional().describe("Crédito a corregir, por id o descripción; sin él, alta"),
    descripcion: z.string().trim().min(1).max(200).optional(),
    tipo: z.enum(["nomina", "automotriz", "personal", "hipotecario"]).optional(),
    institucion: z.string().trim().max(120).optional(),
    monto_original: monto.optional().describe("Monto prestado en pesos"),
    num_pagos: z.number().int().min(2).max(360).optional(),
    pago: monto.optional().describe("Pago de cada periodo en pesos"),
    tasa_anual_bps: tasaEnPuntosBase(20000).optional().describe("Tasa anual en puntos base: 1250 = 12.50 %"),
    periodicidad: z.enum(["quincenal", "mensual"]).optional(),
    fecha_primer_pago: fecha.optional(),
    dia_pago_1: diaDelMes.optional(),
    dia_pago_2: diaDelMes.optional().describe("Solo quincenal"),
    forma_pago: z.enum(["descuento_nomina", "debito", "efectivo"]).optional(),
    pagos_realizados: z.number().int().min(0).optional().describe("Solo en el alta"),
    etiqueta: idONombre.nullable().optional().describe("Etiqueta por id o nombre; null la quita"),
    cuenta_pago: cuentaAnulable.describe("Cuenta de pago por id o nombre; null la quita"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { credito, monto_original, pago, etiqueta, cuenta_pago, ...resto } = args;
    if (credito !== undefined) {
      rechazarCampos(
        args,
        CALENDARIO_CREDITO,
        `Un crédito dado de alta solo cambia ${EDITABLES_CREDITO.join(", ")}: su calendario ya está comprometido. No se puede cambiar`,
      );
      exigirAlgunCambio({ descripcion: args.descripcion, institucion: args.institucion, etiqueta, cuenta_pago });
      const id = await ctx.resolver("credito", credito, INACTIVOS);
      const cuerpo = {
        ...definidos({ descripcion: args.descripcion, institucion: args.institucion }),
        ...(await referenciaDelCuerpo(ctx, "etiqueta", etiqueta, "etiqueta_id")),
        ...(await referenciaDelCuerpo(ctx, "cuenta", cuenta_pago, "cuenta_pago_id")),
      };
      const guardado = objeto((await ctx.pedir("PUT", `/api/creditos/${id}`, cuerpo)).datos);
      return { texto: lineaCredito(guardado), datos: guardado };
    }
    exigirCampos(
      args,
      ["descripcion", "tipo", "monto_original", "num_pagos", "pago", "periodicidad", "fecha_primer_pago", "dia_pago_1", "forma_pago"],
      "Para dar de alta el crédito",
    );
    const cuerpo = {
      ...definidos(resto),
      monto_original_centavos: aCentavos(monto_original!),
      pago_centavos: aCentavos(pago!),
      ...(await referenciaDelCuerpo(ctx, "etiqueta", etiqueta, "etiqueta_id")),
      ...(await referenciaDelCuerpo(ctx, "cuenta", cuenta_pago, "cuenta_pago_id")),
    };
    const creado = objeto((await ctx.pedir("POST", "/api/creditos", cuerpo)).datos);
    return { texto: lineaCredito(creado), datos: creado };
  },
});

// ---------------------------------------------------------------------------------- cuentas

const SOLO_AHORRO = ["tasa_anual_bps", "periodicidad_abono", "dia_rendimiento"] as const;
const NOMBRE_TIPO_CUENTA: Record<string, string> = { debito: "débito", ahorro: "ahorro", efectivo: "efectivo" };

const lineaCuenta = (c: Objeto, tipo: string) =>
  `Guardé la cuenta «${c.nombre}» (${NOMBRE_TIPO_CUENTA[tipo] ?? tipo}${tipo === "ahorro" ? `, tasa ${tasa(c.tasa_anual_bps)}` : ""}): ` +
  `saldo ${pesos(c.saldo_centavos)}${c.activa === false ? "; desactivada" : ""}. id ${c.id}.`;

const guardarCuenta = definir({
  nombre: "guardar_cuenta",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige una cuenta de débito, ahorro (caja) o efectivo. Sin cuenta: alta con nombre; tipo " +
    "(debito por omisión), banco, color, saldo_inicial (pesos como texto; negativo solo en débito) al cierre de " +
    "fecha_saldo_inicial, principal; en ahorro, tasa_anual_bps (450 = 4.50 %), periodicidad_abono y " +
    "dia_rendimiento. Con cuenta (id o nombre): cambia solo los campos que mandes; el tipo no se cambia. En una " +
    "caja de ahorro el saldo se cuadra con ajustar_saldo, no con saldo_inicial.",
  esquema: z.strictObject({
    cuenta: idONombre.optional().describe("Cuenta a corregir, por id o nombre; sin ella, alta"),
    nombre: nombreCorto.optional(),
    banco: z.string().trim().max(60).optional(),
    tipo: z.enum(["debito", "ahorro", "efectivo"]).optional().describe("Solo en el alta"),
    color: color.optional(),
    saldo_inicial: z.string().min(1).max(30).optional().describe('Saldo en pesos, por ejemplo "1234.56" o "-250"'),
    fecha_saldo_inicial: fecha.nullable().optional().describe("Fecha del saldo inicial; null cuenta todo el historial"),
    principal: z.boolean().optional().describe("Solo débito"),
    activa: z.boolean().optional().describe("Solo al corregir"),
    tasa_anual_bps: tasaEnPuntosBase(10000).optional().describe("Solo ahorro: 450 = 4.50 %"),
    periodicidad_abono: z.enum(["mensual", "diario"]).optional().describe("Solo ahorro"),
    dia_rendimiento: diaDelMes.optional().describe("Solo ahorro"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { cuenta, saldo_inicial, ...resto } = args;
    const saldo_inicial_centavos = saldo_inicial === undefined ? undefined : saldoACentavos(saldo_inicial);
    if (cuenta === undefined) {
      rechazarCampos(args, ["activa"], "Al dar de alta no se usa");
      exigirCampos(args, ["nombre"], "Para dar de alta la cuenta");
      const tipo = args.tipo ?? "debito";
      if (tipo !== "ahorro") rechazarCampos(args, SOLO_AHORRO, "Solo una caja de ahorro lleva");
      const cuerpo = definidos({ ...resto, saldo_inicial_centavos });
      const creada = objeto((await ctx.pedir("POST", "/api/cuentas", cuerpo)).datos);
      return { texto: lineaCuenta(creada, tipo), datos: creada };
    }
    rechazarCampos(args, ["tipo"], "El tipo de una cuenta no se cambia (cambiaría qué saldo admite); no mandes");
    exigirAlgunCambio({ ...resto, saldo_inicial });
    const id = await ctx.resolver("cuenta", cuenta, INACTIVOS);
    const actual = (await leer(ctx, `/api/cuentas${consulta([["incluir_inactivas", true]])}`)) as Objeto[];
    const tipo = (Array.isArray(actual) ? actual : []).find((c) => c.id === id)?.tipo;
    if (typeof tipo !== "string") throw new ErrorDeHerramienta(`No encontré la cuenta con id ${id}.`);

    if (tipo === "ahorro") {
      rechazarCampos(
        args,
        ["saldo_inicial", "fecha_saldo_inicial"],
        "En una caja de ahorro el saldo se cuadra con ajustar_saldo; no mandes",
      );
      rechazarCampos(args, ["principal"], "Solo una cuenta de débito puede ser la principal; no mandes");
      const guardada = objeto((await ctx.pedir("PUT", `/api/ahorro/${id}`, definidos(resto))).datos);
      return { texto: lineaCuenta(guardada, tipo), datos: guardada };
    }
    rechazarCampos(args, SOLO_AHORRO, "Solo una caja de ahorro lleva");
    const cuerpo = definidos({ ...resto, saldo_inicial_centavos });
    const guardada = objeto((await ctx.pedir("PUT", `/api/cuentas/${id}`, cuerpo)).datos);
    return { texto: lineaCuenta(guardada, tipo), datos: guardada };
  },
});

// -------------------------------------------------------------------------------- etiquetas

const guardarEtiqueta = definir({
  nombre: "guardar_etiqueta",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige una etiqueta. Sin etiqueta: alta con nombre y color (#rrggbb) opcional. Con " +
    "etiqueta (id o nombre, también si está desactivada): cambia nombre, color o activa (false la desactiva, true la reactiva).",
  esquema: z.strictObject({
    etiqueta: idONombre.optional().describe("Etiqueta a corregir, por id o nombre; sin ella, alta"),
    nombre: nombreCorto.optional(),
    color: color.optional(),
    activa: z.boolean().optional().describe("Solo al corregir"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { etiqueta, ...resto } = args;
    let guardada: Objeto;
    if (etiqueta === undefined) {
      rechazarCampos(args, ["activa"], "Al dar de alta no se usa");
      exigirCampos(args, ["nombre"], "Para dar de alta la etiqueta");
      guardada = objeto((await ctx.pedir("POST", "/api/etiquetas", definidos(resto))).datos);
    } else {
      exigirAlgunCambio(resto);
      const id = await ctx.resolver("etiqueta", etiqueta, INACTIVOS);
      guardada = objeto((await ctx.pedir("PUT", `/api/etiquetas/${id}`, definidos(resto))).datos);
    }
    const texto = `Guardé la etiqueta «${guardada.nombre}» (${guardada.color})${guardada.activa === false ? "; desactivada" : ""}. id ${guardada.id}.`;
    return { texto, datos: guardada };
  },
});

export const HERRAMIENTAS_ADMINISTRACION_CATALOGOS = [guardarTarjeta, guardarCredito, guardarCuenta, guardarEtiqueta];
