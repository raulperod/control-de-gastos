import { describe, expect, it } from "vitest";
import { aBase64url, deBase64url } from "./base64url";
import {
  ErrorDeDescifrado,
  cifrar,
  derivarLlave,
  descifrar,
  esRegistroCifrado,
  type ContextoCifrado,
} from "./cifrado";

const contexto: ContextoCifrado = { usuarioId: "usuario-ejemplo-1", credencialId: "credencial-ejemplo-1" };
const texto = '{"sesion":"ficticia","token":"abc"}';

function secreto(byte: number): Uint8Array {
  return new Uint8Array(32).fill(byte);
}

describe("cifrado de la sesión", () => {
  it("ida y vuelta devuelve el mismo texto", async () => {
    const llave = await derivarLlave(secreto(1));
    const registro = await cifrar(llave, texto, contexto);
    expect(await descifrar(llave, registro, contexto)).toBe(texto);
    expect(registro.version).toBe(1);
    expect(registro.usuarioId).toBe(contexto.usuarioId);
    expect(registro.credencialId).toBe(contexto.credencialId);
  });

  it("cada escritura usa un vector distinto", async () => {
    const llave = await derivarLlave(secreto(1));
    const a = await cifrar(llave, texto, contexto);
    const b = await cifrar(llave, texto, contexto);
    expect(a.iv).not.toBe(b.iv);
    expect(a.cifrado).not.toBe(b.cifrado);
    expect(deBase64url(a.iv).length).toBe(12);
  });

  it("la llave no es extraíble", async () => {
    expect((await derivarLlave(secreto(1))).extractable).toBe(false);
  });

  it("el mismo secreto da la misma llave", async () => {
    const registro = await cifrar(await derivarLlave(secreto(7)), texto, contexto);
    expect(await descifrar(await derivarLlave(secreto(7)), registro, contexto)).toBe(texto);
  });

  it("rechaza un secreto de longitud distinta a 32", async () => {
    await expect(derivarLlave(new Uint8Array(31))).rejects.toThrow();
    await expect(derivarLlave(new Uint8Array(33))).rejects.toThrow();
  });

  it.each(["usuarioId", "credencialId"] as const)("no abre con otro %s", async (campo) => {
    const llave = await derivarLlave(secreto(1));
    const registro = await cifrar(llave, texto, contexto);
    await expect(
      descifrar(llave, registro, { ...contexto, [campo]: "otro" }),
    ).rejects.toBeInstanceOf(ErrorDeDescifrado);
  });

  it("no abre si el registro declara otro contexto aunque el dado coincida con el cifrado", async () => {
    const llave = await derivarLlave(secreto(1));
    const registro = await cifrar(llave, texto, contexto);
    await expect(
      descifrar(llave, { ...registro, usuarioId: "otro" }, contexto),
    ).rejects.toBeInstanceOf(ErrorDeDescifrado);
  });

  it.each(["usuarioId", "credencialId"] as const)(
    "la etiqueta GCM enlaza %s: reescribir el registro y el contexto no lo abre",
    async (campo) => {
      const llave = await derivarLlave(secreto(1));
      const registro = await cifrar(llave, texto, contexto);
      const otroContexto = { ...contexto, [campo]: "otro" };
      await expect(
        descifrar(llave, { ...registro, ...otroContexto }, otroContexto),
      ).rejects.toBeInstanceOf(ErrorDeDescifrado);
    },
  );

  it("no abre si se altera la versión, el vector o el cifrado", async () => {
    const llave = await derivarLlave(secreto(1));
    const registro = await cifrar(llave, texto, contexto);
    const otro = await cifrar(llave, texto, contexto);
    const alterados = [
      { ...registro, version: 2 } as unknown as typeof registro,
      { ...registro, iv: otro.iv },
      { ...registro, cifrado: otro.cifrado },
      { ...registro, iv: "!!!" },
    ];
    for (const alterado of alterados) {
      await expect(descifrar(llave, alterado, contexto)).rejects.toBeInstanceOf(ErrorDeDescifrado);
    }
  });

  it("no abre con la llave de otro secreto", async () => {
    const registro = await cifrar(await derivarLlave(secreto(1)), texto, contexto);
    await expect(descifrar(await derivarLlave(secreto(2)), registro, contexto)).rejects.toBeInstanceOf(
      ErrorDeDescifrado,
    );
  });

  it("esRegistroCifrado rechaza formas incompletas", () => {
    const valido = { version: 1, usuarioId: "u", credencialId: "c", iv: "aa", cifrado: "bb" };
    expect(esRegistroCifrado(valido)).toBe(true);
    expect(esRegistroCifrado(null)).toBe(false);
    expect(esRegistroCifrado({})).toBe(false);
    expect(esRegistroCifrado({ ...valido, version: 2 })).toBe(false);
    expect(esRegistroCifrado({ ...valido, iv: 5 })).toBe(false);
    expect(esRegistroCifrado({ ...valido, cifrado: undefined })).toBe(false);
  });
});

describe("base64url", () => {
  it("ida y vuelta sin relleno ni + /", () => {
    const bytes = new Uint8Array([251, 255, 254, 0, 1, 62, 63]);
    const texto64 = aBase64url(bytes);
    expect(texto64).not.toMatch(/[+/=]/);
    expect(Array.from(deBase64url(texto64))).toEqual(Array.from(bytes));
  });

  it("lanza con texto inválido", () => {
    expect(() => deBase64url("a$b")).toThrow();
    expect(() => deBase64url("a")).toThrow();
  });
});
