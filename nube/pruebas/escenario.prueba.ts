import { describe, expect, it } from "vitest";
import { escenarioNormal } from "../scripts/escenario.ts";

const HOY = "2026-11-05";

describe("escenarioNormal", () => {
  const e = escenarioNormal(HOY);

  it("cubre 24 meses hasta hoy", () => {
    const fechas = e.gastos.map((g) => g.fecha).sort();
    expect(fechas[0] >= "2024-12-01").toBe(true);
    expect(fechas[0].startsWith("2024-12")).toBe(true);
    expect(fechas[fechas.length - 1] <= HOY).toBe(true);
    expect(new Set(fechas.map((f) => f.slice(0, 7))).size).toBe(24);
  });

  it("trae las cantidades del escenario", () => {
    expect(e.tarjetas).toHaveLength(3);
    expect(e.gastos).toHaveLength(2880);
    expect(e.ingresos).toHaveLength(48);
    expect(e.comprasMsi).toHaveLength(3);
    expect(e.comprasMsi.reduce((s, c) => s + c.num_meses, 0)).toBe(72);
    expect(e.creditos).toHaveLength(2);
    expect(e.creditos.reduce((s, c) => s + c.num_pagos, 0)).toBe(96);
  });

  it("usa montos enteros positivos", () => {
    const montos = [
      ...e.gastos.map((g) => g.monto_centavos),
      ...e.ingresos.map((i) => i.monto_centavos),
      ...e.comprasMsi.map((c) => c.monto_total_centavos),
      ...e.creditos.flatMap((c) => [c.monto_original_centavos, c.pago_centavos]),
      ...e.tarjetas.map((t) => t.limite_credito_centavos),
    ];
    for (const monto of montos) {
      expect(Number.isInteger(monto)).toBe(true);
      expect(monto).toBeGreaterThan(0);
    }
  });

  it("usa nombres ficticios", () => {
    expect(e.gastos.map((g) => g.descripcion)).toContain("Supermercado Ejemplo");
    for (const t of e.tarjetas) expect(t.banco).toBe("Banco Ficticio");
  });

  it("es determinista", () => {
    expect(escenarioNormal(HOY)).toEqual(e);
  });

  it("no pasa de hoy en ninguna fecha", () => {
    const fechas = [
      ...e.gastos.map((g) => g.fecha),
      ...e.ingresos.map((i) => i.fecha),
      ...e.comprasMsi.map((c) => c.fecha_compra),
      ...e.creditos.map((c) => c.fecha_primer_pago),
    ];
    for (const fecha of fechas) expect(fecha <= HOY).toBe(true);
  });

  it("respeta los meses MSI y las tarjetas referenciadas", () => {
    for (const c of e.comprasMsi) {
      expect(c.num_meses).toBeGreaterThanOrEqual(2);
      expect(c.num_meses).toBeLessThanOrEqual(60);
      expect(c.tarjeta_indice).toBeLessThan(e.tarjetas.length);
    }
    for (const g of e.gastos) {
      if (g.metodo_pago === "credito") expect(g.tarjeta_indice).not.toBeNull();
      else expect(g.tarjeta_indice).toBeNull();
    }
  });

  it("los créditos cuentan como gasto del mes", () => {
    for (const c of e.creditos) expect(c.forma_pago).not.toBe("descuento_nomina");
  });
});
