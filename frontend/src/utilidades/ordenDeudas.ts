/** Orden de las listas de compras a MSI y de créditos. */

export type OrdenDeuda = "termina" | "saldo" | "mensualidad";

export const ORDENES_DE_DEUDA: OrdenDeuda[] = ["termina", "saldo", "mensualidad"];

export function esOrdenDeuda(valor: unknown): valor is OrdenDeuda {
  return typeof valor === "string" && (ORDENES_DE_DEUDA as string[]).includes(valor);
}

/**
 * Devuelve una copia ordenada. `termina` va de la fecha más cercana a la más
 * lejana, y quien no tiene fecha queda al final; `saldo` y `mensualidad` van de
 * mayor a menor. Es estable: un empate conserva el orden con que llegó.
 */
export function ordenarDeudas<T>(
  lista: T[],
  orden: OrdenDeuda,
  campos: {
    termina: (x: T) => string | null;
    saldo: (x: T) => number;
    mensualidad: (x: T) => number;
  },
): T[] {
  const copia = [...lista];
  if (orden === "termina") {
    return copia.sort((a, b) => {
      const fa = campos.termina(a);
      const fb = campos.termina(b);
      if (fa === fb) return 0;
      if (fa === null) return 1;
      if (fb === null) return -1;
      return fa < fb ? -1 : 1;
    });
  }
  const valor = campos[orden];
  return copia.sort((a, b) => valor(b) - valor(a));
}
