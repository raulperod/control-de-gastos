import { describe, expect, it } from "vitest";

import { estimarMeta } from "./ritmoMeta";

const aporte = (fecha: string, monto_centavos: number) => ({ fecha, monto_centavos });

describe("estimarMeta", () => {
  it("es insuficiente con un solo mes de historia", () => {
    const r = estimarMeta(
      [aporte("2026-11-02", 100_000), aporte("2026-11-05", 100_000)],
      1_000_000, 200_000, null, "2026-11-09", null,
    );
    expect(r).toEqual({ tipo: "insuficiente" });
  });

  it("es insuficiente sin aportaciones", () => {
    expect(estimarMeta([], 1_000_000, 0, null, "2026-11-09", null)).toEqual({
      tipo: "insuficiente",
    });
  });

  it("es insuficiente si el ritmo sale en cero", () => {
    const r = estimarMeta(
      [aporte("2026-09-02", 100_000), aporte("2026-10-02", -100_000)],
      1_000_000, 0, null, "2026-11-09", null,
    );
    expect(r).toEqual({ tipo: "insuficiente" });
  });

  it("alcanza cruzando el año", () => {
    // sep, oct y nov: 3 meses, $3,000 → $1,000 al mes; faltan $2,500 → 3 meses.
    const r = estimarMeta(
      [aporte("2026-09-10", 100_000), aporte("2026-10-10", 100_000), aporte("2026-11-01", 100_000)],
      550_000, 300_000, null, "2026-11-09", null,
    );
    expect(r).toEqual({ tipo: "alcanza", ritmoCentavos: 100_000, anio: 2027, mes: 2 });
  });

  it("alcanza si el mes estimado cae dentro de la fecha objetivo", () => {
    const r = estimarMeta(
      [aporte("2026-10-10", 100_000), aporte("2026-11-01", 100_000)],
      400_000, 200_000, "2027-02-28", "2026-11-09", 50_000,
    );
    expect(r).toMatchObject({ tipo: "alcanza", anio: 2027, mes: 1 });
  });

  it("va atrasado si el mes estimado pasa de la fecha objetivo", () => {
    const r = estimarMeta(
      [aporte("2026-10-10", 100_000), aporte("2026-11-01", 100_000)],
      400_000, 200_000, "2026-12-31", "2026-11-09", 200_000,
    );
    expect(r).toEqual({ tipo: "atrasado", ritmoCentavos: 100_000, necesarioCentavos: 200_000 });
  });

  it("una meta ya cumplida alcanza en el mes actual", () => {
    const r = estimarMeta(
      [aporte("2026-10-10", 100_000), aporte("2026-11-01", 100_000)],
      200_000, 200_000, "2026-12-31", "2026-11-09", null,
    );
    expect(r).toMatchObject({ tipo: "alcanza", anio: 2026, mes: 11 });
  });
});
