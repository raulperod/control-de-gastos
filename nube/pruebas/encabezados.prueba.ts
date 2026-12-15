import { describe, expect, it } from "vitest";
import {
  archivoDeEncabezados,
  conEncabezadosDeSeguridad,
  encabezadosDeSeguridad,
  politicaDeContenido,
} from "../src/encabezados";

const SUPABASE = "https://abc.supabase.co";

describe("politicaDeContenido", () => {
  it("es exactamente la política del spec, con el origen de Supabase", () => {
    expect(politicaDeContenido(SUPABASE)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
        "font-src 'self'; connect-src 'self' https://abc.supabase.co; frame-ancestors 'none'; " +
        "base-uri 'self'; form-action 'self'; object-src 'none'",
    );
  });

  it("ignora la barra final y no abre la política", () => {
    const politica = politicaDeContenido("https://abc.supabase.co/");
    expect(politica).toContain("connect-src 'self' https://abc.supabase.co;");
    expect(politica).not.toContain("'unsafe-inline'");
    expect(politica).not.toContain("*");
  });

  it("conserva el puerto de un Supabase local", () => {
    expect(politicaDeContenido("http://127.0.0.1:55321")).toContain(
      "connect-src 'self' http://127.0.0.1:55321;",
    );
  });

  it("una URL inválida lanza un error en vez de producir una política abierta", () => {
    expect(() => politicaDeContenido("no es una url")).toThrow();
    expect(() => politicaDeContenido("")).toThrow();
  });
});

describe("encabezadosDeSeguridad", () => {
  it("trae exactamente las cuatro llaves", () => {
    expect(encabezadosDeSeguridad(SUPABASE)).toEqual({
      "Content-Security-Policy": politicaDeContenido(SUPABASE),
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": "max-age=31536000",
    });
  });

  it("HSTS dura un año, sin subdominios ni lista de precarga", () => {
    // `includeSubDomains` y `preload` alcanzarían otros sitios del dominio y la
    // precarga no se deshace pronto: se piden aparte, si algún día se quieren.
    const hsts = encabezadosDeSeguridad(SUPABASE)["Strict-Transport-Security"];
    expect(hsts).toBe("max-age=31536000");
  });
});

describe("conEncabezadosDeSeguridad", () => {
  const cuerpo = Uint8Array.from({ length: 256 }, (_, i) => i);

  it("conserva estado, cuerpo binario y Content-Disposition", async () => {
    const original = new Response(cuerpo, {
      status: 201,
      headers: { "Content-Disposition": 'attachment; filename="respaldo.zip"' },
    });
    const respuesta = conEncabezadosDeSeguridad(original, SUPABASE);
    expect(respuesta.status).toBe(201);
    expect(respuesta.headers.get("Content-Disposition")).toBe('attachment; filename="respaldo.zip"');
    expect(new Uint8Array(await respuesta.arrayBuffer())).toEqual(cuerpo);
  });

  it("agrega los tres encabezados", () => {
    const respuesta = conEncabezadosDeSeguridad(new Response("ok"), SUPABASE);
    for (const [nombre, valor] of Object.entries(encabezadosDeSeguridad(SUPABASE))) {
      expect(respuesta.headers.get(nombre)).toBe(valor);
    }
  });

  it("reemplaza un X-Frame-Options que viniera distinto", () => {
    const original = new Response("ok", { headers: { "X-Frame-Options": "SAMEORIGIN" } });
    const respuesta = conEncabezadosDeSeguridad(original, SUPABASE);
    expect(respuesta.headers.get("X-Frame-Options")).toBe("DENY");
  });
});

describe("archivoDeEncabezados", () => {
  const lineas = archivoDeEncabezados(SUPABASE).split("\n");

  it("empieza con la regla /*", () => {
    expect(lineas[0]).toBe("/*");
  });

  it("tiene las tres cabeceras sangradas con dos espacios", () => {
    for (const [nombre, valor] of Object.entries(encabezadosDeSeguridad(SUPABASE))) {
      expect(lineas).toContain(`  ${nombre}: ${valor}`);
    }
  });

  it("ninguna línea pasa de 2,000 caracteres", () => {
    for (const linea of lineas) expect(linea.length).toBeLessThanOrEqual(2000);
  });
});
