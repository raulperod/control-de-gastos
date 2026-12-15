/**
 * Pregunta en qué fecha se pagó algo antes de marcarlo como pagado.
 *
 * El pago casi nunca se registra el mismo día que se hizo. La fecha cuenta: es el
 * día en que el dinero salió, y de ella depende en qué mes se suma el gasto.
 */

import { useEffect, useState, type ReactNode } from "react";

import { hoyISO } from "../../utilidades/fechas";
import { Boton } from "./Basicos";
import { CampoFecha } from "./CampoFecha";
import { Modal } from "./Modal";

export function DialogoFechaDePago({
  abierto,
  titulo = "Marcar como pagado",
  fechaProgramada,
  alConfirmar,
  alCancelar,
  pendiente = false,
  campoExtra,
}: {
  abierto: boolean;
  titulo?: string;
  /** Fecha ISO en que tocaba pagar. */
  fechaProgramada: string;
  alConfirmar: (fecha: string) => void;
  alCancelar: () => void;
  pendiente?: boolean;
  /** Un campo más del formulario, como la cuenta de la que salió el dinero. */
  campoExtra?: ReactNode;
}) {
  const [fecha, setFecha] = useState(hoyISO);

  // Cada apertura vuelve a empezar en hoy, sin heredar lo elegido la vez anterior.
  useEffect(() => {
    if (abierto) setFecha(hoyISO());
  }, [abierto]);

  const hoy = hoyISO();
  // Si coinciden, solo «Hoy» queda marcado: dos atajos activos confundirían.
  const atajos = [
    { texto: "Hoy", fecha: hoy, marcado: fecha === hoy },
    {
      texto: "En su fecha programada",
      fecha: fechaProgramada,
      marcado: fecha === fechaProgramada && fechaProgramada !== hoy,
    },
  ];

  const cerrar = () => {
    if (!pendiente) alCancelar();
  };

  return (
    <Modal abierto={abierto} titulo={titulo} onCerrar={cerrar} ancho="max-w-md">
      <form
        onSubmit={(evento) => {
          evento.preventDefault();
          if (fecha !== "" && !pendiente) alConfirmar(fecha);
        }}
      >
        <CampoFecha etiqueta="Fecha en que se pagó" valor={fecha} alCambiar={setFecha} />
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {atajos.map((atajo) => (
            <button
              key={atajo.texto}
              type="button"
              aria-pressed={atajo.marcado}
              onClick={() => setFecha(atajo.fecha)}
              className={`pulsable rounded-md px-2.5 py-1 text-xs font-medium ${
                atajo.marcado
                  ? "bg-acento-relleno text-white"
                  : "bg-control text-texto hover:bg-control-intenso"
              }`}
            >
              {atajo.texto}
            </button>
          ))}
        </div>
        {campoExtra && <div className="mt-4">{campoExtra}</div>}
        <div className="mt-6 flex justify-end gap-2">
          <Boton onClick={alCancelar} deshabilitado={pendiente}>
            Cancelar
          </Boton>
          <Boton variante="principal" tipo="submit" deshabilitado={pendiente || fecha === ""}>
            {pendiente ? "Guardando…" : "Marcar pagado"}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}
