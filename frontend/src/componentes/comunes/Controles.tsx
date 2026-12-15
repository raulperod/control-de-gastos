/**
 * Los dos controles de Apple que no existen en HTML: el control segmentado y el
 * interruptor.
 *
 * Se construyen sobre `<button>` y no sobre `<input>` porque el aspecto no se
 * puede sacar de un radio ni de una casilla sin pelear con el navegador. A cambio,
 * cada uno declara el rol que tendría el control nativo —`radiogroup`/`radio` y
 * `switch`— y se comporta con el teclado como él, que es lo que un lector de
 * pantalla espera encontrar.
 */

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";

import { moverPeriodo, nombrePeriodo, periodoActual } from "../../utilidades/fechas";

// ------------------------------------------------------------- segmentado

export interface OpcionSegmento<T extends string | number> {
  valor: T;
  texto: string;
}

/**
 * Elegir una de pocas opciones que conviene ver todas a la vez.
 *
 * Donde hay dos, tres o cuatro opciones cortas, un desplegable esconde lo que
 * cabe perfectamente a la vista. Más de cuatro, o textos largos, ya piden un
 * `<select>`.
 *
 * Con el teclado se comporta como un grupo de radio: Tab entra al segmento
 * elegido y sale del grupo con la siguiente pulsación; las flechas mueven la
 * elección. Así el grupo cuesta una sola parada de Tab, no una por opción.
 */
export function ControlSegmentado<T extends string | number>({
  opciones,
  valor,
  onCambio,
  etiqueta,
  extendido = false,
}: {
  opciones: OpcionSegmento<T>[];
  valor: T;
  onCambio: (valor: T) => void;
  /** Lo que se elige, para el lector de pantalla: «Meses a simular». */
  etiqueta: string;
  /**
   * Ocupa todo el ancho, con los segmentos repartidos a partes iguales. Es como
   * va en un formulario, alineado con los campos de al lado; en una barra de
   * herramientas va compacto.
   */
  extendido?: boolean;
}) {
  const botones = useRef<(HTMLButtonElement | null)[]>([]);
  const elegido = opciones.findIndex((opcion) => opcion.valor === valor);

  function alTeclear(evento: KeyboardEvent<HTMLButtonElement>, indice: number) {
    const adelante = evento.key === "ArrowRight" || evento.key === "ArrowDown";
    const atras = evento.key === "ArrowLeft" || evento.key === "ArrowUp";
    if (!adelante && !atras) return;
    evento.preventDefault();
    const total = opciones.length;
    const siguiente = (indice + (adelante ? 1 : -1) + total) % total;
    onCambio(opciones[siguiente].valor);
    botones.current[siguiente]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={etiqueta}
      // En pantallas angostas el riel se desplaza por su cuenta: tres textos
      // largos no caben en 295 px y ensanchaban toda la página.
      className={`${extendido ? "flex w-full" : "inline-flex"} max-w-full overflow-x-auto rounded-lg bg-control p-0.5`}
    >
      {opciones.map((opcion, indice) => {
        const activa = indice === elegido;
        // Si el valor no coincide con ninguna opción, la primera recibe la
        // parada de Tab para que el grupo siga siendo alcanzable.
        const recibeTab = activa || (elegido === -1 && indice === 0);
        return (
          <button
            key={String(opcion.valor)}
            ref={(elemento) => {
              botones.current[indice] = elemento;
            }}
            type="button"
            role="radio"
            aria-checked={activa}
            tabIndex={recibeTab ? 0 : -1}
            onClick={() => onCambio(opcion.valor)}
            onKeyDown={(evento) => alTeclear(evento, indice)}
            // Las opciones no elegidas van en el color del texto, no en gris:
            // el riel queda sobre el fondo de la ventana y ahí el gris
            // secundario no alcanza 4.5:1. Apple hace lo mismo.
            // Extendido, el reparto lo hace `flex-1`: el relleno lateral solo
            // fija el mínimo, y con el de la versión compacta tres segmentos no
            // cabían en media columna de un modal.
            className={`pulsable whitespace-nowrap rounded-md py-1.5 text-sm ${extendido ? "flex-1 px-2" : "px-3"} ${
              activa
                ? "bg-segmento font-semibold text-texto shadow-tarjeta"
                : "font-medium text-texto hover:bg-control"
            }`}
          >
            {opcion.texto}
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------- interruptor

/**
 * Un ajuste que está encendido o apagado y surte efecto al instante.
 *
 * Es lo que en Apple sustituye a la casilla cuando no hay un «Guardar» después:
 * «Mostrar las inactivas» se aplica en cuanto se toca, así que se lee como un
 * interruptor y no como una respuesta de formulario.
 *
 * Encendido lleva el color del acento, como en macOS —iOS usa verde—. La
 * etiqueta envuelve al botón: pulsar el texto también lo cambia, y el lector de
 * pantalla lo anuncia con ese nombre.
 */
export function Interruptor({
  activo,
  onCambio,
  etiqueta,
}: {
  activo: boolean;
  onCambio: (activo: boolean) => void;
  etiqueta: string;
}) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2.5 text-sm">
      <button
        type="button"
        role="switch"
        aria-checked={activo}
        onClick={() => onCambio(!activo)}
        // 40 × 24 y no los 38 × 22 de macOS: dos píxeles más de alto son los que
        // lo llevan al mínimo de 24 que pide WCAG para lo que se pulsa con el
        // ratón, y a la vista no se distinguen.
        className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-200 ${
          activo ? "bg-acento-relleno" : "bg-control-intenso"
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-5 w-5 rounded-full bg-white shadow-tarjeta transition-transform duration-200 ease-entrada ${
            activo ? "translate-x-[18px]" : "translate-x-[2px]"
          }`}
        />
      </button>
      <span>{etiqueta}</span>
    </label>
  );
}

// ------------------------------------------------------------- selector de mes

export interface Periodo {
  anio: number;
  mes: number;
}

/**
 * El mes que se está viendo, con flechas para moverse, como el encabezado de
 * Calendario en macOS: «‹ septiembre de 2026 ›».
 *
 * Es el mismo en toda vista que depende del mes. Antes cada pantalla lo resolvía
 * a su manera —texto con «Anterior / Siguiente», botones de plazo, una frase sin
 * control— y había que aprender tres gestos para lo mismo. Fuera del mes en
 * curso aparece «Este mes» para volver de un paso.
 */
export function SelectorDeMes({
  valor,
  onCambio,
  texto,
}: {
  valor: Periodo;
  onCambio: (periodo: Periodo) => void;
  /** Reemplaza el nombre del mes cuando lo visto no es un mes (p. ej. un rango). */
  texto?: string;
}) {
  const actual = periodoActual();
  const esElActual = valor.anio === actual.anio && valor.mes === actual.mes;
  const nombre = nombrePeriodo(valor.anio, valor.mes);
  const flecha =
    "pulsable flex h-7 w-7 items-center justify-center rounded-md text-suave hover:bg-control hover:text-texto";

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={flecha}
        aria-label="Mes anterior"
        onClick={() => onCambio(moverPeriodo(valor.anio, valor.mes, -1))}
      >
        <ChevronLeft aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
      </button>
      {/* Anunciado al cambiar: quien navega con lector no ve el título moverse. */}
      <span
        aria-live="polite"
        className="min-w-36 text-center text-sm font-semibold first-letter:uppercase"
      >
        {texto ?? nombre}
      </span>
      <button
        type="button"
        className={flecha}
        aria-label="Mes siguiente"
        onClick={() => onCambio(moverPeriodo(valor.anio, valor.mes, 1))}
      >
        <ChevronRight aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
      </button>
      {!esElActual && (
        <button
          type="button"
          onClick={() => onCambio(actual)}
          className="pulsable ml-1 min-h-6 rounded-md px-2 text-xs font-medium text-acento hover:bg-control"
        >
          Este mes
        </button>
      )}
    </div>
  );
}
