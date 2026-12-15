/** Botón que copia un texto (casi siempre un monto) al portapapeles. */

import { useEffect, useRef, useState } from "react";

import { Boton } from "./Basicos";

const MILISEGUNDOS_DEL_AVISO = 2000;

type Estado = "reposo" | "copiado" | "fallo";

export function BotonCopiar({
  texto,
  etiqueta = "Copiar el monto",
}: {
  texto: string;
  /** Nombre accesible; en una lista conviene que diga de qué es el monto. */
  etiqueta?: string;
}) {
  const [estado, setEstado] = useState<Estado>("reposo");
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      if (temporizador.current) clearTimeout(temporizador.current);
    };
  }, []);

  async function copiar() {
    let resultado: Estado = "copiado";
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      resultado = "fallo";
    }
    // El portapapeles puede tardar: si la fila ya no existe, no hay nada que avisar.
    if (!montado.current) return;
    setEstado(resultado);
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setEstado("reposo"), MILISEGUNDOS_DEL_AVISO);
  }

  const aviso =
    estado === "copiado" ? "Copiado" : estado === "fallo" ? "No se pudo copiar" : null;

  return (
    <>
      <Boton
        variante="secundario"
        className="px-2.5 py-1 text-xs"
        aria-label={etiqueta}
        onClick={copiar}
      >
        {aviso ?? "Copiar"}
      </Boton>
      <span role="status" className="sr-only">
        {aviso ? `${aviso}: ${etiqueta}` : ""}
      </span>
    </>
  );
}
