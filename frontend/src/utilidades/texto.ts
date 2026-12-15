/**
 * Plurales en español.
 *
 * «3 gasto(s)» es la salida del programador que no quiso decidir: se lee peor que
 * cualquiera de las dos formas y le pasa la tarea al usuario. Aquí se decide.
 */

const FORMATO_CANTIDAD = new Intl.NumberFormat("es-MX");

/**
 * «1 gasto», «2 gastos». Sin forma plural explícita se agrega «s» o «es» según
 * la última letra, que cubre el vocabulario de la aplicación («mes» → «meses»,
 * «aportación» → «aportaciones»).
 */
export function plural(cantidad: number, singular: string, forma?: string): string {
  return `${FORMATO_CANTIDAD.format(cantidad)} ${cantidad === 1 ? singular : (forma ?? pluralizar(singular))}`;
}

function pluralizar(palabra: string): string {
  if (/[aeiouáéó]$/i.test(palabra)) return `${palabra}s`;
  // Las agudas terminadas en vocal acentuada + n/s pierden el acento: «aportación».
  const sinAcento = palabra.replace(/á(?=[ns]$)/, "a").replace(/é(?=[ns]$)/, "e")
    .replace(/í(?=[ns]$)/, "i").replace(/ó(?=[ns]$)/, "o").replace(/ú(?=[ns]$)/, "u");
  return `${sinAcento}es`;
}
