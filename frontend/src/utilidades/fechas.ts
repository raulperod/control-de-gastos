/**
 * Conversión de fechas entre el formato de la API (ISO `AAAA-MM-DD`) y el que ve
 * el usuario (`dd/mm/aaaa`).
 *
 * Las fechas se manipulan como texto a propósito: construir un `Date` a partir de
 * `"2026-08-14"` lo interpreta como UTC y, en México, muestra el día anterior.
 */

const MESES_CORTOS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

const MESES_LARGOS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** `"2026-08-14"` → `"14/08/2026"`. */
export function formatearFecha(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [anio, mes, dia] = iso.split("-");
  if (!anio || !mes || !dia) return iso;
  return `${dia}/${mes}/${anio}`;
}

/**
 * `"2026-08-14T11:30:45"` → `"14/08/2026 11:30"`.
 *
 * Se parte el texto en lugar de construir un `Date`: `new Date` interpretaría un
 * instante sin zona como UTC y podría mostrar el día anterior.
 */
export function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [fecha, hora] = iso.split("T");
  if (!hora) return formatearFecha(fecha);
  return `${formatearFecha(fecha)} ${hora.slice(0, 5)}`;
}

/** `"2026-08-14"` → `"14 de agosto de 2026"`. */
export function formatearFechaLarga(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [anio, mes, dia] = iso.split("-");
  if (!anio || !mes || !dia) return iso;
  return `${Number(dia)} de ${MESES_LARGOS[Number(mes) - 1]} de ${anio}`;
}

/** Fecha de hoy en formato ISO, según el reloj local (nunca UTC). */
export function hoyISO(): string {
  const ahora = new Date();
  const mes = String(ahora.getMonth() + 1).padStart(2, "0");
  const dia = String(ahora.getDate()).padStart(2, "0");
  return `${ahora.getFullYear()}-${mes}-${dia}`;
}

/**
 * `"2026-08-31"` → `"2026-09-01"`. Se arma con `Date.UTC` y se lee en UTC, que es
 * el único uso seguro: los dos extremos viven en la misma zona, así que el
 * desfase que arruina `new Date("2026-08-14")` no llega a aparecer.
 */
export function diaSiguienteISO(iso: string): string {
  const [anio, mes, dia] = iso.split("-").map(Number);
  const f = new Date(Date.UTC(anio, mes - 1, dia + 1));
  const dosDigitos = (n: number) => String(n).padStart(2, "0");
  return (
    `${f.getUTCFullYear()}-${dosDigitos(f.getUTCMonth() + 1)}-` +
    `${dosDigitos(f.getUTCDate())}`
  );
}

/** `"2026-03-01"` → `"2026-02-28"`. Contraparte de `diaSiguienteISO`, con el mismo cuidado. */
export function diaAnteriorISO(iso: string): string {
  const [anio, mes, dia] = iso.split("-").map(Number);
  const f = new Date(Date.UTC(anio, mes - 1, dia - 1));
  const dosDigitos = (n: number) => String(n).padStart(2, "0");
  return (
    `${f.getUTCFullYear()}-${dosDigitos(f.getUTCMonth() + 1)}-` +
    `${dosDigitos(f.getUTCDate())}`
  );
}

/**
 * Marca de tiempo en milisegundos → `"AAAA-MM-DDTHH:MM"` en hora local.
 *
 * La usan los datos que trae el navegador (por ejemplo `File.lastModified`), que
 * vienen en milisegundos. Se arma componente a componente en vez de con
 * `toISOString()`, que convierte a UTC y en México adelanta el archivo hasta seis
 * horas, llegando a mostrar el día siguiente.
 */
export function fechaISODeMarca(milisegundos: number): string {
  const f = new Date(milisegundos);
  const dosDigitos = (n: number) => String(n).padStart(2, "0");
  return (
    `${f.getFullYear()}-${dosDigitos(f.getMonth() + 1)}-${dosDigitos(f.getDate())}` +
    `T${dosDigitos(f.getHours())}:${dosDigitos(f.getMinutes())}`
  );
}

/** Año y mes actuales. */
export function periodoActual(): { anio: number; mes: number } {
  const ahora = new Date();
  return { anio: ahora.getFullYear(), mes: ahora.getMonth() + 1 };
}

/** `(2026, 8)` → `"ago 2026"`. */
export function etiquetaPeriodo(anio: number, mes: number): string {
  return `${MESES_CORTOS[mes - 1]} ${anio}`;
}

/** `(2026, 8)` → `"agosto de 2026"`. */
export function nombrePeriodo(anio: number, mes: number): string {
  return `${MESES_LARGOS[mes - 1]} de ${anio}`;
}

/** Avanza o retrocede meses sobre un periodo, cuidando el cambio de año. */
export function moverPeriodo(
  anio: number,
  mes: number,
  desplazamiento: number,
): { anio: number; mes: number } {
  const total = anio * 12 + (mes - 1) + desplazamiento;
  return { anio: Math.floor(total / 12), mes: (total % 12) + 1 };
}

/**
 * Días que tiene un mes, contando bisiestos.
 *
 * Se construye con números, no con texto: `new Date(anio, mes, 0)` usa la hora
 * local y devuelve el último día del mes anterior al indicado, que es justo el
 * último día de `mes` cuando este viene en base 1.
 */
export function diasDelMes(anio: number, mes: number): number {
  return new Date(anio, mes, 0).getDate();
}

/**
 * Atajos de rango para exportar, calculados sobre el texto ISO de `hoy`.
 * «Este mes» y «Este año» llegan al último día del periodo, no a `hoy`.
 */
export function rangoRapido(
  tipo: "este_mes" | "mes_pasado" | "este_anio",
  hoy: string,
): { desde: string; hasta: string } {
  const [anio, mes] = hoy.split("-").map(Number);
  const dos = (n: number) => String(n).padStart(2, "0");
  if (tipo === "este_anio") return { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
  const objetivo = tipo === "este_mes" ? { anio, mes } : moverPeriodo(anio, mes, -1);
  return {
    desde: `${objetivo.anio}-${dos(objetivo.mes)}-01`,
    hasta: `${objetivo.anio}-${dos(objetivo.mes)}-${dos(diasDelMes(objetivo.anio, objetivo.mes))}`,
  };
}

/** Texto legible de los días que faltan para una fecha. */
export function textoDiasRestantes(dias: number): string {
  if (dias < 0) return `Venció hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? "" : "s"}`;
  if (dias === 0) return "Es hoy";
  if (dias === 1) return "Mañana";
  return `En ${dias} días`;
}

/** Desde cuántos días antes de la fecha límite se avisa «Vence en N días». */
export const DIAS_AVISO_VENCIMIENTO = 5;

/**
 * Aviso de un pago por vencer, o `null` si aún falta mucho o la fecha ya pasó
 * (eso es «Sin registrar», no un vencimiento próximo).
 */
export function textoVencimientoProximo(dias: number): string | null {
  if (dias < 0 || dias > DIAS_AVISO_VENCIMIENTO) return null;
  if (dias === 0) return "Vence hoy";
  if (dias === 1) return "Vence mañana";
  return `Vence en ${dias} días`;
}

/**
 * Aviso de vencimiento del próximo pago de una tarjeta. Sin próximo pago no hay
 * aviso: un pago que ya pasó llega en `null` y se dice como «Sin registrar».
 */
export function vencimientoProximoDeTarjeta(resumen: {
  proximo_pago_centavos: number | null;
  proximo_pago_dias: number | null;
}): string | null {
  if (resumen.proximo_pago_centavos === null || resumen.proximo_pago_dias === null) {
    return null;
  }
  return textoVencimientoProximo(resumen.proximo_pago_dias);
}

const FORMATO_MEXICO = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Fecha y hora, con zona opcional: `Z`, `±HH:MM`, `±HHMM` o `±HH` (Postgres omite los minutos). */
const MARCA_CON_HORA =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|([+-]\d{2})(?::?(\d{2}))?)?$/i;

/**
 * Un instante con zona (`creada_en`, `ultimo_uso`) → `"14/12/2026 23:30"` en la hora de
 * Ciudad de México. Sin zona se toma como UTC, que es como el servidor lo guarda.
 *
 * No es para fechas `AAAA-MM-DD` de movimientos: esas no tienen hora ni zona y se muestran
 * con `formatearFecha`. Aquí una fecha sola da «—» en vez de correrla al día anterior.
 */
export function formatearMarcaMexico(marca: string | null | undefined): string {
  if (!marca) return "—";
  const partesDeMarca = MARCA_CON_HORA.exec(marca.trim());
  if (!partesDeMarca) return "—";
  const [, dia, hora, horasDesfase, minutosDesfase] = partesDeMarca;
  const zona = horasDesfase ? `${horasDesfase}:${minutosDesfase ?? "00"}` : "Z";
  const milisegundos = Date.parse(`${dia}T${hora}${zona}`);
  if (Number.isNaN(milisegundos)) return "—";
  const partes = Object.fromEntries(
    FORMATO_MEXICO.formatToParts(milisegundos).map((p) => [p.type, p.value]),
  );
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`;
}
