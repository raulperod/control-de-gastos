/**
 * Campo de fecha con los atajos «Hoy» y «Ayer».
 *
 * Casi toda la captura diaria es de hoy o de ayer; los atajos evitan abrir el
 * selector de fechas del navegador para eso. Los botones van fuera del `<label>`
 * de `Campo`: dentro, pulsar la etiqueta dispararía el primero.
 */

import { diaAnteriorISO, hoyISO } from "../../utilidades/fechas";
import { Campo, CLASES_ENTRADA } from "./Basicos";

export function CampoFecha({
  etiqueta,
  valor,
  alCambiar,
  conAtajos = false,
  requerido = true,
}: {
  etiqueta: string;
  /** Fecha ISO `AAAA-MM-DD`. */
  valor: string;
  alCambiar: (iso: string) => void;
  conAtajos?: boolean;
  requerido?: boolean;
}) {
  const hoy = hoyISO();
  const ayer = diaAnteriorISO(hoy);
  const atajos = [
    { texto: "Hoy", fecha: hoy },
    { texto: "Ayer", fecha: ayer },
  ];

  return (
    <div>
      <Campo etiqueta={etiqueta} requerido={requerido}>
        <input
          type="date"
          className={CLASES_ENTRADA}
          value={valor}
          onChange={(evento) => alCambiar(evento.target.value)}
        />
      </Campo>
      {conAtajos && (
        <div className="mt-1.5 flex gap-1.5">
          {atajos.map(({ texto, fecha }) => (
            <button
              key={texto}
              type="button"
              aria-pressed={valor === fecha}
              onClick={() => alCambiar(fecha)}
              className={`pulsable rounded-md px-2.5 py-1 text-xs font-medium ${
                valor === fecha
                  ? "bg-acento-relleno text-white"
                  : "bg-control text-texto hover:bg-control-intenso"
              }`}
            >
              {texto}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
