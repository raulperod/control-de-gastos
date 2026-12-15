/** Pruebas de las utilidades de moneda y fechas. */

import { describe, expect, it } from "vitest";

import {
  etiquetaPeriodo,
  formatearFecha,
  formatearFechaLarga,
  moverPeriodo,
  textoDiasRestantes,
} from "./fechas";
import { formatearMoneda, formatearPorcentaje, montoParaCopiar, parsearMonto } from "./moneda";

describe("formatearMoneda", () => {
  it("usa el formato mexicano con separador de miles", () => {
    expect(formatearMoneda(123456)).toBe("$1,234.56");
  });

  it("conserva los dos decimales en montos pequeños", () => {
    expect(formatearMoneda(5)).toBe("$0.05");
    expect(formatearMoneda(50)).toBe("$0.50");
    expect(formatearMoneda(0)).toBe("$0.00");
  });

  it("coloca el signo antes del símbolo en montos negativos", () => {
    expect(formatearMoneda(-123456)).toBe("-$1,234.56");
  });

  it("formatea montos grandes sin perder precisión", () => {
    expect(formatearMoneda(123456789)).toBe("$1,234,567.89");
    expect(formatearMoneda(999999999)).toBe("$9,999,999.99");
  });

  it("puede omitir el símbolo", () => {
    expect(formatearMoneda(123456, false)).toBe("1,234.56");
  });
});

describe("parsearMonto", () => {
  it("interpreta texto simple", () => {
    expect(parsearMonto("1234.56")).toBe(123456);
  });

  it("ignora el símbolo y los separadores de miles", () => {
    expect(parsearMonto("$1,234.56")).toBe(123456);
    expect(parsearMonto("  1234.56  ")).toBe(123456);
  });

  it("completa el segundo decimal", () => {
    expect(parsearMonto("1234.5")).toBe(123450);
  });

  it("acepta montos sin decimales", () => {
    expect(parsearMonto("1234")).toBe(123400);
  });

  it("rechaza texto no numérico", () => {
    expect(parsearMonto("cien pesos")).toBeNull();
    expect(parsearMonto("")).toBeNull();
    expect(parsearMonto("-")).toBeNull();
  });

  it("rechaza más de dos decimales", () => {
    expect(parsearMonto("10.005")).toBeNull();
  });

  it("conserva el valor en la ida y vuelta", () => {
    for (const centavos of [0, 5, 99, 100, 123456, 99999999]) {
      expect(parsearMonto(formatearMoneda(centavos))).toBe(centavos);
    }
  });
});

describe("formatearPorcentaje", () => {
  it("muestra un decimal", () => {
    expect(formatearPorcentaje(83.333)).toBe("83.3%");
  });
});

describe("fechas", () => {
  it("convierte ISO a formato mexicano", () => {
    expect(formatearFecha("2026-08-14")).toBe("14/08/2026");
  });

  it("no desplaza el día por zona horaria", () => {
    // Construir un Date con esta cadena la interpretaría como UTC y en México
    // mostraría el día anterior; por eso se manipula como texto.
    expect(formatearFecha("2026-01-01")).toBe("01/01/2026");
  });

  it("muestra un valor legible cuando no hay fecha", () => {
    expect(formatearFecha(null)).toBe("—");
  });

  it("escribe la fecha larga en español", () => {
    expect(formatearFechaLarga("2026-08-14")).toBe("14 de agosto de 2026");
  });

  it("arma la etiqueta corta del periodo", () => {
    expect(etiquetaPeriodo(2026, 8)).toBe("ago 2026");
  });

  it("mueve periodos cruzando el año", () => {
    expect(moverPeriodo(2026, 1, -1)).toEqual({ anio: 2025, mes: 12 });
    expect(moverPeriodo(2026, 12, 1)).toEqual({ anio: 2027, mes: 1 });
  });

  it("describe los días restantes en español", () => {
    expect(textoDiasRestantes(0)).toBe("Es hoy");
    expect(textoDiasRestantes(1)).toBe("Mañana");
    expect(textoDiasRestantes(5)).toBe("En 5 días");
    expect(textoDiasRestantes(-2)).toBe("Venció hace 2 días");
  });
});

describe("montoParaCopiar", () => {
  it("da pesos con dos decimales, sin símbolo ni separador de miles", () => {
    expect(montoParaCopiar(123456)).toBe("1234.56");
    expect(montoParaCopiar(5)).toBe("0.05");
    expect(montoParaCopiar(100000)).toBe("1000.00");
  });
});
