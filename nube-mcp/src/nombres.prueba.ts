import { describe, expect, it, vi } from "vitest";
import { entornoDePrueba } from "../pruebas/entorno";
import { ErrorDeHerramienta } from "./errores";
import { resolver } from "./nombres";
import type { Env, PropsMcp } from "./tipos";

const props: PropsMcp = { usuario_id: "11111111-2222-4333-8444-555555555555", permisos: ["gastos:leer"], cliente: "Claude" };

async function conListas(listas: Record<string, unknown>) {
  const { env } = entornoDePrueba();
  const pedidas: string[] = [];
  (env as Env).APP = {
    fetch: async (url: string) => {
      const { pathname, search } = new URL(url);
      pedidas.push(`${pathname}${search}`);
      return new Response(JSON.stringify(listas[`${pathname}${search}`] ?? listas[pathname] ?? []), { status: 200 });
    },
  } as unknown as Fetcher;
  return { env, pedidas };
}
// firmarTokenInterno se sustituye: aquí solo importa la resolución de nombres.
vi.mock("./tokenInterno", () => ({ firmarTokenInterno: async () => "token" }));

describe("resolver", () => {
  it("un número se devuelve tal cual, sin llamar a la app", async () => {
    const { env, pedidas } = await conListas({});
    expect(await resolver(env, props, "g", "h", "tarjeta", 7)).toBe(7);
    expect(pedidas).toEqual([]);
  });

  it("encuentra «banco ficticio» sin importar mayúsculas", async () => {
    const { env } = await conListas({ "/api/tarjetas": [{ id: 4, alias: "Banco Ficticio" }, { id: 5, alias: "Otra" }] });
    expect(await resolver(env, props, "g", "h", "tarjeta", "banco ficticio")).toBe(4);
  });

  it("ignora acentos en ambos lados", async () => {
    const { env } = await conListas({ "/api/etiquetas": [{ id: 1, nombre: "Despensa" }, { id: 2, nombre: "Educación" }] });
    expect(await resolver(env, props, "g", "h", "etiqueta", "despensa")).toBe(1);
    expect(await resolver(env, props, "g", "h", "etiqueta", "EDUCACION")).toBe(2);
    expect(await resolver(env, props, "g", "h", "etiqueta", "educación")).toBe(2);
  });

  it("una coincidencia exacta gana a las parciales", async () => {
    const { env } = await conListas({
      "/api/etiquetas": [{ id: 1, nombre: "Casa" }, { id: 2, nombre: "Casa de campo" }],
    });
    expect(await resolver(env, props, "g", "h", "etiqueta", "casa")).toBe(1);
  });

  it("una sola parcial gana", async () => {
    const { env } = await conListas({ "/api/metas": [{ id: 9, nombre: "Viaje a la playa" }, { id: 8, nombre: "Auto" }] });
    expect(await resolver(env, props, "g", "h", "meta", "playa")).toBe(9);
  });

  it("dos parciales: error que lista ambas", async () => {
    const { env } = await conListas({
      "/api/etiquetas": [{ id: 1, nombre: "Casa de campo" }, { id: 2, nombre: "Casa de playa" }, { id: 3, nombre: "Auto" }],
    });
    const e = await resolver(env, props, "g", "h", "etiqueta", "casa").catch((x) => x);
    expect(e).toBeInstanceOf(ErrorDeHerramienta);
    expect(e.message).toContain("Casa de campo");
    expect(e.message).toContain("Casa de playa");
    expect(e.message).not.toContain("Auto");
  });

  it("ninguna: error con la lista disponible", async () => {
    const { env } = await conListas({ "/api/cuentas": [{ id: 1, nombre: "Nómina" }, { id: 2, nombre: "Ahorro" }] });
    const e = await resolver(env, props, "g", "h", "cuenta", "inexistente").catch((x) => x);
    expect(e).toBeInstanceOf(ErrorDeHerramienta);
    expect(e.message).toContain("Nómina");
    expect(e.message).toContain("Ahorro");
  });

  it("ignora las inactivas homónimas", async () => {
    const { env } = await conListas({
      "/api/etiquetas": [{ id: 1, nombre: "Despensa", activa: false }, { id: 2, nombre: "Despensa", activa: true }],
    });
    expect(await resolver(env, props, "g", "h", "etiqueta", "despensa")).toBe(2);
  });

  it("si solo hay inactivas, no encuentra", async () => {
    const { env } = await conListas({ "/api/etiquetas": [{ id: 1, nombre: "Vieja", activa: false }] });
    await expect(resolver(env, props, "g", "h", "etiqueta", "vieja")).rejects.toThrow(ErrorDeHerramienta);
  });

  describe("con incluirInactivos (editar, reactivar o eliminar)", () => {
    const conInactivos = { incluirInactivos: true };

    it.each([
      ["tarjeta", "/api/tarjetas?incluir_inactivas=true"],
      ["cuenta", "/api/cuentas?incluir_inactivas=true"],
      ["etiqueta", "/api/etiquetas?incluir_inactivas=true"],
      ["plantilla_gasto", "/api/gastos-recurrentes?incluir_inactivas=true"],
      ["plantilla_ingreso", "/api/ingresos-recurrentes?incluir_inactivas=true"],
      ["meta", "/api/metas?incluir_archivadas=true"],
      ["credito", "/api/creditos"],
      ["compra_msi", "/api/msi"],
    ] as const)("%s pide %s", async (tipo, ruta) => {
      const { env, pedidas } = await conListas({});
      await resolver(env, props, "g", "h", tipo, "x", conInactivos).catch(() => undefined);
      expect(pedidas).toEqual([ruta]);
    });

    it("encuentra una inactiva por nombre", async () => {
      const { env } = await conListas({
        "/api/etiquetas?incluir_inactivas=true": [{ id: 1, nombre: "Vieja", activa: false }],
      });
      expect(await resolver(env, props, "g", "h", "etiqueta", "vieja", conInactivos)).toBe(1);
    });

    it("encuentra una meta archivada por nombre", async () => {
      const { env } = await conListas({
        "/api/metas?incluir_archivadas=true": [{ id: 9, nombre: "Viaje Ejemplo", estado: "archivada" }],
      });
      expect(await resolver(env, props, "g", "h", "meta", "viaje ejemplo", conInactivos)).toBe(9);
    });

    it("una activa y una inactiva homónimas: pide aclarar y marca la inactiva", async () => {
      const { env } = await conListas({
        "/api/tarjetas?incluir_inactivas=true": [
          { id: 4, alias: "Banco Ficticio", activa: true },
          { id: 5, alias: "Banco Ficticio", activa: false },
        ],
      });
      const e = await resolver(env, props, "g", "h", "tarjeta", "banco ficticio", conInactivos).catch((x) => x);
      expect(e).toBeInstanceOf(ErrorDeHerramienta);
      expect(e.message).toContain("«Banco Ficticio» (id 4)");
      expect(e.message).toContain("«Banco Ficticio» (id 5, inactiva)");
    });

    it("sin la opción, la captura sigue solo con activas y no pide inactivas", async () => {
      const { env, pedidas } = await conListas({
        "/api/tarjetas": [{ id: 4, alias: "Banco Ficticio", activa: true }, { id: 5, alias: "Banco Ficticio", activa: false }],
      });
      expect(await resolver(env, props, "g", "h", "tarjeta", "banco ficticio")).toBe(4);
      expect(pedidas).toEqual(["/api/tarjetas"]);
    });
  });

  it("lista vacía: lo dice", async () => {
    const { env } = await conListas({});
    await expect(resolver(env, props, "g", "h", "meta", "x")).rejects.toThrow(/no tienes/i);
  });

  it.each([
    ["tarjeta", "/api/tarjetas", "alias"],
    ["cuenta", "/api/cuentas", "nombre"],
    ["credito", "/api/creditos", "descripcion"],
    ["meta", "/api/metas", "nombre"],
    ["etiqueta", "/api/etiquetas", "nombre"],
    ["plantilla_gasto", "/api/gastos-recurrentes", "descripcion"],
    ["plantilla_ingreso", "/api/ingresos-recurrentes", "descripcion"],
    ["compra_msi", "/api/msi", "descripcion"],
  ] as const)("%s sale de %s por el campo %s", async (tipo, ruta, campo) => {
    const { env, pedidas } = await conListas({ [ruta]: [{ id: 42, [campo]: "Supermercado Ejemplo" }] });
    expect(await resolver(env, props, "g", "h", tipo, "supermercado ejemplo")).toBe(42);
    expect(pedidas).toEqual([ruta]);
  });
});
