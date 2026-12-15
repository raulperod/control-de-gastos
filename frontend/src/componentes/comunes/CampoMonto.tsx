/**
 * Campo de captura de montos.
 *
 * Se escribe en pesos y el componente entrega **centavos enteros**: es el único
 * punto de la interfaz donde se hace esa conversión al capturar.
 */

import { useEffect, useRef, useState, type Ref } from "react";

import { formatearMoneda, parsearMonto } from "../../utilidades/moneda";
import { CLASES_ENTRADA } from "./Basicos";

export function CampoMonto({
  valorCentavos,
  onCambio,
  id,
  autoFocus = false,
  refEntrada,
  invalido = false,
  placeholder = "0.00",
}: {
  valorCentavos: number | null;
  /** Entrega los centavos interpretados y el texto tal como se escribió. */
  onCambio: (centavos: number | null, texto: string) => void;
  id?: string;
  autoFocus?: boolean;
  /** Para devolverle el foco desde fuera, p. ej. tras «Guardar y agregar otro». */
  refEntrada?: Ref<HTMLInputElement>;
  invalido?: boolean;
  placeholder?: string;
}) {
  const [texto, setTexto] = useState(() =>
    valorCentavos === null ? "" : formatearMoneda(valorCentavos, false),
  );
  // Último valor emitido por este campo. Sirve para distinguir «el padre me
  // devolvió lo que le mandé» de «el padre puso otro valor», sin depender de
  // reinterpretar el texto: así, si algún día el padre normaliza el monto, el
  // campo no se reescribe a media captura ni salta el cursor.
  const ultimoEmitido = useRef<number | null>(valorCentavos);

  useEffect(() => {
    if (valorCentavos !== ultimoEmitido.current) {
      ultimoEmitido.current = valorCentavos;
      setTexto(valorCentavos === null ? "" : formatearMoneda(valorCentavos, false));
    }
  }, [valorCentavos]);

  const alEscribir = (nuevoTexto: string) => {
    setTexto(nuevoTexto);
    const centavos = parsearMonto(nuevoTexto);
    ultimoEmitido.current = centavos;
    onCambio(centavos, nuevoTexto);
  };

  const alSalir = () => {
    const centavos = parsearMonto(texto);
    if (centavos !== null) setTexto(formatearMoneda(centavos, false));
  };

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-suave"
      >
        $
      </span>
      <input
        id={id}
        ref={refEntrada}
        type="text"
        inputMode="decimal"
        autoFocus={autoFocus}
        aria-invalid={invalido || undefined}
        value={texto}
        placeholder={placeholder}
        onChange={(evento) => alEscribir(evento.target.value)}
        onBlur={alSalir}
        className={`${CLASES_ENTRADA} cifra pl-7 text-right ${
          invalido ? "border-negativo" : ""
        }`}
      />
    </div>
  );
}
