/**
 * Pruebas de la agrupación de lo sin registrar.
 *
 * Un renglón por corte llenaba el Panel: 23 cortes de una sola tarjeta eran 23
 * renglones. Se agrupa por tarjeta o crédito, y lo que se descuenta de nómina no
 * entra, porque no es algo que el usuario tenga que registrar a mano.
 */

import { describe, expect, it } from "vitest";

import { agruparSinRegistrar, textoDelGrupo, type PagoPorVenir } from "./sinRegistrar";

function corteDeTarjeta(fecha: string, montoCentavos: number): PagoPorVenir {
  return {
    clave: `t-7-${fecha}`,
    nombre: "Tarjeta Dos",
    detalle: `Corte del ${fecha}`,
    color: "#336699",
    fecha,
    diasRestantes: -10,
    montoCentavos,
    grupo: "tarjeta",
    porNomina: false,
    destino: "/tarjetas/7",
    origenId: 7,
  };
}

function pagoDeCredito(
  numero: number,
  fecha: string,
  montoCentavos: number,
  { porNomina = false, origenId = 3, diasRestantes = -5 } = {},
): PagoPorVenir {
  return {
    clave: `c-${origenId}-${numero}`,
    nombre: porNomina ? "Crédito de Nómina Ejemplo" : "Crédito Ejemplo",
    detalle: `Pago ${numero} de 12`,
    color: "#999999",
    fecha,
    diasRestantes,
    montoCentavos,
    grupo: "credito",
    porNomina,
    destino: "/creditos",
    origenId,
  };
}

/** 23 cortes mensuales de 2024-12 a 2026-10, de $100.01 cada uno. */
const VEINTITRES_CORTES = Array.from({ length: 23 }, (_, indice) => {
  const mes = 12 + indice;
  const anio = 2024 + Math.floor((mes - 1) / 12);
  const mesDelAnio = ((mes - 1) % 12) + 1;
  return corteDeTarjeta(`${anio}-${String(mesDelAnio).padStart(2, "0")}-05`, 10_001);
});

describe("agruparSinRegistrar", () => {
  it("junta los cortes de una tarjeta y los pagos de un crédito en un grupo cada uno", () => {
    const grupos = agruparSinRegistrar([
      ...VEINTITRES_CORTES,
      pagoDeCredito(4, "2026-09-15", 250_000),
      pagoDeCredito(5, "2026-10-15", 250_000),
    ]);

    expect(grupos).toEqual([
      {
        clave: "tarjeta-7",
        nombre: "Tarjeta Dos",
        ruta: "/tarjetas/7",
        cantidad: 23,
        total_centavos: 23 * 10_001,
        mas_antiguo: "2024-12-05",
      },
      {
        clave: "credito-3",
        nombre: "Crédito Ejemplo",
        ruta: "/creditos",
        cantidad: 2,
        total_centavos: 500_000,
        mas_antiguo: "2026-09-15",
      },
    ]);
  });

  it("deja fuera los créditos que se descuentan de nómina", () => {
    const grupos = agruparSinRegistrar([
      pagoDeCredito(1, "2026-10-01", 80_000, { porNomina: true, origenId: 9 }),
      pagoDeCredito(4, "2026-10-15", 250_000),
    ]);

    expect(grupos.map((grupo) => grupo.clave)).toEqual(["credito-3"]);
  });

  it("deja fuera lo que todavía no pasa su fecha", () => {
    const grupos = agruparSinRegistrar([
      pagoDeCredito(6, "2026-11-15", 250_000, { diasRestantes: 6 }),
      pagoDeCredito(7, "2026-11-09", 250_000, { diasRestantes: 0 }),
    ]);

    expect(grupos).toEqual([]);
  });

  it("ordena los grupos por el pago más antiguo", () => {
    const grupos = agruparSinRegistrar([
      pagoDeCredito(4, "2026-09-15", 250_000),
      corteDeTarjeta("2026-10-05", 10_000),
      corteDeTarjeta("2026-08-05", 10_000),
    ]);

    expect(grupos.map((grupo) => [grupo.clave, grupo.mas_antiguo])).toEqual([
      ["tarjeta-7", "2026-08-05"],
      ["credito-3", "2026-09-15"],
    ]);
  });
});

describe("textoDelGrupo", () => {
  it("cuenta cortes en una tarjeta y pagos en un crédito", () => {
    const [tarjeta, credito] = agruparSinRegistrar([
      ...VEINTITRES_CORTES,
      pagoDeCredito(4, "2026-09-15", 250_000),
    ]);

    expect(textoDelGrupo(tarjeta)).toBe("23 cortes sin registrar");
    expect(textoDelGrupo(credito)).toBe("1 pago sin registrar");
  });
});
