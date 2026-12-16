import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verificarTokenMcp } from "../src/identidadMcp";

const USUARIO = "3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e";

type Par = Awaited<ReturnType<typeof generateKeyPair>>;
let par: Par;
let llavePublica: string;

interface Opciones {
  emisor?: string;
  audiencia?: string;
  tipo?: string;
  alg?: string;
  sub?: string;
  iat?: number;
  exp?: number;
  llave?: Par["privateKey"];
}

async function firmar(o: Opciones = {}): Promise<string> {
  const ahora = Math.floor(Date.now() / 1000);
  return new SignJWT({ permisos: ["gastos:leer"] })
    .setProtectedHeader({ alg: o.alg ?? "EdDSA", typ: o.tipo ?? "gastos-mcp+jwt" })
    .setIssuer(o.emisor ?? "gastos-mcp")
    .setAudience(o.audiencia ?? "gastos-api")
    .setSubject(o.sub ?? USUARIO)
    .setIssuedAt(o.iat ?? ahora)
    .setExpirationTime(o.exp ?? (o.iat ?? ahora) + 60)
    .sign(o.llave ?? par.privateKey);
}

beforeAll(async () => {
  par = await generateKeyPair("EdDSA", { extractable: true });
  llavePublica = JSON.stringify(await exportJWK(par.publicKey));
});

describe("verificarTokenMcp", () => {
  it("acepta un token válido y devuelve el usuario", async () => {
    expect(await verificarTokenMcp(await firmar(), llavePublica)).toEqual({ tipo: "valida", usuario: USUARIO });
  });

  it("rechaza un token vencido", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const token = await firmar({ iat: ahora - 200, exp: ahora - 140 });
    expect(await verificarTokenMcp(token, llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza otro emisor", async () => {
    expect(await verificarTokenMcp(await firmar({ emisor: "otro" }), llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza la audiencia de Supabase", async () => {
    const token = await firmar({ audiencia: "authenticated" });
    expect(await verificarTokenMcp(token, llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza otro typ", async () => {
    expect(await verificarTokenMcp(await firmar({ tipo: "JWT" }), llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza una firma de otra llave", async () => {
    const otra = await generateKeyPair("EdDSA");
    expect(await verificarTokenMcp(await firmar({ llave: otra.privateKey }), llavePublica)).toEqual({
      tipo: "invalida",
    });
  });

  it("rechaza otro algoritmo", async () => {
    const es = await generateKeyPair("ES256");
    const token = await firmar({ alg: "ES256", llave: es.privateKey });
    expect(await verificarTokenMcp(token, llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza con la llave vacía o ilegible", async () => {
    const token = await firmar();
    expect(await verificarTokenMcp(token, "")).toEqual({ tipo: "invalida" });
    expect(await verificarTokenMcp(token, "   ")).toEqual({ tipo: "invalida" });
    expect(await verificarTokenMcp(token, "no es json")).toEqual({ tipo: "invalida" });
  });

  it("rechaza un token que no es un JWT", async () => {
    expect(await verificarTokenMcp("basura", llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza una vigencia larga aunque la firma sea válida", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    expect(await verificarTokenMcp(await firmar({ iat: ahora, exp: ahora + 3600 }), llavePublica)).toEqual({
      tipo: "invalida",
    });
  });

  it("acepta una vigencia de hasta 70 segundos y rechaza 71", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    expect((await verificarTokenMcp(await firmar({ iat: ahora, exp: ahora + 70 }), llavePublica)).tipo).toBe("valida");
    expect((await verificarTokenMcp(await firmar({ iat: ahora, exp: ahora + 71 }), llavePublica)).tipo).toBe(
      "invalida",
    );
  });

  it("rechaza una vigencia no positiva", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    expect((await verificarTokenMcp(await firmar({ iat: ahora, exp: ahora }), llavePublica)).tipo).toBe("invalida");
  });

  it.each([
    ["exp", { exp: Math.floor(Date.now() / 1000) + 30.5 }],
    ["iat", { iat: Math.floor(Date.now() / 1000) - 0.5 }],
  ])("rechaza un %s no entero, como el backend", async (_nombre, opciones) => {
    expect(await verificarTokenMcp(await firmar(opciones), llavePublica)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un iat en el futuro más allá del margen", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const token = await firmar({ iat: ahora + 300, exp: ahora + 360 });
    expect(await verificarTokenMcp(token, llavePublica)).toEqual({ tipo: "invalida" });
  });

  it.each([
    ["mayúsculas", USUARIO.toUpperCase()],
    ["sin guiones", USUARIO.replaceAll("-", "")],
    ["con llaves", `{${USUARIO}}`],
    ["no UUID", "alguien"],
  ])("rechaza un sub no canónico (%s)", async (_nombre, sub) => {
    expect(await verificarTokenMcp(await firmar({ sub }), llavePublica)).toEqual({ tipo: "invalida" });
  });
});

describe("verificarTokenMcp: bordes del reloj y forma de los datos", () => {
  // 2026-12-15 18:00:00 UTC, con el reloj de jose detenido.
  const T = 1_797_357_600;

  const base = (cambios: Record<string, unknown> = {}, quitar: string[] = []) => {
    const datos: Record<string, unknown> = {
      iss: "gastos-mcp",
      aud: "gastos-api",
      sub: USUARIO,
      permisos: ["gastos:leer"],
      grant: "grant-ejemplo",
      cliente: "Cliente Ejemplo",
      herramienta: "herramienta_ejemplo",
      iat: T,
      exp: T + 60,
      ...cambios,
    };
    for (const campo of quitar) delete datos[campo];
    return datos;
  };
  const firmarCrudo = (datos: Record<string, unknown>) =>
    new SignJWT(datos).setProtectedHeader({ alg: "EdDSA", typ: "gastos-mcp+jwt" }).sign(par.privateKey);
  const b64 = (texto: string) => Buffer.from(texto).toString("base64url");
  const verificar = (token: string) => verificarTokenMcp(token, llavePublica);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T * 1000);
  });
  afterEach(() => vi.useRealTimers());

  it("rechaza alg none sin firma", async () => {
    const token = `${b64(JSON.stringify({ alg: "none", typ: "gastos-mcp+jwt" }))}.${b64(JSON.stringify(base()))}.`;
    expect((await verificar(token)).tipo).toBe("invalida");
  });

  it("rechaza HS256 firmado con la llave pública como secreto", async () => {
    const secreto = new TextEncoder().encode(llavePublica);
    const token = await new SignJWT(base())
      .setProtectedHeader({ alg: "HS256", typ: "gastos-mcp+jwt" })
      .sign(secreto);
    expect((await verificar(token)).tipo).toBe("invalida");
  });

  it("iat 10 s en el futuro se acepta y 11 s se rechaza", async () => {
    expect((await verificar(await firmarCrudo(base({ iat: T + 10, exp: T + 70 })))).tipo).toBe("valida");
    expect((await verificar(await firmarCrudo(base({ iat: T + 11, exp: T + 71 })))).tipo).toBe("invalida");
  });

  it("exp hace 9 s se acepta (margen) y hace 10 s se rechaza, como PyJWT", async () => {
    expect((await verificar(await firmarCrudo(base({ iat: T - 51, exp: T - 9 })))).tipo).toBe("valida");
    expect((await verificar(await firmarCrudo(base({ iat: T - 50, exp: T - 10 })))).tipo).toBe("invalida");
  });

  it.each(["iss", "aud", "sub"])("rechaza un token sin %s", async (campo) => {
    expect((await verificar(await firmarCrudo(base({}, [campo])))).tipo).toBe("invalida");
  });

  it.each([
    ["texto", "gastos:leer"],
    ["arreglo vacío", []],
    ["permiso desconocido", ["gastos:leer", "root"]],
    ["no textos", [1]],
    ["ausentes", undefined],
  ])("rechaza permisos como %s, igual que el backend", async (_caso, permisos) => {
    const datos = permisos === undefined ? base({}, ["permisos"]) : base({ permisos });
    expect((await verificar(await firmarCrudo(datos))).tipo).toBe("invalida");
  });
});
