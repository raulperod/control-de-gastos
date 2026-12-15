/** Estimación de cuándo se alcanza una meta al ritmo de aportación actual. */

import { moverPeriodo } from "./fechas";

export type EstimacionMeta =
  | { tipo: "insuficiente" }
  | { tipo: "alcanza"; ritmoCentavos: number; anio: number; mes: number }
  | { tipo: "atrasado"; ritmoCentavos: number; necesarioCentavos: number };

function anioMes(iso: string): { anio: number; mes: number } {
  return { anio: Number(iso.slice(0, 4)), mes: Number(iso.slice(5, 7)) };
}

/**
 * El ritmo es el promedio mensual de lo aportado, contando los meses desde la
 * primera aportación hasta hoy, ambos incluidos. Con menos de dos meses de
 * historia o con un ritmo que no es positivo no hay base para estimar.
 */
export function estimarMeta(
  aportaciones: { fecha: string; monto_centavos: number }[],
  objetivoCentavos: number,
  ahorradoCentavos: number,
  fechaObjetivo: string | null,
  hoy: string,
  necesarioCentavos: number | null,
): EstimacionMeta {
  if (aportaciones.length === 0) return { tipo: "insuficiente" };

  const primera = aportaciones.reduce(
    (menor, a) => (a.fecha < menor ? a.fecha : menor),
    aportaciones[0].fecha,
  );
  const desde = anioMes(primera);
  const actual = anioMes(hoy);
  const meses = (actual.anio - desde.anio) * 12 + (actual.mes - desde.mes) + 1;
  if (meses < 2) return { tipo: "insuficiente" };

  const suma = aportaciones.reduce((total, a) => total + a.monto_centavos, 0);
  const ritmoCentavos = Math.floor(suma / meses);
  if (ritmoCentavos <= 0) return { tipo: "insuficiente" };

  const faltante = objetivoCentavos - ahorradoCentavos;
  const mesesQueFaltan = faltante <= 0 ? 0 : Math.ceil(faltante / ritmoCentavos);
  const { anio, mes } = moverPeriodo(actual.anio, actual.mes, mesesQueFaltan);

  if (fechaObjetivo) {
    const limite = anioMes(fechaObjetivo);
    if (anio * 12 + mes > limite.anio * 12 + limite.mes) {
      return {
        tipo: "atrasado",
        ritmoCentavos,
        necesarioCentavos: necesarioCentavos ?? faltante,
      };
    }
  }
  return { tipo: "alcanza", ritmoCentavos, anio, mes };
}
