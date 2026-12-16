import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, jwtVerify } from "jose";
import { entornoDePrueba, URL_APP_PRUEBA } from "../pruebas/entorno";
import { pedirApp } from "./app";
import { ErrorDeConexion, ErrorDeHerramienta } from "./errores";
import type { Env, PropsMcp } from "./tipos";

const props: PropsMcp = { usuario_id: "11111111-2222-4333-8444-555555555555", permisos: ["gastos:leer"], cliente: "Claude" };

interface Llamada {
  url: string;
  metodo: string;
  encabezados: Headers;
  cuerpo: string | null;
}

let publica: CryptoKey;
let env: Env;
let llamadas: Llamada[];

function responder(...respuestas: (Response | Error)[]) {
  let i = 0;
  (env.APP as unknown as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    llamadas.push({
      url,
      metodo: init?.method ?? "GET",
      encabezados: new Headers(init?.headers),
      cuerpo: (init?.body as string | undefined) ?? null,
    });
    const r = respuestas[Math.min(i++, respuestas.length - 1)]!;
    if (r instanceof Error) throw r;
    return r.clone();
  };
}
const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  llamadas = [];
  const par = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  publica = par.publicKey;
  env = entornoDePrueba().env;
  env.LLAVE_PRIVADA_INTERNA = JSON.stringify(await exportJWK(par.privateKey));
});
afterEach(() => vi.useRealTimers());

/** Corre `promesa` adelantando el reloj falso; devuelve también los ms avanzados. */
async function correr<T>(promesa: Promise<T>): Promise<{ resultado: PromiseSettledResult<T>; avanzado: number }> {
  let resultado: PromiseSettledResult<T> | undefined;
  promesa.then(
    (value) => (resultado = { status: "fulfilled", value }),
    (reason) => (resultado = { status: "rejected", reason }),
  );
  let avanzado = 0;
  while (!resultado && avanzado < 60_000) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(500);
    avanzado += 500;
  }
  return { resultado: resultado!, avanzado };
}

async function pedir(...args: [string, string, unknown?]) {
  const { resultado } = await correr(pedirApp(env, props, "g1", "listar_gastos", ...args));
  if (resultado.status === "rejected") throw resultado.reason;
  return resultado.value;
}

describe("pedirApp", () => {
  it("llama a la app con el token interno en X-Gastos-Mcp y sin Authorization", async () => {
    responder(json({ ok: true }));
    const r = await pedir("GET", "/api/tarjetas?x=1");
    expect(r).toEqual({ estado: 200, datos: { ok: true } });
    expect(llamadas[0]!.url).toBe(`${URL_APP_PRUEBA}/api/tarjetas?x=1`);
    expect(llamadas[0]!.encabezados.get("authorization")).toBeNull();
    const { payload } = await jwtVerify(llamadas[0]!.encabezados.get("X-Gastos-Mcp")!, publica, {
      currentDate: new Date(),
    });
    expect(payload.herramienta).toBe("listar_gastos");
    expect(payload.grant).toBe("g1");
  });

  it("manda el cuerpo como JSON", async () => {
    responder(json({ id: 3 }, 201));
    await pedir("POST", "/api/gastos", { monto_centavos: 35000 });
    expect(llamadas[0]!.metodo).toBe("POST");
    expect(llamadas[0]!.encabezados.get("content-type")).toBe("application/json");
    expect(JSON.parse(llamadas[0]!.cuerpo!)).toEqual({ monto_centavos: 35000 });
  });

  it("acepta respuestas sin cuerpo (204)", async () => {
    responder(new Response(null, { status: 204 }));
    expect(await pedir("DELETE", "/api/gastos/3")).toEqual({ estado: 204, datos: null });
  });

  it("un 503 y luego un 200 regresa el 200", async () => {
    responder(new Response("", { status: 503 }), json({ ok: 1 }));
    expect((await pedir("GET", "/api/tarjetas")).estado).toBe(200);
    expect(llamadas.length).toBe(2);
  });

  it("un GET que lanza y luego responde 200 se reintenta", async () => {
    responder(new Error("red"), json([]));
    expect((await pedir("GET", "/api/tarjetas")).estado).toBe(200);
    expect(llamadas.length).toBe(2);
  });

  it.each(["POST", "PUT", "DELETE"])("un %s que lanza no se reintenta", async (metodo) => {
    responder(new Error("red"), json({ id: 1 }, 201));
    const e = await pedir(metodo, "/api/gastos", { x: 1 }).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorDeHerramienta);
    expect(e.message).toBe("No se pudo confirmar si se guardó. Revisa antes de repetirlo.");
    expect(llamadas.length).toBe(1);
  });

  it("un 503 con respuesta sí se reintenta en un POST", async () => {
    responder(new Response("", { status: 503 }), json({ id: 1 }, 201));
    expect((await pedir("POST", "/api/gastos", {})).estado).toBe(201);
    expect(llamadas.length).toBe(2);
  });

  it("solo 503 durante 20 s: la app está despertando", async () => {
    responder(new Response("", { status: 503 }));
    await expect(pedir("GET", "/api/tarjetas")).rejects.toThrow("La app está despertando; intenta de nuevo");
    expect(llamadas.length).toBeGreaterThan(2);
  });

  it("no espera más de 20 s en total", async () => {
    responder(new Response("", { status: 503 }));
    const espias = vi.spyOn(globalThis, "setTimeout");
    const { resultado } = await correr(pedirApp(env, props, "g1", "h", "GET", "/api/x"));
    expect(resultado.status).toBe("rejected");
    const esperas = espias.mock.calls.map((c) => Number(c[1])).filter((ms) => ms >= 1000);
    expect(esperas.reduce((a, b) => a + b, 0)).toBe(20_000);
  });

  it("401 es ErrorDeConexion y no reintenta", async () => {
    responder(json({ detail: "Sesión inválida" }, 401));
    await expect(pedir("GET", "/api/tarjetas")).rejects.toThrow(ErrorDeConexion);
    expect(llamadas.length).toBe(1);
  });

  it.each([400, 404, 409, 422])("%i pasa el detail de la API", async (estado) => {
    responder(json({ detail: "No encontré ese gasto" }, estado));
    const e = await pedir("GET", "/api/gastos/9").catch((x) => x);
    expect(e).toBeInstanceOf(ErrorDeHerramienta);
    expect(e.message).toBe("No encontré ese gasto");
  });

  it("422 con lista usa un mensaje genérico en español", async () => {
    responder(json({ detail: [{ loc: ["body", "x"], msg: "mal", type: "x" }] }, 422));
    const e = await pedir("POST", "/api/gastos", {}).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorDeHerramienta);
    expect(e.message).toMatch(/datos/i);
    expect(e.message).not.toContain("loc");
  });

  it("403 pasa el detail o uno por omisión", async () => {
    responder(json({ detail: "Esta conexión no tiene permiso para borrar" }, 403));
    await expect(pedir("DELETE", "/api/gastos/1")).rejects.toThrow("Esta conexión no tiene permiso para borrar");
    responder(new Response("x", { status: 403 }));
    await expect(pedir("DELETE", "/api/gastos/1")).rejects.toThrow(/Esta conexión no tiene permiso/);
  });

  it("un 500 no filtra detalles", async () => {
    responder(json({ detail: "Traceback /srv/app/x.py" }, 500));
    const e = await pedir("GET", "/api/x").catch((x) => x);
    expect(e.message).toBe("No se pudo completar; no se cambió nada");
  });
});
