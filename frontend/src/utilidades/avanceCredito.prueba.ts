import { describe, expect, it } from "vitest";

import { porcentajeDeAvance } from "./avanceCredito";

describe("porcentajeDeAvance", () => {
  it("es la parte pagada del total, en dinero", () => {
    expect(porcentajeDeAvance(25_000, 100_000)).toBe(25);
  });

  it("con total cero es cero y no divide", () => {
    expect(porcentajeDeAvance(0, 0)).toBe(0);
    expect(porcentajeDeAvance(500, 0)).toBe(0);
  });

  it("con todo pagado llega a 100 y no pasa de ahí", () => {
    expect(porcentajeDeAvance(100_000, 100_000)).toBe(100);
    expect(porcentajeDeAvance(100_001, 100_000)).toBe(100);
  });

  it("sin pagos es cero", () => {
    expect(porcentajeDeAvance(0, 100_000)).toBe(0);
  });
});
