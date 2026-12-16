// Piezas de las respuestas compactas: montos con `aPesos`, fechas visibles dd/mm/aaaa (como texto,
// nunca con `new Date("AAAA-MM-DD")`), porcentajes y páginas. Los `datos` conservan los
// `*_centavos` tal como los da la app.
import { aPesos } from "./moneda";

export type Objeto = Record<string, any>;

/** Zona del «hoy» de la app (`hoy_local()` del backend). */
export const ZONA_APP = "America/Mexico_City";

/** La respuesta de la app como objeto; otra forma es una falla inesperada. */
export function objeto(datos: unknown): Objeto {
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw new Error("respuesta inesperada de la app");
  return datos as Objeto;
}

/** La respuesta de la app como lista; otra forma es una falla inesperada. */
export function lista(datos: unknown): Objeto[] {
  if (!Array.isArray(datos)) throw new Error("respuesta inesperada de la app");
  return datos as Objeto[];
}

/** `AAAA-MM-DD` → `dd/mm/aaaa`; sin fecha, «sin fecha». */
export function fecha(iso: unknown): string {
  if (typeof iso !== "string") return "sin fecha";
  const [anio, mes, dia] = iso.slice(0, 10).split("-");
  return anio && mes && dia ? `${dia}/${mes}/${anio}` : iso;
}

/** Centavos → «$1,234.56»; sin monto, «—». */
export function pesos(centavos: unknown): string {
  return typeof centavos === "number" && Number.isSafeInteger(centavos) ? aPesos(centavos) : "—";
}

const FORMATO_PORCENTAJE = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });

/** 87.5 → «87.5 %». */
export function porcentaje(valor: unknown): string {
  return typeof valor === "number" ? `${FORMATO_PORCENTAJE.format(valor)} %` : "—";
}

/** Puntos base enteros → «12.50 %», con aritmética entera. */
export function tasa(bps: unknown): string {
  if (typeof bps !== "number" || !Number.isSafeInteger(bps)) return "sin tasa";
  // El signo va aparte: con `Math.floor` y `%` sobre un negativo saldría «-1.-50 %».
  const signo = bps < 0 ? "-" : "";
  const absoluto = Math.abs(bps);
  return `${signo}${Math.floor(absoluto / 100)}.${String(absoluto % 100).padStart(2, "0")} %`;
}

/** `{anio, mes}` del mes en curso en la zona de la app. */
export function mesDeHoy(instante: Date = new Date()): { anio: number; mes: number } {
  const partes = new Intl.DateTimeFormat("en-US", { timeZone: ZONA_APP, year: "numeric", month: "numeric" }).formatToParts(
    instante,
  );
  const parte = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  return { anio: parte("year"), mes: parte("month") };
}

/** La fecha de hoy (`AAAA-MM-DD`) en la zona de la app: la que usa una captura sin fecha. */
export function hoyDeLaApp(instante: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONA_APP,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instante);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  return `${parte("year")}-${parte("month")}-${parte("day")}`;
}

/** Una página de `elementos` (1-indexada) y el renglón que la describe. */
export function paginar<T>(elementos: T[], pagina: number, porPagina: number): { pagina: T[]; aviso: string } {
  const total = elementos.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const inicio = (pagina - 1) * porPagina;
  const aviso = total > 0 ? `Página ${pagina} de ${paginas} (${total} en total).` : "";
  return { pagina: elementos.slice(inicio, inicio + porPagina), aviso };
}

/** Une renglones descartando los vacíos. */
export function renglones(...lineas: Array<string | false | null | undefined>): string {
  return lineas.filter((l): l is string => typeof l === "string" && l !== "").join("\n");
}

/** «- » delante de cada elemento, o `vacio` si no hay ninguno. */
export function listado<T>(elementos: T[], linea: (e: T) => string, vacio: string): string {
  return elementos.length ? elementos.map((e) => `- ${linea(e)}`).join("\n") : vacio;
}

/** Solo las claves pedidas de `o` (las que existen). */
export function tomar(o: Objeto, claves: string[]): Objeto {
  return Object.fromEntries(claves.filter((c) => o[c] !== undefined).map((c) => [c, o[c]]));
}
