/**
 * Filtros de un listado guardados en la búsqueda de la URL, para que «Atrás» y
 * recargar la página los conserven.
 *
 * La URL se puede editar a mano: lo que no se entiende se descarta en silencio y
 * se usa el valor por omisión, nunca se manda tal cual a la API.
 */

import { useCallback, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { useSearchParams } from "react-router-dom";

import { diasDelMes } from "./fechas";

export type CampoDeUrl =
  | { clave: string; tipo: "fecha" | "texto" | "entero" | "pagina" | "enteros" }
  | { clave: string; tipo: "opcion"; opciones: readonly string[] };

/** Qué campo de los filtros va en qué clave de la URL, y cómo se valida. */
export type EsquemaFiltros<F> = { [K in keyof F]?: CampoDeUrl };

const ENTERO = /^\d+$/;
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

function esFechaValida(texto: string): boolean {
  const partes = FECHA.exec(texto);
  if (!partes) return false;
  const [anio, mes, dia] = partes.slice(1).map(Number);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasDelMes(anio, mes);
}

function leerEntero(texto: string): number | undefined {
  if (!ENTERO.test(texto)) return undefined;
  const numero = Number(texto);
  return Number.isSafeInteger(numero) ? numero : undefined;
}

/** El valor de `texto` según `campo`, o `undefined` si no es válido. */
function interpretar(texto: string, campo: CampoDeUrl): unknown {
  switch (campo.tipo) {
    case "fecha":
      return esFechaValida(texto) ? texto : undefined;
    case "texto":
      return texto.trim() || undefined;
    case "entero":
      return leerEntero(texto);
    case "pagina": {
      const pagina = leerEntero(texto);
      return pagina !== undefined && pagina >= 1 ? pagina : undefined;
    }
    case "enteros": {
      const numeros = texto.split(",").map(leerEntero);
      return numeros.length > 0 && numeros.every((n) => n !== undefined) ? numeros : undefined;
    }
    case "opcion":
      return campo.opciones.includes(texto) ? texto : undefined;
  }
}

/** Una lista vacía filtra lo mismo que ninguna: no se escribe. */
function serializar(valor: unknown): string | undefined {
  if (valor === undefined || valor === null || valor === "") return undefined;
  if (Array.isArray(valor)) return valor.length > 0 ? valor.join(",") : undefined;
  return String(valor);
}

export function filtrosDesdeUrl<F>(
  parametros: URLSearchParams,
  porOmision: F,
  esquema: EsquemaFiltros<F>,
): F {
  const filtros = { ...porOmision };
  for (const llave of Object.keys(esquema) as (keyof F)[]) {
    const campo = esquema[llave]!;
    const texto = parametros.get(campo.clave);
    if (texto === null) continue;
    const valor = interpretar(texto, campo);
    if (valor !== undefined) filtros[llave] = valor as F[keyof F];
  }
  return filtros;
}

/**
 * Lo que difiere del valor por omisión. Un campo vacío cuyo valor por omisión no
 * lo es no se puede escribir: al leerlo volvería el valor por omisión.
 *
 * De `actuales` se conserva lo que no es del esquema, para no borrar en silencio
 * parámetros que pertenecen a otra cosa.
 */
export function filtrosAUrl<F>(
  filtros: F,
  porOmision: F,
  esquema: EsquemaFiltros<F>,
  actuales?: URLSearchParams,
): URLSearchParams {
  const parametros = new URLSearchParams(actuales);
  for (const llave of Object.keys(esquema) as (keyof F)[]) {
    const campo = esquema[llave]!;
    parametros.delete(campo.clave);
    const texto = serializar(filtros[llave]);
    if (texto !== undefined && texto !== serializar(porOmision[llave])) {
      parametros.set(campo.clave, texto);
    }
  }
  return parametros;
}

/**
 * Los filtros que dice la URL y cómo cambiarlos. Cada cambio reemplaza la entrada
 * del historial: apilar una por tecla haría inservible el botón «Atrás».
 *
 * `cambiar` es estable y acepta una función, como el `set` de `useState`, para
 * que `useBusqueda` no reinicie su retardo en cada render.
 */
export function useFiltrosEnUrl<F>(
  leer: (parametros: URLSearchParams) => F,
  escribir: (filtros: F, actuales: URLSearchParams) => URLSearchParams,
): [F, Dispatch<SetStateAction<F>>] {
  const [parametros, setParametros] = useSearchParams();
  const busqueda = parametros.toString();
  // Se vuelve a leer solo si cambia el texto de la búsqueda: un objeto nuevo en
  // cada render cambiaría la identidad de los filtros sin cambiar nada.
  const filtros = useMemo(() => leer(parametros), [busqueda]);

  const ultimo = useRef({ filtros, parametros, setParametros, escribir });
  ultimo.current = { filtros, parametros, setParametros, escribir };

  const cambiar = useCallback<Dispatch<SetStateAction<F>>>((siguiente) => {
    const actual = ultimo.current;
    const nuevos =
      typeof siguiente === "function"
        ? (siguiente as (anteriores: F) => F)(actual.filtros)
        : siguiente;
    if (nuevos === actual.filtros) return;
    // Dos cambios seguidos antes de volver a pintar parten del primero, no de la URL vieja.
    actual.filtros = nuevos;
    actual.parametros = actual.escribir(nuevos, actual.parametros);
    actual.setParametros(actual.parametros, { replace: true });
  }, []);

  return [filtros, cambiar];
}
