/**
 * Ordenar un listado paginado desde los encabezados de su tabla.
 *
 * Gastos e Ingresos lo hacen igual: pulsar la columna activa invierte la
 * dirección, pulsar otra ordena por ella en su dirección natural, y siempre se
 * vuelve a la primera página —la tercera página de otro orden no tiene nada que
 * ver con la que se veía—.
 */

import type { OrdenMovimientos } from "../tipos";

export type Direccion = "asc" | "desc";

/** Lo más reciente y lo más caro primero, que es lo que se busca; el texto, de la A a la Z. */
const DIRECCION_INICIAL: Record<OrdenMovimientos, Direccion> = {
  fecha: "desc",
  monto: "desc",
  descripcion: "asc",
};

interface FiltrosOrdenables {
  orden?: OrdenMovimientos;
  direccion?: Direccion;
  pagina?: number;
}

/** Lo que `Tabla` espera en `ordenable` para una columna. */
export function ordenablePor<F extends FiltrosOrdenables>(
  filtros: F,
  alCambiar: (filtros: F) => void,
  orden: OrdenMovimientos,
) {
  const activa = (filtros.orden ?? "fecha") === orden;
  const direccionActual = filtros.direccion ?? "desc";
  return {
    direccion: activa ? direccionActual : null,
    onOrdenar: () =>
      alCambiar({
        ...filtros,
        orden,
        direccion: activa
          ? direccionActual === "asc"
            ? "desc"
            : "asc"
          : DIRECCION_INICIAL[orden],
        pagina: 1,
      }),
  };
}
