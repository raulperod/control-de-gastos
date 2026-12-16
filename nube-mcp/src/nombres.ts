// Resolución de nombres a ids (especificación §7, «Nombres en vez de ids»).
import { pedirApp } from "./app";
import { ErrorDeHerramienta } from "./errores";
import type { Env, PropsMcp } from "./tipos";

export type TipoDeNombre =
  | "tarjeta"
  | "cuenta"
  | "credito"
  | "meta"
  | "etiqueta"
  | "plantilla_gasto"
  | "plantilla_ingreso"
  | "compra_msi";

interface Origen {
  /** Ruta de la lista. */
  ruta: string;
  /** Campo de cada elemento que hace de nombre (ver `backend/app/esquemas/`). */
  campo: string;
  /** Para los mensajes: «No encontré la tarjeta…». */
  singular: string;
  plural: string;
}

const ORIGENES: Record<TipoDeNombre, Origen> = {
  tarjeta: { ruta: "/api/tarjetas", campo: "alias", singular: "la tarjeta", plural: "tarjetas" },
  cuenta: { ruta: "/api/cuentas", campo: "nombre", singular: "la cuenta", plural: "cuentas" },
  credito: { ruta: "/api/creditos", campo: "descripcion", singular: "el crédito", plural: "créditos" },
  meta: { ruta: "/api/metas", campo: "nombre", singular: "la meta", plural: "metas" },
  etiqueta: { ruta: "/api/etiquetas", campo: "nombre", singular: "la etiqueta", plural: "etiquetas" },
  plantilla_gasto: {
    ruta: "/api/gastos-recurrentes",
    campo: "descripcion",
    singular: "el gasto recurrente",
    plural: "gastos recurrentes",
  },
  plantilla_ingreso: {
    ruta: "/api/ingresos-recurrentes",
    campo: "descripcion",
    singular: "el ingreso recurrente",
    plural: "ingresos recurrentes",
  },
  compra_msi: { ruta: "/api/msi", campo: "descripcion", singular: "la compra a meses", plural: "compras a meses" },
};

/** Minúsculas, sin acentos y con espacios normalizados. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

interface Opcion {
  id: number;
  nombre: string;
}

const listar = (opciones: Opcion[]) => opciones.map((o) => `«${o.nombre}» (id ${o.id})`).join(", ");

/**
 * Id de una tarjeta, cuenta, etc. dado por id o por nombre. Un número vale tal cual. Un texto se
 * busca en la lista de la app: gana la coincidencia exacta; si no hay, la única parcial; con dos o
 * más, o ninguna, responde las opciones y no se escribe nada.
 */
export async function resolver(
  env: Env,
  props: PropsMcp,
  grant: string,
  herramienta: string,
  tipo: TipoDeNombre,
  valor: number | string,
): Promise<number> {
  if (typeof valor === "number") return valor;
  const origen = ORIGENES[tipo];
  const { datos } = await pedirApp(env, props, grant, herramienta, "GET", origen.ruta);
  const opciones: Opcion[] = (Array.isArray(datos) ? datos : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .filter((e) => e.activa !== false)
    .filter((e) => typeof e.id === "number" && typeof e[origen.campo] === "string")
    .map((e) => ({ id: e.id as number, nombre: e[origen.campo] as string }));

  const buscado = normalizar(valor);
  const exactas = opciones.filter((o) => normalizar(o.nombre) === buscado);
  if (exactas.length === 1) return exactas[0]!.id;
  const candidatas =
    exactas.length > 1 ? exactas : buscado ? opciones.filter((o) => normalizar(o.nombre).includes(buscado)) : [];
  if (candidatas.length === 1) return candidatas[0]!.id;
  if (candidatas.length > 1) {
    throw new ErrorDeHerramienta(
      `«${valor}» coincide con varias opciones de ${origen.plural}: ${listar(candidatas)}. Indica el nombre completo o el id.`,
    );
  }
  if (opciones.length === 0) {
    throw new ErrorDeHerramienta(`No tienes ${origen.plural} registradas, así que no encontré ${origen.singular} «${valor}».`);
  }
  throw new ErrorDeHerramienta(`No encontré ${origen.singular} «${valor}». Opciones: ${listar(opciones)}.`);
}
