// Comparación del secreto compartido de las rutas internas.
import { describe, expect, it } from "vitest";
import { esRutaInterna, secretoValido } from "./interno";

describe("secretoValido", () => {
  it("acepta solo el secreto exacto", async () => {
    expect(await secretoValido("abc", "abc")).toBe(true);
    expect(await secretoValido("abd", "abc")).toBe(false);
    expect(await secretoValido("abc ", "abc")).toBe(false);
  });

  it("sin secreto recibido o sin secreto configurado, nunca", async () => {
    expect(await secretoValido(null, "abc")).toBe(false);
    expect(await secretoValido("", "")).toBe(false);
    expect(await secretoValido("abc", undefined)).toBe(false);
  });
});

describe("esRutaInterna", () => {
  it.each([
    ["/interno", true],
    ["/interno/solicitud", true],
    ["/internos", false],
    ["/mcp", false],
  ])("%s → %s", (ruta, esperado) => {
    expect(esRutaInterna(ruta)).toBe(esperado);
  });
});
