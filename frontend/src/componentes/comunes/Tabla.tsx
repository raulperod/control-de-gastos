/**
 * Tabla de datos con el encabezado y los bordes ya resueltos.
 *
 * Las filas las arma cada pantalla, porque no se parecen en nada entre sí; lo que
 * sí se repetía era el envoltorio con scroll, las clases del `<thead>` y el detalle
 * de quitarle el margen derecho a la última columna, que es justo lo que se
 * olvidaba al copiar el bloque.
 */

import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

export type DireccionOrden = "asc" | "desc";

export interface ColumnaTabla {
  /** Texto del encabezado. Puede ir vacío en una columna de acciones. */
  titulo: string;
  /** Alinea a la derecha. Para montos y cantidades. */
  numerica?: boolean;
  /**
   * Oculta el título salvo para lectores de pantalla. Una columna de botones no
   * necesita encabezado visible, pero dejarla sin nombre la vuelve muda.
   */
  soloLectores?: boolean;
  /**
   * Hace del encabezado un botón que ordena por esa columna, como en Finder.
   * `direccion` es `null` si la tabla está ordenada por otra.
   */
  ordenable?: { direccion: DireccionOrden | null; onOrdenar: () => void };
}

const ARIA_SORT: Record<DireccionOrden, "ascending" | "descending"> = {
  asc: "ascending",
  desc: "descending",
};

function EncabezadoOrdenable({
  titulo,
  direccion,
  onOrdenar,
}: {
  titulo: string;
  direccion: DireccionOrden | null;
  onOrdenar: () => void;
}) {
  const Flecha = direccion === "asc" ? ChevronUp : ChevronDown;
  // La columna por la que se ordena va en el color del texto y con su flecha,
  // como en Finder; las demás, en gris y sin flecha. La flecha de las otras
  // aparece al pasar el ratón, para decir que también se puede.
  return (
    <button
      type="button"
      onClick={onOrdenar}
      className={`pulsable group inline-flex min-h-6 items-center gap-0.5 hover:text-texto ${
        direccion ? "font-semibold text-texto" : ""
      }`}
    >
      {titulo}
      <Flecha
        aria-hidden="true"
        strokeWidth={2.5}
        className={`h-3.5 w-3.5 ${direccion ? "" : "opacity-0 group-hover:opacity-60"}`}
      />
    </button>
  );
}

/**
 * Si el contenedor tiene algo que desplazar. Solo entonces se vuelve una parada del
 * tabulador: un contenedor enfocable que no se mueve es una parada muda de más.
 */
function useHayDesplazamiento() {
  const ref = useRef<HTMLDivElement>(null);
  const [hay, setHay] = useState(false);

  useEffect(() => {
    const contenedor = ref.current;
    if (!contenedor) return;
    const medir = () =>
      setHay(
        contenedor.scrollWidth > contenedor.clientWidth ||
          contenedor.scrollHeight > contenedor.clientHeight,
      );
    medir();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", medir);
      return () => window.removeEventListener("resize", medir);
    }
    // El contenedor cambia con la ventana; la tabla, con las filas que llegan.
    const observador = new ResizeObserver(medir);
    observador.observe(contenedor);
    if (contenedor.firstElementChild) observador.observe(contenedor.firstElementChild);
    return () => observador.disconnect();
  }, []);

  return { ref, hay };
}

export function Tabla({
  columnas,
  children,
  pie,
  desplazable = false,
  alturaMaxima = "max-h-80",
  relleno,
  titulo,
}: {
  columnas: ColumnaTabla[];
  /** Las `<tr>` del cuerpo. */
  children: ReactNode;
  /** Fila de totales, si la tabla cierra con una. */
  pie?: ReactNode;
  /** Encabezado fijo y scroll vertical, para calendarios largos. */
  desplazable?: boolean;
  alturaMaxima?: string;
  /**
   * Relleno de los encabezados. Solo hace falta cuando las celdas del cuerpo no
   * usan el de por omisión, para que columna y encabezado queden alineados.
   */
  relleno?: string;
  /**
   * Nombre de la tabla para lectores de pantalla (`<caption>` oculto). Con él, el
   * contenedor se puede recorrer con el teclado cuando tiene algo que desplazar.
   */
  titulo?: string;
}) {
  // `relative` no es de diseño: sin él, los `sr-only` de dentro —el título de la
  // columna de acciones— se posicionan contra un ancestro de fuera del
  // contenedor con desplazamiento, se escapan de él y ensanchan la página entera
  // en una ventana angosta.
  const envoltorio = desplazable
    ? `${alturaMaxima} borde-desplazamiento relative overflow-y-auto rounded-lg border border-borde`
    : "relative overflow-x-auto";
  // El encabezado fijo va de material, no de franja opaca: las filas se le pasan
  // por debajo desenfocadas en vez de aparecer y desaparecer de golpe contra él.
  const claseEncabezado = desplazable ? "material-flotante sticky top-0 z-10" : "";
  const rellenoEfectivo = relleno ?? (desplazable ? "px-3 py-2" : "pb-2");

  const desplazamiento = useHayDesplazamiento();
  const accesible = titulo
    ? { role: "region", "aria-label": titulo, ...(desplazamiento.hay ? { tabIndex: 0 } : {}) }
    : {};

  return (
    <div ref={desplazamiento.ref} className={envoltorio} {...accesible}>
      {/* El tope de ancho es lo que mantiene legible la fila en un monitor
          ultrapanorámico: sin él, la fecha y el importe acaban en extremos
          opuestos de la pantalla y hay que recorrerla entera para casarlos. */}
      <table className="w-full max-w-tabla text-sm">
        {titulo && <caption className="sr-only">{titulo}</caption>}
        <thead className={claseEncabezado}>
          <tr className="border-b border-borde text-left text-xs text-suave">
            {columnas.map((columna, indice) => (
              <th
                key={columna.titulo || `columna-${indice}`}
                scope="col"
                aria-sort={
                  columna.ordenable?.direccion
                    ? ARIA_SORT[columna.ordenable.direccion]
                    : undefined
                }
                className={[
                  rellenoEfectivo,
                  // La última columna no lleva separación a la derecha: pegarla al
                  // borde es lo que hace que la tabla no se vea descuadrada.
                  !desplazable && indice < columnas.length - 1 ? "pr-3" : "",
                  columna.numerica ? "text-right" : "",
                  "font-medium",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {columna.soloLectores ? (
                  <span className="sr-only">{columna.titulo}</span>
                ) : columna.ordenable ? (
                  <EncabezadoOrdenable titulo={columna.titulo} {...columna.ordenable} />
                ) : (
                  columna.titulo
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {pie && <tfoot>{pie}</tfoot>}
      </table>
    </div>
  );
}
