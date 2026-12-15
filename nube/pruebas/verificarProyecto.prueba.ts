import { describe, expect, it } from "vitest";
import { verificarProyecto } from "../scripts/verificarProyecto.ts";

const URL_PROYECTO = "https://ejemplo-ficticio.supabase.co";
const LLAVE = "llave-publica-ficticia";

const AJUSTES_BUENOS = { disable_signup: true, external: { email: true, anonymous_users: false } };
const LLAVES_BUENAS = { keys: [{ kty: "EC", crv: "P-256", alg: "ES256", kid: "k1" }] };

function respuestaFalsa(cuerpo: unknown, estado = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status: estado });
}

function fetchFalso(ajustes: unknown, llaves: unknown, estados: { ajustes?: number; llaves?: number } = {}) {
  const llamadas: { url: string; apikey: string | null }[] = [];
  const pedir = (async (entrada: string, init?: RequestInit) => {
    const url = String(entrada);
    llamadas.push({ url, apikey: new Headers(init?.headers).get("apikey") });
    if (url.endsWith("/auth/v1/settings")) return respuestaFalsa(ajustes, estados.ajustes);
    if (url.endsWith("/auth/v1/.well-known/jwks.json")) return respuestaFalsa(llaves, estados.llaves);
    return respuestaFalsa({}, 404);
  }) as typeof fetch;
  return { pedir, llamadas };
}

describe("verificarProyecto", () => {
  it("no reporta fallas con una configuración correcta", async () => {
    const { pedir, llamadas } = fetchFalso(AJUSTES_BUENOS, LLAVES_BUENAS);
    expect(await verificarProyecto(URL_PROYECTO, LLAVE, pedir)).toEqual([]);
    expect(llamadas.map((l) => l.url)).toEqual([
      `${URL_PROYECTO}/auth/v1/settings`,
      `${URL_PROYECTO}/auth/v1/.well-known/jwks.json`,
    ]);
    expect(llamadas[0].apikey).toBe(LLAVE);
  });

  it("acepta una URL con diagonal final", async () => {
    const { pedir, llamadas } = fetchFalso(AJUSTES_BUENOS, LLAVES_BUENAS);
    await verificarProyecto(`${URL_PROYECTO}//`, LLAVE, pedir);
    expect(llamadas[0].url).toBe(`${URL_PROYECTO}/auth/v1/settings`);
  });

  it("reporta el registro abierto", async () => {
    const { pedir } = fetchFalso({ ...AJUSTES_BUENOS, disable_signup: false }, LLAVES_BUENAS);
    expect(await verificarProyecto(URL_PROYECTO, LLAVE, pedir)).toEqual([
      "El registro de usuarios no está deshabilitado (disable_signup).",
    ]);
  });

  it("reporta los usuarios anónimos habilitados", async () => {
    const { pedir } = fetchFalso({ disable_signup: true, external: { anonymous_users: true } }, LLAVES_BUENAS);
    expect(await verificarProyecto(URL_PROYECTO, LLAVE, pedir)).toEqual([
      "Los usuarios anónimos están habilitados (external.anonymous_users).",
    ]);
  });

  it("reporta la falta de una llave ES256", async () => {
    const { pedir } = fetchFalso(AJUSTES_BUENOS, { keys: [{ kty: "RSA", alg: "RS256", kid: "k2" }] });
    expect(await verificarProyecto(URL_PROYECTO, LLAVE, pedir)).toEqual([
      "El proyecto no publica ninguna llave de firma ES256.",
    ]);
  });

  it("reporta cada falla por separado", async () => {
    const { pedir } = fetchFalso({ disable_signup: false, external: { anonymous_users: true } }, { keys: [] });
    expect(await verificarProyecto(URL_PROYECTO, LLAVE, pedir)).toHaveLength(3);
  });

  it("reporta una respuesta HTTP de error en lugar de suponer", async () => {
    const { pedir } = fetchFalso({}, LLAVES_BUENAS, { ajustes: 401 });
    const fallas = await verificarProyecto(URL_PROYECTO, LLAVE, pedir);
    expect(fallas).toContain("No se pudo leer la configuración de autenticación: HTTP 401.");
  });

  it("reporta un fallo de red sin lanzar ni mostrar la llave", async () => {
    const pedir = (async () => {
      throw new Error(`sin red ${LLAVE}`);
    }) as unknown as typeof fetch;
    const fallas = await verificarProyecto(URL_PROYECTO, LLAVE, pedir);
    expect(fallas.length).toBeGreaterThan(0);
    expect(fallas.join(" ")).not.toContain(LLAVE);
  });
});
