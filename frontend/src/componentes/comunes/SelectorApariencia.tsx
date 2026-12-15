/** Automático, claro u oscuro: el selector de apariencia de Ajustes. */

import { useEffect, useState } from "react";

import {
  guardarApariencia,
  leerApariencia,
  resolverEsquema,
  type Apariencia,
} from "../../utilidades/apariencia";
import { ControlSegmentado } from "./Controles";

export function SelectorApariencia() {
  const [apariencia, setApariencia] = useState<Apariencia>(leerApariencia);
  const [esquema, setEsquema] = useState(() => resolverEsquema(leerApariencia()));

  // Solo para la línea de abajo: en automático dice en qué modo está Windows
  // ahora, y tiene que seguirlo si cambia con la pantalla abierta. El tema en sí
  // ya lo sigue `iniciarApariencia`.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const consulta = window.matchMedia("(prefers-color-scheme: dark)");
    const alCambiar = () => setEsquema(resolverEsquema(leerApariencia()));
    consulta.addEventListener("change", alCambiar);
    return () => consulta.removeEventListener("change", alCambiar);
  }, []);

  function elegir(nueva: Apariencia) {
    guardarApariencia(nueva);
    setApariencia(nueva);
    setEsquema(resolverEsquema(nueva));
  }

  return (
    <div className="grid justify-items-start gap-2">
      <ControlSegmentado<Apariencia>
        etiqueta="Apariencia"
        valor={apariencia}
        onCambio={elegir}
        opciones={[
          { valor: "automatico", texto: "Automático" },
          { valor: "claro", texto: "Claro" },
          { valor: "oscuro", texto: "Oscuro" },
        ]}
      />
      <p className="text-xs text-suave">
        {apariencia === "automatico"
          ? `Sigue el modo de Windows, que ahora está en ${esquema === "oscuro" ? "oscuro" : "claro"}.`
          : "Se queda así aunque Windows cambie de modo, y solo en este navegador."}
      </p>
    </div>
  );
}
