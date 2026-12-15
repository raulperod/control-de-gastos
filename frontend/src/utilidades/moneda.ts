/**
 * Formato e interpretación de montos en pesos mexicanos.
 *
 * Regla del sistema: los montos viajan y se guardan como **enteros de centavos**.
 * La división entre 100 solo ocurre aquí, al presentar, y se hace con aritmética
 * entera para no introducir errores de punto flotante.
 */

const FORMATO_ENTEROS = new Intl.NumberFormat("es-MX", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** Convierte centavos a texto: `123456` → `"$1,234.56"`. */
export function formatearMoneda(centavos: number, conSimbolo = true): string {
  const negativo = centavos < 0;
  const absoluto = Math.abs(Math.trunc(centavos));
  const pesos = Math.floor(absoluto / 100);
  const resto = absoluto % 100;
  const texto = `${conSimbolo ? "$" : ""}${FORMATO_ENTEROS.format(pesos)}.${String(
    resto,
  ).padStart(2, "0")}`;
  return negativo ? `-${texto}` : texto;
}

/** Versión compacta para gráficas: `123456` → `"$1,235"` (sin centavos). */
export function formatearMonedaCorta(centavos: number): string {
  const negativo = centavos < 0;
  const pesos = Math.round(Math.abs(centavos) / 100);
  return `${negativo ? "-" : ""}$${FORMATO_ENTEROS.format(pesos)}`;
}

/**
 * Interpreta un monto escrito por una persona y lo convierte a centavos.
 * Devuelve `null` si el texto no es un monto válido.
 *
 * Acepta `1234.5`, `$1,234.56` y `1234`.
 */
export function parsearMonto(texto: string): number | null {
  const limpio = texto.replace(/[$\s]/g, "").replace(/,/g, "");
  if (limpio === "" || !/^-?\d*(\.\d{0,2})?$/.test(limpio) || limpio === "-") {
    return null;
  }

  const negativo = limpio.startsWith("-");
  const [enteros = "0", decimales = ""] = limpio.replace("-", "").split(".");
  if (enteros === "" && decimales === "") return null;

  const centavos =
    Number(enteros || "0") * 100 + Number(decimales.padEnd(2, "0") || "0");
  return negativo ? -centavos : centavos;
}

/** Porcentaje con un decimal: `83.333` → `"83.3%"`. */
export function formatearPorcentaje(valor: number): string {
  return `${valor.toFixed(1)}%`;
}

/**
 * Monto para pegar en la app del banco: `123456` → `"1234.56"`. Sin símbolo ni
 * separador de miles, que esos campos no aceptan.
 */
export function montoParaCopiar(centavos: number): string {
  return formatearMoneda(centavos, false).replace(/,/g, "");
}
