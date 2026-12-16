// El Worker completo, con el proveedor OAuth real sobre un KV en memoria: descubrimiento,
// registro, autorización, rutas internas, canje del código, `/mcp` y límites por IP.
import { getOAuthApi } from "@cloudflare/workers-oauth-provider";
import { exportJWK, generateKeyPair } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OTRO_USUARIO,
  SECRETO_PRUEBA,
  URL_APP_PRUEBA,
  URL_MCP_PRUEBA,
  USUARIO,
  contexto,
  entornoDePrueba,
} from "../pruebas/entorno";
import worker, { opcionesDelProveedor } from "./index";
import { HOST_INTERNO } from "./interno";
import type { Env, PropsMcp } from "./tipos";

// Avisos esperados del proveedor que se callan, antes de importar el Worker: al cargarse, que CIMD
// está desactivado (en Node no existe `global_fetch_strictly_public`), y el registro de los 401 que
// estas pruebas provocan a propósito.
vi.hoisted(() => {
  const avisar = console.warn.bind(console);
  const esperados = ["CIMD (Client ID Metadata Document) is disabled", "OAuth error response: 401 invalid_token"];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    const texto = args[0];
    if (typeof texto === "string" && esperados.some((e) => texto.startsWith(e))) return;
    avisar(...args);
  });
});

const REDIRECCION = "https://ia.example/cb";
const RECURSO = `${URL_MCP_PRUEBA}/mcp`;
const TODOS = "gastos:leer gastos:escribir gastos:borrar";

afterEach(() => {
  vi.useRealTimers();
});

async function pedir(env: Env, peticion: Request): Promise<Response> {
  const ctx = contexto();
  const respuesta = await worker.fetch(peticion as Parameters<typeof worker.fetch>[0], env, ctx);
  await Promise.all(ctx.pendientes);
  return respuesta;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function pkce(): Promise<{ verificador: string; reto: string }> {
  const verificador = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const reto = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))));
  return { verificador, reto };
}

async function registrar(env: Env, nombre = "App de prueba", redirecciones = [REDIRECCION]): Promise<string> {
  const r = await pedir(
    env,
    new Request(`${URL_MCP_PRUEBA}/registro`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: redirecciones,
        client_name: nombre,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    }),
  );
  expect(r.status).toBe(201);
  return ((await r.json()) as { client_id: string }).client_id;
}

interface Autorizacion {
  respuesta: Response;
  verificador: string;
  solicitud: string | null;
}

async function autorizar(
  env: Env,
  clientId: string,
  opciones: { pkce?: boolean; scope?: string; redireccion?: string } = {},
): Promise<Autorizacion> {
  const { verificador, reto } = await pkce();
  const url = new URL(`${URL_MCP_PRUEBA}/autorizar`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", opciones.redireccion ?? REDIRECCION);
  url.searchParams.set("state", "estado-1");
  url.searchParams.set("scope", opciones.scope ?? TODOS);
  url.searchParams.set("resource", RECURSO);
  if (opciones.pkce !== false) {
    url.searchParams.set("code_challenge", reto);
    url.searchParams.set("code_challenge_method", "S256");
  }
  const respuesta = await pedir(env, new Request(url));
  const destino = respuesta.headers.get("Location");
  const solicitud = destino?.startsWith(`${URL_APP_PRUEBA}/conectar?`)
    ? new URL(destino).searchParams.get("solicitud")
    : null;
  return { respuesta, verificador, solicitud };
}

/** Petición a una ruta interna; por omisión al host del Service Binding, como la arma `control-gastos`. */
function interno(
  ruta: string,
  opciones: { metodo?: string; cuerpo?: unknown; secreto?: string | null; origen?: string } = {},
): Request {
  const headers = new Headers();
  const secreto = opciones.secreto === undefined ? SECRETO_PRUEBA : opciones.secreto;
  if (secreto !== null) headers.set("X-Gastos-Interno", secreto);
  if (opciones.cuerpo !== undefined) headers.set("Content-Type", "application/json");
  return new Request(`${opciones.origen ?? `https://${HOST_INTERNO}`}${ruta}`, {
    method: opciones.metodo ?? (opciones.cuerpo === undefined ? "GET" : "POST"),
    headers,
    body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
  });
}

async function decidir(env: Env, solicitud: string, aceptar: boolean, permisos: string[] = TODOS.split(" "), usuario = USUARIO) {
  const r = await pedir(env, interno("/interno/decidir", { cuerpo: { solicitud, usuario_id: usuario, permisos, aceptar } }));
  return { estado: r.status, cuerpo: r.status === 200 ? ((await r.json()) as { redireccion: string }) : null };
}

async function canjear(env: Env, clientId: string, codigo: string, verificador: string) {
  const r = await pedir(
    env,
    new Request(`${URL_MCP_PRUEBA}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: REDIRECCION,
        client_id: clientId,
        code_verifier: verificador,
        resource: RECURSO,
      }),
    }),
  );
  expect(r.status).toBe(200);
  return (await r.json()) as { access_token: string; refresh_token: string; scope: string };
}

/** Registro, autorización, aceptación y canje: el token de acceso de una conexión nueva. */
async function conectar(env: Env, permisos: string[] = TODOS.split(" "), clientId?: string) {
  const cliente = clientId ?? (await registrar(env));
  const { solicitud, verificador } = await autorizar(env, cliente);
  const { cuerpo } = await decidir(env, solicitud!, true, permisos);
  const codigo = new URL(cuerpo!.redireccion).searchParams.get("code")!;
  const token = await canjear(env, cliente, codigo, verificador);
  return { cliente, token: token.access_token, redireccion: cuerpo!.redireccion };
}

/** El mismo `Env` con un método de los ayudantes del proveedor sustituido. */
function conFallo(env: Env, metodo: "lookupClient" | "completeAuthorization", sustituto: () => Promise<never>): Env {
  const ayudantes = Object.create(env.OAUTH_PROVIDER);
  ayudantes[metodo] = sustituto;
  return { ...env, OAUTH_PROVIDER: ayudantes };
}

function llamadaMcp(token: string): Request {
  return new Request(RECURSO, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/list",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

function llamarMcp(env: Env, token: string): Promise<Response> {
  return pedir(env, llamadaMcp(token));
}

describe("descubrimiento", () => {
  it("anuncia el recurso, el emisor y los tres permisos", async () => {
    const { env } = entornoDePrueba();
    const recurso = await pedir(env, new Request(`${URL_MCP_PRUEBA}/.well-known/oauth-protected-resource/mcp`));
    expect(recurso.status).toBe(200);
    const datosRecurso = (await recurso.json()) as { resource: string; authorization_servers: string[] };
    expect(datosRecurso.resource).toBe(RECURSO);
    expect(datosRecurso.authorization_servers).toEqual([URL_MCP_PRUEBA]);

    const servidor = await pedir(env, new Request(`${URL_MCP_PRUEBA}/.well-known/oauth-authorization-server`));
    const datos = (await servidor.json()) as Record<string, unknown>;
    expect(datos.issuer).toBe(URL_MCP_PRUEBA);
    expect(datos.authorization_endpoint).toBe(`${URL_MCP_PRUEBA}/autorizar`);
    expect(datos.token_endpoint).toBe(`${URL_MCP_PRUEBA}/token`);
    expect(datos.registration_endpoint).toBe(`${URL_MCP_PRUEBA}/registro`);
    expect(datos.scopes_supported).toEqual(["gastos:leer", "gastos:escribir", "gastos:borrar"]);
    expect(datos.code_challenge_methods_supported).toEqual(["S256"]);
  });

  it("/mcp sin token → 401 con el desafío que apunta a los metadatos del recurso", async () => {
    const { env } = entornoDePrueba();
    const r = await pedir(env, new Request(RECURSO, { method: "POST" }));
    expect(r.status).toBe(401);
    expect(r.headers.get("WWW-Authenticate")).toContain(`${URL_MCP_PRUEBA}/.well-known/oauth-protected-resource/mcp`);
  });
});

describe("GET /autorizar", () => {
  it("sin PKCE vuelve a la app de IA con invalid_request y no guarda solicitud", async () => {
    const { env, kv } = entornoDePrueba();
    const cliente = await registrar(env);
    const { respuesta, solicitud } = await autorizar(env, cliente, { pkce: false });
    expect(solicitud).toBeNull();
    expect(respuesta.status).toBe(302);
    const destino = new URL(respuesta.headers.get("Location")!);
    expect(destino.origin + destino.pathname).toBe(REDIRECCION);
    expect(destino.searchParams.get("error")).toBe("invalid_request");
    expect(destino.searchParams.get("state")).toBe("estado-1");
    expect([...kv.datos.keys()].some((l) => l.startsWith("solicitud:"))).toBe(false);
  });

  it("válida → 302 a /conectar?solicitud= y la solicitud vence a los 600 s", async () => {
    const { env, kv } = entornoDePrueba();
    const cliente = await registrar(env);
    const { respuesta, solicitud } = await autorizar(env, cliente);
    expect(respuesta.status).toBe(302);
    expect(solicitud).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(kv.opciones.get(`solicitud:${solicitud}`)).toEqual({ expirationTtl: 600 });
    const guardada = JSON.parse(kv.datos.get(`solicitud:${solicitud}`)!.valor);
    expect(guardada.cliente).toEqual({ nombre: "App de prueba", redirect_uri: REDIRECCION });
    expect(guardada.authRequest.clientId).toBe(cliente);
  });

  it("cliente desconocido → página de error, sin redirigir", async () => {
    const { env } = entornoDePrueba();
    const { respuesta, solicitud } = await autorizar(env, "no-existe");
    expect(solicitud).toBeNull();
    expect(respuesta.status).toBe(400);
    expect(respuesta.headers.get("Location")).toBeNull();
  });
});

describe("/interno/*", () => {
  it.each([
    ["sin secreto", null],
    ["con otro secreto", "otro-secreto"],
  ])("%s → 404 en todas las rutas", async (_caso, secreto) => {
    const { env } = entornoDePrueba();
    for (const [ruta, cuerpo] of [
      ["/interno/solicitud?id=x", undefined],
      ["/interno/conexiones?usuario_id=" + USUARIO, undefined],
      ["/interno/decidir", { solicitud: "x", usuario_id: USUARIO, permisos: [], aceptar: false }],
      ["/interno/revocar", { grant_id: "g", usuario_id: USUARIO }],
    ] as const) {
      const r = await pedir(env, interno(ruta, { secreto, cuerpo }));
      expect(r.status, ruta).toBe(404);
    }
  });

  it.each([URL_MCP_PRUEBA, "http://127.0.0.1:8788"])(
    "por el host público %s → 404 aunque traiga el secreto",
    async (origen) => {
      const { env } = entornoDePrueba();
      const cliente = await registrar(env);
      const { solicitud } = await autorizar(env, cliente);
      for (const [ruta, cuerpo] of [
        [`/interno/solicitud?id=${solicitud}`, undefined],
        [`/interno/conexiones?usuario_id=${USUARIO}`, undefined],
        ["/interno/decidir", { solicitud, usuario_id: USUARIO, permisos: [], aceptar: false }],
        ["/interno/revocar", { grant_id: "g", usuario_id: USUARIO }],
      ] as const) {
        const r = await pedir(env, interno(ruta, { cuerpo, origen }));
        expect(r.status, ruta).toBe(404);
      }
      // La solicitud sigue viva: la decisión que llegó por el host público no la consumió.
      expect((await pedir(env, interno(`/interno/solicitud?id=${solicitud}`))).status).toBe(200);
    },
  );

  it("por el host interno con el secreto funciona, aunque traiga CF-Connecting-IP", async () => {
    const { env } = entornoDePrueba();
    const peticion = interno(`/interno/conexiones?usuario_id=${USUARIO}`);
    peticion.headers.set("CF-Connecting-IP", "203.0.113.7");
    const r = await pedir(env, peticion);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([]);
  });

  it("por el host interno sin secreto → 404", async () => {
    const { env } = entornoDePrueba();
    const r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`, { secreto: null }));
    expect(r.status).toBe(404);
  });

  it("sin MCP_INTERNO configurado → 404 aun con el encabezado", async () => {
    const { env } = entornoDePrueba();
    delete (env as { MCP_INTERNO?: string }).MCP_INTERNO;
    const r = await pedir(env, interno("/interno/solicitud?id=x", { secreto: "" }));
    expect(r.status).toBe(404);
  });

  it("GET /interno/solicitud devuelve el cliente, los permisos pedidos y cuándo vence", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 0, 0)));
    const { env } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud } = await autorizar(env, cliente, { scope: "gastos:leer gastos:escribir" });
    const r = await pedir(env, interno(`/interno/solicitud?id=${solicitud}`));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      id: solicitud,
      client_id: cliente,
      cliente: { nombre: "App de prueba", redirect_uri: REDIRECCION },
      permisos: ["gastos:leer", "gastos:escribir"],
      vence_en: "2026-12-15T18:10:00Z",
    });
  });

  it("solicitud inexistente o vencida → 404", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 0, 0)));
    const { env } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud } = await autorizar(env, cliente);
    expect((await pedir(env, interno("/interno/solicitud?id=no-existe"))).status).toBe(404);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 10, 1)));
    expect((await pedir(env, interno(`/interno/solicitud?id=${solicitud}`))).status).toBe(404);
    expect((await decidir(env, solicitud!, true)).estado).toBe(404);
  });

  it("decidir con datos inválidos → 400", async () => {
    const { env } = entornoDePrueba();
    for (const cuerpo of [
      { solicitud: "x", usuario_id: "no-es-uuid", permisos: [], aceptar: true },
      { solicitud: "x", usuario_id: USUARIO, permisos: "gastos:leer", aceptar: true },
      { solicitud: "x", usuario_id: USUARIO, permisos: [], aceptar: "si" },
      { usuario_id: USUARIO, permisos: [], aceptar: true },
    ]) {
      const r = await pedir(env, interno("/interno/decidir", { cuerpo }));
      expect(r.status, JSON.stringify(cuerpo)).toBe(400);
    }
  });
});

describe("decidir y canjear", () => {
  it("aceptar → code y state; el token es del recurso /mcp y las props solo llevan lo aceptado", async () => {
    const { env, kv } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud, verificador } = await autorizar(env, cliente);
    const { estado, cuerpo } = await decidir(env, solicitud!, true, ["gastos:leer", "gastos:borrar", "gastos:inventado"]);
    expect(estado).toBe(200);
    const destino = new URL(cuerpo!.redireccion);
    expect(destino.origin + destino.pathname).toBe(REDIRECCION);
    expect(destino.searchParams.get("code")).toBeTruthy();
    expect(destino.searchParams.get("state")).toBe("estado-1");
    expect(kv.datos.has(`solicitud:${solicitud}`)).toBe(false);

    const token = await canjear(env, cliente, destino.searchParams.get("code")!, verificador);
    const resumen = await getOAuthApi(opcionesDelProveedor(env), env).unwrapToken<PropsMcp>(token.access_token);
    expect(resumen?.audience).toBe(RECURSO);
    expect(resumen?.userId).toBe(USUARIO);
    expect(resumen?.grant.props).toEqual({
      usuario_id: USUARIO,
      permisos: ["gastos:leer", "gastos:borrar"],
      cliente: "App de prueba",
    });
    expect(resumen?.scope).toEqual(["gastos:leer", "gastos:borrar"]);

    const mcp = await llamarMcp(env, token.access_token);
    expect(mcp.status).toBe(200);
    const { tools } = ((await mcp.json()) as { result: { tools: Array<{ name: string }> } }).result;
    expect(tools.map((h) => h.name)).toContain("resumen_del_mes");
  });

  it("la misma solicitud no se puede decidir dos veces", async () => {
    const { env } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud } = await autorizar(env, cliente);
    expect((await decidir(env, solicitud!, true)).estado).toBe(200);
    expect((await decidir(env, solicitud!, true)).estado).toBe(404);
  });

  it("rechazar → error=access_denied con el state, sin grant", async () => {
    const { env, kv } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud } = await autorizar(env, cliente);
    const { estado, cuerpo } = await decidir(env, solicitud!, false);
    expect(estado).toBe(200);
    const destino = new URL(cuerpo!.redireccion);
    expect(destino.origin + destino.pathname).toBe(REDIRECCION);
    expect(destino.searchParams.get("error")).toBe("access_denied");
    expect(destino.searchParams.get("state")).toBe("estado-1");
    expect(destino.searchParams.has("code")).toBe(false);
    expect(kv.datos.has(`solicitud:${solicitud}`)).toBe(false);
    expect([...kv.datos.keys()].some((l) => l.startsWith("grant:"))).toBe(false);
  });

  it("rechazar con redirección loopback en otro puerto (RFC 8252) → access_denied", async () => {
    const { env } = entornoDePrueba();
    const cliente = await registrar(env, "App local", ["http://127.0.0.1:1234/cb"]);
    const { solicitud } = await autorizar(env, cliente, { redireccion: "http://127.0.0.1:5678/cb" });
    expect(solicitud).toBeTruthy();
    const { estado, cuerpo } = await decidir(env, solicitud!, false);
    expect(estado).toBe(200);
    const destino = new URL(cuerpo!.redireccion);
    expect(destino.origin + destino.pathname).toBe("http://127.0.0.1:5678/cb");
    expect(destino.searchParams.get("error")).toBe("access_denied");
  });

  it.each([
    ["lookupClient", false],
    ["completeAuthorization", true],
  ] as const)("si %s falla → 502 con detail, no un 500", async (metodo, aceptar) => {
    const { env } = entornoDePrueba();
    const cliente = await registrar(env);
    const { solicitud } = await autorizar(env, cliente);
    const registrarError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fallar = vi.fn(async () => {
      throw new Error("KV caído");
    });
    const r = await pedir(
      conFallo(env, metodo, fallar),
      interno("/interno/decidir", { cuerpo: { solicitud, usuario_id: USUARIO, permisos: [], aceptar } }),
    );
    expect(fallar).toHaveBeenCalled();
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ detail: "No se pudo completar la conexión. Vuelve a intentarlo desde tu app." });
    expect(registrarError).toHaveBeenCalled();
    registrarError.mockRestore();
  });

  it("una segunda aceptación del mismo cliente borra el grant anterior y su marca de uso", async () => {
    const { env, kv } = entornoDePrueba();
    const primera = await conectar(env);
    await llamarMcp(env, primera.token);
    const marcas = () => [...kv.datos.keys()].filter((l) => l.startsWith(`uso:${USUARIO}:`));
    expect(marcas()).toHaveLength(1);
    const segunda = await conectar(env, ["gastos:leer"], primera.cliente);
    const r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    const conexiones = (await r.json()) as Array<{ grant_id: string; permisos: string[] }>;
    expect(conexiones).toHaveLength(1);
    expect(conexiones[0].permisos).toEqual(["gastos:leer"]);
    expect(marcas()).toEqual([]);
    expect((await llamarMcp(env, primera.token)).status).toBe(401);
    expect((await llamarMcp(env, segunda.token)).status).toBe(200);
  });
});

describe("conexiones, último uso y revocar", () => {
  it("lista los grants del usuario con cliente, permisos, fecha y último uso", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 0, 0)));
    const { env } = entornoDePrueba();
    const { token } = await conectar(env, ["gastos:leer", "gastos:escribir"]);

    let r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    expect(r.status).toBe(200);
    const [antes] = (await r.json()) as Array<Record<string, unknown>>;
    expect(antes).toEqual({
      grant_id: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
      cliente: "App de prueba",
      permisos: ["gastos:leer", "gastos:escribir"],
      creada_en: "2026-12-15T18:00:00Z",
      ultimo_uso: null,
    });

    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 5, 0)));
    await llamarMcp(env, token);
    r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    expect(((await r.json()) as Array<{ ultimo_uso: string }>)[0].ultimo_uso).toBe("2026-12-15T18:05:00Z");

    const otro = await pedir(env, interno(`/interno/conexiones?usuario_id=${OTRO_USUARIO}`));
    expect(await otro.json()).toEqual([]);
    expect((await pedir(env, interno("/interno/conexiones?usuario_id=no-uuid"))).status).toBe(400);
  });

  it("el último uso se escribe como mucho una vez por hora", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 0, 0)));
    const { env, kv } = entornoDePrueba();
    const { token } = await conectar(env);
    const escrituras = vi.spyOn(kv, "put");
    const usos = () => escrituras.mock.calls.filter(([llave]) => llave.startsWith(`uso:${USUARIO}:`)).length;

    await llamarMcp(env, token);
    expect(usos()).toBe(1);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 59, 0)));
    await llamarMcp(env, token);
    expect(usos()).toBe(1);
    // El token de acceso dura 1 h: para cruzar la hora sin renovarlo, la marca se envejece.
    const [llave] = [...kv.datos.keys()].filter((l) => l.startsWith(`uso:${USUARIO}:`));
    await kv.put(llave, "2026-12-15T17:58:59Z");
    escrituras.mockClear();
    await llamarMcp(env, token);
    expect(usos()).toBe(1);
    expect(kv.datos.get(llave)?.valor).toBe("2026-12-15T18:59:00Z");
  });

  it("el último uso se anota con waitUntil, fuera de la ruta crítica", async () => {
    const { env, kv } = entornoDePrueba();
    const { token } = await conectar(env);
    const ctx = contexto();
    const r = await worker.fetch(llamadaMcp(token) as Parameters<typeof worker.fetch>[0], env, ctx);
    expect(r.status).toBe(200);
    expect(ctx.pendientes).toHaveLength(1);
    await Promise.all(ctx.pendientes);
    expect([...kv.datos.keys()].filter((l) => l.startsWith(`uso:${USUARIO}:`))).toHaveLength(1);
  });

  it("revocar → 204 y la siguiente llamada a /mcp con ese token responde 401", async () => {
    const { env, kv } = entornoDePrueba();
    const { token } = await conectar(env);
    expect((await llamarMcp(env, token)).status).toBe(200);
    const r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    const [{ grant_id }] = (await r.json()) as Array<{ grant_id: string }>;

    const revocar = await pedir(env, interno("/interno/revocar", { cuerpo: { grant_id, usuario_id: USUARIO } }));
    expect(revocar.status).toBe(204);
    expect((await llamarMcp(env, token)).status).toBe(401);
    expect(kv.datos.has(`uso:${USUARIO}:${grant_id}`)).toBe(false);
  });

  it("revocar un grant que no existe o de otro usuario → 404, sin tocar el ajeno", async () => {
    const { env } = entornoDePrueba();
    const { token } = await conectar(env);
    const r = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    const [{ grant_id }] = (await r.json()) as Array<{ grant_id: string }>;
    const ajeno = await pedir(env, interno("/interno/revocar", { cuerpo: { grant_id, usuario_id: OTRO_USUARIO } }));
    expect(ajeno.status).toBe(404);
    const inexistente = await pedir(env, interno("/interno/revocar", { cuerpo: { grant_id: "no-existe", usuario_id: USUARIO } }));
    expect(inexistente.status).toBe(404);
    expect((await llamarMcp(env, token)).status).toBe(200);
  });
});

describe("límites por IP", () => {
  it.each([
    ["/autorizar", "GET", "LIMITE_IP_AUTORIZAR"],
    ["/token", "POST", "LIMITE_IP_TOKEN"],
    ["/registro", "POST", "LIMITE_IP_AUTORIZAR"],
  ])("%s fuera del límite → 429 sin tocar el KV", async (ruta, metodo, limitador) => {
    const { env, kv } = entornoDePrueba([limitador]);
    const leer = vi.spyOn(kv, "get");
    const r = await pedir(
      env,
      new Request(`${URL_MCP_PRUEBA}${ruta}`, { method: metodo, headers: { "CF-Connecting-IP": "203.0.113.7" } }),
    );
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(leer).not.toHaveBeenCalled();
  });
});

// --- Revocar a mitad, vigencia del token y renovación -------------------------------------------

const GASTO_CREADO = {
  id: 3,
  fecha: "2026-12-15",
  descripcion: "Supermercado Ejemplo",
  monto_centavos: 35000,
  metodo_pago: "efectivo",
  tarjeta_id: null,
  cuenta_id: null,
  etiquetas: [],
};

async function conLlaveInterna(env: Env): Promise<void> {
  const par = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  env.LLAVE_PRIVADA_INTERNA = JSON.stringify(await exportJWK(par.privateKey));
}

function llamadaHerramienta(token: string, nombre: string, args: Record<string, unknown>): Request {
  return new Request(RECURSO, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": nombre,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: nombre,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

const registrarGasto = (token: string) =>
  llamadaHerramienta(token, "registrar_gasto", {
    monto: "350",
    descripcion: "Supermercado Ejemplo",
    metodo_pago: "efectivo",
  });

/** Registro, autorización, aceptación y canje, con el token de renovación. */
async function conectarCompleto(env: Env, permisos: string[] = TODOS.split(" ")) {
  const cliente = await registrar(env);
  const { solicitud, verificador } = await autorizar(env, cliente);
  const { cuerpo } = await decidir(env, solicitud!, true, permisos);
  const codigo = new URL(cuerpo!.redireccion).searchParams.get("code")!;
  const tokens = await canjear(env, cliente, codigo, verificador);
  return { cliente, codigo, verificador, ...tokens };
}

function peticionToken(campos: Record<string, string>): Request {
  return new Request(`${URL_MCP_PRUEBA}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(campos),
  });
}

const renovar = (env: Env, cliente: string, refresh: string) =>
  pedir(env, peticionToken({ grant_type: "refresh_token", refresh_token: refresh, client_id: cliente, resource: RECURSO }));

describe("revocar a mitad de una conversación", () => {
  it("registrar_gasto 200 → revocar → el mismo token da 401 sin tocar la app; el refresh da invalid_grant", async () => {
    const { env, llamadasApp, rutasApp } = entornoDePrueba();
    await conLlaveInterna(env);
    rutasApp["POST /api/gastos"] = () => Response.json(GASTO_CREADO, { status: 201 });
    const { cliente, access_token, refresh_token } = await conectarCompleto(env);

    const primera = await pedir(env, registrarGasto(access_token));
    expect(primera.status).toBe(200);
    expect(llamadasApp).toEqual(["POST /api/gastos"]);

    const lista = await pedir(env, interno(`/interno/conexiones?usuario_id=${USUARIO}`));
    const [{ grant_id }] = (await lista.json()) as Array<{ grant_id: string }>;
    const revocada = await pedir(env, interno("/interno/revocar", { cuerpo: { grant_id, usuario_id: USUARIO } }));
    expect(revocada.status).toBe(204);

    const antes = llamadasApp.length;
    const segunda = await pedir(env, registrarGasto(access_token));
    expect(segunda.status).toBe(401);
    expect(segunda.headers.get("WWW-Authenticate")).toContain("Bearer");
    expect(segunda.headers.get("WWW-Authenticate")).toContain(`${URL_MCP_PRUEBA}/.well-known/oauth-protected-resource/mcp`);
    expect(llamadasApp.length).toBe(antes);

    const r = await renovar(env, cliente, refresh_token);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
  });
});

describe("vigencia y renovación del token", () => {
  it("a los 3601 s el token de acceso ya no sirve en /mcp", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 0, 0)));
    const { env } = entornoDePrueba();
    const { access_token } = await conectarCompleto(env);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 18, 59, 59)));
    expect((await llamarMcp(env, access_token)).status).toBe(200);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 15, 19, 0, 1)));
    const vencido = await llamarMcp(env, access_token);
    expect(vencido.status).toBe(401);
    expect(vencido.headers.get("WWW-Authenticate")).toContain("Bearer");
  });

  it("la renovación conserva exactamente los permisos concedidos, no los pedidos", async () => {
    const { env } = entornoDePrueba();
    const { cliente, refresh_token, scope } = await conectarCompleto(env, ["gastos:leer", "gastos:escribir"]);
    expect(scope).toBe("gastos:leer gastos:escribir");
    const r = await renovar(env, cliente, refresh_token);
    expect(r.status).toBe(200);
    const nuevo = (await r.json()) as { access_token: string; scope: string };
    expect(nuevo.scope).toBe("gastos:leer gastos:escribir");
    const resumen = await getOAuthApi(opcionesDelProveedor(env), env).unwrapToken<PropsMcp>(nuevo.access_token);
    expect(resumen?.scope).toEqual(["gastos:leer", "gastos:escribir"]);
    expect(resumen?.grant.props.permisos).toEqual(["gastos:leer", "gastos:escribir"]);
  });

  it("el código de autorización no se puede canjear dos veces", async () => {
    const { env } = entornoDePrueba();
    const { cliente, codigo, verificador } = await conectarCompleto(env);
    const r = await pedir(
      env,
      peticionToken({
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: REDIRECCION,
        client_id: cliente,
        code_verifier: verificador,
        resource: RECURSO,
      }),
    );
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_grant");
  });
});
