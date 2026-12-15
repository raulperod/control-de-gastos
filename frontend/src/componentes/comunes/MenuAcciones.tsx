/**
 * Menú de acciones de un renglón: un botón que despliega las opciones.
 *
 * Se abre con clic, Enter o Espacio. Las flechas recorren las opciones; Inicio y
 * Fin llevan a la primera y a la última. Esc lo cierra y devuelve el foco al botón;
 * tocar fuera o salir con Tab también lo cierra, pero sin mover el foco de donde
 * el usuario lo puso.
 */

import { MoreHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

export interface AccionDeMenu {
  etiqueta: string;
  alElegir: () => void;
  /** Para lo que borra: se pinta con el color de peligro. */
  peligrosa?: boolean;
}

export function MenuAcciones({
  etiqueta = "Más acciones",
  acciones,
}: {
  etiqueta?: string;
  acciones: AccionDeMenu[];
}) {
  const [abierto, setAbierto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const identificador = useId();

  useEffect(() => {
    if (!abierto) return;
    raiz.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const alTocarFuera = (evento: PointerEvent) => {
      if (!raiz.current?.contains(evento.target as Node)) setAbierto(false);
    };
    document.addEventListener("pointerdown", alTocarFuera);
    return () => document.removeEventListener("pointerdown", alTocarFuera);
  }, [abierto]);

  function cerrarYDevolverFoco() {
    setAbierto(false);
    boton.current?.focus();
  }

  function alPulsarTecla(evento: KeyboardEvent<HTMLDivElement>) {
    if (!abierto) return;
    if (evento.key === "Escape") {
      evento.preventDefault();
      evento.stopPropagation();
      cerrarYDevolverFoco();
      return;
    }
    const opciones = Array.from(
      raiz.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (evento.key === "Home" || evento.key === "End") {
      evento.preventDefault();
      opciones[evento.key === "Home" ? 0 : opciones.length - 1]?.focus();
      return;
    }
    if (evento.key !== "ArrowDown" && evento.key !== "ArrowUp") return;
    const actual = opciones.indexOf(document.activeElement as HTMLElement);
    const paso = evento.key === "ArrowDown" ? 1 : -1;
    evento.preventDefault();
    opciones[(actual + paso + opciones.length) % opciones.length]?.focus();
  }

  return (
    <div
      ref={raiz}
      className="relative shrink-0"
      onKeyDown={alPulsarTecla}
      onBlur={(evento: FocusEvent<HTMLDivElement>) => {
        // Con `relatedTarget` nulo no se cierra: también es nulo al tocar el
        // relleno del propio menú, y un toque fuera ya lo atiende `pointerdown`.
        const destino = evento.relatedTarget as Node | null;
        if (destino && !raiz.current?.contains(destino)) setAbierto(false);
      }}
    >
      <button
        ref={boton}
        type="button"
        aria-label={etiqueta}
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={abierto ? identificador : undefined}
        onClick={() => setAbierto(!abierto)}
        className="pulsable inline-flex h-11 w-11 items-center justify-center rounded-lg text-suave hover:bg-control hover:text-texto"
      >
        <MoreHorizontal aria-hidden="true" className="h-5 w-5" />
      </button>
      {abierto && (
        <div
          id={identificador}
          role="menu"
          aria-label={etiqueta}
          className="absolute right-0 top-full z-20 mt-1 min-w-36 rounded-lg border border-borde bg-elevada p-1 shadow-lg"
        >
          {acciones.map((accion) => (
            <button
              key={accion.etiqueta}
              type="button"
              role="menuitem"
              onClick={() => {
                // El foco vuelve al botón antes de la acción: si esta abre un
                // diálogo, el diálogo lo recuerda y se lo devuelve al cerrarse.
                cerrarYDevolverFoco();
                accion.alElegir();
              }}
              className={`pulsable flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm hover:bg-control ${
                accion.peligrosa ? "text-negativo" : "text-texto"
              }`}
            >
              {accion.etiqueta}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
