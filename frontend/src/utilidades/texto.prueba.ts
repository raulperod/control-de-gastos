/** Pruebas de los plurales, que sustituyen a los «día(s)» de toda la interfaz. */

import { describe, expect, it } from "vitest";

import { plural } from "./texto";

describe("plural", () => {
  it("usa el singular solo con uno", () => {
    expect(plural(1, "gasto")).toBe("1 gasto");
    expect(plural(0, "gasto")).toBe("0 gastos");
    expect(plural(3, "gasto")).toBe("3 gastos");
  });

  it("agrega «es» tras consonante", () => {
    expect(plural(2, "mes")).toBe("2 meses");
    expect(plural(5, "mensualidad")).toBe("5 mensualidades");
  });

  it("quita el acento de las agudas en -ón", () => {
    expect(plural(2, "aportación")).toBe("2 aportaciones");
  });

  it("respeta una forma plural dada", () => {
    expect(plural(2, "crédito", "créditos vigentes")).toBe("2 créditos vigentes");
  });

  it("formatea la cantidad con separador de miles", () => {
    expect(plural(2880, "gasto encontrado", "gastos encontrados")).toBe("2,880 gastos encontrados");
    expect(plural(1, "gasto encontrado", "gastos encontrados")).toBe("1 gasto encontrado");
  });
});
