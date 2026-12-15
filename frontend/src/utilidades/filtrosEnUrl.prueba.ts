import { describe, expect, it } from "vitest";

import type { FiltrosGastos } from "../tipos";
import { filtrosAUrl, filtrosDesdeUrl, type EsquemaFiltros } from "./filtrosEnUrl";

const ESQUEMA: EsquemaFiltros<FiltrosGastos> = {
  desde: { clave: "desde", tipo: "fecha" },
  hasta: { clave: "hasta", tipo: "fecha" },
  etiquetas: { clave: "etiquetas", tipo: "enteros" },
  metodo_pago: { clave: "metodo", tipo: "opcion", opciones: ["efectivo", "debito", "credito"] },
  tarjeta_id: { clave: "tarjeta", tipo: "entero" },
  monto_min_centavos: { clave: "min", tipo: "entero" },
  monto_max_centavos: { clave: "max", tipo: "entero" },
  texto: { clave: "texto", tipo: "texto" },
  orden: { clave: "orden", tipo: "opcion", opciones: ["fecha", "descripcion", "monto"] },
  direccion: { clave: "dir", tipo: "opcion", opciones: ["asc", "desc"] },
  pagina: { clave: "pagina", tipo: "pagina" },
};

const POR_OMISION: FiltrosGastos = {
  pagina: 1,
  por_pagina: 50,
  orden: "fecha",
  direccion: "desc",
};

describe("filtros en la URL", () => {
  it("ida y vuelta con todos los campos sale lo mismo que entró", () => {
    const filtros: FiltrosGastos = {
      desde: "2026-03-01",
      hasta: "2026-03-31",
      etiquetas: [3, 7],
      metodo_pago: "credito",
      tarjeta_id: 2,
      monto_min_centavos: 10000,
      monto_max_centavos: 250050,
      texto: "Supermercado Ejemplo",
      orden: "monto",
      direccion: "asc",
      pagina: 4,
      por_pagina: 50,
    };
    const parametros = filtrosAUrl(filtros, POR_OMISION, ESQUEMA);
    expect(parametros.get("metodo")).toBe("credito");
    expect(parametros.get("etiquetas")).toBe("3,7");
    expect(parametros.get("dir")).toBe("asc");
    const deVuelta = filtrosDesdeUrl(
      new URLSearchParams(parametros.toString()),
      POR_OMISION,
      ESQUEMA,
    );
    expect(deVuelta).toEqual(filtros);
  });

  it("omite lo que es igual al valor por omisión", () => {
    const parametros = filtrosAUrl({ ...POR_OMISION, etiquetas: [] }, POR_OMISION, ESQUEMA);
    expect(parametros.toString()).toBe("");
  });

  it("conserva los parámetros que no son del esquema y reemplaza los que sí", () => {
    const actuales = new URLSearchParams("nuevo=&otra=1&texto=viejo&pagina=3");
    const parametros = filtrosAUrl(
      { ...POR_OMISION, texto: "gasolina" },
      POR_OMISION,
      ESQUEMA,
      actuales,
    );
    expect(parametros.get("otra")).toBe("1");
    expect(parametros.has("nuevo")).toBe(true);
    expect(parametros.get("texto")).toBe("gasolina");
    expect(parametros.has("pagina")).toBe(false);
    expect(actuales.get("texto")).toBe("viejo");
  });

  it("sin parámetros da el valor por omisión", () => {
    expect(filtrosDesdeUrl(new URLSearchParams(), POR_OMISION, ESQUEMA)).toEqual(POR_OMISION);
  });

  it("?desde=abc&pagina=-3 da el valor por omisión", () => {
    expect(
      filtrosDesdeUrl(new URLSearchParams("desde=abc&pagina=-3"), POR_OMISION, ESQUEMA),
    ).toEqual(POR_OMISION);
  });

  it("descarta en silencio fechas imposibles, números no enteros y opciones desconocidas", () => {
    const filtros = filtrosDesdeUrl(
      new URLSearchParams(
        "desde=2026-02-30&hasta=2026-13-01&pagina=0&tarjeta=2.5&min=-100&max=1e3" +
          "&etiquetas=1,x&metodo=cheque&orden=nombre&dir=arriba&texto=%20%20",
      ),
      POR_OMISION,
      ESQUEMA,
    );
    expect(filtros).toEqual(POR_OMISION);
  });

  it("acepta el 29 de febrero de un año bisiesto", () => {
    const filtros = filtrosDesdeUrl(
      new URLSearchParams("desde=2028-02-29"),
      POR_OMISION,
      ESQUEMA,
    );
    expect(filtros.desde).toBe("2028-02-29");
  });

  it("quita los espacios sobrantes del texto", () => {
    const filtros = filtrosDesdeUrl(
      new URLSearchParams("texto=%20gasolina%20"),
      POR_OMISION,
      ESQUEMA,
    );
    expect(filtros.texto).toBe("gasolina");
  });
});
