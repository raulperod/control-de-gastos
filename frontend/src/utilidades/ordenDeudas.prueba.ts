import { describe, expect, it } from "vitest";

import { ordenarDeudas } from "./ordenDeudas";

interface Deuda {
  nombre: string;
  termina: string | null;
  saldo: number;
  mensualidad: number;
}

const campos = {
  termina: (d: Deuda) => d.termina,
  saldo: (d: Deuda) => d.saldo,
  mensualidad: (d: Deuda) => d.mensualidad,
};

const lista: Deuda[] = [
  { nombre: "A", termina: "2027-05-10", saldo: 500, mensualidad: 100 },
  { nombre: "B", termina: null, saldo: 900, mensualidad: 300 },
  { nombre: "C", termina: "2026-12-01", saldo: 500, mensualidad: 200 },
  { nombre: "D", termina: "2027-05-10", saldo: 100, mensualidad: 300 },
];

const nombres = (l: Deuda[]) => l.map((d) => d.nombre).join("");

describe("ordenarDeudas", () => {
  it("«termina» pone primero la fecha más cercana, deja el empate como venía y manda al final a quien no tiene fecha", () => {
    expect(nombres(ordenarDeudas(lista, "termina", campos))).toBe("CADB");
  });

  it("«saldo» va de mayor a menor y respeta el orden original en un empate", () => {
    expect(nombres(ordenarDeudas(lista, "saldo", campos))).toBe("BACD");
  });

  it("«mensualidad» va de mayor a menor y respeta el orden original en un empate", () => {
    expect(nombres(ordenarDeudas(lista, "mensualidad", campos))).toBe("BDCA");
  });

  it("no modifica la lista original", () => {
    const copia = [...lista];
    ordenarDeudas(lista, "saldo", campos);
    expect(lista).toEqual(copia);
  });
});
