import { Children, useEffect, useRef, useState, type ReactNode } from "react";

import { movimientoReducido } from "../../utilidades/movimiento";
import { Boton } from "./Basicos";

/**
 * Avisa de que algo se eliminó y, si se puede, ofrece recuperarlo unos segundos.
 *
 * La región existe siempre, vacía, para que el lector de pantalla anuncie el
 * mensaje cuando llega. Sin `alDeshacer` no hay botón: lo que no se puede volver
 * a crear tal cual —un movimiento nacido de un fijo— solo se avisa.
 * `children` es el lugar del error si deshacer falla. Quien lo usa pone `key`
 * distinto por cada eliminación para reiniciar la cuenta.
 */
export function AvisoDeshacer({
  mensaje,
  alDeshacer,
  duracion = 10000,
  deshabilitado = false,
  className = "",
  children,
}: {
  mensaje: string | null;
  alDeshacer?: () => void;
  duracion?: number;
  deshabilitado?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [vencido, setVencido] = useState(false);
  // Mientras deshacer sigue en curso o falló, el aviso no vence: si se fuera,
  // el error desaparecería y parecería que el movimiento ya se recuperó.
  const retenido = deshabilitado || Children.toArray(children).length > 0;
  useEffect(() => {
    setVencido(false);
    if (mensaje === null || retenido) return;
    const temporizador = setTimeout(() => setVencido(true), duracion);
    return () => clearTimeout(temporizador);
  }, [mensaje, duracion, retenido]);

  const visible = mensaje !== null && !vencido;
  const region = useRef<HTMLDivElement>(null);
  // En el celular se elimina desde un renglón de más abajo y el aviso, arriba de
  // la lista, quedaba fuera de la vista: el botón «Deshacer» pasaba inadvertido.
  useEffect(() => {
    if (!visible) return;
    region.current?.scrollIntoView?.(
      movimientoReducido() ? { block: "nearest" } : { block: "nearest", behavior: "smooth" },
    );
  }, [visible]);

  return (
    <div ref={region} role="status" className={visible ? `flex flex-col gap-2 ${className}` : ""}>
      {visible && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>{mensaje}</span>
            {alDeshacer && (
              <Boton onClick={alDeshacer} deshabilitado={deshabilitado}>
                Deshacer
              </Boton>
            )}
          </div>
          {children}
        </>
      )}
    </div>
  );
}
