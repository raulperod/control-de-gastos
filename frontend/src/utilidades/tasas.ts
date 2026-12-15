/**
 * Tasas anuales: se guardan en puntos base enteros (`450` = 4.50 %) y se
 * escriben y se leen en porcentaje. Nadie piensa en puntos base; pedirlos así en
 * un formulario era hablar el idioma de la base de datos.
 */

/** `450` → `"4.50 %"`. */
export function formatearTasa(bps: number): string {
  return `${(bps / 100).toFixed(2)} %`;
}

/** `450` → `"4.50"`, para rellenar un campo de texto. */
export function tasaATexto(bps: number): string {
  return (bps / 100).toFixed(2);
}

/**
 * `"4.5"` → `450` puntos base. Acepta coma decimal. Devuelve null si no es un
 * número admisible, entre 0 y `maximo` por ciento.
 */
export function tasaABps(texto: string, maximo = 100): number | null {
  const limpio = texto.trim().replace(",", ".");
  if (limpio === "") return 0;
  const valor = Number(limpio);
  if (!Number.isFinite(valor) || valor < 0 || valor > maximo) return null;
  return Math.round(valor * 100);
}
