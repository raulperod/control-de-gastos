import { exportJWK, generateKeyPair, jwtVerify, decodeProtectedHeader } from "jose";
import { describe, expect, it } from "vitest";
import { firmarTokenInterno } from "./tokenInterno";
import type { PropsMcp } from "./tipos";

const props: PropsMcp = {
  usuario_id: "11111111-2222-4333-8444-555555555555",
  permisos: ["gastos:leer", "gastos:escribir"],
  cliente: "Claude",
};

async function llaves() {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  return { publica: publicKey, privada: JSON.stringify(await exportJWK(privateKey)) };
}

describe("firmarTokenInterno", () => {
  it("firma un token que la llave pública verifica, con vigencia de 60 s", async () => {
    const { publica, privada } = await llaves();
    const token = await firmarTokenInterno(props, "grant-1", "crear_gasto", privada, 1_800_000_000);
    const { payload, protectedHeader } = await jwtVerify(token, publica, {
      issuer: "gastos-mcp",
      audience: "gastos-api",
      typ: "gastos-mcp+jwt",
      algorithms: ["EdDSA"],
      currentDate: new Date(1_800_000_010_000),
    });
    expect(protectedHeader).toEqual({ alg: "EdDSA", typ: "gastos-mcp+jwt" });
    expect(payload).toEqual({
      iss: "gastos-mcp",
      aud: "gastos-api",
      sub: props.usuario_id,
      permisos: props.permisos,
      grant: "grant-1",
      cliente: "Claude",
      herramienta: "crear_gasto",
      iat: 1_800_000_000,
      exp: 1_800_000_060,
    });
  });

  it("usa el reloj cuando no se da `ahora` y los tiempos son enteros", async () => {
    const { privada } = await llaves();
    const token = await firmarTokenInterno(props, "g", "h", privada);
    const cuerpo = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
    expect(Number.isInteger(cuerpo.iat)).toBe(true);
    expect(cuerpo.exp - cuerpo.iat).toBe(60);
    expect(decodeProtectedHeader(token).typ).toBe("gastos-mcp+jwt");
  });

  it("una llave inválida da un error genérico que no cita la entrada", async () => {
    const basura = "{secreto-que-no-debe-salir";
    const e = await firmarTokenInterno(props, "g", "h", basura).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("La llave interna no es válida.");
    expect(e.message).not.toContain("secreto");
    const e2 = await firmarTokenInterno(props, "g", "h", JSON.stringify({ kty: "OKP", d: "secreto-d" })).catch((x) => x);
    expect(e2.message).toBe("La llave interna no es válida.");
  });

  it("falla con claridad si falta la llave", async () => {
    await expect(firmarTokenInterno(props, "g", "h", "")).rejects.toThrow();
  });
});
