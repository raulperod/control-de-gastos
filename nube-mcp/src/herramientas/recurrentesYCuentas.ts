// Confirmar u omitir recurrentes, aportar a metas y mover dinero entre cuentas. Los cuerpos son los
// de `ConfirmarOcurrencia`, `OmitirOcurrencia`, `AportacionCrear`, `TransferenciaCrear`,
// `AjusteCrear` y `ConfirmacionRendimiento` (`backend/app/esquemas/` y `rutas/ahorro.py`).
import { z } from "zod";
import { type Objeto, fecha as fechaVisible, hoyDeLaApp, lista, objeto, pesos, porcentaje } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import { aCentavos, saldoACentavos } from "../moneda";
import type { ContextoHerramienta } from "../tipos";
import {
  ANOTACIONES_ESCRITURA,
  cuentaAnulable,
  cuentaDelCuerpo,
  definir,
  fecha,
  fechaDeCaptura,
  idONombre,
  leer,
  monto,
  nombreDado,
} from "./esquemas";

const tipoRecurrente = z.enum(["gasto", "ingreso"]).describe("gasto (servicio o suscripción) o ingreso (nómina, etc.)");

interface Pendientes {
  /** id de la plantilla. */
  id: number;
  /** Las ocurrencias pendientes de esa plantilla, de la más antigua a la más reciente. */
  ocurrencias: Objeto[];
  /** Ruta de la plantilla: `/api/gastos-recurrentes/{id}` o `/api/ingresos-recurrentes/{id}`. */
  ruta: string;
}

/**
 * Las ocurrencias pendientes de una plantilla, en orden. Se confirman de la más antigua a la más
 * reciente porque `ultima_confirmacion` es una sola marca de agua: saltarse una la perdería.
 */
async function pendientesDe(ctx: ContextoHerramienta, tipo: "gasto" | "ingreso", plantilla: number | string): Promise<Pendientes> {
  const id = await ctx.resolver(tipo === "gasto" ? "plantilla_gasto" : "plantilla_ingreso", plantilla);
  const todas = objeto(await leer(ctx, "/api/recurrentes/pendientes"));
  const ocurrencias = lista(todas[tipo === "gasto" ? "gastos" : "ingresos"] ?? [])
    .filter((o) => o.recurrente_id === id)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!ocurrencias.length) {
    throw new ErrorDeHerramienta(
      `El ${tipo} recurrente ${nombreDado(plantilla)} no tiene ocurrencias pendientes de confirmar.`,
    );
  }
  return { id, ocurrencias, ruta: `/api/${tipo === "gasto" ? "gastos" : "ingresos"}-recurrentes/${id}` };
}

const quedan = (n: number) =>
  n === 0 ? "no quedan pendientes" : n === 1 ? "queda 1 pendiente" : `quedan ${n} pendientes`;

const confirmarRecurrente = definir({
  nombre: "confirmar_recurrente",
  tipo: "escritura",
  descripcion:
    "Confirma la ocurrencia pendiente MÁS ANTIGUA de un gasto o ingreso recurrente (plantilla por id o " +
    "descripción) y registra el movimiento. No acepta fecha: las ocurrencias se confirman en orden, de la " +
    "más antigua a la más reciente; para llegar a la de este mes, confirma u omite antes las anteriores. La " +
    "respuesta dice cuál confirmó y cuántas quedan. monto si el cobro real fue distinto del sugerido; " +
    "cuenta: sin ella, la de la plantilla; null, ninguna. Si la ocurrencia se parece a un movimiento ya " +
    "capturado, no la confirma (lo duplicaría): usa omitir_recurrente, o aunque_haya_parecido true si de " +
    "verdad es otro movimiento.",
  esquema: z.strictObject({
    plantilla: idONombre.describe("Gasto o ingreso recurrente por id o descripción"),
    tipo: tipoRecurrente,
    monto: monto.optional().describe("Monto real en pesos; sin él, el sugerido"),
    cuenta: cuentaAnulable.describe("Cuenta; null, ninguna; sin ella, la de la plantilla"),
    aunque_haya_parecido: z
      .boolean()
      .optional()
      .describe("true confirma aunque la ocurrencia se parezca a un movimiento ya capturado; solo si la persona dice que es otro"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const montoReal = args.monto === undefined ? undefined : aCentavos(args.monto);
    const { ocurrencias, ruta } = await pendientesDe(ctx, args.tipo, args.plantilla);
    const ocurrencia = ocurrencias[0]!;
    const parecido = ocurrencia.parecido as Objeto | null | undefined;
    if (parecido && !args.aunque_haya_parecido) {
      throw new ErrorDeHerramienta(
        `La ocurrencia más antigua, la del ${fechaVisible(ocurrencia.fecha)}, se parece a «${parecido.descripcion}» ` +
          `del ${fechaVisible(parecido.fecha)} por ${pesos(parecido.monto_centavos)}, ya capturado; confirmarla lo ` +
          "duplicaría. No guardé nada. Usa omitir_recurrente, o repite con aunque_haya_parecido true si es otro movimiento.",
      );
    }
    const cuerpo = {
      fecha: ocurrencia.fecha,
      monto_centavos: montoReal ?? ocurrencia.monto_sugerido_centavos,
      ...(await cuentaDelCuerpo(ctx, args.cuenta)),
    };
    const movimiento = objeto((await ctx.pedir("POST", `${ruta}/confirmar`, cuerpo)).datos);
    return {
      texto:
        `Confirmé la de ${fechaVisible(ocurrencia.fecha)} («${ocurrencia.descripcion}», ${pesos(movimiento.monto_centavos)}); ` +
        `${quedan(ocurrencias.length - 1)}. Registré el ${args.tipo} id ${movimiento.id}.`,
      datos: { ...movimiento, pendientes_restantes: ocurrencias.length - 1 },
    };
  },
});

const omitirRecurrente = definir({
  nombre: "omitir_recurrente",
  tipo: "escritura",
  descripcion:
    "Da por atendida, sin registrar nada, la ocurrencia pendiente MÁS ANTIGUA de un gasto o ingreso " +
    "recurrente (plantilla por id o descripción): para cuando ya se capturó a mano. No acepta fecha; la " +
    "respuesta dice cuál omitió y cuántas quedan.",
  esquema: z.strictObject({
    plantilla: idONombre.describe("Gasto o ingreso recurrente por id o descripción"),
    tipo: tipoRecurrente,
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const { ocurrencias, ruta } = await pendientesDe(ctx, args.tipo, args.plantilla);
    const ocurrencia = ocurrencias[0]!;
    await ctx.pedir("POST", `${ruta}/omitir`, { fecha: ocurrencia.fecha });
    return {
      texto:
        `Omití la de ${fechaVisible(ocurrencia.fecha)} («${ocurrencia.descripcion}») sin registrar nada; ` +
        `${quedan(ocurrencias.length - 1)}.`,
      datos: { fecha: ocurrencia.fecha, pendientes_restantes: ocurrencias.length - 1 },
    };
  },
});

const nota = z.string().trim().max(200).optional();

const aportarAMeta = definir({
  nombre: "aportar_a_meta",
  tipo: "escritura",
  descripcion: "Registra una aportación a una meta de ahorro (id o nombre). monto en pesos como texto; sin fecha, hoy.",
  esquema: z.strictObject({
    meta: idONombre.describe("Meta por id o nombre"),
    monto,
    fecha: fechaDeCaptura,
    nota,
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    const id = await ctx.resolver("meta", args.meta);
    const fechaAportacion = args.fecha ?? hoyDeLaApp();
    const cuerpo = { fecha: fechaAportacion, monto_centavos, ...(args.nota === undefined ? {} : { nota: args.nota }) };
    const m = objeto((await ctx.pedir("POST", `/api/metas/${id}/aportaciones`, cuerpo)).datos);
    return {
      texto:
        `Aporté ${pesos(monto_centavos)} a «${m.nombre}» el ${fechaVisible(fechaAportacion)}. Llevas ` +
        `${pesos(m.total_aportado_centavos)} de ${pesos(m.monto_objetivo_centavos)} (${porcentaje(m.porcentaje)}); ` +
        `faltan ${pesos(m.restante_centavos)}.`,
      datos: m,
    };
  },
});

const extremo = idONombre.nullable().optional();

const transferirEntreCuentas = definir({
  nombre: "transferir_entre_cuentas",
  tipo: "escritura",
  descripcion:
    "Mueve dinero entre cuentas (id o nombre). Sin origen (o null), el dinero llega de fuera de tus " +
    "cuentas; sin destino (o null), sale hacia fuera de ellas. No es gasto ni ingreso. Sin fecha, hoy.",
  esquema: z.strictObject({
    origen: extremo.describe("Cuenta de la que sale; null o sin ella, de fuera de tus cuentas"),
    destino: extremo.describe("Cuenta a la que llega; null o sin ella, fuera de tus cuentas"),
    monto,
    fecha: fechaDeCaptura,
    nota,
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    if ((args.origen ?? null) === null && (args.destino ?? null) === null) {
      throw new ErrorDeHerramienta("Indica la cuenta de origen, la de destino o ambas.");
    }
    const id = (c: number | string | null | undefined) =>
      c === undefined || c === null ? Promise.resolve(null) : ctx.resolver("cuenta", c);
    const cuerpo = {
      origen_id: await id(args.origen),
      destino_id: await id(args.destino),
      fecha: args.fecha ?? hoyDeLaApp(),
      monto_centavos,
      ...(args.nota === undefined ? {} : { nota: args.nota }),
    };
    await ctx.pedir("POST", "/api/cuentas/transferencias", cuerpo);
    const lado = (c: number | string | null | undefined) =>
      c === undefined || c === null ? "fuera de tus cuentas" : `la cuenta ${nombreDado(c)}`;
    return {
      texto:
        `Transferí ${pesos(monto_centavos)} de ${lado(args.origen)} a ${lado(args.destino)} el ` +
        `${fechaVisible(cuerpo.fecha)}.`,
      datos: cuerpo,
    };
  },
});

const ajustarSaldo = definir({
  nombre: "ajustar_saldo",
  tipo: "escritura",
  descripcion:
    "Ajusta una cuenta (id o nombre) al saldo que dice el banco: la app registra la diferencia como ajuste " +
    "(no es gasto ni ingreso). saldo_banco en pesos como texto; admite 0 y negativo (débito sobregirado). " +
    "fecha del saldo; sin ella, hoy.",
  esquema: z.strictObject({
    cuenta: idONombre.describe("Cuenta por id o nombre"),
    saldo_banco: z.string().min(1).max(30).describe('Saldo del banco en pesos, por ejemplo "1,234.56" o "-250"'),
    fecha: fecha.optional().describe("Fecha del saldo AAAA-MM-DD; sin ella, hoy"),
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const saldo_banco_centavos = saldoACentavos(args.saldo_banco);
    const id = await ctx.resolver("cuenta", args.cuenta);
    const cuerpo = { saldo_banco_centavos, ...(args.fecha === undefined ? {} : { fecha: args.fecha }) };
    const c = objeto((await ctx.pedir("POST", `/api/cuentas/${id}/ajustes`, cuerpo)).datos);
    return {
      texto:
        `Ajusté «${c.nombre}» al saldo del banco de ${pesos(saldo_banco_centavos)}` +
        `${args.fecha ? ` al ${fechaVisible(args.fecha)}` : ""}; su saldo de hoy es ${pesos(c.saldo_centavos)}.`,
      datos: c,
    };
  },
});

const registrarRendimiento = definir({
  nombre: "registrar_rendimiento",
  tipo: "escritura",
  descripcion:
    "Confirma el rendimiento que el banco abonó a una caja de ahorro (cuenta de ahorro, id o nombre). monto " +
    "neto en pesos como texto (ver_cuentas en la vista rendimiento da lo generado); sin fecha, hoy.",
  esquema: z.strictObject({
    cuenta: idONombre.describe("Cuenta de ahorro por id o nombre"),
    monto,
    fecha: fechaDeCaptura,
  }),
  anotaciones: ANOTACIONES_ESCRITURA,
  async ejecutar(ctx, args) {
    const monto_centavos = aCentavos(args.monto);
    const id = await ctx.resolver("cuenta", args.cuenta);
    const cuerpo = { fecha: args.fecha ?? hoyDeLaApp(), monto_centavos };
    const caja = objeto((await ctx.pedir("POST", `/api/ahorro/${id}/rendimientos`, cuerpo)).datos);
    return {
      texto:
        `Registré el rendimiento de ${pesos(monto_centavos)} en «${caja.nombre}» el ${fechaVisible(cuerpo.fecha)}; ` +
        `saldo ${pesos(caja.saldo_centavos)}.`,
      datos: caja,
    };
  },
});

export const HERRAMIENTAS_RECURRENTES_Y_CUENTAS = [
  confirmarRecurrente,
  omitirRecurrente,
  aportarAMeta,
  transferirEntreCuentas,
  ajustarSaldo,
  registrarRendimiento,
];
