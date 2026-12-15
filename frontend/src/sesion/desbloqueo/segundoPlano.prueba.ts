// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { vigilarSegundoPlano } from "./segundoPlano";

const LIMITE = 5 * 60 * 1000;
const MINUTO = 60 * 1000;

let reloj = 0;
let visibilidad: DocumentVisibilityState = "visible";
const detener: Array<() => void> = [];

function vigilar(alVencer: () => void) {
  const documento = document;
  Object.defineProperty(documento, "visibilityState", {
    configurable: true,
    get: () => visibilidad,
  });
  const dejar = vigilarSegundoPlano({
    documento,
    ahora: () => reloj,
    limiteMs: LIMITE,
    alVencer,
  });
  detener.push(dejar);
  return dejar;
}

function cambiarA(estado: DocumentVisibilityState) {
  visibilidad = estado;
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  detener.splice(0).forEach((dejar) => dejar());
  reloj = 0;
  visibilidad = "visible";
});

describe("vigilarSegundoPlano", () => {
  it("vuelve tras más de 5 minutos oculta → alVencer", () => {
    const alVencer = vi.fn();
    vigilar(alVencer);

    cambiarA("hidden");
    reloj += LIMITE + 1;
    cambiarA("visible");

    expect(alVencer).toHaveBeenCalledTimes(1);
  });

  it("vuelve antes de 5 minutos → nada", () => {
    const alVencer = vi.fn();
    vigilar(alVencer);

    cambiarA("hidden");
    reloj += 4 * MINUTO;
    cambiarA("visible");

    expect(alVencer).not.toHaveBeenCalled();
  });

  it("dos ocultamientos de 3 minutos no suman", () => {
    const alVencer = vi.fn();
    vigilar(alVencer);

    cambiarA("hidden");
    reloj += 3 * MINUTO;
    cambiarA("visible");
    reloj += MINUTO;
    cambiarA("hidden");
    reloj += 3 * MINUTO;
    cambiarA("visible");

    expect(alVencer).not.toHaveBeenCalled();
  });

  it("un «visible» sin ocultamiento previo no hace nada", () => {
    const alVencer = vi.fn();
    vigilar(alVencer);

    reloj += 10 * MINUTO;
    cambiarA("visible");

    expect(alVencer).not.toHaveBeenCalled();
  });

  it("al dejar de vigilar ya no avisa", () => {
    const alVencer = vi.fn();
    const dejar = vigilar(alVencer);

    cambiarA("hidden");
    dejar();
    reloj += LIMITE + 1;
    cambiarA("visible");

    expect(alVencer).not.toHaveBeenCalled();
  });
});
