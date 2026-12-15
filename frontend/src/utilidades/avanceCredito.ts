/**
 * Avance de un crédito medido en dinero pagado, no en número de pagos.
 *
 * Con abonos a capital o pagos de monto distinto, «3 de 12 pagos» no dice cuánto
 * de lo que se debe ya se pagó. Las cifras son centavos enteros; el porcentaje solo
 * sirve para presentar la barra.
 */

export function porcentajeDeAvance(
  totalPagadoCentavos: number,
  totalAPagarCentavos: number,
): number {
  if (totalAPagarCentavos <= 0) return 0;
  return Math.min(100, Math.max(0, (totalPagadoCentavos * 100) / totalAPagarCentavos));
}
