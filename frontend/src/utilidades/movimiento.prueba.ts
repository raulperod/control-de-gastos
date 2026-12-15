/**
 * Pruebas de la preferencia de movimiento.
 *
 * Existen porque esta es la única parte del sistema que CSS no cubre: Recharts
 * interpola desde JavaScript, así que la regla `prefers-reduced-motion` de la
 * hoja de estilos no la alcanza. Si esta función devolviera lo que no es, una
 * persona que pidió menos movimiento seguiría viendo la gráfica barrerse y nada
 * en la interfaz lo delataría.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  animacionDeGrafica,
  DURACION_GRAFICA_MS,
  movimientoReducido,
} from "./movimiento";

/** Sustituye `matchMedia` por uno que responde lo que se le indique. */
function fingirPreferencia(reduce: boolean) {
  vi.stubGlobal("window", {
    matchMedia: (consulta: string) => ({
      matches: consulta.includes("reduce") && reduce,
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("movimientoReducido", () => {
  it("es cierto cuando el sistema pide menos movimiento", () => {
    fingirPreferencia(true);
    expect(movimientoReducido()).toBe(true);
  });

  it("es falso con la preferencia normal", () => {
    fingirPreferencia(false);
    expect(movimientoReducido()).toBe(false);
  });

  it("no revienta donde no existe matchMedia", () => {
    // El entorno de pruebas de node no lo trae, y tampoco tiene por qué.
    vi.stubGlobal("window", {});
    expect(movimientoReducido()).toBe(false);
  });
});

describe("animacionDeGrafica", () => {
  it("apaga la animación de la serie con menos movimiento", () => {
    fingirPreferencia(true);
    expect(animacionDeGrafica()).toEqual({
      isAnimationActive: false,
      animationDuration: 0,
    });
  });

  it("anima en 400 ms, no en el segundo y medio de Recharts", () => {
    fingirPreferencia(false);
    const { isAnimationActive, animationDuration } = animacionDeGrafica();
    expect(isAnimationActive).toBe(true);
    expect(animationDuration).toBe(DURACION_GRAFICA_MS);
    // Lo que se defiende no es el número exacto sino que sea corto: una gráfica
    // que tarda más de medio segundo obliga a esperar por una cifra ya calculada.
    expect(animationDuration).toBeLessThanOrEqual(500);
  });
});
