import { afterEach, describe, expect, it, vi } from "vitest";
import { codigoTotp, iniciarSesion, leerEntornoDeEnsayo } from "../scripts/sesionDePrueba.ts";

const URL_SUPABASE = "http://127.0.0.1:55321";
const ENTORNO = {
  FINANZAS_URL_APP: "http://127.0.0.1:8787/",
  VITE_SUPABASE_URL: URL_SUPABASE,
  VITE_SUPABASE_PUBLISHABLE_KEY: "llave-publica",
  FINANZAS_CORREO_PRUEBA: "ensayo@pruebas.invalid",
  FINANZAS_CONTRASENA_PRUEBA: "contrasena-ficticia",
};

function respuesta(cuerpo: unknown, estado = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("codigoTotp", () => {
  // Vector de RFC 6238 (SHA-1): la clave ASCII "12345678901234567890" en base32.
  const CLAVE = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it("coincide con los vectores de la RFC 6238 en sus 6 últimos dígitos", () => {
    expect(codigoTotp(CLAVE, 59_000)).toBe("287082");
    expect(codigoTotp(CLAVE, 1_111_111_109_000)).toBe("081804");
    expect(codigoTotp(CLAVE, 1_234_567_890_000)).toBe("005924");
  });

  it("acepta minúsculas, espacios y relleno", () => {
    expect(codigoTotp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq==", 59_000)).toBe("287082");
  });

  it("rechaza una clave que no es base32", () => {
    expect(() => codigoTotp("NO-ES-BASE32", 0)).toThrow("La clave TOTP no es base32.");
  });
});

describe("leerEntornoDeEnsayo", () => {
  it("la clave TOTP es opcional", () => {
    expect(leerEntornoDeEnsayo(ENTORNO).claveTotp).toBeUndefined();
    expect(leerEntornoDeEnsayo({ ...ENTORNO, FINANZAS_TOTP_PRUEBA: "ABC" }).claveTotp).toBe("ABC");
  });
});

describe("iniciarSesion", () => {
  it("sin verificación en dos pasos devuelve el token de la contraseña sin pedir código", async () => {
    const llamadas: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      llamadas.push(url.replace(URL_SUPABASE, ""));
      if (url.includes("/token")) return respuesta({ access_token: "token-1" });
      return respuesta({ factors: [] });
    });
    const pedirCodigo = vi.fn();

    await expect(iniciarSesion(URL_SUPABASE, "llave", "a@pruebas.invalid", "x", pedirCodigo)).resolves.toBe("token-1");
    expect(pedirCodigo).not.toHaveBeenCalled();
    expect(llamadas).toEqual(["/auth/v1/token?grant_type=password", "/auth/v1/user"]);
  });

  it("con un factor TOTP verificado pide el código y devuelve el token del segundo paso", async () => {
    const cuerpos: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const ruta = url.replace(URL_SUPABASE, "");
      cuerpos[ruta] = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (ruta.startsWith("/auth/v1/token")) return respuesta({ access_token: "token-1" });
      if (ruta === "/auth/v1/user") {
        return respuesta({
          factors: [
            { id: "f-pendiente", factor_type: "totp", status: "unverified" },
            { id: "f1", factor_type: "totp", status: "verified" },
          ],
        });
      }
      if (ruta === "/auth/v1/factors/f1/challenge") return respuesta({ id: "reto-1" });
      if (ruta === "/auth/v1/factors/f1/verify") return respuesta({ access_token: "token-2" });
      return respuesta({}, 404);
    });

    const token = await iniciarSesion(URL_SUPABASE, "llave", "a@pruebas.invalid", "x", async () => " 123456 ");

    expect(token).toBe("token-2");
    expect(cuerpos["/auth/v1/factors/f1/verify"]).toEqual({ challenge_id: "reto-1", code: "123456" });
  });

  it("un código rechazado da un error en español sin el código ni la contraseña", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/token")) return respuesta({ access_token: "token-1" });
      if (url.endsWith("/user")) return respuesta({ factors: [{ id: "f1", factor_type: "totp", status: "verified" }] });
      if (url.endsWith("/challenge")) return respuesta({ id: "reto-1" });
      return respuesta({ msg: "Invalid TOTP code entered" }, 422);
    });

    const error = await iniciarSesion(URL_SUPABASE, "llave", "a@pruebas.invalid", "secreta-1", async () => "654321").catch(
      (e: Error) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Supabase rechazó el código de verificación (HTTP 422).");
    expect((error as Error).message).not.toMatch(/654321|secreta-1/);
  });

  it("un código que no son 6 dígitos no se envía", async () => {
    const llamadas: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      llamadas.push(url);
      if (url.includes("/token")) return respuesta({ access_token: "token-1" });
      return respuesta({ factors: [{ id: "f1", factor_type: "totp", status: "verified" }] });
    });

    await expect(iniciarSesion(URL_SUPABASE, "llave", "a@pruebas.invalid", "x", async () => "12a")).rejects.toThrow(
      "El código de verificación son 6 dígitos.",
    );
    expect(llamadas.some((url) => url.includes("/factors/"))).toBe(false);
  });
});
