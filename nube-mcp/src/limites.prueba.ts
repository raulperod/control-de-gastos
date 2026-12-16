import { describe, expect, it } from "vitest";
import { entornoDePrueba, USUARIO } from "../pruebas/entorno";
import { limitar } from "./limites";

const props = { usuario_id: USUARIO, permisos: ["gastos:leer"], cliente: "Claude" };

describe("limitar", () => {
  it("deja pasar si caben el límite de la app y el del usuario", async () => {
    const { env, limites } = entornoDePrueba();
    expect(await limitar(env, props, "g1", "lectura")).toBeNull();
    expect(limites).toEqual([`LIMITE_APP_LECTURA ${USUARIO}:g1`, `LIMITE_USUARIO_LECTURA ${USUARIO}`]);
  });

  it("usa los limitadores de escritura para escribir", async () => {
    const { env, limites } = entornoDePrueba();
    await limitar(env, props, "g1", "escritura");
    expect(limites).toEqual([`LIMITE_APP_ESCRITURA ${USUARIO}:g1`, `LIMITE_USUARIO_ESCRITURA ${USUARIO}`]);
  });

  it.each(["LIMITE_APP_LECTURA", "LIMITE_USUARIO_LECTURA"])("pasarse en %s da segundos para reintentar", async (n) => {
    const { env } = entornoDePrueba([n]);
    const r = await limitar(env, props, "g1", "lectura");
    expect(r?.reintentarEnSeg).toBeGreaterThan(0);
  });

  it("dos apps del mismo usuario cuentan aparte por app", async () => {
    const { env, limites } = entornoDePrueba();
    await limitar(env, props, "g1", "lectura");
    await limitar(env, props, "g2", "lectura");
    expect(limites.filter((l) => l.startsWith("LIMITE_APP_LECTURA")).length).toBe(2);
    expect(new Set(limites.filter((l) => l.startsWith("LIMITE_APP_LECTURA"))).size).toBe(2);
  });
});
