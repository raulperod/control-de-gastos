// El servidor MCP de `/mcp`: las herramientas y la respuesta HTTP. Cada llamada revisa el permiso,
// cuenta el límite por minuto, llama a la app y compacta; las reglas las decide la app.
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { pedirApp } from "./app";
import { PERMISOS, grantDelToken } from "./autorizacion";
import { metadatosDelRecurso } from "./direccion";
import { ErrorDeConexion, ErrorDeHerramienta } from "./errores";
import { HERRAMIENTAS_ADMINISTRACION } from "./herramientas/administracion";
import { HERRAMIENTAS_CAPTURA } from "./herramientas/captura";
import { HERRAMIENTA_ELIMINAR } from "./herramientas/eliminar";
import { HERRAMIENTAS_LECTURA } from "./herramientas/lectura";
import { limitar, mensajeDeLimite } from "./limites";
import { resolver } from "./nombres";
import type { ContextoHerramienta, Env, Herramienta, PropsMcp, TipoDeHerramienta } from "./tipos";

/** `WWW-Authenticate` del 401 cuando la app rechaza la conexión: el mismo que da el proveedor OAuth. */
export function desafio401(env: Pick<Env, "URL_MCP">): string {
  return (
    `Bearer realm="OAuth", resource_metadata="${metadatosDelRecurso(env)}", error="invalid_token", ` +
    `scope="${PERMISOS.join(" ")}"`
  );
}

export const HERRAMIENTAS: Herramienta[] = [
  ...HERRAMIENTAS_LECTURA,
  ...HERRAMIENTAS_CAPTURA,
  ...HERRAMIENTAS_ADMINISTRACION,
  HERRAMIENTA_ELIMINAR,
];

const PERMISO_DE: Record<TipoDeHerramienta, { permiso: string; verbo: string }> = {
  lectura: { permiso: "gastos:leer", verbo: "leer" },
  escritura: { permiso: "gastos:escribir", verbo: "escribir" },
  borrado: { permiso: "gastos:borrar", verbo: "borrar" },
};

const MENSAJE_INESPERADO = "No se pudo completar; no se cambió nada";

/** Lo que una herramienta decidió sobre el estado HTTP de la respuesta (429 o 401). Uno por petición. */
export interface Desenlace {
  http?: { estado: 401 } | { estado: 429; reintentarEnSeg: number };
}

type ResultadoMcp = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const resultadoDeError = (mensaje: string): ResultadoMcp => ({ content: [{ type: "text", text: mensaje }], isError: true });

/** Permiso → límite → herramienta → respuesta compacta. */
async function ejecutar(
  env: Env,
  props: PropsMcp,
  grant: string,
  desenlace: Desenlace,
  herramienta: Herramienta,
  args: unknown,
): Promise<ResultadoMcp> {
  const { permiso, verbo } = PERMISO_DE[herramienta.tipo];
  if (!props.permisos.includes(permiso)) return resultadoDeError(`Esta conexión no tiene permiso para ${verbo}.`);
  const contexto: ContextoHerramienta = {
    pedir: (metodo, ruta, cuerpo) => pedirApp(env, props, grant, herramienta.nombre, metodo, ruta, cuerpo),
    resolver: (tipo, valor, opciones) => resolver(env, props, grant, herramienta.nombre, tipo, valor, opciones),
  };
  try {
    // Borrar cuenta contra los mismos limitadores que escribir (especificación §9).
    const limite = await limitar(env, props, grant, herramienta.tipo === "lectura" ? "lectura" : "escritura");
    if (limite) {
      desenlace.http = { estado: 429, reintentarEnSeg: limite.reintentarEnSeg };
      return resultadoDeError(mensajeDeLimite(limite.reintentarEnSeg));
    }
    const { texto, datos } = await herramienta.ejecutar(contexto, args as never);
    return { content: [{ type: "text", text: texto }], ...(datos ? { structuredContent: datos } : {}) };
  } catch (error) {
    if (error instanceof ErrorDeConexion) {
      desenlace.http = { estado: 401 };
      return resultadoDeError(error.message);
    }
    if (error instanceof ErrorDeHerramienta) return resultadoDeError(error.message);
    // Solo el tipo: el mensaje podría traer datos de la petición.
    console.error(`mcp: falla inesperada en ${herramienta.nombre}: ${error instanceof Error ? error.name : typeof error}`);
    return resultadoDeError(MENSAJE_INESPERADO);
  }
}

/** Servidor MCP con todas las herramientas para la conexión de `props`. */
export function crearServidor(env: Env, props: PropsMcp, grant: string, desenlace: Desenlace = {}): McpServer {
  const servidor = new McpServer(
    { name: "control-de-gastos", title: "Control de Gastos", version: "1.0.0" },
    {
      instructions:
        "Finanzas personales del usuario en Control de Gastos. Montos de entrada en pesos como texto " +
        '("350", "1,234.56"); fechas AAAA-MM-DD y meses AAAA-MM, en America/Mexico_City. Tarjetas, ' +
        "cuentas, créditos, metas, etiquetas, plantillas y compras a meses se aceptan por id o por nombre. " +
        "Las respuestas traen el texto en pesos y, en los datos, los montos en centavos (*_centavos).",
    },
  );
  for (const herramienta of HERRAMIENTAS) {
    servidor.registerTool(
      herramienta.nombre,
      { description: herramienta.descripcion, inputSchema: herramienta.esquema, annotations: herramienta.anotaciones },
      (args: unknown) => ejecutar(env, props, grant, desenlace, herramienta, args),
    );
  }
  return servidor;
}

/** El cuerpo JSON de un POST (sin consumir la petición), o `undefined` si no hay o no es JSON. */
async function cuerpoDePeticion(request: Request): Promise<unknown> {
  if (request.method !== "POST") return undefined;
  try {
    return await request.clone().json();
  } catch {
    return undefined;
  }
}

/** `id` de la petición JSON-RPC (para el error del 429), o null. */
function idDe(cuerpo: unknown): string | number | null {
  const id = (cuerpo as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" || typeof id === "number" ? id : null;
}

const MENSAJE_LOTE = "No se aceptan lotes: manda un mensaje JSON-RPC por petición.";

/** Los encabezados CORS de `respuesta` (para conservarlos al cambiar el estado). */
function encabezadosCors(respuesta: Response): Headers {
  const encabezados = new Headers();
  for (const [nombre, valor] of respuesta.headers) {
    if (nombre.toLowerCase().startsWith("access-control-")) encabezados.set(nombre, valor);
  }
  return encabezados;
}

function respuesta401(env: Env, encabezados = new Headers()): Response {
  encabezados.set("WWW-Authenticate", desafio401(env));
  return Response.json(
    { error: "invalid_token", error_description: new ErrorDeConexion().message },
    { status: 401, headers: encabezados },
  );
}

/**
 * `/mcp` con un token válido (`ctx.props` lo puso el proveedor OAuth): sin estado, un servidor por
 * petición. Si una herramienta topó con el límite o la app rechazó la conexión, la respuesta es
 * HTTP 429 (con `Retry-After`) o 401 (con `WWW-Authenticate`) en vez de 200.
 */
export async function atenderMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const props = (ctx as ExecutionContext & { props: PropsMcp }).props;
  const grant = grantDelToken(request.headers.get("Authorization"));
  if (!grant) return respuesta401(env);
  const desenlace: Desenlace = {};
  const cuerpoJson = await cuerpoDePeticion(request);
  // El modo de clientes de 2025 ejecuta lotes: un 429 a mitad ocultaría las escrituras ya hechas.
  if (Array.isArray(cuerpoJson)) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: MENSAJE_LOTE } },
      { status: 400 },
    );
  }
  const id = idDe(cuerpoJson);
  const manejador = createMcpHandler(() => crearServidor(env, props, grant, desenlace), {
    route: "/mcp",
    legacy: "stateless",
  });
  const respuesta = await manejador(request, env, ctx);
  if (request.method !== "POST") return respuesta;
  // Se lee entera: así la herramienta ya terminó y el desenlace está decidido.
  const cuerpo = await respuesta.arrayBuffer();
  const http = desenlace.http;
  if (!http) return new Response(cuerpo, respuesta);
  const encabezados = encabezadosCors(respuesta);
  if (http.estado === 401) return respuesta401(env, encabezados);
  encabezados.set("Retry-After", String(http.reintentarEnSeg));
  return Response.json(
    { jsonrpc: "2.0", id, error: { code: -32000, message: mensajeDeLimite(http.reintentarEnSeg) } },
    { status: 429, headers: encabezados },
  );
}
