/**
 * Las rutas de las apps conectadas, como las atiende el Worker (`nube/src/conexiones.ts`).
 *
 * El identificador viaja en la ruta: se codifica para que nada en él cambie de ruta.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const obtener = vi.fn();
const crear = vi.fn();
const eliminar = vi.fn();

vi.mock("./cliente", () => ({
  api: {
    obtener: (ruta: string) => obtener(ruta),
    crear: (ruta: string, cuerpo: unknown) => crear(ruta, cuerpo),
    eliminar: (ruta: string) => eliminar(ruta),
  },
}));

import { conexionesApi } from "./conexiones";

afterEach(() => vi.clearAllMocks());

describe("conexionesApi", () => {
  it("consulta la solicitud por su identificador", async () => {
    await conexionesApi.solicitud("sol_Ejemplo-1");
    expect(obtener).toHaveBeenCalledWith("/conexiones/solicitudes/sol_Ejemplo-1");
  });

  it("aceptar manda los permisos elegidos", async () => {
    await conexionesApi.aceptar("sol1", ["gastos:leer", "gastos:escribir"]);
    expect(crear).toHaveBeenCalledWith("/conexiones/solicitudes/sol1/aceptar", {
      permisos: ["gastos:leer", "gastos:escribir"],
    });
  });

  it("rechazar no manda permisos", async () => {
    await conexionesApi.rechazar("sol1");
    expect(crear).toHaveBeenCalledWith("/conexiones/solicitudes/sol1/rechazar", {});
  });

  it("codifica un identificador con caracteres de ruta", async () => {
    await conexionesApi.solicitud("../ajena");
    expect(obtener).toHaveBeenCalledWith("/conexiones/solicitudes/..%2Fajena");
  });

  it("lista, revoca y lee la actividad", async () => {
    await conexionesApi.lista();
    await conexionesApi.revocar("grant1");
    await conexionesApi.actividad();
    expect(obtener).toHaveBeenCalledWith("/conexiones");
    expect(eliminar).toHaveBeenCalledWith("/conexiones/grant1");
    expect(obtener).toHaveBeenCalledWith("/conexiones/actividad");
  });
});
