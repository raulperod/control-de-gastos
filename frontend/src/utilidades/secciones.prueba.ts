import { describe, expect, it } from "vitest";

import { GRUPOS_DE_SECCIONES, SECCIONES } from "./secciones";

describe("los grupos de secciones", () => {
  it("siguen el orden y los títulos de la navegación agrupada", () => {
    const resumen = GRUPOS_DE_SECCIONES.map((grupo) => ({
      titulo: grupo.titulo,
      textos: grupo.secciones.map((seccion) => seccion.texto),
    }));
    expect(resumen).toEqual([
      { titulo: null, textos: ["Panel"] },
      { titulo: "Día a día", textos: ["Cuentas", "Gastos", "Ingresos", "Fijos y nómina"] },
      { titulo: "Deudas", textos: ["Tarjetas", "Meses sin intereses", "Créditos"] },
      { titulo: "Planear", textos: ["Presupuestos", "Proyección"] },
      { titulo: "Ahorro", textos: ["Metas de ahorro"] },
      { titulo: null, textos: ["Ajustes"] },
    ]);
  });

  it("incluyen cada sección exactamente una vez", () => {
    const rutas = GRUPOS_DE_SECCIONES.flatMap((grupo) => grupo.secciones.map((s) => s.ruta));
    expect(rutas).toHaveLength(12);
    expect(new Set(rutas).size).toBe(12);
  });

  it("la lista plana conserva el mismo orden", () => {
    const planas = GRUPOS_DE_SECCIONES.flatMap((grupo) => grupo.secciones);
    expect(SECCIONES).toEqual(planas);
  });
});
