/** Búsqueda por texto en un listado con filtros, compartida por Gastos e Ingresos. */

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

interface FiltrosConTexto {
  texto?: string;
  pagina?: number;
}

/**
 * El texto que se escribe en el buscador y que pasa al filtro con un retardo:
 * sin él, cada tecla generaría una consulta nueva y la tabla desaparecería tras
 * un indicador de carga. Vuelve a la primera página al cambiar la búsqueda.
 * `actual` es el texto que tiene el filtro: la caja arranca con él y lo sigue
 * cuando cambia por fuera del buscador, como al volver a entrar desde el menú.
 */
export function useBusqueda<F extends FiltrosConTexto>(
  setFiltros: Dispatch<SetStateAction<F>>,
  retardo = 300,
  actual?: string,
): [string, (texto: string) => void] {
  const [texto, setTexto] = useState(actual ?? "");
  // Lo último que escribió el buscador: si el filtro llega con eso, es el eco de
  // la propia escritura y no se toca la caja, que pudo seguir recibiendo teclas.
  const escrito = useRef(actual);

  useEffect(() => {
    if (actual === escrito.current) return;
    escrito.current = actual;
    setTexto(actual ?? "");
  }, [actual]);

  useEffect(() => {
    const temporizador = window.setTimeout(() => {
      setFiltros((anteriores) => {
        const limpio = texto.trim() || undefined;
        if (limpio === anteriores.texto) return anteriores;
        escrito.current = limpio;
        return { ...anteriores, texto: limpio, pagina: 1 };
      });
    }, retardo);
    return () => window.clearTimeout(temporizador);
  }, [texto, retardo, setFiltros]);

  return [texto, setTexto];
}
