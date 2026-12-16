// Única conversión pesos <-> centavos de `gastos-mcp` (regla 2 de CLAUDE.md). Sin flotantes: el
// texto se parte en enteros y se arma con aritmética entera.
import { ErrorDeHerramienta } from "./errores";

const MENSAJE_MONTO = "Escribe el monto en pesos, por ejemplo 1234.56";
// Con separador de miles, el primer grupo no empieza en cero: «0,001» no es un monto.
const FORMATO_MONTO = /^\$?(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** Centavos de un texto sin signo con el formato de `FORMATO_MONTO`; `null` si no lo tiene. */
function centavosDe(limpio: string): bigint | null {
  if (!FORMATO_MONTO.test(limpio)) return null;
  const [parteEntera, parteDecimal = ""] = limpio.replace(/[$,]/g, "").split(".");
  return BigInt(parteEntera!) * 100n + BigInt(parteDecimal.padEnd(2, "0"));
}

const MAXIMO = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * «350», «1,234.56», «$350» o « 350.5 » → centavos enteros. Rechaza coma decimal, negativos, cero,
 * más de dos decimales, notación científica y montos que no caben en un entero seguro.
 */
export function aCentavos(texto: string): number {
  const centavos = centavosDe(texto.trim());
  if (centavos === null || centavos <= 0n || centavos > MAXIMO) {
    throw new ErrorDeHerramienta(MENSAJE_MONTO);
  }
  return Number(centavos);
}

const MENSAJE_SALDO = "Escribe el saldo en pesos, por ejemplo 1234.56 o -250";

/**
 * Un saldo (ajuste al banco): como `aCentavos`, pero admite cero y un «-» al frente, porque una
 * cuenta de débito puede estar sobregirada.
 */
export function saldoACentavos(texto: string): number {
  const limpio = texto.trim();
  const negativo = limpio.startsWith("-");
  const centavos = centavosDe(negativo ? limpio.slice(1) : limpio);
  if (centavos === null || centavos > MAXIMO) throw new ErrorDeHerramienta(MENSAJE_SALDO);
  return negativo && centavos > 0n ? -Number(centavos) : Number(centavos);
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
