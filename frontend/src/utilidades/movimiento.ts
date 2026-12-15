/**
 * Preferencia de movimiento del sistema, para lo que CSS no alcanza.
 *
 * La regla `prefers-reduced-motion` de `estilos.css` cubre transiciones y
 * animaciones declaradas en hojas de estilo. Recharts no usa ninguna de las dos:
 * interpola desde JavaScript y escribe los atributos del SVG cuadro por cuadro,
 * así que una gráfica seguía barriéndose durante segundo y medio por mucho que el
 * sistema pidiera menos movimiento.
 */

/** Duración de la entrada de una gráfica. */
export const DURACION_GRAFICA_MS = 400;

/**
 * `true` si el sistema pide menos movimiento.
 *
 * Se consulta al vuelo en lugar de guardarse: el usuario puede cambiar el ajuste
 * con la aplicación abierta, y una gráfica se vuelve a dibujar cada vez que
 * cambian sus datos. `matchMedia` puede no existir en un entorno de pruebas, de
 * ahí la comprobación.
 */
export function movimientoReducido(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Propiedades de animación para una serie de Recharts.
 *
 * Sin movimiento reducido dura 400 ms, no el segundo y medio de por omisión: una
 * gráfica que tarda tanto en armarse obliga a esperar para leer un número que ya
 * está calculado.
 */
export function animacionDeGrafica(): {
  isAnimationActive: boolean;
  animationDuration: number;
} {
  const reducido = movimientoReducido();
  return {
    isAnimationActive: !reducido,
    animationDuration: reducido ? 0 : DURACION_GRAFICA_MS,
  };
}
