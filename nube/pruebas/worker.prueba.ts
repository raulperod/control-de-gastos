import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { atender } from "../src/worker";
import type { Dependencias, Entorno } from "../src/worker";

const URL_SUPABASE = "https://abc.supabase.co";
const USUARIO = "3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e";
const SIN_SERVIDOR = "El servidor no respondió. Intenta de nuevo en un momento.";
const SIN_LLAVES = "No se pudo verificar tu sesión. Intenta de nuevo en un momento.";

type Par = Awaited<ReturnType<typeof generateKeyPair>>;
let par: Par;
let llavesLocales: JWTVerifyGetKey;
let parMcp: Par;
let llaveMcpPublica: string;
const SIN_CONEXION = "La conexión ya no es válida.";

async function firmarMcp(emisor = "gastos-mcp"): Promise<string> {
  const ahora = Math.floor(Date.now() / 1000);
  return new SignJWT({ permisos: ["gastos:leer"] })
    .setProtectedHeader({ alg: "EdDSA", typ: "gastos-mcp+jwt" })
    .setIssuer(emisor)
    .setAudience("gastos-api")
    .setSubject(USUARIO)
    .setIssuedAt(ahora)
    .setExpirationTime(ahora + 60)
    .sign(parMcp.privateKey);
}

async function firmar(emisor = `${URL_SUPABASE}/auth/v1`, aal = "aal2"): Promise<string> {
  const ahora = Math.floor(Date.now() / 1000);
  return new SignJWT({ aal })
    .setProtectedHeader({ alg: "ES256", kid: "llave-1" })
    .setIssuer(emisor)
    .setAudience("authenticated")
    .setSubject(USUARIO)
    .setIssuedAt(ahora - 60)
    .setExpirationTime(ahora + 3600)
    .sign(par.privateKey);
}

beforeAll(async () => {
  parMcp = await generateKeyPair("EdDSA", { extractable: true });
  llaveMcpPublica = JSON.stringify(await exportJWK(parMcp.publicKey));
  par = await generateKeyPair("ES256");
  const jwk = await exportJWK(par.publicKey);
  llavesLocales = createLocalJWKSet({ keys: [{ ...jwk, kid: "llave-1", alg: "ES256", use: "sig" }] });
});

interface Montaje {
  entorno: Entorno;
  dependencias: Dependencias;
  llamadasAssets: Request[];
  llamadasContenedor: Request[];
  llamadasMcp: Request[];
  llamadasLlaves: number;
}

function montar(
  opciones: {
    urlSupabase?: string;
    urlBaseDatos?: string;
    respuestaContenedor?: () => Response | Promise<Response>;
    llaves?: JWTVerifyGetKey;
    llaveMcp?: string;
    interno?: string;
  } = {},
): Montaje {
  const montaje = { llamadasAssets: [], llamadasContenedor: [], llamadasMcp: [], llamadasLlaves: 0 } as unknown as Montaje;
  const llaves = opciones.llaves ?? llavesLocales;
  montaje.entorno = {
    ASSETS: {
      fetch: async (peticion: Request) => {
        montaje.llamadasAssets.push(peticion);
        return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
      },
    } as unknown as Fetcher,
    CONTENEDOR: {} as Entorno["CONTENEDOR"],
    FINANZAS_SUPABASE_URL: opciones.urlSupabase ?? URL_SUPABASE,
    FINANZAS_URL_BASE_DATOS: opciones.urlBaseDatos ?? "postgresql://ficticia",
    FINANZAS_LLAVE_PUBLICA_MCP: opciones.llaveMcp ?? llaveMcpPublica,
    MCP: {
      fetch: async (peticion: Request) => {
        montaje.llamadasMcp.push(peticion);
        return new Response(JSON.stringify({ conexiones: [] }), { headers: { "Content-Type": "application/json" } });
      },
    } as unknown as Fetcher,
    MCP_INTERNO: opciones.interno ?? "secreto-ficticio",
  };
  montaje.dependencias = {
    llaves: ((cabecera, token) => {
      montaje.llamadasLlaves += 1;
      return llaves(cabecera, token);
    }) as JWTVerifyGetKey,
    contenedor: {
      fetch: async (peticion: Request) => {
        montaje.llamadasContenedor.push(peticion);
        return opciones.respuestaContenedor?.() ?? new Response("{}", { status: 200 });
      },
    },
  };
  return montaje;
}

const atenderCon = (m: Montaje, peticion: Request) => atender(peticion, m.entorno, m.dependencias);

const conToken = (token: string, ruta = "/api/gastos") =>
  new Request(`https://app.test${ruta}`, { headers: { Authorization: `Bearer ${token}` } });

describe("atender", () => {
  it("responde /api/estado sin llamar al contenedor ni a las llaves", async () => {
    const m = montar();
    const respuesta = await atenderCon(m, new Request("https://app.test/api/estado"));
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ estado: "activo", aplicacion: "control-gastos" });
    expect(m.llamadasContenedor).toHaveLength(0);
    expect(m.llamadasLlaves).toBe(0);
    expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
  });

  it("responde 401 sin token y no despierta al contenedor", async () => {
    const m = montar();
    const respuesta = await atenderCon(m, new Request("https://app.test/api/gastos"));
    expect(respuesta.status).toBe(401);
    expect(await respuesta.json()).toEqual({ detail: "Inicia sesión para continuar." });
    expect(respuesta.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(respuesta.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("responde 401 de sesión vencida con un token de otro emisor", async () => {
    const m = montar();
    const token = await firmar("https://otro.supabase.co/auth/v1");
    const respuesta = await atenderCon(m, conToken(token));
    expect(respuesta.status).toBe(401);
    expect(await respuesta.json()).toEqual({ detail: "Tu sesión expiró. Inicia sesión de nuevo." });
    expect(respuesta.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("responde 401 con un token aal1 y no despierta al contenedor", async () => {
    const m = montar();
    const token = await firmar(`${URL_SUPABASE}/auth/v1`, "aal1");
    const respuesta = await atenderCon(m, conToken(token));
    expect(respuesta.status).toBe(401);
    expect(await respuesta.json()).toEqual({ detail: "Falta la verificación en dos pasos." });
    expect(respuesta.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("responde 503 cuando las llaves fallan por red", async () => {
    const m = montar({
      llaves: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as JWTVerifyGetKey,
    });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ detail: SIN_LLAVES });
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("acepta la URL de Supabase con diagonal final", async () => {
    const m = montar({ urlSupabase: `${URL_SUPABASE}/` });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(200);
    expect(m.llamadasContenedor).toHaveLength(1);
  });

  it("responde 503 sin despertar al contenedor si la URL de Supabase está vacía", async () => {
    const m = montar({ urlSupabase: "" });
    const respuesta = await atenderCon(m, conToken("x"));
    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ detail: SIN_LLAVES });
    expect(respuesta.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it.each(["", "   "])("responde 503 sin despertar al contenedor si el secreto de la base es %j", async (secreto) => {
    const m = montar({ urlBaseDatos: secreto });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ detail: SIN_SERVIDOR });
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("responde 503 sin despertar al contenedor si falta el secreto de la base", async () => {
    const m = montar();
    delete (m.entorno as Partial<Entorno>).FINANZAS_URL_BASE_DATOS;
    const registro = vi.spyOn(console, "error").mockImplementation(() => {});
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ detail: SIN_SERVIDOR });
    expect(registro).toHaveBeenCalledWith("Falta el secreto FINANZAS_URL_BASE_DATOS");
    registro.mockRestore();
    expect(m.llamadasContenedor).toHaveLength(0);
  });

  it("reenvía intacta una petición válida y protege la respuesta", async () => {
    const m = montar({ respuestaContenedor: () => Response.json({ id: 1 }, { status: 201 }) });
    const token = await firmar();
    const cuerpo = JSON.stringify({ descripcion: "Supermercado Ejemplo", monto_centavos: 12345 });
    const respuesta = await atenderCon(
      m,
      new Request("https://app.test/api/gastos?x=1", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: cuerpo,
      }),
    );
    expect(respuesta.status).toBe(201);
    expect(m.llamadasContenedor).toHaveLength(1);
    const recibida = m.llamadasContenedor[0]!;
    const direccion = new URL(recibida.url);
    expect(recibida.method).toBe("POST");
    expect(direccion.pathname + direccion.search).toBe("/api/gastos?x=1");
    expect(recibida.headers.get("Authorization")).toBe(`Bearer ${token}`);
    expect(await recibida.text()).toBe(cuerpo);
    expect(respuesta.headers.get("Content-Security-Policy")).toContain(URL_SUPABASE);
    expect(respuesta.headers.get("X-Frame-Options")).toBe("DENY");
    expect(respuesta.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
  });

  it("agrega al Server-Timing del contenedor lo que tardan la sesión y el contenedor", async () => {
    const m = montar({
      respuestaContenedor: () =>
        Response.json({}, { headers: { "Server-Timing": 'app;dur=12.0, bd;dur=8.0;desc="3 consultas"' } }),
    });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.headers.get("Server-Timing")).toMatch(
      /^app;dur=12\.0, bd;dur=8\.0;desc="3 consultas", sesion;dur=\d+(\.\d)?, contenedor;dur=\d+(\.\d)?$/,
    );
  });

  it("informa sus tiempos aunque el contenedor no mande Server-Timing", async () => {
    const m = montar();
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.headers.get("Server-Timing")).toMatch(/^sesion;dur=\d+(\.\d)?, contenedor;dur=\d+(\.\d)?$/);
  });

  it("entrega intacta una exportación binaria", async () => {
    const bytes = new Uint8Array([80, 75, 3, 4, 0, 255, 128, 7]);
    const tipo = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const m = montar({
      respuestaContenedor: () =>
        new Response(bytes, {
          headers: {
            "Content-Type": tipo,
            "Content-Disposition": 'attachment; filename="movimientos.xlsx"',
          },
        }),
    });
    const respuesta = await atenderCon(m, conToken(await firmar(), "/api/exportar"));
    expect(respuesta.headers.get("Content-Type")).toBe(tipo);
    expect(respuesta.headers.get("Content-Disposition")).toBe('attachment; filename="movimientos.xlsx"');
    expect(new Uint8Array(await respuesta.arrayBuffer())).toEqual(bytes);
  });

  it("responde 503 sin filtrar el error cuando el contenedor lanza", async () => {
    const m = montar({
      respuestaContenedor: () => {
        throw new Error("container is not running");
      },
    });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(503);
    const texto = await respuesta.text();
    expect(JSON.parse(texto)).toEqual({
      detail: "El servidor no respondió. Intenta de nuevo en un momento.",
    });
    expect(texto).not.toContain("container");
    expect(respuesta.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([
    ["There is no Container instance available at this time", 503],
    ["Failed to start container: x", 500],
    ["Container suddenly disconnected, try again", 500],
    ["Error proxying request to container: x", 500],
    ["Too many requests", 429],
  ])("traduce a 503 en español la respuesta de texto de la librería (%s)", async (texto, estado) => {
    const m = montar({ respuestaContenedor: () => new Response(texto, { status: estado }) });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(503);
    const cuerpo = await respuesta.text();
    expect(JSON.parse(cuerpo)).toEqual({
      detail: "El servidor no respondió. Intenta de nuevo en un momento.",
    });
    expect(cuerpo).not.toContain(texto);
    expect(respuesta.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
  });

  describe("marca de petición no entregada", () => {
    const MARCA = "X-Gastos-Sin-Entrega";

    it.each([
      ["There is no Container instance available at this time.\nThis is likely...", 503],
      ["Failed to start container: x", 500],
      ["Too many requests", 429],
    ])("marca el 503 cuando la librería no llegó al backend (%s)", async (texto, estado) => {
      const m = montar({ respuestaContenedor: () => new Response(texto, { status: estado }) });
      const respuesta = await atenderCon(m, conToken(await firmar()));
      expect(respuesta.status).toBe(503);
      expect(respuesta.headers.get(MARCA)).toBe("1");
    });

    it.each([
      ["Container suddenly disconnected, try again", 500],
      ["Error proxying request to container: x", 500],
      ["Internal Server Error", 500],
    ])("no marca un error que pudo llegar después de la entrega (%s)", async (texto, estado) => {
      const m = montar({ respuestaContenedor: () => new Response(texto, { status: estado }) });
      const respuesta = await atenderCon(m, conToken(await firmar()));
      expect(respuesta.status).toBe(503);
      expect(respuesta.headers.get(MARCA)).toBeNull();
    });

    it("no marca el 503 cuando el contenedor lanza: no se sabe si llegó", async () => {
      const m = montar({
        respuestaContenedor: () => {
          throw new Error("Network connection lost.");
        },
      });
      const respuesta = await atenderCon(m, conToken(await firmar()));
      expect(respuesta.status).toBe(503);
      expect(respuesta.headers.get(MARCA)).toBeNull();
    });

    it("marca los 503 que da el Worker antes de tocar el contenedor", async () => {
      const sinUrl = await atenderCon(montar({ urlSupabase: "" }), conToken("x"));
      expect(sinUrl.headers.get(MARCA)).toBe("1");
      const sinBase = await atenderCon(montar({ urlBaseDatos: "" }), conToken(await firmar()));
      expect(sinBase.headers.get(MARCA)).toBe("1");
      const sinLlaves = await atenderCon(
        montar({
          llaves: (async () => {
            throw new TypeError("fetch failed");
          }) as unknown as JWTVerifyGetKey,
        }),
        conToken(await firmar()),
      );
      expect(sinLlaves.status).toBe(503);
      expect(sinLlaves.headers.get(MARCA)).toBe("1");
    });

    it("quita la marca si la trae una respuesta del backend", async () => {
      const m = montar({
        respuestaContenedor: () =>
          new Response('{"detail":"x"}', {
            status: 503,
            headers: { "Content-Type": "application/json", [MARCA]: "1" },
          }),
      });
      const respuesta = await atenderCon(m, conToken(await firmar()));
      expect(respuesta.status).toBe(503);
      expect(respuesta.headers.get(MARCA)).toBeNull();
    });
  });

  it("no tapa un 5xx JSON legítimo del backend", async () => {
    const m = montar({
      respuestaContenedor: () =>
        new Response('{"detail":"algo"}', {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
    });
    const respuesta = await atenderCon(m, conToken(await firmar()));
    expect(respuesta.status).toBe(500);
    expect(await respuesta.json()).toEqual({ detail: "algo" });
  });

  it("quita cf-container-target-port y conserva el resto de la petición", async () => {
    const m = montar();
    const token = await firmar();
    await atenderCon(
      m,
      new Request("https://app.test/api/gastos?x=1", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "cf-container-target-port": "9999",
        },
        body: '{"a":1}',
      }),
    );
    const recibida = m.llamadasContenedor[0]!;
    expect(recibida.headers.get("cf-container-target-port")).toBeNull();
    expect(recibida.headers.get("Authorization")).toBe(`Bearer ${token}`);
    expect(recibida.method).toBe("POST");
    expect(new URL(recibida.url).search).toBe("?x=1");
    expect(await recibida.text()).toBe('{"a":1}');
  });

  it("manda lo que no es /api/ a ASSETS, con encabezados de seguridad", async () => {
    const m = montar();
    const respuesta = await atenderCon(m, new Request("https://app.test/gastos"));
    expect(m.llamadasAssets).toHaveLength(1);
    expect(m.llamadasContenedor).toHaveLength(0);
    expect(respuesta.headers.get("X-Frame-Options")).toBe("DENY");
    expect(respuesta.headers.get("Content-Security-Policy")).not.toBeNull();
    expect(respuesta.headers.get("Cache-Control")).toBeNull();
  });

  describe("token interno del MCP", () => {
    const conMcp = (token: string, extra: Record<string, string> = {}) =>
      new Request("https://app.test/api/gastos", { headers: { "X-Gastos-Mcp": token, ...extra } });

    it("deja pasar un token interno válido con el encabezado intacto", async () => {
      const m = montar();
      const token = await firmarMcp();
      const respuesta = await atenderCon(m, conMcp(token));
      expect(respuesta.status).toBe(200);
      expect(m.llamadasContenedor).toHaveLength(1);
      expect(m.llamadasContenedor[0].headers.get("X-Gastos-Mcp")).toBe(token);
      expect(m.llamadasLlaves).toBe(0);
    });

    it("responde 401 con un token interno inválido sin tocar el contenedor", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, conMcp(await firmarMcp("otro")));
      expect(respuesta.status).toBe(401);
      expect(await respuesta.json()).toEqual({ detail: SIN_CONEXION });
      expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
      expect(m.llamadasContenedor).toHaveLength(0);
    });

    it("responde 401 con cualquier token interno si la llave está vacía", async () => {
      for (const llaveMcp of ["", undefined]) {
        const m = montar({ llaveMcp });
        if (llaveMcp === undefined) delete m.entorno.FINANZAS_LLAVE_PUBLICA_MCP;
        const respuesta = await atenderCon(m, conMcp(await firmarMcp()));
        expect(respuesta.status).toBe(401);
        expect(await respuesta.json()).toEqual({ detail: SIN_CONEXION });
        expect(m.llamadasContenedor).toHaveLength(0);
      }
    });

    it("responde 401 con los dos encabezados a la vez sin elegir uno", async () => {
      const m = montar();
      const peticion = conMcp(await firmarMcp(), { Authorization: `Bearer ${await firmar()}` });
      const respuesta = await atenderCon(m, peticion);
      expect(respuesta.status).toBe(401);
      expect(await respuesta.json()).toEqual({ detail: SIN_CONEXION });
      expect(m.llamadasContenedor).toHaveLength(0);
    });

    it("el encabezado vacío cuenta como presente y responde 401", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, conMcp(""));
      expect(respuesta.status).toBe(401);
      expect(m.llamadasContenedor).toHaveLength(0);
    });

    it("sin el encabezado sigue el flujo de la sesión", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, conToken(await firmar()));
      expect(respuesta.status).toBe(200);
      expect(m.llamadasContenedor).toHaveLength(1);
    });
  });

  describe("rutas de conexiones", () => {
    it("sin sesión dan 401 y no llaman al MCP ni al contenedor", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, new Request("https://app.test/api/conexiones"));
      expect(respuesta.status).toBe(401);
      expect(m.llamadasMcp).toHaveLength(0);
      expect(m.llamadasContenedor).toHaveLength(0);
    });

    it("con sesión se resuelven por el binding sin tocar el contenedor", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, conToken(await firmar(), "/api/conexiones"));
      expect(respuesta.status).toBe(200);
      expect(await respuesta.json()).toEqual({ conexiones: [] });
      expect(respuesta.headers.get("Cache-Control")).toBe("no-store");
      expect(m.llamadasMcp).toHaveLength(1);
      expect(new URL(m.llamadasMcp[0].url).searchParams.get("usuario_id")).toBe(USUARIO);
      expect(m.llamadasContenedor).toHaveLength(0);
    });

    it("sin MCP_INTERNO dan 503 sin llamar al MCP", async () => {
      const m = montar();
      delete m.entorno.MCP_INTERNO;
      const respuesta = await atenderCon(m, conToken(await firmar(), "/api/conexiones"));
      expect(respuesta.status).toBe(503);
      expect(m.llamadasMcp).toHaveLength(0);
    });

    it("la actividad sigue al contenedor", async () => {
      const m = montar();
      const respuesta = await atenderCon(m, conToken(await firmar(), "/api/conexiones/actividad"));
      expect(respuesta.status).toBe(200);
      expect(m.llamadasMcp).toHaveLength(0);
      expect(m.llamadasContenedor).toHaveLength(1);
    });

    it.each([
      ["DELETE", "/api/conexiones/g1"],
      ["GET", "/api/conexiones"],
      ["GET", "/api/conexiones/actividad"],
    ])("un token del MCP no administra conexiones: %s %s", async (metodo, ruta) => {
      const m = montar();
      const peticion = new Request(`https://app.test${ruta}`, {
        method: metodo,
        headers: { "X-Gastos-Mcp": await firmarMcp() },
      });
      const respuesta = await atenderCon(m, peticion);
      expect(respuesta.status).toBe(403);
      expect(m.llamadasMcp).toHaveLength(0);
      expect(m.llamadasContenedor).toHaveLength(0);
    });
  });
});
