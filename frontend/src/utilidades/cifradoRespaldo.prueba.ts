import { describe, expect, it } from "vitest";

import {
  cifrarRespaldo,
  descifrarRespaldo,
  FORMATO_RESPALDO,
  ITERACIONES_POR_OMISION,
  MENSAJE_CONTRASENA_INCORRECTA,
  MENSAJE_NO_ES_RESPALDO,
  nombreDelRespaldo,
} from "./cifradoRespaldo";

// El mínimo aceptado: la prueba no necesita el costo de producción.
const ITERACIONES = 100_000;
const CONTRASENA = "contraseña de ejemplo larga";
const CONTENIDO = JSON.stringify({
  version: 1,
  generado_el: "2026-12-14",
  tablas: { gastos: [{ id: 1, descripcion: "Supermercado Ejemplo", monto_centavos: 12345 }] },
});

function separar(archivo: Uint8Array): { encabezado: Record<string, any>; resto: Uint8Array } {
  const fin = archivo.indexOf(0x0a);
  return {
    encabezado: JSON.parse(new TextDecoder().decode(archivo.subarray(0, fin))),
    resto: archivo.subarray(fin + 1),
  };
}

function unir(encabezado: object, resto: Uint8Array): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(encabezado));
  const archivo = new Uint8Array(bytes.length + 1 + resto.length);
  archivo.set(bytes);
  archivo[bytes.length] = 0x0a;
  archivo.set(resto, bytes.length + 1);
  return archivo;
}

describe("cifrado del respaldo", () => {
  it("por omisión usa las iteraciones que recomienda OWASP", () => {
    expect(ITERACIONES_POR_OMISION).toBe(600_000);
  });

  it("descifra lo que cifró con la misma contraseña", async () => {
    const archivo = await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES);
    expect(await descifrarRespaldo(archivo, CONTRASENA)).toBe(CONTENIDO);
  });

  it("no deja los datos en claro en el archivo", async () => {
    const archivo = await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES);
    const texto = new TextDecoder("latin1").decode(archivo);
    expect(texto).not.toContain("Supermercado");
    expect(texto).not.toContain(CONTRASENA);
    expect(separar(archivo).encabezado).toMatchObject({
      formato: FORMATO_RESPALDO,
      version: 1,
      kdf: { algoritmo: "PBKDF2-SHA256", iteraciones: ITERACIONES },
      cifrado: { algoritmo: "AES-256-GCM" },
    });
  });

  it("usa sal e iv nuevos cada vez", async () => {
    const a = separar(await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES)).encabezado;
    const b = separar(await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES)).encabezado;
    expect(a.kdf.sal).not.toBe(b.kdf.sal);
    expect(a.cifrado.iv).not.toBe(b.cifrado.iv);
  });

  it("abre con la misma contraseña escrita con acentos compuestos o descompuestos", async () => {
    const compuesta = "contraseña española".normalize("NFC");
    const descompuesta = compuesta.normalize("NFD");
    expect(descompuesta).not.toBe(compuesta);
    const archivo = await cifrarRespaldo(CONTENIDO, compuesta, ITERACIONES);
    expect(await descifrarRespaldo(archivo, descompuesta)).toBe(CONTENIDO);
  });

  it("con otra contraseña falla con un mensaje claro", async () => {
    const archivo = await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES);
    await expect(descifrarRespaldo(archivo, "otra contraseña larga")).rejects.toThrow(
      MENSAJE_CONTRASENA_INCORRECTA,
    );
  });

  it("detecta un cambio en el texto cifrado", async () => {
    const archivo = await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES);
    archivo[archivo.length - 1] ^= 1;
    await expect(descifrarRespaldo(archivo, CONTRASENA)).rejects.toThrow(
      MENSAJE_CONTRASENA_INCORRECTA,
    );
  });

  it("detecta un encabezado alterado aunque siga siendo válido", async () => {
    // El encabezado es dato asociado: cambiar la sal (o cualquier otro campo) rompe la etiqueta.
    const { encabezado, resto } = separar(await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES));
    const otra = separar(await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES)).encabezado;
    const alterado = unir({ ...encabezado, kdf: { ...encabezado.kdf, sal: otra.kdf.sal } }, resto);
    await expect(descifrarRespaldo(alterado, CONTRASENA)).rejects.toThrow(
      MENSAJE_CONTRASENA_INCORRECTA,
    );
  });

  it.each([
    ["pocas iteraciones", (e: any) => ({ ...e, kdf: { ...e.kdf, iteraciones: 1000 } })],
    ["iteraciones excesivas", (e: any) => ({ ...e, kdf: { ...e.kdf, iteraciones: 1e9 } })],
    ["otro formato", (e: any) => ({ ...e, formato: "otro" })],
    ["otra versión", (e: any) => ({ ...e, version: 2 })],
    ["sal corta", (e: any) => ({ ...e, kdf: { ...e.kdf, sal: "AAAA" } })],
    ["iv que no es base64", (e: any) => ({ ...e, cifrado: { ...e.cifrado, iv: "%%%" } })],
  ])("rechaza un encabezado con %s antes de derivar la llave", async (_nombre, cambiar) => {
    const { encabezado, resto } = separar(await cifrarRespaldo(CONTENIDO, CONTRASENA, ITERACIONES));
    await expect(descifrarRespaldo(unir(cambiar(encabezado), resto), CONTRASENA)).rejects.toThrow(
      MENSAJE_NO_ES_RESPALDO,
    );
  });

  it.each([
    ["un archivo vacío", new Uint8Array()],
    ["un JSON suelto", new TextEncoder().encode(CONTENIDO)],
    ["texto cualquiera", new TextEncoder().encode("hola\nmundo")],
    ["bytes al azar", crypto.getRandomValues(new Uint8Array(64))],
  ])("rechaza %s", async (_nombre, archivo) => {
    await expect(descifrarRespaldo(archivo, CONTRASENA)).rejects.toThrow(MENSAJE_NO_ES_RESPALDO);
  });

  it("nombra el archivo con la fecha", () => {
    expect(nombreDelRespaldo("2026-12-14")).toBe("respaldo-control-gastos-2026-12-14.cgr");
  });
});
