/**
 * El campo del código de 6 dígitos de la app autenticadora: al entrar, al dar de
 * alta el primer dispositivo y en Ajustes.
 *
 * Se queda solo con los dígitos, así que un código pegado como «123 456» o
 * «123-456» sirve igual. No lleva `maxLength`: el navegador cortaría el texto
 * pegado antes de quitarle el espacio y se perdería el último dígito.
 */

import { forwardRef, useEffect, useRef } from "react";

import { CLASES_ENTRADA } from "./Basicos";

export const DIGITOS_CODIGO = 6;

export const AVISO_CODIGO_INCOMPLETO = "Escribe los 6 dígitos del código.";

export const CampoCodigo = forwardRef<
  HTMLInputElement,
  {
    valor: string;
    /** Solo los dígitos, como máximo 6. */
    onCambio: (digitos: string) => void;
    /** Una vez por cada código de 6 dígitos distinto. */
    onCompleto?: (codigo: string) => void;
    deshabilitado?: boolean;
    /** El mensaje de lo que falló, para marcar el campo; el texto lo pinta quien lo usa. */
    error?: string | null;
  }
>(function CampoCodigo({ valor, onCambio, onCompleto, deshabilitado = false, error }, ref) {
  // El último código entregado: un mismo evento puede llegar dos veces —el
  // modo estricto, una tecla que no cambia nada— y el código no debe enviarse
  // dos veces. Al vaciarse el campo vuelve a aceptarse el mismo código.
  const entregado = useRef<string | null>(null);

  useEffect(() => {
    if (valor.length < DIGITOS_CODIGO) entregado.current = null;
  }, [valor]);

  return (
    <input
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      aria-label="Código de 6 dígitos"
      aria-invalid={error ? true : undefined}
      spellCheck={false}
      disabled={deshabilitado}
      // Las cifras de un código se leen de una en una: separadas y del mismo ancho.
      className={`${CLASES_ENTRADA} text-center font-mono text-xl tracking-[0.4em] tabular-nums disabled:opacity-50`}
      value={valor}
      onChange={(evento) => {
        const digitos = evento.target.value.replace(/\D/g, "").slice(0, DIGITOS_CODIGO);
        onCambio(digitos);
        if (digitos.length === DIGITOS_CODIGO && digitos !== entregado.current) {
          entregado.current = digitos;
          onCompleto?.(digitos);
        }
      }}
    />
  );
});
