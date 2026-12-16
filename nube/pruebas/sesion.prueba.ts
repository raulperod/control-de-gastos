import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { tokenDe, verificarSesion } from "../src/sesion";

const EMISOR = "http://127.0.0.1:55321/auth/v1";
const USUARIO = "3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e";

type Par = Awaited<ReturnType<typeof generateKeyPair>>;

let par: Par;
let llaves: JWTVerifyGetKey;

async function firmar(
  opciones: {
    par?: Par;
    kid?: string | null;
    iat?: number;
    emisor?: string;
    audiencia?: string;
    sub?: string | null;
    exp?: number;
    anonimo?: unknown;
    aal?: unknown;
    amr?: unknown;
  } = {},
): Promise<string> {
  const ahora = Math.floor(Date.now() / 1000);
  const kid = opciones.kid === undefined ? "llave-1" : opciones.kid;
  const aal = opciones.aal === undefined ? "aal2" : opciones.aal;
  const reclamos: Record<string, unknown> = {};
  if (opciones.anonimo !== undefined) reclamos.is_anonymous = opciones.anonimo;
  if (aal !== null) reclamos.aal = aal;
  if (opciones.amr !== undefined) reclamos.amr = opciones.amr;
  const jwt = new SignJWT(reclamos)
    .setProtectedHeader(kid === null ? { alg: "ES256" } : { alg: "ES256", kid })
    .setIssuer(opciones.emisor ?? EMISOR)
    .setAudience(opciones.audiencia ?? "authenticated")
    .setIssuedAt(opciones.iat ?? ahora - 60)
    .setExpirationTime(opciones.exp ?? ahora + 3600);
  if (opciones.sub !== null) jwt.setSubject(opciones.sub ?? USUARIO);
  return jwt.sign((opciones.par ?? par).privateKey);
}

const conBearer = (token: string) => `Bearer ${token}`;

beforeAll(async () => {
  par = await generateKeyPair("ES256");
  const jwk = await exportJWK(par.publicKey);
  llaves = createLocalJWKSet({ keys: [{ ...jwk, kid: "llave-1", alg: "ES256", use: "sig" }] });
});

describe("tokenDe", () => {
  it.each([
    ["Bearer abc", "abc"],
    ["bearer abc", "abc"],
    ["Bearer   abc  ", "abc"],
  ])("extrae el token de %j", (autorizacion, esperado) => {
    expect(tokenDe(autorizacion)).toBe(esperado);
  });

  it.each(["Bearer", "Bearer ", "Basic abc", null])("devuelve null con %j", (autorizacion) => {
    expect(tokenDe(autorizacion)).toBeNull();
  });
});

describe("verificarSesion", () => {
  it("acepta un token válido y devuelve el usuario", async () => {
    const resultado = await verificarSesion(conBearer(await firmar()), llaves, EMISOR);
    expect(resultado).toEqual({ tipo: "valida", usuario: USUARIO, amr: [] });
  });

  it("devuelve amr con sus métodos y marcas de tiempo", async () => {
    const amr = [
      { method: "password", timestamp: 1_800_000_000 },
      { method: "totp", timestamp: 1_800_000_100 },
    ];
    const resultado = await verificarSesion(conBearer(await firmar({ amr })), llaves, EMISOR);
    expect(resultado).toEqual({ tipo: "valida", usuario: USUARIO, amr });
  });

  it.each([
    ["no es arreglo", "totp"],
    ["elementos mal formados", [{ method: "totp" }, "x", null, { method: 1, timestamp: 2 }]],
  ])("descarta un amr que %s", async (_n, amr) => {
    const resultado = await verificarSesion(conBearer(await firmar({ amr })), llaves, EMISOR);
    expect(resultado).toEqual({ tipo: "valida", usuario: USUARIO, amr: [] });
  });

  it("rechaza un token de usuario anónimo", async () => {
    const token = await firmar({ anonimo: true });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it.each([false, undefined])("acepta is_anonymous %j", async (anonimo) => {
    const token = await firmar({ anonimo });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({
      tipo: "valida",
      usuario: USUARIO,
      amr: [],
    });
  });

  it.each([
    ["aal1", "aal1"],
    ["aal3", "aal3"],
    ["sin aal", null],
    ["aal que no es texto", 2],
  ])("es sin_segundo_paso con %s", async (_caso, aal) => {
    const token = await firmar({ aal });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "sin_segundo_paso" });
  });

  it("acepta un token aal2", async () => {
    const token = await firmar({ aal: "aal2" });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({
      tipo: "valida",
      usuario: USUARIO,
      amr: [],
    });
  });

  it("sin encabezado es sin_token", async () => {
    expect(await verificarSesion(null, llaves, EMISOR)).toEqual({ tipo: "sin_token" });
  });

  it("un encabezado Bearer vacío es sin_token", async () => {
    expect(await verificarSesion("Bearer ", llaves, EMISOR)).toEqual({ tipo: "sin_token" });
  });

  it("rechaza un token vencido hace 10 minutos", async () => {
    const exp = Math.floor(Date.now() / 1000) - 600;
    const token = await firmar({ exp });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza otro emisor firmado con la misma llave", async () => {
    const token = await firmar({ emisor: "https://otro.supabase.co/auth/v1" });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza otra audiencia", async () => {
    const token = await firmar({ audiencia: "anon" });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un token sin sub", async () => {
    const token = await firmar({ sub: null });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it.each([
    ["no es UUID", "usuario-ejemplo"],
    ["tiene mayúsculas", USUARIO.toUpperCase()],
    ["no tiene guiones", USUARIO.replaceAll("-", "")],
    ["lleva llaves", `{${USUARIO}}`],
  ])("rechaza un sub que %s", async (_caso, sub) => {
    const token = await firmar({ sub });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un token firmado con otro par y el mismo kid", async () => {
    const token = await firmar({ par: await generateKeyPair("ES256") });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un kid que no está en el JWKS", async () => {
    const token = await firmar({ kid: "llave-desconocida" });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un token sin kid aunque el JWKS tenga una sola llave", async () => {
    const token = await firmar({ kid: null });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza un iat posterior al margen", async () => {
    const token = await firmar({ iat: Math.floor(Date.now() / 1000) + 60 });
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("es sin_llaves cuando el JWKS responde con un JOSEError genérico", async () => {
    const rota: JWTVerifyGetKey = async () => {
      throw new errors.JOSEError("Expected 200 OK from the JSON Web Key Set HTTP response");
    };
    const token = await firmar();
    expect(await verificarSesion(conBearer(token), rota, EMISOR)).toEqual({ tipo: "sin_llaves" });
  });

  it("rechaza HS256 con un secreto", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", kid: "llave-1" })
      .setIssuer(EMISOR)
      .setAudience("authenticated")
      .setSubject(USUARIO)
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("secreto-de-ejemplo-con-longitud-suficiente"));
    expect(await verificarSesion(conBearer(token), llaves, EMISOR)).toEqual({ tipo: "invalida" });
  });

  it("rechaza texto que no es un JWT", async () => {
    expect(await verificarSesion("Bearer esto-no-es-un-jwt", llaves, EMISOR)).toEqual({
      tipo: "invalida",
    });
  });

  it.each([
    ["un error de red", () => new TypeError("fetch failed")],
    ["JWKSTimeout", () => new errors.JWKSTimeout()],
    ["JWKSInvalid", () => new errors.JWKSInvalid()],
  ])("es sin_llaves cuando las llaves fallan por %s", async (_caso, crearError) => {
    const rota: JWTVerifyGetKey = async () => {
      throw crearError();
    };
    const token = await firmar();
    expect(await verificarSesion(conBearer(token), rota, EMISOR)).toEqual({ tipo: "sin_llaves" });
  });
});
