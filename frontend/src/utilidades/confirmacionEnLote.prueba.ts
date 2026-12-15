import { describe, expect, it } from "vitest";

import { confirmarEnLote, ordenarParaConfirmar } from "./confirmacionEnLote";

interface Item {
  plantillaId: number | string;
  fecha: string;
}

describe("ordenarParaConfirmar", () => {
  it("agrupa por plantilla y ordena de la más antigua a la más reciente", () => {
    const grupos = ordenarParaConfirmar<Item>([
      { plantillaId: "a", fecha: "2026-09-15" },
      { plantillaId: "b", fecha: "2026-09-01" },
      { plantillaId: "a", fecha: "2026-08-31" },
    ]);
    expect(grupos).toEqual([
      [
        { plantillaId: "a", fecha: "2026-08-31" },
        { plantillaId: "a", fecha: "2026-09-15" },
      ],
      [{ plantillaId: "b", fecha: "2026-09-01" }],
    ]);
  });

  it("no mezcla un ingreso con un gasto que comparten número de id", () => {
    const grupos = ordenarParaConfirmar<Item>([
      { plantillaId: "ingreso:5", fecha: "2026-09-15" },
      { plantillaId: "gasto:5", fecha: "2026-09-15" },
    ]);
    expect(grupos).toHaveLength(2);
  });
});

describe("confirmarEnLote", () => {
  const a = (fecha: string): Item => ({ plantillaId: "a", fecha });
  const b = (fecha: string): Item => ({ plantillaId: "b", fecha });

  it("llama por plantilla en orden ascendente de fecha", async () => {
    const llamadas: string[] = [];
    const grupos = ordenarParaConfirmar([a("2026-09-15"), a("2026-08-31"), a("2026-10-01")]);
    await confirmarEnLote(grupos, async (o) => {
      llamadas.push(o.fecha);
    });
    expect(llamadas).toEqual(["2026-08-31", "2026-09-15", "2026-10-01"]);
  });

  it("si falla la segunda de A, la tercera de A se omite y B se registra completa", async () => {
    const grupos = ordenarParaConfirmar([
      a("2026-08-15"),
      a("2026-08-31"),
      a("2026-09-15"),
      b("2026-09-01"),
      b("2026-09-10"),
    ]);
    const llamadas: string[] = [];
    const resultado = await confirmarEnLote(grupos, async (o) => {
      llamadas.push(`${o.plantillaId}${o.fecha}`);
      if (o.plantillaId === "a" && o.fecha === "2026-08-31") throw new Error("falla");
    });
    expect(resultado.registradas).toEqual([a("2026-08-15"), b("2026-09-01"), b("2026-09-10")]);
    expect(resultado.omitidas).toEqual([a("2026-08-31"), a("2026-09-15")]);
    expect(llamadas).not.toContain("a2026-09-15");
  });
});

describe("confirmarEnLote: motivos", () => {
  it("da el mensaje del error a la que falló y null a las que se dejaron de intentar", async () => {
    const primera: Item = { plantillaId: "a", fecha: "2026-08-15" };
    const segunda: Item = { plantillaId: "a", fecha: "2026-08-31" };
    const resultado = await confirmarEnLote([[primera, segunda]], async () => {
      throw new Error("Sin conexión.");
    });
    expect(resultado.motivos.get(primera)).toBe("Sin conexión.");
    expect(resultado.motivos.get(segunda)).toBeNull();
  });
});
