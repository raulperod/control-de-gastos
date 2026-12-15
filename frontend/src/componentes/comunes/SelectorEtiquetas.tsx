/** Selector de varias etiquetas, con su color como referencia visual. */

import type { Etiqueta } from "../../tipos";

export function SelectorEtiquetas({
  etiquetas,
  seleccionadas,
  onCambio,
  vacioTexto = "Todavía no hay etiquetas disponibles.",
  etiquetaGrupo = "Etiquetas",
}: {
  etiquetas: Etiqueta[];
  seleccionadas: number[];
  onCambio: (identificadores: number[]) => void;
  vacioTexto?: string;
  /** Nombre del grupo para un lector de pantalla. */
  etiquetaGrupo?: string;
}) {
  const alternar = (id: number) => {
    onCambio(
      seleccionadas.includes(id)
        ? seleccionadas.filter((elemento) => elemento !== id)
        : [...seleccionadas, id],
    );
  };

  if (etiquetas.length === 0) {
    return <p className="text-sm text-suave">{vacioTexto}</p>;
  }

  // Sin el grupo, un lector de pantalla anuncia una ristra de botones sueltos sin
  // decir de qué son ni cuántos hay.
  return (
    <div role="group" aria-label={etiquetaGrupo} className="flex flex-wrap gap-2">
      {etiquetas.map((etiqueta) => {
        const activa = seleccionadas.includes(etiqueta.id);
        return (
          <button
            key={etiqueta.id}
            type="button"
            onClick={() => alternar(etiqueta.id)}
            aria-pressed={activa}
            // El texto va en el color del tema, nunca en el de la etiqueta: con la
            // paleta de Apple, 9 de sus 10 colores no llegan a 4.5:1 como texto
            // sobre su propio tinte —el amarillo da 1.4—. El color de la etiqueta
            // vive en el punto, el borde y el tinte; que está elegida lo dicen el
            // tinte y el peso, además de `aria-pressed`.
            className={`pulsable inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
              activa ? "font-semibold text-texto" : "border-borde font-medium text-suave"
            }`}
            style={
              activa
                ? { backgroundColor: `${etiqueta.color}1f`, borderColor: etiqueta.color }
                : undefined
            }
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: etiqueta.color }}
            />
            {etiqueta.nombre}
            {!etiqueta.activa && " (inactiva)"}
          </button>
        );
      })}
    </div>
  );
}
