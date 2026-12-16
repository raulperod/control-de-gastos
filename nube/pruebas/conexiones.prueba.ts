import { beforeEach, describe, expect, it } from "vitest";
import { atenderConexiones, TOTP_RECIENTE_S } from "../src/conexiones";
import type { SesionVerificada } from "../src/conexiones";
import type { Entorno } from "../src/worker";

const USUARIO = "3f2b8c1e-7a4d-4e9b-9c55-0d1a2b3c4d5e";
const OTRO_USUARIO = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SECRETO = "secreto-interno-ficticio";
const AHORA_MS = 1_800_000_000_000;
const AHORA_S = AHORA_MS / 1000;
const SIN_SERVICIO = "No se pudo completar; intenta de nuevo en un momento.";

let llamadas: Request[];
let cuerpos: unknown[];
let responder: (peticion: Request) => Response | Promise<Response>;

function entornoCon(opciones: { interno?: string | undefined; sinMcp?: boolean } = {}): Entorno {
  const entorno = { FINANZAS_SUPABASE_URL: "https://abc.supabase.co", FINANZAS_URL_BASE_DATOS: "x" } as Entorno;
  if (!opciones.sinMcp) {
    entorno.MCP = {
      fetch: async (entrada: Request) => {
        llamadas.push(entrada);
        cuerpos.push(entrada.method === "POST" ? await entrada.clone().json() : null);
        return responder(entrada);
      },
    } as unknown as Fetcher;
  }
  if (!("interno" in opciones) || opciones.interno !== undefined) entorno.MCP_INTERNO = opciones.interno ?? SECRETO;
  return entorno;
}

const sesionCon = (amr: SesionVerificada["amr"]): SesionVerificada => ({ usuario: USUARIO, amr });
const conTotp = (haceSegundos: number) => sesionCon([{ method: "totp", timestamp: AHORA_S - haceSegundos }]);
const sinTotp = sesionCon([{ method: "password", timestamp: AHORA_S - 5 }]);

const get = (ruta: string) => new Request(`https://app.test${ruta}`);
const enviar = (metodo: string, ruta: string, cuerpo?: unknown) =>
  new Request(`https://app.test${ruta}`, {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  llamadas = [];
  cuerpos = [];
  responder = () => json({ ok: true });
});

describe("rutas que no son de este módulo", () => {
  it.each([
    ["GET", "/api/gastos"],
    ["GET", "/api/conexionesx"],
  ])("devuelve null para %s %s", async (metodo, ruta) => {
    const r = await atenderConexiones(enviar(metodo, ruta), entornoCon(), conTotp(10), AHORA_MS);
    expect(r).toBeNull();
    expect(llamadas).toHaveLength(0);
  });
});

describe("actividad y subrutas desconocidas", () => {
  it("GET actividad devuelve null para seguir al contenedor", async () => {
    expect(await atenderConexiones(get("/api/conexiones/actividad"), entornoCon(), conTotp(10), AHORA_MS)).toBeNull();
    expect(llamadas).toHaveLength(0);
  });

  it.each([
    ["POST", "/api/conexiones/actividad"],
    ["GET", "/api/conexiones/a/b"],
    ["GET", "/api/conexiones/solicitudes/x/otra"],
    ["POST", "/api/conexiones/solicitudes/x/aceptar/mas"],
    ["GET", "/api/conexiones//x"],
    ["GET", "/api/conexiones/solicitudes"],
  ])("%s %s: 404 sin llamar al MCP", async (metodo, ruta) => {
    const r = await atenderConexiones(enviar(metodo, ruta), entornoCon(), conTotp(10), AHORA_MS);
    expect(r?.status).toBe(404);
    expect(await r?.json()).toEqual({ detail: "No encontrado." });
    expect(llamadas).toHaveLength(0);
  });
});

describe("solicitud pendiente", () => {
  const solicitud = {
    id: "abc_DEF-123",
    // Contrato con /interno/solicitud de gastos-mcp: la pantalla muestra el client_id como dato secundario.
    client_id: "cliente-registrado-ficticio",
    cliente: { nombre: "Cliente Ejemplo", redirect_uri: "https://cliente.ejemplo/retorno" },
    permisos: ["gastos:leer", "gastos:escribir"],
    vence_en: "2026-12-15T21:00:00.000Z",
  };

  it("la pide a /interno/solicitud con el secreto y la devuelve tal cual", async () => {
    responder = () => json(solicitud);
    const r = await atenderConexiones(get("/api/conexiones/solicitudes/abc_DEF-123"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(200);
    expect(await r?.json()).toEqual(solicitud);
    expect(llamadas).toHaveLength(1);
    const url = new URL(llamadas[0].url);
    expect(url.pathname).toBe("/interno/solicitud");
    expect(url.searchParams.get("id")).toBe("abc_DEF-123");
    expect(llamadas[0].headers.get("X-Gastos-Interno")).toBe(SECRETO);
  });

  it("responde 404 en español si el MCP no la encuentra", async () => {
    responder = () => json({ detail: "no" }, 404);
    const r = await atenderConexiones(get("/api/conexiones/solicitudes/abc"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(404);
    expect(await r?.json()).toEqual({ detail: "La solicitud venció o no existe." });
  });

  it.each(["a.b", "a%20b", "a$b", "a".repeat(129)])("rechaza el id %j con 400 sin llamar al MCP", async (id) => {
    const r = await atenderConexiones(get(`/api/conexiones/solicitudes/${id}`), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it("acepta un id de 128 caracteres", async () => {
    responder = () => json(solicitud);
    const r = await atenderConexiones(
      get(`/api/conexiones/solicitudes/${"a".repeat(128)}`),
      entornoCon(),
      sinTotp,
      AHORA_MS,
    );
    expect(r?.status).toBe(200);
  });

  it("responde 503 si el MCP falla o lanza", async () => {
    responder = () => new Response("boom", { status: 500 });
    const r1 = await atenderConexiones(get("/api/conexiones/solicitudes/abc"), entornoCon(), sinTotp, AHORA_MS);
    expect(r1?.status).toBe(503);
    responder = () => {
      throw new Error("sin red");
    };
    const r2 = await atenderConexiones(get("/api/conexiones/solicitudes/abc"), entornoCon(), sinTotp, AHORA_MS);
    expect(r2?.status).toBe(503);
    expect(await r2?.json()).toEqual({ detail: SIN_SERVICIO });
  });
});

describe("petición al binding", () => {
  it("lleva encabezados nuevos: nada de la petición entrante (IP, sesión, cookies)", async () => {
    const entrante = new Request("https://app.test/api/conexiones/solicitudes/abc/aceptar", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.7",
        "X-Forwarded-For": "203.0.113.7",
        Authorization: "Bearer token-de-sesion",
        Cookie: "a=b",
        "X-Gastos-Interno": "inyectado",
      },
      body: JSON.stringify({ permisos: ["gastos:leer"] }),
    });
    await atenderConexiones(entrante, entornoCon(), conTotp(1), AHORA_MS);
    expect(llamadas).toHaveLength(1);
    const nombres = [...llamadas[0].headers.keys()].sort();
    expect(nombres).toEqual(["content-type", "x-gastos-interno"]);
    // gastos-mcp solo atiende /interno/* por este host (HOST_INTERNO en nube-mcp/src/interno.ts).
    expect(new URL(llamadas[0].url).hostname).toBe("gastos-mcp.interno");
    expect(llamadas[0].headers.get("X-Gastos-Interno")).toBe(SECRETO);
  });

  it("un GET tampoco copia la IP ni la sesión", async () => {
    const entrante = new Request("https://app.test/api/conexiones", {
      headers: { "CF-Connecting-IP": "203.0.113.7", Authorization: "Bearer t" },
    });
    await atenderConexiones(entrante, entornoCon(), conTotp(1), AHORA_MS);
    expect([...llamadas[0].headers.keys()]).toEqual(["x-gastos-interno"]);
  });
});

describe("sin secreto interno o sin binding", () => {
  it.each([
    ["sin secreto", entornoCon({ interno: undefined })],
    ["secreto vacío", entornoCon({ interno: "  " })],
  ])("%s: 503 sin llamar al MCP", async (_n, entorno) => {
    const r = await atenderConexiones(get("/api/conexiones"), entorno, conTotp(1), AHORA_MS);
    expect(r?.status).toBe(503);
    expect(await r?.json()).toEqual({ detail: SIN_SERVICIO });
    expect(llamadas).toHaveLength(0);
  });

  it("sin binding MCP: 503", async () => {
    const r = await atenderConexiones(get("/api/conexiones"), entornoCon({ sinMcp: true }), conTotp(1), AHORA_MS);
    expect(r?.status).toBe(503);
  });
});

describe("aceptar", () => {
  const ruta = "/api/conexiones/solicitudes/abc/aceptar";
  const cuerpo = { permisos: ["gastos:leer", "gastos:escribir"] };

  it("sin totp en amr: 403 «Vuelve a escribir tu código»", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(403);
    expect(await r?.json()).toEqual({ detail: "Vuelve a escribir tu código." });
    expect(llamadas).toHaveLength(0);
  });

  it("amr vacío: 403", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), sesionCon([]), AHORA_MS);
    expect(r?.status).toBe(403);
  });

  it("totp de hace 301 s: 403", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(301), AHORA_MS);
    expect(r?.status).toBe(403);
    expect(llamadas).toHaveLength(0);
  });

  it("totp de hace 300 s exactos: se acepta", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(300), AHORA_MS);
    expect(r?.status).toBe(200);
    expect(llamadas).toHaveLength(1);
  });

  it("totp 10 s en el futuro (reloj adelantado): se acepta; 11 s: 403", async () => {
    const adelantado = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(-10), AHORA_MS);
    expect(adelantado?.status).toBe(200);
    const demasiado = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(-11), AHORA_MS);
    expect(demasiado?.status).toBe(403);
    expect(llamadas).toHaveLength(1);
  });

  it("aceptar con permisos vacíos manda solo gastos:leer", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, { permisos: [] }), entornoCon(), conTotp(1), AHORA_MS);
    expect(r?.status).toBe(200);
    expect((cuerpos[0] as { permisos: string[] }).permisos).toEqual(["gastos:leer"]);
  });

  it("el límite es TOTP_RECIENTE_S", () => {
    expect(TOTP_RECIENTE_S).toBe(300);
  });

  it("totp con marca de tiempo en el futuro lejano: 403", async () => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(-3600), AHORA_MS);
    expect(r?.status).toBe(403);
  });

  it("usa el totp reciente aunque haya otro método más nuevo", async () => {
    const sesion = sesionCon([
      { method: "totp", timestamp: AHORA_S - 100 },
      { method: "password", timestamp: AHORA_S - 1 },
    ]);
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), sesion, AHORA_MS);
    expect(r?.status).toBe(200);
  });

  it("totp de hace 299 s: llama a decidir con el usuario de la sesión y el secreto", async () => {
    responder = () => json({ redireccion: "https://cliente.ejemplo/retorno?code=x" });
    const r = await atenderConexiones(
      enviar("POST", ruta, { ...cuerpo, usuario_id: OTRO_USUARIO }),
      entornoCon(),
      conTotp(299),
      AHORA_MS,
    );
    expect(r?.status).toBe(200);
    expect(await r?.json()).toEqual({ redireccion: "https://cliente.ejemplo/retorno?code=x" });
    expect(llamadas).toHaveLength(1);
    expect(new URL(llamadas[0].url).pathname).toBe("/interno/decidir");
    expect(llamadas[0].method).toBe("POST");
    expect(llamadas[0].headers.get("X-Gastos-Interno")).toBe(SECRETO);
    expect(cuerpos[0]).toEqual({
      solicitud: "abc",
      usuario_id: USUARIO,
      permisos: ["gastos:leer", "gastos:escribir"],
      aceptar: true,
    });
  });

  it("agrega gastos:leer si falta y quita duplicados", async () => {
    await atenderConexiones(
      enviar("POST", ruta, { permisos: ["gastos:borrar", "gastos:borrar"] }),
      entornoCon(),
      conTotp(1),
      AHORA_MS,
    );
    expect(cuerpos[0]).toMatchObject({ permisos: ["gastos:leer", "gastos:borrar"] });
  });

  it.each([
    ["desconocido", { permisos: ["gastos:leer", "gastos:todo"] }],
    ["no es arreglo", { permisos: "gastos:leer" }],
    ["elemento no texto", { permisos: [1] }],
    ["sin permisos", {}],
  ])("permisos inválidos (%s): 400 sin llamar al MCP", async (_n, cuerpoMalo) => {
    const r = await atenderConexiones(enviar("POST", ruta, cuerpoMalo), entornoCon(), conTotp(1), AHORA_MS);
    expect(r?.status).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it("cuerpo que no es JSON: 400", async () => {
    const peticion = new Request(`https://app.test${ruta}`, { method: "POST", body: "no json" });
    const r = await atenderConexiones(peticion, entornoCon(), conTotp(1), AHORA_MS);
    expect(r?.status).toBe(400);
  });

  it("id inválido: 400 sin llamar al MCP", async () => {
    const r = await atenderConexiones(
      enviar("POST", "/api/conexiones/solicitudes/a.b/aceptar", cuerpo),
      entornoCon(),
      conTotp(1),
      AHORA_MS,
    );
    expect(r?.status).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it("404 del MCP: «La solicitud venció o no existe.»", async () => {
    responder = () => json({}, 404);
    const r = await atenderConexiones(enviar("POST", ruta, cuerpo), entornoCon(), conTotp(1), AHORA_MS);
    expect(r?.status).toBe(404);
    expect(await r?.json()).toEqual({ detail: "La solicitud venció o no existe." });
  });
});

describe("rechazar", () => {
  it("no pide totp y manda aceptar: false con el usuario de la sesión", async () => {
    responder = () => json({ redireccion: "https://cliente.ejemplo/retorno?error=access_denied" });
    const r = await atenderConexiones(
      enviar("POST", "/api/conexiones/solicitudes/abc/rechazar", { usuario_id: OTRO_USUARIO }),
      entornoCon(),
      sinTotp,
      AHORA_MS,
    );
    expect(r?.status).toBe(200);
    expect(await r?.json()).toEqual({ redireccion: "https://cliente.ejemplo/retorno?error=access_denied" });
    expect(cuerpos[0]).toEqual({ solicitud: "abc", usuario_id: USUARIO, permisos: [], aceptar: false });
  });
});

describe("conexiones del usuario", () => {
  it("lista con el usuario de la sesión y devuelve lo del MCP", async () => {
    const lista = { conexiones: [{ id: "g1", cliente: "Cliente Ejemplo", permisos: ["gastos:leer"] }] };
    responder = () => json(lista);
    const r = await atenderConexiones(get(`/api/conexiones?usuario_id=${OTRO_USUARIO}`), entornoCon(), sinTotp, AHORA_MS);
    expect(await r?.json()).toEqual(lista);
    const url = new URL(llamadas[0].url);
    expect(url.pathname).toBe("/interno/conexiones");
    expect(url.searchParams.getAll("usuario_id")).toEqual([USUARIO]);
  });

  it("un 404 del MCP al listar es una lista vacía", async () => {
    responder = () => json({}, 404);
    const r = await atenderConexiones(get("/api/conexiones"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(200);
    expect(await r?.json()).toEqual([]);
  });

  it("revoca con el usuario de la sesión", async () => {
    responder = () => new Response(null, { status: 204 });
    const r = await atenderConexiones(
      enviar("DELETE", "/api/conexiones/grant-1_A", { usuario_id: OTRO_USUARIO }),
      entornoCon(),
      sinTotp,
      AHORA_MS,
    );
    expect(r?.status).toBe(204);
    expect(await r?.text()).toBe("");
    expect(new URL(llamadas[0].url).pathname).toBe("/interno/revocar");
    expect(llamadas[0].method).toBe("POST");
    expect(cuerpos[0]).toEqual({ grant_id: "grant-1_A", usuario_id: USUARIO });
  });

  it("revocar un grant inexistente: 404", async () => {
    responder = () => json({}, 404);
    const r = await atenderConexiones(enviar("DELETE", "/api/conexiones/g1"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(404);
    expect(await r?.json()).toEqual({ detail: "La conexión no existe." });
  });

  it.each([
    ["el MCP lanza", () => {
      throw new Error("sin red");
    }],
    ["el MCP responde 500", () => new Response("boom", { status: 500 })],
    ["el MCP responde 502", () => json({ detail: "x" }, 502)],
    ["el MCP responde una redirección", () => new Response("algo", { status: 302 })],
  ])("revocar cuando %s: 503, nunca 204", async (_caso, falla) => {
    responder = falla as () => Response;
    const r = await atenderConexiones(enviar("DELETE", "/api/conexiones/g1"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(503);
    expect(await r?.json()).toEqual({ detail: SIN_SERVICIO });
  });

  it("revocar sin binding: 503", async () => {
    const r = await atenderConexiones(
      enviar("DELETE", "/api/conexiones/g1"),
      entornoCon({ sinMcp: true }),
      sinTotp,
      AHORA_MS,
    );
    expect(r?.status).toBe(503);
  });

  it("grant con caracteres inválidos: 400 sin llamar al MCP", async () => {
    const r = await atenderConexiones(enviar("DELETE", "/api/conexiones/a.b"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it("método no permitido: 405", async () => {
    const r = await atenderConexiones(enviar("PUT", "/api/conexiones/g1"), entornoCon(), sinTotp, AHORA_MS);
    expect(r?.status).toBe(405);
    expect(llamadas).toHaveLength(0);
  });
});
