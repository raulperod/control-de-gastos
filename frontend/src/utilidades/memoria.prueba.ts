// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { guardarMemoria, leerMemoria } from "./memoria";

const esNumero = (valor: unknown): valor is number => typeof valor === "number";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("memoria", () => {
  it("devuelve lo guardado si pasa la validación", () => {
    guardarMemoria("gastos:prueba", 7);
    expect(leerMemoria("gastos:prueba", esNumero)).toBe(7);
  });

  it("devuelve null si no hay nada guardado", () => {
    expect(leerMemoria("gastos:vacia", esNumero)).toBeNull();
  });

  it("devuelve null si el JSON no pasa la validación", () => {
    localStorage.setItem("gastos:prueba", JSON.stringify("texto"));
    expect(leerMemoria("gastos:prueba", esNumero)).toBeNull();
  });

  it("devuelve null si el JSON está corrupto", () => {
    localStorage.setItem("gastos:prueba", "{no es json");
    expect(leerMemoria("gastos:prueba", esNumero)).toBeNull();
  });

  it("devuelve null si getItem lanza", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("sin acceso");
    });
    expect(leerMemoria("gastos:prueba", esNumero)).toBeNull();
  });

  it("guardarMemoria no lanza si setItem lanza", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("cuota excedida");
    });
    expect(() => guardarMemoria("gastos:prueba", 1)).not.toThrow();
  });
});
