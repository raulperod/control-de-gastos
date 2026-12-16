// Única conversión pesos <-> centavos de `gastos-mcp` (regla 2 de CLAUDE.md). Sin flotantes: el
// texto se parte en enteros y se arma con aritmética entera.
import { ErrorDeHerramienta } from "./errores";

const MENSAJE_MONTO = "Escribe el monto en pesos, por ejemplo 1234.56";
const FORMATO_MONTO = /^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * «350», «1,234.56», «$350» o « 350.5 » → centavos enteros. Rechaza coma decimal, negativos, cero,
 * más de dos decimales, notación científica y montos que no caben en un entero seguro.
 */
export function aCentavos(texto: string): number {
  const limpio = texto.trim();
  const coincidencia = FORMATO_MONTO.exec(limpio);
  if (!coincidencia) throw new ErrorDeHerramienta(MENSAJE_MONTO);
  const [parteEntera, parteDecimal = ""] = limpio.replace(/[$,]/g, "").split(".");
  const centavos = BigInt(parteEntera) * 100n + BigInt(parteDecimal.padEnd(2, "0"));
  if (centavos <= 0n || centavos > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ErrorDeHerramienta(MENSAJE_MONTO);
  }
  return Number(centavos);
}

const FORMATO_ENTEROS = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });

/** Centavos enteros → «$1,234.56». Los miles salen de Intl es-MX; los centavos, de aritmética entera. */
export function aPesos(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) throw new Error("El monto no es un entero de centavos válido");
  const signo = centavos < 0 ? "-" : "";
  const absoluto = Math.abs(centavos);
  const resto = String(absoluto % 100).padStart(2, "0");
  return `${signo}$${FORMATO_ENTEROS.format(BigInt(Math.floor(absoluto / 100)))}.${resto}`;
}
