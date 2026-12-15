/**
 * Cifrado del archivo de respaldo, hecho por completo en el navegador.
 *
 * La contraseña nunca sale del equipo: el servidor entrega los datos en claro por
 * su canal TLS y recibe en claro lo que se restaura, pero el archivo que queda en
 * Descargas o en la nube va cifrado.
 *
 * Formato: una línea de encabezado en JSON, un salto de línea y el texto cifrado.
 * El encabezado viaja como datos asociados de AES-GCM, así que alterarlo (bajar las
 * iteraciones, cambiar la sal) hace fallar el descifrado. AES-256 conserva un margen
 * de 128 bits aun frente a una computadora cuántica.
 */

export const FORMATO_RESPALDO = "control-gastos-respaldo";
export const VERSION_RESPALDO = 1;
export const EXTENSION_RESPALDO = ".cgr";
export const LARGO_MINIMO_CONTRASENA_RESPALDO = 12;

/** Lo que recomienda OWASP para PBKDF2-SHA256. */
export const ITERACIONES_POR_OMISION = 600_000;
// Un archivo alterado no debe dejar el respaldo casi sin protección (pocas
// iteraciones) ni colgar el navegador (demasiadas).
const ITERACIONES_MINIMAS = 100_000;
// Si sube ITERACIONES_POR_OMISION, este tope sube con él.
const ITERACIONES_MAXIMAS = 2_000_000;
const BYTES_SAL = 16;
const BYTES_IV = 12;
const LARGO_MAXIMO_ENCABEZADO = 1024;

export const MENSAJE_NO_ES_RESPALDO = "El archivo no es un respaldo de Control de Gastos.";
export const MENSAJE_CONTRASENA_INCORRECTA =
  "La contraseña no es correcta o el archivo está dañado.";

export class ErrorRespaldo extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorRespaldo";
  }
}

interface Encabezado {
  formato: string;
  version: number;
  kdf: { algoritmo: "PBKDF2-SHA256"; iteraciones: number; sal: string };
  cifrado: { algoritmo: "AES-256-GCM"; iv: string };
}

const SALTO = 0x0a;

function aBase64(bytes: Uint8Array): string {
  let binario = "";
  for (const byte of bytes) binario += String.fromCharCode(byte);
  return btoa(binario);
}

function deBase64(texto: string): Uint8Array {
  const binario = atob(texto);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

async function derivarLlave(
  contrasena: string,
  sal: Uint8Array,
  iteraciones: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    // La misma «é» puede llegar compuesta o descompuesta según el teclado o el sistema.
    new TextEncoder().encode(contrasena.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: sal as BufferSource, iterations: iteraciones },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Cifra el texto del respaldo con la contraseña. */
export async function cifrarRespaldo(
  contenido: string,
  contrasena: string,
  iteraciones: number = ITERACIONES_POR_OMISION,
): Promise<Uint8Array> {
  const sal = crypto.getRandomValues(new Uint8Array(BYTES_SAL));
  const iv = crypto.getRandomValues(new Uint8Array(BYTES_IV));
  const encabezado: Encabezado = {
    formato: FORMATO_RESPALDO,
    version: VERSION_RESPALDO,
    kdf: { algoritmo: "PBKDF2-SHA256", iteraciones, sal: aBase64(sal) },
    cifrado: { algoritmo: "AES-256-GCM", iv: aBase64(iv) },
  };
  const bytesEncabezado = new TextEncoder().encode(JSON.stringify(encabezado));
  const llave = await derivarLlave(contrasena, sal, iteraciones);
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: bytesEncabezado },
      llave,
      new TextEncoder().encode(contenido),
    ),
  );

  const archivo = new Uint8Array(bytesEncabezado.length + 1 + cifrado.length);
  archivo.set(bytesEncabezado, 0);
  archivo[bytesEncabezado.length] = SALTO;
  archivo.set(cifrado, bytesEncabezado.length + 1);
  return archivo;
}

function leerEncabezado(archivo: Uint8Array): { encabezado: Encabezado; bytes: Uint8Array } {
  const fin = archivo.subarray(0, LARGO_MAXIMO_ENCABEZADO + 1).indexOf(SALTO);
  if (fin <= 0) throw new ErrorRespaldo(MENSAJE_NO_ES_RESPALDO);
  const bytes = archivo.subarray(0, fin);
  let encabezado: Encabezado;
  try {
    encabezado = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ErrorRespaldo(MENSAJE_NO_ES_RESPALDO);
  }
  const iteraciones = encabezado?.kdf?.iteraciones;
  if (
    encabezado?.formato !== FORMATO_RESPALDO ||
    encabezado.version !== VERSION_RESPALDO ||
    encabezado.kdf?.algoritmo !== "PBKDF2-SHA256" ||
    encabezado.cifrado?.algoritmo !== "AES-256-GCM" ||
    !Number.isInteger(iteraciones) ||
    iteraciones < ITERACIONES_MINIMAS ||
    iteraciones > ITERACIONES_MAXIMAS ||
    typeof encabezado.kdf.sal !== "string" ||
    typeof encabezado.cifrado.iv !== "string"
  ) {
    throw new ErrorRespaldo(MENSAJE_NO_ES_RESPALDO);
  }
  return { encabezado, bytes };
}

/** Descifra un archivo de respaldo; falla con un mensaje en español. */
export async function descifrarRespaldo(
  archivo: Uint8Array,
  contrasena: string,
): Promise<string> {
  const { encabezado, bytes } = leerEncabezado(archivo);
  let sal: Uint8Array;
  let iv: Uint8Array;
  try {
    sal = deBase64(encabezado.kdf.sal);
    iv = deBase64(encabezado.cifrado.iv);
  } catch {
    throw new ErrorRespaldo(MENSAJE_NO_ES_RESPALDO);
  }
  if (sal.length !== BYTES_SAL || iv.length !== BYTES_IV) {
    throw new ErrorRespaldo(MENSAJE_NO_ES_RESPALDO);
  }

  const llave = await derivarLlave(contrasena, sal, encabezado.kdf.iteraciones);
  let claro: ArrayBuffer;
  try {
    claro = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: bytes as BufferSource },
      llave,
      archivo.subarray(bytes.length + 1) as BufferSource,
    );
  } catch {
    throw new ErrorRespaldo(MENSAJE_CONTRASENA_INCORRECTA);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(claro);
  } catch {
    throw new ErrorRespaldo(MENSAJE_CONTRASENA_INCORRECTA);
  }
}

/** Nombre sugerido para el archivo, con la fecha de hoy en ISO. */
export function nombreDelRespaldo(hoy: string): string {
  return `respaldo-control-gastos-${hoy}${EXTENSION_RESPALDO}`;
}
