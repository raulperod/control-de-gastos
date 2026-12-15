/**
 * Un movimiento como renglón, para el celular: en una pantalla angosta la tabla
 * obliga a desplazarse de lado. Tocar el renglón abre la edición; el resto de las
 * acciones van en un menú aparte, porque un botón no puede contener a otro.
 */

import type { ReactNode } from "react";

import { formatearFecha } from "../../utilidades/fechas";
import { formatearMoneda } from "../../utilidades/moneda";
import { MenuAcciones, type AccionDeMenu } from "./MenuAcciones";

export function RenglonMovimiento({
  descripcion,
  montoCentavos,
  fecha,
  detalle,
  alAbrir,
  acciones,
}: {
  descripcion: string;
  montoCentavos: number;
  /** Fecha ISO `AAAA-MM-DD`. */
  fecha: string;
  /** Forma de pago, etiquetas o tipo: lo que acompaña a la fecha en la segunda línea. */
  detalle: ReactNode;
  alAbrir: () => void;
  acciones: AccionDeMenu[];
}) {
  return (
    <li className="flex items-center gap-1 border-b border-borde last:border-0">
      <button
        type="button"
        onClick={alAbrir}
        className="pulsable min-h-11 min-w-0 flex-1 py-2 text-left"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-medium">{descripcion}</span>
          <span className="cifra shrink-0 font-medium">{formatearMoneda(montoCentavos)}</span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-suave">
          <span>{formatearFecha(fecha)}</span>
          {detalle}
        </span>
      </button>
      <MenuAcciones
        etiqueta={`Más acciones de «${descripcion}» del ${formatearFecha(fecha)}`}
        acciones={acciones}
      />
    </li>
  );
}
