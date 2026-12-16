// `eliminar` (permiso `gastos:borrar`, especificación §7): un registro por llamada. Antes de borrar
// lee el registro cuando la app ofrece cómo (detalle por id o la lista que lo contiene), para decir
// qué se borró; si la lectura falla o el registro no aparece en ella, no borra. Por nombre se
// encuentran también los registros inactivos. Solo los tipos cuyo DELETE está en `RUTAS_MCP`.
import { z } from "zod";
import { type Objeto, fecha as fechaVisible, lista, objeto, pesos } from "../compacto";
import { ErrorDeHerramienta } from "../errores";
import type { TipoDeNombre } from "../nombres";
import type { Anotaciones, ContextoHerramienta } from "../tipos";
import { INACTIVOS, consulta, definir, leer } from "./esquemas";

const TIPOS = [
  "gasto",
  "ingreso",
  "compra_msi",
  "credito",
  "cuenta",
  "meta",
  "aportacion",
  "plantilla_gasto",
  "plantilla_ingreso",
  "pago_tarjeta",
  "movimiento_cuenta",
  "movimiento_ahorro",
  "transferencia",
  "ultimo_abono_credito",
] as const;
type TipoBorrable = (typeof TIPOS)[number];

/** Lo que se leyó antes de borrar: la frase de la respuesta y el registro. */
interface Lectura {
  frase: string;
  registro?: Objeto;
  /** Solo cuenta: si la app la borra o la desactiva. */
  accion?: string;
}

interface Borrable {
  /** «el gasto», para los mensajes. */
  articulo: string;
  /** Catálogo en que se busca si `id` llega como nombre. */
  catalogo?: TipoDeNombre;
  /** El id es una clave de texto (transferencia). */
  clave?: boolean;
  ruta(id: number | string): string;
  leer?(ctx: ContextoHerramienta, id: number): Promise<Lectura>;
}

const de = (fecha: unknown, centavos: unknown) => ` del ${fechaVisible(fecha)} por ${pesos(centavos)}`;

/** El elemento de la lista `ruta` con ese `id`, o `undefined`. */
async function buscarEnLista(ctx: ContextoHerramienta, ruta: string, id: number): Promise<Objeto | undefined> {
  return lista(await leer(ctx, ruta)).find((e) => e.id === id);
}

/** Lo que no aparece en la lectura previa no se borra: el id puede estar mal. */
const noEncontrado = (articulo: string, id: number) =>
  new ErrorDeHerramienta(`No encontré ${articulo} con id ${id}; no borré nada. Las herramientas de consulta dan el id.`);

async function leerPlantilla(ctx: ContextoHerramienta, tipo: "gasto" | "ingreso", id: number): Promise<Lectura> {
  const ruta = `/api/${tipo === "gasto" ? "gastos" : "ingresos"}-recurrentes${consulta([["incluir_inactivas", true]])}`;
  const p = await buscarEnLista(ctx, ruta, id);
  const conservados = `Los ${tipo === "gasto" ? "gastos" : "ingresos"} ya registrados se conservan.`;
  if (!p) throw noEncontrado(`el ${tipo} recurrente`, id);
  return { frase: `Se borró el ${tipo} recurrente «${p.descripcion}» de ${pesos(p.monto_centavos)}. ${conservados}`, registro: p };
}

const BORRABLES: Record<TipoBorrable, Borrable> = {
  gasto: {
    articulo: "el gasto",
    ruta: (id) => `/api/gastos/${id}`,
    async leer(ctx, id) {
      const g = objeto(await leer(ctx, `/api/gastos/${id}`));
      return { frase: `Se borró el gasto «${g.descripcion}»${de(g.fecha, g.monto_centavos)}.`, registro: g };
    },
  },
  ingreso: { articulo: "el ingreso", ruta: (id) => `/api/ingresos/${id}` },
  compra_msi: {
    articulo: "la compra a meses",
    catalogo: "compra_msi",
    ruta: (id) => `/api/msi/${id}`,
    async leer(ctx, id) {
      const c = objeto(await leer(ctx, `/api/msi/${id}`));
      return { frase: `Se borró la compra a meses «${c.descripcion}»${de(c.fecha_compra, c.monto_total_centavos)}.`, registro: c };
    },
  },
  credito: {
    articulo: "el crédito",
    catalogo: "credito",
    ruta: (id) => `/api/creditos/${id}`,
    async leer(ctx, id) {
      const c = objeto(await leer(ctx, `/api/creditos/${id}`));
      return { frase: `Se borró el crédito «${c.descripcion}» de ${pesos(c.monto_original_centavos)} con su calendario.`, registro: c };
    },
  },
  cuenta: {
    articulo: "la cuenta",
    catalogo: "cuenta",
    ruta: (id) => `/api/cuentas/${id}`,
    async leer(ctx, id) {
      const c = await buscarEnLista(ctx, `/api/cuentas${consulta([["incluir_inactivas", true]])}`, id);
      const { accion } = objeto(await leer(ctx, `/api/cuentas/${id}/eliminacion`));
      const nombre = c ? `la cuenta «${c.nombre}»` : `la cuenta con id ${id}`;
      const frase =
        accion === "desactivar"
          ? `${nombre[0]!.toUpperCase()}${nombre.slice(1)} tiene movimientos o algo apunta a ella, así que no se borró: se desactivó.`
          : `Se borró ${nombre}.`;
      return { frase, registro: c, accion };
    },
  },
  meta: {
    articulo: "la meta",
    catalogo: "meta",
    ruta: (id) => `/api/metas/${id}`,
    async leer(ctx, id) {
      const m = objeto(await leer(ctx, `/api/metas/${id}`));
      return { frase: `Se borró la meta «${m.nombre}» de ${pesos(m.monto_objetivo_centavos)}, con sus aportaciones.`, registro: m };
    },
  },
  aportacion: {
    articulo: "la aportación",
    ruta: (id) => `/api/metas/aportaciones/${id}`,
    async leer(ctx, id) {
      for (const meta of lista(await leer(ctx, `/api/metas${consulta([["incluir_archivadas", true]])}`))) {
        const a = lista(meta.aportaciones ?? []).find((e) => e.id === id);
        if (a) return { frase: `Se borró la aportación a la meta «${meta.nombre}»${de(a.fecha, a.monto_centavos)}.`, registro: a };
      }
      throw noEncontrado("la aportación", id);
    },
  },
  plantilla_gasto: {
    articulo: "el gasto recurrente",
    catalogo: "plantilla_gasto",
    ruta: (id) => `/api/gastos-recurrentes/${id}`,
    leer: (ctx, id) => leerPlantilla(ctx, "gasto", id),
  },
  plantilla_ingreso: {
    articulo: "el ingreso recurrente",
    catalogo: "plantilla_ingreso",
    ruta: (id) => `/api/ingresos-recurrentes/${id}`,
    leer: (ctx, id) => leerPlantilla(ctx, "ingreso", id),
  },
  pago_tarjeta: { articulo: "el pago a tarjeta", ruta: (id) => `/api/tarjetas/pagos/${id}` },
  movimiento_cuenta: { articulo: "el movimiento de cuenta", ruta: (id) => `/api/cuentas/movimientos/${id}` },
  movimiento_ahorro: {
    articulo: "el movimiento de ahorro",
    ruta: (id) => `/api/ahorro/movimientos/${id}`,
    async leer(ctx, id) {
      for (const caja of lista(objeto(await leer(ctx, "/api/ahorro")).cajas ?? [])) {
        const m = lista(caja.movimientos ?? []).find((e) => e.id === id);
        if (m) {
          return {
            frase: `Se borró el movimiento (${String(m.tipo).replace(/_/g, " ")}) de «${caja.nombre}»${de(m.fecha, m.monto_centavos)}.`,
            registro: m,
          };
        }
      }
      throw noEncontrado("el movimiento de ahorro", id);
    },
  },
  transferencia: {
    articulo: "la transferencia",
    clave: true,
    ruta: (id) => `/api/cuentas/transferencias/${encodeURIComponent(String(id))}`,
  },
  ultimo_abono_credito: {
    articulo: "el último abono del crédito",
    catalogo: "credito",
    ruta: (id) => `/api/creditos/${id}/abonos/ultimo`,
    async leer(ctx, id) {
      const c = objeto(await leer(ctx, `/api/creditos/${id}`));
      const ultimo = lista(c.abonos ?? []).at(-1);
      if (!ultimo) throw new ErrorDeHerramienta(`El crédito «${c.descripcion}» no tiene abonos a capital que deshacer.`);
      return { frase: `Se borró el último abono del crédito «${c.descripcion}»${de(ultimo.fecha, ultimo.monto_centavos)}.`, registro: ultimo };
    },
  },
};

const ANOTACIONES_BORRADO: Anotaciones = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export const HERRAMIENTA_ELIMINAR = definir({
  nombre: "eliminar",
  tipo: "borrado",
  descripcion:
    "Borra UN registro y NO se puede deshacer. Antes de llamarla, confirma con la persona qué se va a borrar " +
    "(descripción, fecha y monto). tipo: gasto, ingreso, compra_msi, credito, cuenta, meta, aportacion, " +
    "plantilla_gasto, plantilla_ingreso, pago_tarjeta, movimiento_cuenta, movimiento_ahorro, transferencia o " +
    "ultimo_abono_credito. id: el número del registro (lo dan las herramientas de consulta); compra_msi, " +
    "credito, cuenta, meta, las plantillas y ultimo_abono_credito (el crédito) aceptan también el nombre; " +
    "transferencia, su clave de texto. Borrar un crédito o una compra a meses borra su calendario; una meta, " +
    "sus aportaciones. Una cuenta con movimientos no se borra: se desactiva. La respuesta dice qué se borró.",
  esquema: z.strictObject({
    tipo: z.enum(TIPOS),
    id: z.union([z.number().int().positive(), z.string().trim().min(1).max(100)]).describe("id, nombre o clave"),
  }),
  anotaciones: ANOTACIONES_BORRADO,
  async ejecutar(ctx, args) {
    const borrable = BORRABLES[args.tipo];
    let id: number | string = args.id;
    if (borrable.clave) {
      id = String(id);
    } else if (typeof id === "string") {
      if (!borrable.catalogo) {
        throw new ErrorDeHerramienta(`Para borrar ${borrable.articulo} indica su id (un número); las herramientas de consulta lo dan.`);
      }
      id = await ctx.resolver(borrable.catalogo, id, INACTIVOS);
    }
    const lectura = borrable.leer && typeof id === "number" ? await borrable.leer(ctx, id) : undefined;
    await ctx.pedir("DELETE", borrable.ruta(id));
    const texto = lectura?.frase ?? `Se borró ${borrable.articulo} ${borrable.clave ? `«${id}» con sus dos movimientos` : `con id ${id}`}.`;
    const datos: Objeto = { tipo: args.tipo, id };
    if (lectura?.registro) datos.registro = lectura.registro;
    if (lectura?.accion) datos.accion = lectura.accion;
    return { texto, datos };
  },
});
