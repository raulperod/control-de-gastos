/**
 * Pruebas de las conversiones de fecha.
 *
 * El riesgo que cubren es siempre el mismo: pasar por UTC. En México eso adelanta
 * seis horas y hace que un archivo modificado a las 22:00 se muestre como del día
 * siguiente, o que una fecha ISO se lea un día antes.
 */

import { describe, expect, it } from "vitest";

import {
  diaAnteriorISO,
  formatearMarcaMexico,
  rangoRapido,
  diaSiguienteISO,
  fechaISODeMarca,
  formatearFecha,
  formatearFechaHora,
  textoVencimientoProximo,
  vencimientoProximoDeTarjeta,
} from "./fechas";

describe("fechaISODeMarca", () => {
  it("conserva la hora local, no la convierte a UTC", () => {
    // Se construye con componentes locales, así que la marca representa esa hora
    // en el reloj de quien ejecuta: la conversión debe devolver lo mismo.
    const local = new Date(2026, 7, 14, 22, 30);
    expect(fechaISODeMarca(local.getTime())).toBe("2026-08-14T22:30");
  });

  it("no adelanta el día en las horas de la noche", () => {
    // Es el caso que rompe con toISOString(): 23:59 local se vuelve del día 15.
    const casiMedianoche = new Date(2026, 7, 14, 23, 59);
    expect(fechaISODeMarca(casiMedianoche.getTime()).slice(0, 10)).toBe("2026-08-14");
  });

  it("rellena con ceros para que el texto sea siempre de la misma forma", () => {
    const temprano = new Date(2026, 0, 5, 7, 4);
    expect(fechaISODeMarca(temprano.getTime())).toBe("2026-01-05T07:04");
  });

  it("encaja con el formateador que lo consume", () => {
    const momento = new Date(2026, 7, 14, 22, 30);
    expect(formatearFechaHora(fechaISODeMarca(momento.getTime()))).toBe(
      "14/08/2026 22:30",
    );
  });
});

describe("formatearFecha", () => {
  it("no resta un día a una fecha ISO", () => {
    expect(formatearFecha("2026-08-14")).toBe("14/08/2026");
  });

  it("devuelve un guion cuando no hay fecha", () => {
    expect(formatearFecha(null)).toBe("—");
    expect(formatearFecha(undefined)).toBe("—");
    expect(formatearFecha("")).toBe("—");
  });
});

describe("diaSiguienteISO", () => {
  it("avanza un día dentro del mes", () => {
    expect(diaSiguienteISO("2026-08-17")).toBe("2026-08-18");
  });

  it("cruza el fin de mes y el fin de año", () => {
    expect(diaSiguienteISO("2026-08-31")).toBe("2026-09-01");
    expect(diaSiguienteISO("2026-12-31")).toBe("2027-01-01");
  });

  it("respeta febrero bisiesto", () => {
    expect(diaSiguienteISO("2028-02-28")).toBe("2028-02-29");
    expect(diaSiguienteISO("2028-02-29")).toBe("2028-03-01");
    expect(diaSiguienteISO("2026-02-28")).toBe("2026-03-01");
  });
});

describe("diaAnteriorISO", () => {
  it("retrocede un día dentro del mes", () => {
    expect(diaAnteriorISO("2026-08-17")).toBe("2026-08-16");
  });

  it("cruza el fin de mes, el de febrero y el de año", () => {
    expect(diaAnteriorISO("2026-03-01")).toBe("2026-02-28");
    expect(diaAnteriorISO("2024-03-01")).toBe("2024-02-29");
    expect(diaAnteriorISO("2026-01-01")).toBe("2025-12-31");
  });
});

describe("textoVencimientoProximo", () => {
  it("avisa de hoy a cinco días", () => {
    expect(textoVencimientoProximo(0)).toBe("Vence hoy");
    expect(textoVencimientoProximo(1)).toBe("Vence mañana");
    expect(textoVencimientoProximo(2)).toBe("Vence en 2 días");
    expect(textoVencimientoProximo(5)).toBe("Vence en 5 días");
  });

  it("no avisa de lo lejano ni de lo que ya pasó", () => {
    expect(textoVencimientoProximo(6)).toBeNull();
    expect(textoVencimientoProximo(-1)).toBeNull();
  });
});

describe("vencimientoProximoDeTarjeta", () => {
  it("avisa con los días del próximo pago", () => {
    expect(vencimientoProximoDeTarjeta({ proximo_pago_centavos: 70_000, proximo_pago_dias: 3 })).toBe(
      "Vence en 3 días",
    );
  });

  it("sin monto o sin días del próximo pago no avisa", () => {
    expect(vencimientoProximoDeTarjeta({ proximo_pago_centavos: null, proximo_pago_dias: 3 })).toBeNull();
    expect(vencimientoProximoDeTarjeta({ proximo_pago_centavos: 70_000, proximo_pago_dias: null })).toBeNull();
  });
});

describe("rangoRapido", () => {
  it("«este_mes» va del día 1 al último día del mes", () => {
    expect(rangoRapido("este_mes", "2026-11-10")).toEqual({ desde: "2026-11-01", hasta: "2026-11-30" });
  });

  it("«este_mes» en febrero bisiesto termina el 29", () => {
    expect(rangoRapido("este_mes", "2028-02-10")).toEqual({ desde: "2028-02-01", hasta: "2028-02-29" });
    expect(rangoRapido("este_mes", "2026-02-10")).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" });
  });

  it("«mes_pasado» cruza el año", () => {
    expect(rangoRapido("mes_pasado", "2026-01-15")).toEqual({ desde: "2025-12-01", hasta: "2025-12-31" });
  });

  it("«este_anio» va de enero a diciembre", () => {
    expect(rangoRapido("este_anio", "2026-11-10")).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
  });
});

describe("formatearMarcaMexico", () => {
  it("muestra un instante UTC en la hora de Ciudad de México", () => {
    // México no tiene horario de verano desde 2022: siempre UTC-6.
    expect(formatearMarcaMexico("2026-12-15T05:30:00+00:00")).toBe("14/12/2026 23:30");
    expect(formatearMarcaMexico("2026-12-15T18:05:00Z")).toBe("15/12/2026 12:05");
  });

  it("toma como UTC un instante sin zona", () => {
    expect(formatearMarcaMexico("2026-12-15T05:30:00")).toBe("14/12/2026 23:30");
  });

  it("acepta un desfase de solo horas (+00, -06), como lo escribe Postgres", () => {
    expect(formatearMarcaMexico("2026-12-15T05:30:00+00")).toBe("14/12/2026 23:30");
    expect(formatearMarcaMexico("2026-12-15T11:30:00-06")).toBe("15/12/2026 11:30");
    expect(formatearMarcaMexico("2026-12-15 05:30:00.123456+00")).toBe("14/12/2026 23:30");
    expect(formatearMarcaMexico("2026-12-15T05:30:00+0000")).toBe("14/12/2026 23:30");
  });

  it("devuelve una raya si falta o no es válido", () => {
    expect(formatearMarcaMexico(null)).toBe("—");
    expect(formatearMarcaMexico("no es fecha")).toBe("—");
  });

  it("no es para fechas AAAA-MM-DD: una fecha sola da raya, no un día corrido", () => {
    expect(formatearMarcaMexico("2026-12-15")).toBe("—");
  });
});
