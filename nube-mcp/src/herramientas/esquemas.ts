// Piezas de los esquemas de entrada (zod). Solo validan la forma; la app repite la validación con
// sus reglas (`backend/app/esquemas/`). Los nombres son los de la API, salvo dos reglas: un
// `*_centavos` se recibe como `*` en pesos (texto) y un `<x>_id` de catálogo como `<x>` (id o nombre).
import { z } from "zod";
import { ErrorDeHerramienta } from "../errores";
import type { TipoDeNombre } from "../nombres";
import type { ContextoHerramienta, Herramienta } from "../tipos";

/** `true` si `AAAA-MM-DD` existe en el calendario (sin 2026-13-01 ni 2026-02-30). */
function existe(texto: string): boolean {
  const [anio, mes, dia] = texto.split("-").map(Number) as [number, number, number];
  const instante = new Date(Date.UTC(anio, mes - 1, dia));
  return instante.getUTCFullYear() === anio && instante.getUTCMonth() === mes - 1 && instante.getUTCDate() === dia;
}

export const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe tener el formato AAAA-MM-DD")
  .refine(existe, "Esa fecha no existe en el calendario");

export const mes = z
  .string()
  .regex(/^(20\d\d)-(0[1-9]|1[0-2])$/, "El mes debe tener el formato AAAA-MM, por ejemplo 2026-08")
  .describe("Mes AAAA-MM; sin él, el mes en curso");

/** Monto en pesos como texto; lo convierte `aCentavos` (un formato no válido es error para el agente). */
export const monto = z.string().min(1).max(30).describe('Monto en pesos, por ejemplo "350" o "1,234.56"');

/** Id numérico o nombre (sin distinguir mayúsculas ni acentos). */
export const idONombre = z.union([z.number().int().positive(), z.string().trim().min(1).max(100)]);

/** Tasa anual en puntos base enteros, como la guarda la app (nunca un flotante). */
export const tasaEnPuntosBase = (maximo: number) =>
  z
    .number()
    .int({ error: "La tasa va en puntos base enteros: 12.5 % = 1250" })
    .min(0)
    .max(maximo);

export const pagina = z.number().int().min(1).default(1).describe("Página, desde 1");
export const porPagina = z.number().int().min(1).max(50).default(20).describe("Elementos por página (máximo 50)");

/** Meses de una proyección (1 a 60), como la API. */
export const mesesDeProyeccion = z.number().int().min(1).max(60).optional().describe("Meses a proyectar; 12 por omisión");

/** `"2026-08"` → `{anio: 2026, mes: 8}`. */
export function anioYMes(texto: string): { anio: number; mes: number } {
  const [anio, numero] = texto.split("-").map(Number) as [number, number];
  return { anio, mes: numero };
}

/** `?a=1&b=2` con los pares que tienen valor, en orden; una lista repite la clave. */
export function consulta(pares: Array<[string, unknown]>): string {
  const parametros = new URLSearchParams();
  for (const [clave, valor] of pares) {
    if (valor === undefined || valor === null) continue;
    for (const v of Array.isArray(valor) ? valor : [valor]) parametros.append(clave, String(v));
  }
  const texto = parametros.toString();
  return texto ? `?${texto}` : "";
}

/** Un campo que la variante elegida necesita y no llegó. */
export function requerido<T>(valor: T | undefined, mensaje: string): T {
  if (valor === undefined) throw new ErrorDeHerramienta(mensaje);
  return valor;
}

export const ANOTACIONES_LECTURA = { readOnlyHint: true, openWorldHint: false } as const;
export const ANOTACIONES_ESCRITURA = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/** Para `resolver` al editar, reactivar o eliminar: también los inactivos (no al capturar). */
export const INACTIVOS = { incluirInactivos: true } as const;

/** Fecha de una captura; sin ella, la de hoy en America/Mexico_City (`hoyDeLaApp`). */
export const fechaDeCaptura = fecha.optional().describe("Fecha AAAA-MM-DD; sin ella, hoy");

/** Una cuenta que se puede omitir (la app decide cuál) o anular (ninguna). */
export const cuentaAnulable = idONombre.nullable().optional();

/** `{cuenta_id}` para el cuerpo: nada si se omitió, `null` si se anuló, el id si se dio. */
export async function cuentaDelCuerpo(
  contexto: ContextoHerramienta,
  cuenta: number | string | null | undefined,
): Promise<{ cuenta_id?: number | null }> {
  if (cuenta === undefined) return {};
  return { cuenta_id: cuenta === null ? null : await contexto.resolver("cuenta", cuenta) };
}

/** Ids de etiquetas dadas por id o nombre, en orden. */
export async function idsDeEtiquetas(contexto: ContextoHerramienta, etiquetas: Array<number | string>): Promise<number[]> {
  const ids: number[] = [];
  for (const etiqueta of etiquetas) ids.push(await contexto.resolver("etiqueta", etiqueta));
  return ids;
}

/** Cómo nombrar en la respuesta algo que el agente dio por id o por nombre. */
export const nombreDado = (valor: number | string) => (typeof valor === "number" ? `id ${valor}` : `«${valor}»`);

/** Una herramienta con su tipo de entrada concreto, guardada junto a las demás. */
export function definir<E extends z.ZodObject>(herramienta: Herramienta<E>): Herramienta {
  return herramienta as unknown as Herramienta;
}

/** `GET ruta` a la app: solo los datos. */
export async function leer(contexto: ContextoHerramienta, ruta: string): Promise<unknown> {
  return (await contexto.pedir("GET", ruta)).datos;
}

/** `{[clave]: id}` de un catálogo dado por id o nombre: nada si se omitió, `null` si se anuló. */
export async function referenciaDelCuerpo(
  contexto: ContextoHerramienta,
  tipo: TipoDeNombre,
  valor: number | string | null | undefined,
  clave: string,
): Promise<Record<string, number | null>> {
  if (valor === undefined) return {};
  return { [clave]: valor === null ? null : await contexto.resolver(tipo, valor) };
}

/** Solo los pares que llegaron (un `null` sí llegó: quita el valor). */
export function definidos(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** Error que lista los `campos` que faltan en `args` para `para`. */
export function exigirCampos(args: Record<string, unknown>, campos: readonly string[], para: string): void {
  const faltan = campos.filter((c) => args[c] === undefined);
  if (faltan.length) throw new ErrorDeHerramienta(`${para} falta: ${faltan.join(", ")}.`);
}

/** Error que lista los `campos` de `args` que no caben en esta operación, con su `motivo`. */
export function rechazarCampos(args: Record<string, unknown>, campos: readonly string[], motivo: string): void {
  const sobran = campos.filter((c) => args[c] !== undefined);
  if (sobran.length) throw new ErrorDeHerramienta(`${motivo}: ${sobran.join(", ")}.`);
}

/** Error si no llegó ningún campo que cambiar. */
export function exigirAlgunCambio(cambios: Record<string, unknown>): void {
  if (Object.values(cambios).every((v) => v === undefined)) throw new ErrorDeHerramienta("Indica al menos un campo que cambiar.");
}
