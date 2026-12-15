/**
 * «Nuevo gasto» al alcance del pulgar en el celular: capturar un gasto es lo que
 * más se hace y el botón de la pantalla Gastos queda arriba, lejos de la mano.
 *
 * Con `alPulsar` abre el formulario en el sitio (dentro de Gastos); sin él es un
 * enlace a `/gastos?nuevo`. No se pinta con una ventana abierta: taparía los
 * botones de abajo del formulario.
 */

import { Plus } from "lucide-react";
import { Link } from "react-router-dom";

import { useHayModalAbierto } from "./Modal";

const CLASES =
  "pulsable fixed right-4 z-30 inline-flex items-center gap-1.5 rounded-full bg-acento-relleno px-4 py-3 text-sm font-semibold text-white shadow-flotante hover:brightness-95 md:hidden";
const ESTILO = { bottom: "calc(1rem + env(safe-area-inset-bottom))" };

export function BotonFlotanteNuevoGasto({ alPulsar }: { alPulsar?: () => void }) {
  const hayModal = useHayModalAbierto();
  if (hayModal) return null;

  const contenido = (
    <>
      <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
      Nuevo gasto
    </>
  );

  if (alPulsar) {
    return (
      <button
        type="button"
        onClick={alPulsar}
        aria-label="Nuevo gasto"
        className={CLASES}
        style={ESTILO}
      >
        {contenido}
      </button>
    );
  }
  return (
    <Link to="/gastos?nuevo" aria-label="Nuevo gasto" className={CLASES} style={ESTILO}>
      {contenido}
    </Link>
  );
}
