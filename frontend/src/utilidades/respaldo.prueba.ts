import { describe, expect, it } from "vitest";

import type { EstadoRespaldo } from "../tipos";
import {
  esCopiaDeDatos,
  haceCuanto,
  resumenDeLaCopia,
  textoAvisoRespaldo,
  textoUltimoRespaldo,
} from "./respaldo";

const SIN_RESPALDO: EstadoRespaldo = {
  ultimo_respaldo: null,
  dias_desde_el_ultimo: null,
  aviso_activo: true,
  pospuesto_hasta: null,
  toca_recordar: true,
};

describe("textos del respaldo", () => {
  it("dice hace cuánto con palabras", () => {
    expect(haceCuanto(0)).toBe("hoy");
    expect(haceCuanto(1)).toBe("ayer");
    expect(haceCuanto(9)).toBe("hace 9 días");
    // Un respaldo con fecha futura (otro reloj) no dice «hace -2 días».
    expect(haceCuanto(-2)).toBe("hoy");
  });

  it("la línea de estado muestra la fecha en dd/mm/aaaa", () => {
    expect(textoUltimoRespaldo(SIN_RESPALDO)).toBe(
      "Todavía no has hecho ningún respaldo. Haz el primero ahora.",
    );
    const reciente = { ...SIN_RESPALDO, ultimo_respaldo: "2026-12-12", dias_desde_el_ultimo: 2, toca_recordar: false };
    expect(textoUltimoRespaldo(reciente)).toBe("Último respaldo: hace 2 días (12/12/2026).");
  });

  it("si ya toca otro respaldo lo dice con palabras, no solo con color", () => {
    expect(
      textoUltimoRespaldo({ ...SIN_RESPALDO, ultimo_respaldo: "2026-12-05", dias_desde_el_ultimo: 9 }),
    ).toBe("Último respaldo: hace 9 días (05/12/2026). Toca hacer uno nuevo.");
  });

  it("el aviso distingue entre nunca y hace días", () => {
    expect(textoAvisoRespaldo(SIN_RESPALDO)).toMatch(/^Todavía no has hecho ningún respaldo\./);
    expect(
      textoAvisoRespaldo({ ...SIN_RESPALDO, ultimo_respaldo: "2026-12-05", dias_desde_el_ultimo: 9 }),
    ).toMatch(/^Tu último respaldo fue hace 9 días\./);
  });

  it("resume solo lo que trae el archivo, en singular o plural", () => {
    const copia = {
      version: 1,
      generado_el: "2026-12-14",
      tablas: {
        gastos: Array.from({ length: 1412 }, () => ({})),
        tarjetas: [{}],
        ingresos: [],
        configuracion: [{}],
      },
    };
    expect(resumenDeLaCopia(copia)).toEqual(["1,412 gastos", "1 tarjeta"]);
  });

  it("reconoce la forma de una copia de datos", () => {
    expect(esCopiaDeDatos({ version: 1, generado_el: "2026-12-14", tablas: { gastos: [] } })).toBe(true);
    expect(esCopiaDeDatos(null)).toBe(false);
    expect(esCopiaDeDatos([])).toBe(false);
    expect(esCopiaDeDatos({ version: 1, generado_el: "2026-12-14", tablas: { gastos: {} } })).toBe(false);
    expect(esCopiaDeDatos({ version: "1", generado_el: "2026-12-14", tablas: {} })).toBe(false);
  });
});
