import { aBase64url, deBase64url } from "./base64url";

const INFO_HKDF = "control-gastos/desbloqueo/v1";
const VERSION_REGISTRO = 1;
const BYTES_SECRETO = 32;
const BYTES_VECTOR = 12;

export type ContextoCifrado = { usuarioId: string; credencialId: string };

export type RegistroCifrado = {
  version: 1;
  usuarioId: string;
  credencialId: string;
  iv: string;
  cifrado: string;
};

export class ErrorDeDescifrado extends Error {
  constructor() {
    super("No se pudo abrir la sesión guardada");
    this.name = "ErrorDeDescifrado";
  }
}

export function esRegistroCifrado(valor: unknown): valor is RegistroCifrado {
  if (typeof valor !== "object" || valor === null) return false;
  const r = valor as Record<string, unknown>;
  return (
    r.version === VERSION_REGISTRO &&
    typeof r.usuarioId === "string" &&
    typeof r.credencialId === "string" &&
    typeof r.iv === "string" &&
    typeof r.cifrado === "string"
  );
}

export async function derivarLlave(prf: Uint8Array): Promise<CryptoKey> {
  if (prf.length !== BYTES_SECRETO) {
    throw new Error("El secreto del desbloqueo debe tener 32 bytes");
  }
  const material = await crypto.subtle.importKey("raw", new Uint8Array(prf), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(INFO_HKDF) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function datoAutenticado(version: number, contexto: ContextoCifrado): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${version}|${contexto.usuarioId}|${contexto.credencialId}`);
}

export async function cifrar(
  llave: CryptoKey,
  texto: string,
  contexto: ContextoCifrado,
): Promise<RegistroCifrado> {
  const iv = crypto.getRandomValues(new Uint8Array(BYTES_VECTOR));
  const cifrado = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: datoAutenticado(VERSION_REGISTRO, contexto) },
    llave,
    new TextEncoder().encode(texto),
  );
  return {
    version: VERSION_REGISTRO,
    usuarioId: contexto.usuarioId,
    credencialId: contexto.credencialId,
    iv: aBase64url(iv),
    cifrado: aBase64url(new Uint8Array(cifrado)),
  };
}

export async function descifrar(
  llave: CryptoKey,
  registro: RegistroCifrado,
  contexto: ContextoCifrado,
): Promise<string> {
  if (
    registro.usuarioId !== contexto.usuarioId ||
    registro.credencialId !== contexto.credencialId
  ) {
    throw new ErrorDeDescifrado();
  }
  try {
    const claro = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: deBase64url(registro.iv),
        additionalData: datoAutenticado(registro.version, contexto),
      },
      llave,
      deBase64url(registro.cifrado),
    );
    return new TextDecoder().decode(claro);
  } catch {
    throw new ErrorDeDescifrado();
  }
}
