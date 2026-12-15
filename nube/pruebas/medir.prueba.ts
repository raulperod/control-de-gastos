import { describe, expect, it, vi } from "vitest";
import { arrancarEnFrio, desglosar, percentil } from "../scripts/medir.ts";

describe("percentil", () => {
  it("devuelve la mediana por rango más cercano", () => {
    expect(percentil([5, 1, 3, 2, 4], 50)).toBe(3);
  });
  it("devuelve el p95 de 1 a 100", () => {
    const cien = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentil(cien, 95)).toBe(95);
  });
  it("cubre los extremos", () => {
    expect(percentil([7, 9], 0)).toBe(7);
    expect(percentil([7, 9], 100)).toBe(9);
  });
  it("falla sin muestras", () => {
    expect(() => percentil([], 50)).toThrow();
  });
});

describe("arrancarEnFrio", () => {
  const respuesta = (estado: number, ms: number) => async () => ({ estado, ms });

  it("acepta la primera petición si responde 200", async () => {
    const resultado = await arrancarEnFrio(respuesta(200, 800));
    expect(resultado).toEqual({ ms: 800, intentos: 1, fallas: [] });
  });

  it("informa cada 503 como dato y reintenta hasta que responde", async () => {
    const respuestas = [
      { estado: 503, ms: 20000 },
      { estado: 503, ms: 19000 },
      { estado: 200, ms: 300 },
    ];
    const resultado = await arrancarEnFrio(async () => respuestas.shift()!);
    expect(resultado.ms).toBe(300);
    expect(resultado.intentos).toBe(3);
    expect(resultado.fallas).toEqual([
      "El contenedor no respondió a tiempo en el arranque en frío: 20000 ms",
      "El contenedor no respondió a tiempo en el arranque en frío: 19000 ms",
    ]);
  });

  it("se rinde tras 3 intentos con 503", async () => {
    await expect(arrancarEnFrio(respuesta(503, 20000))).rejects.toThrow(/3 intentos/);
  });

  it("no reintenta un error que no es 503", async () => {
    const pedir = vi.fn(respuesta(401, 50));
    await expect(arrancarEnFrio(pedir)).rejects.toThrow(/HTTP 401/);
    expect(pedir).toHaveBeenCalledTimes(1);
  });
});

describe("desglosar", () => {
  it("lee cada parte del Server-Timing del Worker y del contenedor", () => {
    expect(
      desglosar(
        'app;dur=310.5, bd;dur=290.0;desc="19 consultas", viaje;dur=12.4, sesion;dur=1.0, contenedor;dur=420.3',
      ),
    ).toEqual({ app: 310.5, bd: 290, consultas: 19, viaje: 12.4, sesion: 1, contenedor: 420.3 });
  });
  it("devuelve vacío sin encabezado", () => {
    expect(desglosar(null)).toEqual({});
  });
});
