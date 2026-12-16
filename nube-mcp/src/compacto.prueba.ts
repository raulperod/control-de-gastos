import { describe, expect, it } from "vitest";
import { fecha, hoyDeLaApp, mesDeHoy, paginar, tasa } from "./compacto";

describe("mesDeHoy", () => {
  it("en la frontera de año usa la hora de America/Mexico_City (UTC-6)", () => {
    expect(mesDeHoy(new Date("2027-01-01T05:59:00Z"))).toEqual({ anio: 2026, mes: 12 });
    expect(mesDeHoy(new Date("2027-01-01T06:00:00Z"))).toEqual({ anio: 2027, mes: 1 });
  });
});

describe("hoyDeLaApp", () => {
  it("es la fecha AAAA-MM-DD de America/Mexico_City, no la de UTC", () => {
    expect(hoyDeLaApp(new Date("2027-01-01T05:59:00Z"))).toBe("2026-12-31");
    expect(hoyDeLaApp(new Date("2027-01-01T06:00:00Z"))).toBe("2027-01-01");
    expect(hoyDeLaApp(new Date("2028-02-29T12:00:00Z"))).toBe("2028-02-29");
  });
});

describe("piezas de texto", () => {
  it("fecha ISO → dd/mm/aaaa sin pasar por Date", () => {
    expect(fecha("2026-08-14")).toBe("14/08/2026");
    expect(fecha(null)).toBe("sin fecha");
  });

  it("tasa en puntos base con aritmética entera", () => {
    expect(tasa(1250)).toBe("12.50 %");
    expect(tasa(5)).toBe("0.05 %");
    expect(tasa(0)).toBe("0.00 %");
    expect(tasa(-50)).toBe("-0.50 %");
    expect(tasa(-1250)).toBe("-12.50 %");
  });

  it("paginar dice la página aunque quepa en una", () => {
    expect(paginar([1, 2, 3], 2, 2)).toEqual({ pagina: [3], aviso: "Página 2 de 2 (3 en total)." });
    expect(paginar([1], 1, 20).aviso).toBe("Página 1 de 1 (1 en total).");
    expect(paginar([], 1, 20).aviso).toBe("");
  });
});
