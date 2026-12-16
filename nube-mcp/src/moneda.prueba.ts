import { describe, expect, it } from "vitest";
import { ErrorDeHerramienta } from "./errores";
import { aCentavos, aPesos, saldoACentavos } from "./moneda";

const MENSAJE = "Escribe el monto en pesos, por ejemplo 1234.56";

describe("aCentavos", () => {
  it.each([
    ["350", 35000],
    ["1234.56", 123456],
    ["1,234.56", 123456],
    ["$350", 35000],
    [" 350 ", 35000],
    ["350.5", 35050],
    ["0.1", 10],
    ["0.01", 1],
    ["$1,000", 100000],
    ["0.29", 29],
    ["1.15", 115],
    ["19.99", 1999],
    ["1,234,567.89", 123456789],
  ])("acepta %j", (texto, esperado) => {
    expect(aCentavos(texto)).toBe(esperado);
  });

  it.each([
    "350,5", "-5", "0", "0.00", "1.234", "1e3", "", "abc", "12,34.00", "$", "1,23", "99999999999999999999",
    "350.", ".5", "+350", "1,2345", "1.005", "٣٥٠", "３５０", "35٠.00",
    "0,001", "0,000", "01,000", "000,000.50", "1,000,00", ",000", "1,,000",
  ])(
    "rechaza %j con el formato esperado",
    (texto) => {
      expect(() => aCentavos(texto)).toThrow(ErrorDeHerramienta);
      expect(() => aCentavos(texto)).toThrow(MENSAJE);
    },
  );
});

describe("saldoACentavos", () => {
  it.each([
    ["0", 0],
    ["-250.50", -25050],
    ["$1,234.56", 123456],
    [" -0.01 ", -1],
    ["-$5", -500],
    ["-0", 0],
  ])("acepta %j", (texto, esperado) => {
    expect(saldoACentavos(texto)).toBe(esperado);
  });

  it.each(["250,5", "--5", "1e3", "", "1.234", "- 5", "99999999999999999999", "-0,001", "01,000"])("rechaza %j", (texto) => {
    expect(() => saldoACentavos(texto)).toThrow("Escribe el saldo en pesos, por ejemplo 1234.56 o -250");
  });
});

describe("aPesos", () => {
  it("da formato de moneda es-MX", () => {
    expect(aPesos(123456)).toBe("$1,234.56");
    expect(aPesos(5)).toBe("$0.05");
    expect(aPesos(100000000)).toBe("$1,000,000.00");
  });

  it("los negativos llevan el signo antes del peso", () => {
    expect(aPesos(-5)).toBe("-$0.05");
    expect(aPesos(-123456)).toBe("-$1,234.56");
    expect(aPesos(0)).toBe("$0.00");
  });

  it.each([1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2, Number.POSITIVE_INFINITY])("rechaza %s", (valor) => {
    expect(() => aPesos(valor)).toThrow();
  });
});
