import { describe, expect, it } from "vitest";

import type { Cuenta } from "../tipos";
import { cuentaPorOmision } from "./cuentas";

function cuenta(datos: Partial<Cuenta> & { id: number }): Cuenta {
  return {
    nombre: `Cuenta ${datos.id}`,
    banco: "Banco Ficticio",
    tipo: "debito",
    color: "#007aff",
    activa: true,
    principal: false,
    saldo_inicial_centavos: 0,
    fecha_saldo_inicial: null,
    saldo_centavos: 0,
    tasa_anual_bps: null,
    periodicidad_abono: null,
    dia_rendimiento: null,
    ...datos,
  };
}

const nomina = cuenta({ id: 1, principal: true });
const otraDebito = cuenta({ id: 2 });
const efectivo = cuenta({ id: 3, tipo: "efectivo" });
const ahorro = cuenta({ id: 4, tipo: "ahorro" });

describe("cuentaPorOmision", () => {
  it("el gasto con débito y el ingreso proponen la cuenta principal", () => {
    const cuentas = [otraDebito, nomina, efectivo];
    expect(cuentaPorOmision("gasto_debito", cuentas)).toBe(1);
    expect(cuentaPorOmision("ingreso", cuentas)).toBe(1);
  });

  it("sin principal, propone la única de débito", () => {
    const cuentas = [cuenta({ id: 7 }), efectivo, ahorro];
    expect(cuentaPorOmision("gasto_debito", cuentas)).toBe(7);
    expect(cuentaPorOmision("ingreso", cuentas)).toBe(7);
  });

  it("sin principal y con varias de débito, no propone ninguna", () => {
    expect(cuentaPorOmision("gasto_debito", [otraDebito, cuenta({ id: 8 })])).toBeNull();
  });

  it("salta la principal inactiva", () => {
    const cuentas = [{ ...nomina, activa: false }, otraDebito];
    expect(cuentaPorOmision("gasto_debito", cuentas)).toBe(2);
  });

  it("el gasto en efectivo propone la cuenta de efectivo", () => {
    expect(cuentaPorOmision("gasto_efectivo", [nomina, efectivo])).toBe(3);
  });

  it("el gasto en efectivo sin cuenta de efectivo activa no propone ninguna", () => {
    expect(cuentaPorOmision("gasto_efectivo", [nomina, { ...efectivo, activa: false }])).toBeNull();
    expect(cuentaPorOmision("gasto_efectivo", [nomina])).toBeNull();
  });

  it.each(["pago_tarjeta", "pago_credito", "plantilla"] as const)(
    "%s propone la habitual si está activa y si no, la principal",
    (origen) => {
      const cuentas = [nomina, otraDebito];
      expect(cuentaPorOmision(origen, cuentas, 2)).toBe(2);
      expect(cuentaPorOmision(origen, cuentas, null)).toBe(1);
      expect(cuentaPorOmision(origen, cuentas)).toBe(1);
      expect(cuentaPorOmision(origen, cuentas, 99)).toBe(1);
      expect(cuentaPorOmision(origen, [nomina, { ...otraDebito, activa: false }], 2)).toBe(1);
    },
  );

  it("sin cuentas activas no propone ninguna", () => {
    expect(cuentaPorOmision("ingreso", [])).toBeNull();
    expect(cuentaPorOmision("plantilla", [{ ...nomina, activa: false }], 1)).toBeNull();
  });
});
