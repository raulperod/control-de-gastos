/**
 * Paletas de color fijas: las que el usuario elige para etiquetas y tarjetas, y
 * las de los iconos de la barra lateral.
 *
 * No son tokens del tema porque no cambian con el modo claro u oscuro ni
 * significan un estado: identifican una cosa. Son los colores de sistema de
 * Apple en su versión clara, que Apple mantiene también en oscuro para lo que es
 * identidad —el icono de una app, el color de una lista de Recordatorios—.
 *
 * De la paleta de etiquetas se excluyen a propósito el verde, el rojo y el
 * naranja: son positivo, negativo y atención, y un color de etiqueta nunca debe
 * poder confundirse con un estado.
 */

export const COLORES_ETIQUETA: string[] = [
  "#007aff",
  "#5856d6",
  "#af52de",
  "#ff2d55",
  "#a2845e",
  "#00c7be",
  "#32ade6",
  "#30b0c7",
  "#ffcc00",
  "#8e8e93",
];

/** Subconjunto para tarjetas: bastan seis y conviene que se distingan de un vistazo. */
export const COLORES_TARJETA: string[] = [
  "#007aff",
  "#5856d6",
  "#af52de",
  "#ff2d55",
  "#00c7be",
  "#a2845e",
];

/**
 * Nombres para el lector de pantalla, que debe anunciar «Morado» y no «numeral
 * a efe cinco dos de e».
 *
 * Se conservan los nombres de la paleta anterior: las etiquetas y tarjetas que ya
 * existen guardaron su color y lo siguen mostrando, y sin su nombre aquí se
 * anunciarían como un código.
 */
const NOMBRES: Record<string, string> = {
  "#007aff": "Azul",
  "#5856d6": "Índigo",
  "#af52de": "Morado",
  "#ff2d55": "Rosa",
  "#a2845e": "Café",
  "#00c7be": "Menta",
  "#32ade6": "Cian",
  "#30b0c7": "Verde azulado",
  "#ffcc00": "Amarillo",
  "#8e8e93": "Gris",

  // Paleta anterior.
  "#2f5d8a": "Talavera",
  "#3f6b5c": "Jade",
  "#9c3f63": "Buganvilia",
  "#a8503a": "Barro",
  "#a07c2a": "Mostaza",
  "#6b5b95": "Jacaranda",
  "#2f7d7a": "Turquesa",
  "#7a5c3f": "Tabaco",
  "#3b4a6b": "Índigo profundo",
  "#5f7a3b": "Olivo",
  "#7a7168": "Piedra",
};

/** Nombre en español de un color, o el propio código si no está en la lista. */
export function nombreDeColor(hexadecimal: string): string {
  return NOMBRES[hexadecimal.toLowerCase()] ?? hexadecimal;
}

/**
 * Fondo del icono de cada sección en la barra lateral, a la manera de los
 * Ajustes de macOS: un cuadro redondeado de color con el símbolo en blanco.
 *
 * Es decorativo —el nombre de la sección es lo que se lee y lo que anuncia el
 * lector—, pero ayuda a encontrar la sección sin leer: tras unos días se busca
 * «el rosa» y no «Cuentas». Gastos va en rojo e Ingresos en verde porque
 * ahí el color sí coincide con lo que significa.
 */
export const COLOR_SECCION = {
  panel: "#007aff",
  gastos: "#ff3b30",
  ingresos: "#34c759",
  tarjetas: "#5856d6",
  msi: "#af52de",
  creditos: "#a2845e",
  cuentas: "#ff2d55",
  recurrentes: "#00c7be",
  simulador: "#32ade6",
  presupuestos: "#ff9500",
  metas: "#ffcc00",
  ajustes: "#8e8e93",
} as const;
