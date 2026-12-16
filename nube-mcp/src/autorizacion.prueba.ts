// Funciones puras de la autorización de `gastos-mcp`.
import { describe, expect, it } from "vitest";
import {
  PERMISOS,
  grantDelToken,
  idAleatorio,
  permisosConcedidos,
  permisosPedidos,
  paginaDeError,
  redireccionDeRechazo,
  redireccionRegistrada,
  urlDeConsentimiento,
} from "./autorizacion";

describe("PERMISOS", () => {
  it("son leer, escribir y borrar, en ese orden", () => {
    expect(PERMISOS).toEqual(["gastos:leer", "gastos:escribir", "gastos:borrar"]);
  });
});

describe("urlDeConsentimiento", () => {
  it("lleva a /conectar de la app con el id de la solicitud", () => {
    expect(urlDeConsentimiento("https://gastos.example.com", "abc_-9")).toBe(
      "https://gastos.example.com/conectar?solicitud=abc_-9",
    );
  });

  it("no duplica la barra final y codifica lo raro del id", () => {
    expect(urlDeConsentimiento("http://127.0.0.1:5173/", "a&b=c d")).toBe(
      "http://127.0.0.1:5173/conectar?solicitud=a%26b%3Dc%20d",
    );
  });
});

describe("redireccionDeRechazo", () => {
  it("agrega error=access_denied, conserva el state y la consulta, y agrega el emisor", () => {
    const url = new URL(redireccionDeRechazo("https://ia.example/cb?app=1", "s 1", "https://mcp.example.com"));
    expect(url.searchParams.get("app")).toBe("1");
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("s 1");
    expect(url.searchParams.get("iss")).toBe("https://mcp.example.com");
  });

  it("sin state no inventa uno", () => {
    const url = new URL(redireccionDeRechazo("https://ia.example/cb", ""));
    expect(url.searchParams.has("state")).toBe(false);
    expect(url.searchParams.has("iss")).toBe(false);
  });
});

describe("grantDelToken", () => {
  it("toma el grant del token Bearer (`usuario:grant:secreto`)", () => {
    expect(grantDelToken("Bearer 11111111-2222-4333-8444-555555555555:AbCd_-12:secreto")).toBe("AbCd_-12");
    expect(grantDelToken("bearer u:g1:s")).toBe("g1");
  });

  it.each([null, "", "Bearer", "Basic u:g:s", "Bearer solo-una-parte", "Bearer u:g", "Bearer u:g/1:s", "Bearer a:b:c:d"])(
    "%s → null",
    (valor) => {
      expect(grantDelToken(valor)).toBeNull();
    },
  );
});

describe("permisosPedidos", () => {
  it("se queda con los conocidos, sin repetir y en orden fijo", () => {
    expect(permisosPedidos(["gastos:borrar", "otro", "gastos:leer", "gastos:leer"])).toEqual([
      "gastos:leer",
      "gastos:borrar",
    ]);
  });

  it("sin ninguno conocido pide los tres: la pantalla de consentimiento decide", () => {
    expect(permisosPedidos([])).toEqual(PERMISOS);
    expect(permisosPedidos(["offline_access"])).toEqual(PERMISOS);
  });

  it("siempre incluye leer", () => {
    expect(permisosPedidos(["gastos:escribir"])).toEqual(["gastos:leer", "gastos:escribir"]);
  });
});

describe("permisosConcedidos", () => {
  it("es la intersección de lo pedido y lo aceptado, en orden fijo", () => {
    expect(permisosConcedidos(PERMISOS, ["gastos:borrar", "gastos:leer"])).toEqual(["gastos:leer", "gastos:borrar"]);
    expect(permisosConcedidos(["gastos:leer", "gastos:escribir"], ["gastos:borrar", "gastos:escribir"])).toEqual([
      "gastos:leer",
      "gastos:escribir",
    ]);
  });

  it("siempre incluye leer, aunque no se haya aceptado", () => {
    expect(permisosConcedidos(PERMISOS, [])).toEqual(["gastos:leer"]);
    expect(permisosConcedidos(PERMISOS, ["inventado"])).toEqual(["gastos:leer"]);
  });
});

describe("idAleatorio", () => {
  it("son 43 caracteres base64url y no se repiten", () => {
    const a = idAleatorio();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(idAleatorio()).not.toBe(a);
  });
});

describe("redireccionRegistrada", () => {
  it("fuera de loopback exige la dirección exacta", () => {
    expect(redireccionRegistrada("https://ia.example/cb", ["https://ia.example/cb"])).toBe(true);
    expect(redireccionRegistrada("https://ia.example:8443/cb", ["https://ia.example/cb"])).toBe(false);
    expect(redireccionRegistrada("https://ia.example/cb?x=1", ["https://ia.example/cb"])).toBe(false);
  });

  it.each(["http://127.0.0.1:5678/cb", "http://localhost:1/cb", "http://[::1]:9/cb"])(
    "en loopback (RFC 8252) el puerto es libre: %s",
    (pedida) => {
      const registrada = pedida.replace(/:\d+\/cb$/, "/cb");
      expect(redireccionRegistrada(pedida, [registrada.replace("/cb", ":1234/cb")])).toBe(true);
    },
  );

  it("en loopback siguen contando protocolo, host, ruta y consulta", () => {
    const registradas = ["http://127.0.0.1:1234/cb?a=1"];
    expect(redireccionRegistrada("http://127.0.0.1:9/cb?a=1", registradas)).toBe(true);
    expect(redireccionRegistrada("https://127.0.0.1:9/cb?a=1", registradas)).toBe(false);
    expect(redireccionRegistrada("http://localhost:9/cb?a=1", registradas)).toBe(false);
    expect(redireccionRegistrada("http://127.0.0.1:9/otra?a=1", registradas)).toBe(false);
    expect(redireccionRegistrada("http://127.0.0.1:9/cb?a=2", registradas)).toBe(false);
  });

  it("una dirección ilegible no coincide", () => {
    expect(redireccionRegistrada("no es url", ["http://127.0.0.1/cb"])).toBe(false);
  });
});

describe("paginaDeError", () => {
  it("dice en el título que es un error, con borde completo y sin barra lateral", async () => {
    const html = await paginaDeError("Algo falló").text();
    expect(html).toContain("<h1>Error: no se pudo conectar la app</h1>");
    expect(html).toContain("color-scheme: light dark");
    expect(html).not.toMatch(/border-left/);
    expect(html).toMatch(/border: 1px solid/);
  });
});
