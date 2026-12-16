import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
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
