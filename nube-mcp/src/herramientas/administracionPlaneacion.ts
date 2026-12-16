// Presupuestos, metas, plantillas recurrentes y umbrales. Los cuerpos son los de
// `PresupuestosGuardarLote`, `CopiarPresupuestos`, `MetaCrear`/`MetaActualizar`,
// `GastoRecurrenteCrear`/`GastoRecurrenteActualizar`, `IngresoRecurrenteCrear`/
// `IngresoRecurrenteActualizar` y `ConfiguracionActualizar` (`backend/app/esquemas/`), que rechazan
// cualquier campo de más.
import { z } from "zod";
import { type Objeto, fecha as fechaVisible, hoyDeLaApp, lista, mesDeHoy, objeto, pesos } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import { aCentavos } from "../moneda";
import {
  ANOTACIONES_ESCRITURA,
  INACTIVOS,
  anioYMes,
  consulta,
  cuentaAnulable,
  definidos,
  definir,
  exigirAlgunCambio,
  exigirCampos,
  fecha,
  idONombre,
  leer,
  mes,
  monto,
  referenciaDelCuerpo,
  rechazarCampos,
} from "./esquemas";

const diaDelMes = z.number().int().min(1).max(31);
const mesVisible = (anio: unknown, numero: unknown) => `${String(numero).padStart(2, "0")}/${anio}`;

// ----------------------------------------------------------------------------- presupuestos

const lineaPresupuestos = (verbo: string, r: Objeto) => {
  const renglones = lista(r.presupuestos ?? []).map((p) => `${p.etiqueta_nombre} ${pesos(p.monto_centavos)}`);
  return (
    `${verbo} los presupuestos de ${mesVisible(r.anio, r.mes)}: ` +
    `${renglones.length ? renglones.join("; ") : "ninguno"}. Total ${pesos(r.total_presupuestado_centavos)}.`
  );
};

const guardarPresupuesto = definir({
  nombre: "guardar_presupuesto",
  tipo: "escritura",
  descripcion:
    "Fija los presupuestos por etiqueta de un mes (sin mes, el actual). presupuestos: lista de {etiqueta (id o " +
    "nombre), monto (pesos como texto, o null para quitar ese presupuesto)}; las etiquetas que no mandes " +
    "conservan su presupuesto. O bien copiar_mes_anterior true, que copia al mes los presupuestos del anterior.",
  esquema: z.strictObject({
    mes: mes.optional(),
    presupuestos: z
      .array(z.strictObject({ etiqueta: idONombre, monto: monto.nullable().describe("Pesos; null quita el presupuesto") }))
      .min(1)
      .max(100)
      .optional(),
    copiar_mes_anterior: z.boolean().optional(),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { anio, mes: numero } = args.mes ? anioYMes(args.mes) : mesDeHoy();
    if (args.copiar_mes_anterior) {
      if (args.presupuestos) throw new ErrorDeHerramienta("Manda presupuestos o copiar_mes_anterior, no los dos.");
      const copiado = objeto((await ctx.pedir("POST", "/api/presupuestos/copiar-mes-anterior", { anio, mes: numero })).datos);
      return { texto: lineaPresupuestos("Copié del mes anterior", copiado), datos: copiado };
    }
    if (!args.presupuestos) throw new ErrorDeHerramienta("Manda presupuestos, o copiar_mes_anterior true.");
    const cambios = args.presupuestos.map((p) => ({ etiqueta: p.etiqueta, centavos: p.monto === null ? null : aCentavos(p.monto) }));

    const actual = objeto(await leer(ctx, `/api/presupuestos${consulta([["anio", anio], ["mes", numero]])}`));
    const montos = new Map<number, number | null>(
      lista(actual.presupuestos ?? []).map((p) => [p.etiqueta_id as number, p.monto_centavos as number]),
    );
    const vistas = new Set<number>();
    for (const cambio of cambios) {
      const id = await ctx.resolver("etiqueta", cambio.etiqueta);
      if (vistas.has(id)) throw new ErrorDeHerramienta(`La etiqueta con id ${id} viene dos veces; mándala una sola.`);
      vistas.add(id);
      montos.set(id, cambio.centavos);
    }
    const presupuestos = [...montos]
      .filter((par): par is [number, number] => par[1] !== null)
      .map(([etiqueta_id, monto_centavos]) => ({ etiqueta_id, monto_centavos }));
    const guardado = objeto((await ctx.pedir("PUT", "/api/presupuestos", { anio, mes: numero, presupuestos })).datos);
    return { texto: lineaPresupuestos("Guardé", guardado), datos: guardado };
  },
});

// ------------------------------------------------------------------------------------ metas

const lineaMeta = (m: Objeto) =>
  `Guardé la meta «${m.nombre}»: objetivo ${pesos(m.monto_objetivo_centavos)}` +
  `${m.fecha_objetivo ? ` para el ${fechaVisible(m.fecha_objetivo)}` : ""}; ${m.estado}; aportado ` +
  `${pesos(m.total_aportado_centavos)}. id ${m.id}.`;

const guardarMeta = definir({
  nombre: "guardar_meta",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige una meta de ahorro. Sin meta: alta con nombre y monto_objetivo (pesos como texto); " +
    "fecha_objetivo opcional. Con meta (id o nombre): cambia solo los campos que mandes; fecha_objetivo null " +
    "la quita; estado activa, completada o archivada. Las aportaciones van con aportar_a_meta.",
  esquema: z.strictObject({
    meta: idONombre.optional().describe("Meta a corregir, por id o nombre; sin ella, alta"),
    nombre: z.string().trim().min(1).max(200).optional(),
    monto_objetivo: monto.optional(),
    fecha_objetivo: fecha.nullable().optional(),
    estado: z.enum(["activa", "completada", "archivada"]).optional().describe("Solo al corregir"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { meta, monto_objetivo, ...resto } = args;
    const monto_objetivo_centavos = monto_objetivo === undefined ? undefined : aCentavos(monto_objetivo);
    let guardada: Objeto;
    if (meta === undefined) {
      rechazarCampos(args, ["estado"], "Al dar de alta no se usa");
      exigirCampos(args, ["nombre", "monto_objetivo"], "Para dar de alta la meta");
      guardada = objeto((await ctx.pedir("POST", "/api/metas", definidos({ ...resto, monto_objetivo_centavos }))).datos);
    } else {
      exigirAlgunCambio({ ...resto, monto_objetivo });
      const id = await ctx.resolver("meta", meta, INACTIVOS);
      guardada = objeto((await ctx.pedir("PUT", `/api/metas/${id}`, definidos({ ...resto, monto_objetivo_centavos }))).datos);
    }
    return { texto: lineaMeta(guardada), datos: guardada };
  },
});

// ------------------------------------------------------------------------------ recurrentes

const SOLO_GASTO = ["dia_cobro", "mes_ancla", "metodo_pago", "tarjeta", "etiqueta"] as const;
const SOLO_INGRESO = ["tipo_ingreso", "monto_2", "dia_pago_1", "dia_pago_2"] as const;
const EDITABLES = { gasto: ["descripcion", "monto", "etiqueta", "activa", "cuenta"], ingreso: ["descripcion", "monto", "monto_2", "activa", "cuenta"] };
const NO_EDITABLES = {
  gasto: ["periodicidad", "dia_cobro", "mes_ancla", "metodo_pago", "tarjeta", "fecha_inicio"],
  ingreso: ["tipo_ingreso", "periodicidad", "dia_pago_1", "dia_pago_2", "fecha_inicio"],
};

const lineaRecurrente = (tipo: "gasto" | "ingreso", p: Objeto) =>
  `Guardé el ${tipo} recurrente «${p.descripcion}»: ${pesos(p.monto_centavos)}` +
  `${p.monto_centavos_2 ? ` y ${pesos(p.monto_centavos_2)}` : ""} ${p.periodicidad ?? ""}`.trimEnd() +
  `${p.proxima_ocurrencia ? `; próxima el ${fechaVisible(p.proxima_ocurrencia)}` : ""}` +
  `${p.activa === false ? "; desactivado" : ""}. id ${p.id}.`;

const guardarRecurrente = definir({
  nombre: "guardar_recurrente",
  tipo: "escritura",
  descripcion:
    "Da de alta o corrige una plantilla recurrente: tipo gasto (servicio o suscripción) o ingreso (nómina, " +
    "bono, trabajo extra). Alta de gasto: descripcion, monto, dia_cobro; periodicidad mensual (por omisión), " +
    "bimestral o anual (estas con mes_ancla 1-12); metodo_pago, tarjeta (solo a crédito), etiqueta y cuenta " +
    "opcionales. Alta de ingreso: descripcion, monto; tipo_ingreso, periodicidad quincenal (por omisión, días " +
    "dia_pago_1 y dia_pago_2; monto_2 si la segunda quincena es distinta) o mensual (solo dia_pago_1), cuenta. " +
    "fecha_inicio sin ella, hoy. Con plantilla (id o descripción) solo cambian descripcion, monto, activa, " +
    "cuenta (null la quita) y, en gasto, etiqueta (null la quita); en ingreso, monto_2 (null iguala las quincenas).",
  esquema: z.strictObject({
    tipo: z.enum(["gasto", "ingreso"]),
    plantilla: idONombre.optional().describe("Plantilla a corregir, por id o descripción; sin ella, alta"),
    descripcion: z.string().trim().min(1).max(200).optional(),
    monto: monto.optional(),
    periodicidad: z.enum(["quincenal", "mensual", "bimestral", "anual"]).optional(),
    fecha_inicio: fecha.optional(),
    activa: z.boolean().optional().describe("Solo al corregir"),
    cuenta: cuentaAnulable.describe("Cuenta por id o nombre; null la quita"),
    dia_cobro: diaDelMes.optional().describe("Solo gasto"),
    mes_ancla: z.number().int().min(1).max(12).optional().describe("Solo gasto bimestral o anual"),
    metodo_pago: z.enum(["efectivo", "debito", "credito"]).optional().describe("Solo gasto"),
    tarjeta: idONombre.optional().describe("Solo gasto a crédito: tarjeta por id o alias"),
    etiqueta: idONombre.nullable().optional().describe("Solo gasto: etiqueta por id o nombre; null la quita"),
    tipo_ingreso: z.enum(["nomina", "bono", "trabajo_extra"]).optional().describe("Solo ingreso"),
    monto_2: monto.nullable().optional().describe("Solo ingreso quincenal: monto de la segunda quincena"),
    dia_pago_1: diaDelMes.optional().describe("Solo ingreso"),
    dia_pago_2: diaDelMes.nullable().optional().describe("Solo ingreso quincenal"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { tipo, plantilla } = args;
    rechazarCampos(args, tipo === "gasto" ? SOLO_INGRESO : SOLO_GASTO, `Un ${tipo} recurrente no lleva`);
    const monto_centavos = args.monto === undefined ? undefined : aCentavos(args.monto);
    const monto_centavos_2 = args.monto_2 === undefined || args.monto_2 === null ? args.monto_2 : aCentavos(args.monto_2);
    const base = `/api/${tipo === "gasto" ? "gastos" : "ingresos"}-recurrentes`;

    if (plantilla !== undefined) {
      rechazarCampos(args, NO_EDITABLES[tipo], `De una plantilla dada de alta solo cambian ${EDITABLES[tipo].join(", ")}. No se puede cambiar`);
      const { tipo: _t, plantilla: _p, ...cambios } = args;
      exigirAlgunCambio(cambios);
      const id = await ctx.resolver(tipo === "gasto" ? "plantilla_gasto" : "plantilla_ingreso", plantilla, INACTIVOS);
      const cuerpo = {
        ...definidos({ descripcion: args.descripcion, monto_centavos, monto_centavos_2, activa: args.activa }),
        ...(await referenciaDelCuerpo(ctx, "etiqueta", args.etiqueta, "etiqueta_id")),
        ...(await referenciaDelCuerpo(ctx, "cuenta", args.cuenta, "cuenta_id")),
      };
      const guardada = objeto((await ctx.pedir("PUT", `${base}/${id}`, cuerpo)).datos);
      return { texto: lineaRecurrente(tipo, guardada), datos: guardada };
    }

    rechazarCampos(args, ["activa"], "Al dar de alta no se usa");
    let cuerpo: Objeto;
    if (tipo === "gasto") {
      exigirCampos(args, ["descripcion", "monto", "dia_cobro"], "Para dar de alta el gasto recurrente");
      if (args.periodicidad === "quincenal") throw new ErrorDeHerramienta("Un gasto recurrente es mensual, bimestral o anual.");
      const metodo_pago = args.metodo_pago ?? (args.tarjeta === undefined ? undefined : "credito");
      cuerpo = {
        ...definidos({
          descripcion: args.descripcion,
          monto_centavos,
          periodicidad: args.periodicidad,
          dia_cobro: args.dia_cobro,
          mes_ancla: args.mes_ancla,
          metodo_pago,
        }),
        ...(await referenciaDelCuerpo(ctx, "tarjeta", args.tarjeta, "tarjeta_id")),
        ...(await referenciaDelCuerpo(ctx, "etiqueta", args.etiqueta, "etiqueta_id")),
        ...(await referenciaDelCuerpo(ctx, "cuenta", args.cuenta, "cuenta_id")),
        fecha_inicio: args.fecha_inicio ?? hoyDeLaApp(),
      };
    } else {
      exigirCampos(args, ["descripcion", "monto"], "Para dar de alta el ingreso recurrente");
      if (args.periodicidad === "bimestral" || args.periodicidad === "anual") {
        throw new ErrorDeHerramienta("Un ingreso recurrente es quincenal o mensual.");
      }
      // La app pone dia_pago_2 = 31 por omisión, que un ingreso mensual rechaza.
      const dia_pago_2 = args.periodicidad === "mensual" && args.dia_pago_2 === undefined ? null : args.dia_pago_2;
      cuerpo = {
        ...definidos({
          descripcion: args.descripcion,
          tipo: args.tipo_ingreso,
          monto_centavos,
          monto_centavos_2,
          periodicidad: args.periodicidad,
          dia_pago_1: args.dia_pago_1,
          dia_pago_2,
        }),
        fecha_inicio: args.fecha_inicio ?? hoyDeLaApp(),
        ...(await referenciaDelCuerpo(ctx, "cuenta", args.cuenta, "cuenta_id")),
      };
    }
    const creada = objeto((await ctx.pedir("POST", base, cuerpo)).datos);
    return { texto: lineaRecurrente(tipo, creada), datos: creada };
  },
});

// ---------------------------------------------------------------------------- preferencias

const umbral = (maximo: number) => z.number().int().min(1).max(maximo).optional();

const guardarPreferencias = definir({
  nombre: "guardar_preferencias",
  tipo: "escritura",
  descripcion:
    "Cambia los umbrales de alerta, en porcentaje entero: umbral_utilizacion_medio y umbral_utilizacion_alto de " +
    "las tarjetas (1-100), umbral_presupuesto_alerta (1-100) y umbral_presupuesto_excedido (1-200). Solo cambian " +
    "los que mandes. Ningún otro ajuste (respaldo, retención del ahorro) se cambia desde aquí: va en la app.",
  esquema: z.strictObject(
    {
      umbral_utilizacion_medio: umbral(100),
      umbral_utilizacion_alto: umbral(100),
      umbral_presupuesto_alerta: umbral(100),
      umbral_presupuesto_excedido: umbral(200),
    },
    { error: (problema) => (problema.code === "unrecognized_keys" ? "Solo se cambian los umbrales de alerta; los demás ajustes van en la app" : undefined) },
  ),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    exigirAlgunCambio(args);
    const c = objeto((await ctx.pedir("PUT", "/api/configuracion", definidos(args))).datos);
    const texto =
      `Guardé los umbrales: utilización de tarjetas media ${c.umbral_utilizacion_medio} % y alta ` +
      `${c.umbral_utilizacion_alto} %; presupuesto en alerta ${c.umbral_presupuesto_alerta} % y excedido ` +
      `${c.umbral_presupuesto_excedido} %.`;
    return { texto, datos: c };
  },
});

export const HERRAMIENTAS_ADMINISTRACION_PLANEACION = [guardarPresupuesto, guardarMeta, guardarRecurrente, guardarPreferencias];
