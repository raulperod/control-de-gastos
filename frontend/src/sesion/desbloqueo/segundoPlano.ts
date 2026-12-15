/**
 * Vigila el tiempo que la pestaña pasa oculta. Cada ocultamiento se mide por
 * separado: varios cortos no se acumulan hacia el límite.
 */

export const LIMITE_SEGUNDO_PLANO_MS = 5 * 60 * 1000;

export interface OpcionesSegundoPlano {
  documento: Document;
  ahora: () => number;
  limiteMs: number;
  alVencer: () => void;
}

export function vigilarSegundoPlano({
  documento,
  ahora,
  limiteMs,
  alVencer,
}: OpcionesSegundoPlano): () => void {
  let ocultaDesde: number | null = null;

  const alCambiarVisibilidad = () => {
    if (documento.visibilityState === "hidden") {
      ocultaDesde ??= ahora();
      return;
    }
    const desde = ocultaDesde;
    ocultaDesde = null;
    if (desde !== null && ahora() - desde > limiteMs) alVencer();
  };

  documento.addEventListener("visibilitychange", alCambiarVisibilidad);
  return () => documento.removeEventListener("visibilitychange", alCambiarVisibilidad);
}
