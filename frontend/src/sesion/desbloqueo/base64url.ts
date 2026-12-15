const ALFABETO = /^[A-Za-z0-9_-]*$/;

export function aBase64url(bytes: Uint8Array): string {
  let binario = "";
  for (const byte of bytes) binario += String.fromCharCode(byte);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function deBase64url(texto: string): Uint8Array<ArrayBuffer> {
  if (!ALFABETO.test(texto) || texto.length % 4 === 1) {
    throw new Error("Texto base64url inválido");
  }
  const estandar = texto.replace(/-/g, "+").replace(/_/g, "/");
  const binario = atob(estandar.padEnd(Math.ceil(estandar.length / 4) * 4, "="));
  return Uint8Array.from(binario, (caracter) => caracter.charCodeAt(0));
}
