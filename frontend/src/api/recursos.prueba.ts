/**
 * Cómo viaja la cuenta al marcar un pago de crédito.
 *
 * El servidor la recibe como parámetros de consulta y «Sin cuenta» es una bandera
 * aparte: mandar las dos cosas a la vez sería ambiguo, y no mandar ninguna deja que
 * el servidor use la cuenta habitual del crédito.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const crearConParametros = vi.fn();

vi.mock("./cliente", () => ({
  api: { crearConParametros: (ruta: string, parametros: unknown) => crearConParametros(ruta, parametros) },
}));

import { creditosApi } from "./recursos";

afterEach(() => crearConParametros.mockReset());

describe("creditosApi.pagar", () => {
  it("sin cuenta indicada no manda ni cuenta ni bandera", async () => {
    await creditosApi.pagar(7, "2026-11-09");

    expect(crearConParametros).toHaveBeenCalledWith("/creditos/pagos/7/pagar", {
      fecha: "2026-11-09",
    });
  });

  it("con cuenta manda solo cuenta_id", async () => {
    await creditosApi.pagar(7, "2026-11-09", 3);

    expect(crearConParametros).toHaveBeenCalledWith("/creditos/pagos/7/pagar", {
      fecha: "2026-11-09",
      cuenta_id: 3,
    });
  });

  it("«Sin cuenta» manda solo sin_cuenta", async () => {
    await creditosApi.pagar(7, "2026-11-09", null);

    expect(crearConParametros).toHaveBeenCalledWith("/creditos/pagos/7/pagar", {
      fecha: "2026-11-09",
      sin_cuenta: true,
    });
  });
});
