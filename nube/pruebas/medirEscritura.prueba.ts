import { describe, expect, it } from "vitest";
import { DESCRIPCION_DE_MEDICION, gastoDeMedicion } from "../scripts/medirEscritura.ts";

describe("gasto de la medición de escritura", () => {
  it("es un gasto en efectivo, ficticio y en centavos enteros", () => {
    const gasto = gastoDeMedicion("2026-11-06");

    expect(gasto.fecha).toBe("2026-11-06");
    expect(gasto.metodo_pago).toBe("efectivo");
    expect(gasto.tarjeta_id).toBeNull();
    expect(Number.isInteger(gasto.monto_centavos)).toBe(true);
    expect(gasto.monto_centavos).toBeGreaterThan(0);
    expect(gasto.descripcion).toBe(DESCRIPCION_DE_MEDICION);
    expect(gasto.descripcion).toContain("Ejemplo");
  });
});
