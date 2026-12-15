/**
 * El reparto del gasto del mes por etiqueta: una barra apilada y, debajo, la
 * lista con las cifras. Es la forma de Tiempo en pantalla de Apple.
 *
 * Sustituye a una dona. Con diez etiquetas, las rebanadas de menos del 5 % eran
 * astillas indistinguibles, y comparar ángulos es lo que peor se le da al ojo.
 * En una barra se comparan longitudes sobre la misma línea, y la lista dice el
 * resto con números: el color identifica, no informa.
 */

import { useState } from "react";

import type { GastoPorEtiqueta } from "../../tipos";
import { formatearMoneda } from "../../utilidades/moneda";

const clave = (renglon: GastoPorEtiqueta) => `${renglon.etiqueta_id ?? "sin"}-${renglon.nombre}`;

export function GraficaReparto({ datos }: { datos: GastoPorEtiqueta[] }) {
  // La etiqueta sobre la que está el ratón en la lista: su tramo de la barra se
  // queda y los demás se apagan, para encontrarlo sin cotejar colores.
  const [resaltada, setResaltada] = useState<string | null>(null);

  if (datos.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-suave">
        Todavía no hay gastos registrados en este mes.
      </p>
    );
  }

  const ordenados = [...datos].sort((a, b) => b.total_centavos - a.total_centavos);

  return (
    <div>
      {/* La barra es decorativa para el lector: la lista dice lo mismo con
          nombres y cifras, que es lo que se puede leer en voz alta. */}
      <div aria-hidden="true" className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full">
        {ordenados.map((renglon) => (
          <div
            key={clave(renglon)}
            className="h-full min-w-1 transition-opacity duration-200"
            style={{
              flexGrow: renglon.total_centavos,
              flexBasis: 0,
              backgroundColor: renglon.color,
              opacity: resaltada && resaltada !== clave(renglon) ? 0.25 : 1,
            }}
          />
        ))}
      </div>

      <ul className="mt-4 divide-y divide-borde" onMouseLeave={() => setResaltada(null)}>
        {ordenados.map((renglon) => (
          <li
            key={clave(renglon)}
            onMouseEnter={() => setResaltada(clave(renglon))}
            className="flex items-center gap-2.5 py-2 text-sm first:pt-0 last:pb-0"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: renglon.color }}
            />
            <span className="min-w-0 flex-1 truncate">{renglon.nombre}</span>
            <span className="cifra shrink-0 font-medium">
              {formatearMoneda(renglon.total_centavos)}
            </span>
            <span className="cifra w-12 shrink-0 text-right text-xs text-suave">
              {renglon.porcentaje.toFixed(1)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
