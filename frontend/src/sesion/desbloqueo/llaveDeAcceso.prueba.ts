import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aBase64url } from "./base64url";
import { ErrorDesbloqueo, crearLlave, obtenerSecreto, soportaDesbloqueo } from "./llaveDeAcceso";

const usuario = { id: "usuario-ejemplo-1", correo: "persona@ejemplo.test" };
const idBytes = Uint8Array.from([1, 2, 3, 4, 5]);
const idTexto = aBase64url(idBytes);
const sal = new Uint8Array(32).fill(7);

function datosAutenticador(banderas: number): ArrayBuffer {
  const datos = new Uint8Array(37);
  datos[32] = banderas;
  return datos.buffer;
}

function credencialDeObtencion(opciones: {
  rawId?: Uint8Array;
  banderas?: number;
  primero?: ArrayBuffer | undefined;
}) {
  const { rawId = idBytes, banderas = 0x05 } = opciones;
  const primero = "primero" in opciones ? opciones.primero : new Uint8Array(32).fill(9).buffer;
  return {
    rawId: rawId.buffer.slice(rawId.byteOffset, rawId.byteOffset + rawId.byteLength),
    response: { authenticatorData: datosAutenticador(banderas) },
    getClientExtensionResults: () => ({ prf: primero ? { results: { first: primero } } : {} }),
  };
}

let crear: ReturnType<typeof vi.fn>;
let obtener: ReturnType<typeof vi.fn>;

beforeEach(() => {
  crear = vi.fn();
  obtener = vi.fn();
  vi.stubGlobal("navigator", { credentials: { create: crear, get: obtener } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("crearLlave", () => {
  it("crearLlave pide verificación del usuario y la extensión prf", async () => {
    crear.mockResolvedValue({
      rawId: idBytes.buffer,
      getClientExtensionResults: () => ({ prf: { enabled: true } }),
    });
    const resultado = await crearLlave(usuario);
    expect(resultado).toEqual({ credencialId: idTexto });
    const { publicKey } = crear.mock.calls[0][0];
    expect(publicKey.rp).toEqual({ name: "Control de Gastos" });
    expect(publicKey.user.id.byteLength).toBe(16);
    expect(Array.from(new Uint8Array(publicKey.user.id))).not.toEqual(
      Array.from(new TextEncoder().encode(usuario.id)).slice(0, 16),
    );
    expect(publicKey.user.name).toBe(usuario.correo);
    expect(publicKey.user.displayName).toBe(usuario.correo);
    expect(publicKey.pubKeyCredParams).toEqual([
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 },
    ]);
    expect(publicKey.authenticatorSelection).toEqual({
      residentKey: "preferred",
      userVerification: "required",
    });
    expect(publicKey.extensions).toEqual({ prf: {} });
    expect(publicKey.challenge.byteLength).toBeGreaterThanOrEqual(32);
  });

  it("cada llave lleva su propio user.id para no reemplazar la de otro equipo", async () => {
    crear.mockResolvedValue({
      rawId: idBytes.buffer,
      getClientExtensionResults: () => ({ prf: { enabled: true } }),
    });
    await crearLlave(usuario);
    await crearLlave(usuario);
    const [primero, segundo] = crear.mock.calls.map(([opciones]) =>
      Array.from(new Uint8Array(opciones.publicKey.user.id)),
    );
    expect(primero).not.toEqual(segundo);
  });

  it("crearLlave falla con sin_prf si el autenticador no la habilita", async () => {
    crear.mockResolvedValue({
      rawId: idBytes.buffer,
      getClientExtensionResults: () => ({ prf: { enabled: false } }),
    });
    await expect(crearLlave(usuario)).rejects.toMatchObject({ motivo: "sin_prf" });
  });

  it("cancelar en el navegador se reporta como cancelado", async () => {
    crear.mockRejectedValue(new DOMException("cancelado", "NotAllowedError"));
    await expect(crearLlave(usuario)).rejects.toBeInstanceOf(ErrorDesbloqueo);
    await expect(crearLlave(usuario)).rejects.toMatchObject({ motivo: "cancelado" });
    obtener.mockRejectedValue(new DOMException("cancelado", "AbortError"));
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "cancelado" });
  });

  it("sin navigator.credentials reporta no_disponible", async () => {
    vi.stubGlobal("navigator", {});
    await expect(crearLlave(usuario)).rejects.toMatchObject({ motivo: "no_disponible" });
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "no_disponible" });
  });
});

describe("obtenerSecreto", () => {
  it("obtenerSecreto pide solo la credencial registrada con la sal", async () => {
    obtener.mockResolvedValue(credencialDeObtencion({}));
    const secreto = await obtenerSecreto(idTexto, sal);
    expect(secreto).toHaveLength(32);
    expect(Array.from(secreto)).toEqual(Array.from(new Uint8Array(32).fill(9)));
    const { publicKey } = obtener.mock.calls[0][0];
    expect(publicKey.allowCredentials).toHaveLength(1);
    expect(publicKey.allowCredentials[0].type).toBe("public-key");
    expect(Array.from(new Uint8Array(publicKey.allowCredentials[0].id))).toEqual(Array.from(idBytes));
    expect(publicKey.userVerification).toBe("required");
    expect(Array.from(new Uint8Array(publicKey.extensions.prf.eval.first))).toEqual(Array.from(sal));
  });

  it("obtenerSecreto rechaza una credencial distinta", async () => {
    obtener.mockResolvedValue(credencialDeObtencion({ rawId: Uint8Array.from([9, 9, 9]) }));
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "credencial_ajena" });
  });

  it("obtenerSecreto rechaza si el bit de verificación está apagado", async () => {
    obtener.mockResolvedValue(credencialDeObtencion({ banderas: 0x01 }));
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "sin_verificacion" });
  });

  it("obtenerSecreto rechaza un resultado PRF ausente o de otra longitud", async () => {
    obtener.mockResolvedValue(credencialDeObtencion({ primero: undefined }));
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "sin_prf" });
    obtener.mockResolvedValue(credencialDeObtencion({ primero: new Uint8Array(16).buffer }));
    await expect(obtenerSecreto(idTexto, sal)).rejects.toMatchObject({ motivo: "sin_prf" });
  });

  it("obtenerSecreto deja en ceros el buffer original", async () => {
    const original = new Uint8Array(32).fill(9).buffer;
    obtener.mockResolvedValue(credencialDeObtencion({ primero: original }));
    const secreto = await obtenerSecreto(idTexto, sal);
    expect(Array.from(new Uint8Array(original))).toEqual(new Array(32).fill(0));
    expect(Array.from(secreto)).toEqual(new Array(32).fill(9));
  });
});

describe("soportaDesbloqueo", () => {
  function falsoPublicKey(disponible: boolean, capacidades?: Record<string, boolean>) {
    const clase: Record<string, unknown> = {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => disponible,
    };
    if (capacidades) clase.getClientCapabilities = async () => capacidades;
    vi.stubGlobal("PublicKeyCredential", clase);
  }

  it("soportaDesbloqueo es verdadero con autenticador de plataforma y sin getClientCapabilities", async () => {
    falsoPublicKey(true);
    expect(await soportaDesbloqueo()).toBe(true);
  });

  it("soportaDesbloqueo es falso sin PublicKeyCredential", async () => {
    expect(await soportaDesbloqueo()).toBe(false);
  });

  it("soportaDesbloqueo es falso sin autenticador de plataforma o con prf:false", async () => {
    falsoPublicKey(false);
    expect(await soportaDesbloqueo()).toBe(false);
    falsoPublicKey(true, { "extension:prf": false });
    expect(await soportaDesbloqueo()).toBe(false);
    falsoPublicKey(true, { "extension:prf": true });
    expect(await soportaDesbloqueo()).toBe(true);
  });
});
