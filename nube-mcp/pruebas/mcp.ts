// Ayudantes de las pruebas del servidor MCP: una app falsa (Service Binding `APP`) que responde por
// «MÉTODO /ruta» y peticiones JSON-RPC a `/mcp`. Vive fuera de `src/` para que el Worker no lo
// empaquete.
import { exportJWK, generateKeyPair } from "jose";
import { atenderMcp } from "../src/servidor";
import type { Env, PropsMcp } from "../src/tipos";
import { USUARIO, URL_MCP_PRUEBA, entornoDePrueba } from "./entorno";

export const TODOS: PropsMcp = {
  usuario_id: USUARIO,
  permisos: ["gastos:leer", "gastos:escribir", "gastos:borrar"],
  cliente: "App de prueba",
};
/** Token con la forma del proveedor (`usuario:grant:secreto`); el secreto es ficticio. */
export const TOKEN_PRUEBA = `${USUARIO}:grant1:secreto-ficticio`;

/** Respuesta de la app según `"MÉTODO /ruta"` (sin la consulta). */
export type Rutas = Record<string, (peticion: Request) => Response | Promise<Response>>;

export interface EntornoMcp {
  env: Env;
  /** `"MÉTODO /ruta?consulta"` de cada llamada a la app, en orden. */
  llamadas: string[];
  /** Cuerpo JSON (ya interpretado) de la llamada `"MÉTODO /ruta?consulta"`; la última si se repitió. */
  cuerpo(llamada: string): unknown;
  /** «LIMITADOR llave» de cada consulta a un limitador, en orden. */
  limites: string[];
}

let llave: Promise<string> | undefined;
function llavePrivada(): Promise<string> {
  llave ??= generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true }).then(async (par) =>
    JSON.stringify(await exportJWK(par.privateKey)),
  );
  return llave;
}

export const json = (cuerpo: unknown, estado = 200) => () =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json" } });

/** `Env` de prueba con la app falsa; `rechazar` lista los limitadores que dicen que no. */
export async function entornoMcp(rutas: Rutas, rechazar: string[] = []): Promise<EntornoMcp> {
  const { env, limites } = entornoDePrueba(rechazar);
  const llamadas: string[] = [];
  const cuerpos = new Map<string, unknown>();
  env.LLAVE_PRIVADA_INTERNA = await llavePrivada();
  env.APP = {
    fetch: async (entrada: RequestInfo, init?: RequestInit) => {
      const peticion = new Request(entrada, init);
      const url = new URL(peticion.url);
      const llamada = `${peticion.method} ${url.pathname}${url.search}`;
      llamadas.push(llamada);
      const texto = await peticion.clone().text();
      if (texto) cuerpos.set(llamada, JSON.parse(texto));
      const responder = rutas[`${peticion.method} ${url.pathname}`];
      if (!responder) return Response.json({ detail: "No encontrado" }, { status: 404 });
      return responder(peticion);
    },
  } as unknown as Fetcher;
  return { env, llamadas, cuerpo: (llamada) => cuerpos.get(llamada), limites };
}

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** Petición MCP 2026-07-28 (sin sesión ni saludo) a `/mcp`. */
export function peticionMcp(metodo: string, params: Record<string, unknown> = {}): Request {
  const encabezados: Record<string, string> = {
    Authorization: `Bearer ${TOKEN_PRUEBA}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": metodo,
  };
  if (typeof params.name === "string") encabezados["Mcp-Name"] = params.name;
  return new Request(`${URL_MCP_PRUEBA}/mcp`, {
    method: "POST",
    headers: encabezados,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: metodo, params: { ...params, _meta: META } }),
  });
}

/** El mensaje JSON-RPC de la respuesta, venga como JSON o como SSE. */
export async function mensajeDe(respuesta: Response): Promise<Record<string, any>> {
  const texto = await respuesta.text();
  if ((respuesta.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const datos = texto.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    return JSON.parse(datos[datos.length - 1]!);
  }
  return JSON.parse(texto);
}

function contexto(props: PropsMcp): ExecutionContext {
  return { props, waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
}

/** `POST /mcp` con `ctx.props` = `props`, como lo deja el proveedor OAuth. */
export function enviar(env: Env, props: PropsMcp, peticion: Request): Promise<Response> {
  return atenderMcp(peticion, env, contexto(props));
}

export interface ResultadoDeLlamada {
  estado: number;
  encabezados: Headers;
  mensaje: Record<string, any>;
  /** Texto del primer contenido del resultado (si lo hay). */
  texto: string;
  estructurado: any;
  esError: boolean;
}

/** `tools/call` de `nombre` con `args`. */
export async function llamar(
  env: Env,
  nombre: string,
  args: Record<string, unknown> = {},
  props: PropsMcp = TODOS,
): Promise<ResultadoDeLlamada> {
  const respuesta = await enviar(env, props, peticionMcp("tools/call", { name: nombre, arguments: args }));
  const mensaje = await mensajeDe(respuesta);
  return {
    estado: respuesta.status,
    encabezados: respuesta.headers,
    mensaje,
    texto: mensaje.result?.content?.[0]?.text ?? "",
    estructurado: mensaje.result?.structuredContent,
    esError: mensaje.result?.isError === true,
  };
}
