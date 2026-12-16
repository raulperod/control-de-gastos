import { getContainer } from "@cloudflare/containers";
import type { JWTVerifyGetKey } from "jose";
import { atenderConexiones } from "./conexiones";
import { ContenedorApi } from "./contenedor";
import { conEncabezadosDeSeguridad } from "./encabezados";
import { verificarTokenMcp } from "./identidadMcp";
import { llavesRemotas, verificarSesion } from "./sesion";
import type { ResultadoSesion } from "./sesion";

export { ContenedorApi };

export interface Entorno {
  ASSETS: Fetcher;
  CONTENEDOR: DurableObjectNamespace<ContenedorApi>;
  FINANZAS_SUPABASE_URL: string;
  FINANZAS_URL_BASE_DATOS: string;
  FINANZAS_URL_LLAVES?: string;
  FINANZAS_LLAVE_PUBLICA_MCP?: string;
  // Service Binding al Worker gastos-mcp y el secreto que lo autentica; sin ellos las rutas de conexiones dan 503.
  MCP?: Fetcher;
  MCP_INTERNO?: string;
}

export interface Dependencias {
  llaves: JWTVerifyGetKey;
  contenedor: { fetch(peticion: Request): Promise<Response> };
}

const MENSAJE_SIN_SESION = "Inicia sesión para continuar.";
const MENSAJE_SESION_VENCIDA = "Tu sesión expiró. Inicia sesión de nuevo.";
const MENSAJE_SIN_SEGUNDO_PASO = "Falta la verificación en dos pasos.";
const MENSAJE_CONEXION_INVALIDA = "La conexión ya no es válida.";
const MENSAJE_SOLO_DESDE_LA_APP = "Esta acción solo se puede hacer desde la aplicación.";
const MENSAJE_SIN_LLAVES = "No se pudo verificar tu sesión. Intenta de nuevo en un momento.";
const MENSAJE_SIN_SERVIDOR = "El servidor no respondió. Intenta de nuevo en un momento.";

// Marca un 503 en que la petición seguro no llegó al backend: gastos-mcp solo repite una escritura
// con esta marca. Un error que pudo llegar después de que el backend guardó nunca la lleva.
export const ENCABEZADO_SIN_ENTREGA = "X-Gastos-Sin-Entrega";

export const urlDeSupabase = (entorno: Entorno): string => entorno.FINANZAS_SUPABASE_URL.trim().replace(/\/+$/, "");

function json(estado: number, cuerpo: unknown, encabezados: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "Content-Type": "application/json; charset=utf-8", ...encabezados },
  });
}

const error = (estado: number, detalle: string, encabezados?: Record<string, string>) =>
  json(estado, { detail: detalle }, encabezados);

const sinEntrega = (detalle: string) => error(503, detalle, { [ENCABEZADO_SIN_ENTREGA]: "1" });

export async function atender(
  peticion: Request,
  entorno: Entorno,
  dependencias: Dependencias,
): Promise<Response> {
  const url = urlDeSupabase(entorno);
  // Sin URL no se puede armar una política de contenido; mejor no emitir una abierta.
  const proteger = (respuesta: Response) =>
    url === "" ? respuesta : conEncabezadosDeSeguridad(respuesta, url);
  const deApi = (respuesta: Response) => {
    const protegida = proteger(respuesta);
    protegida.headers.set("Cache-Control", "no-store");
    return protegida;
  };

  const ruta = new URL(peticion.url).pathname;
  if (!ruta.startsWith("/api/")) return proteger(await entorno.ASSETS.fetch(peticion));

  if (peticion.method === "GET" && ruta === "/api/estado") {
    return deApi(json(200, { estado: "activo", aplicacion: "control-gastos" }));
  }

  if (url === "") return deApi(sinEntrega(MENSAJE_SIN_LLAVES));
  // Sin la cadena de conexión el contenedor arrancaría para fallar; mejor no despertarlo.
  if ((entorno.FINANZAS_URL_BASE_DATOS ?? "").trim() === "") {
    console.error("Falta el secreto FINANZAS_URL_BASE_DATOS");
    return deApi(sinEntrega(MENSAJE_SIN_SERVIDOR));
  }

  const tokenMcp = peticion.headers.get("X-Gastos-Mcp");
  const inicioSesion = performance.now();
  let sesion: ResultadoSesion | { tipo: "mcp" };
  if (tokenMcp !== null) {
    // Con los dos encabezados no se elige uno: ninguno prueba por sí solo quién llama.
    if (peticion.headers.has("Authorization")) return deApi(error(401, MENSAJE_CONEXION_INVALIDA));
    const interno = await verificarTokenMcp(tokenMcp, entorno.FINANZAS_LLAVE_PUBLICA_MCP ?? "");
    if (interno.tipo === "invalida") return deApi(error(401, MENSAJE_CONEXION_INVALIDA));
    sesion = { tipo: "mcp" };
  } else {
    sesion = await verificarSesion(peticion.headers.get("Authorization"), dependencias.llaves, `${url}/auth/v1`);
  }
  switch (sesion.tipo) {
    case "sin_token":
      return deApi(error(401, MENSAJE_SIN_SESION, { "WWW-Authenticate": "Bearer" }));
    case "invalida":
      return deApi(error(401, MENSAJE_SESION_VENCIDA, { "WWW-Authenticate": "Bearer" }));
    case "sin_segundo_paso":
      return deApi(error(401, MENSAJE_SIN_SEGUNDO_PASO, { "WWW-Authenticate": "Bearer" }));
    case "sin_llaves":
      return deApi(sinEntrega(MENSAJE_SIN_LLAVES));
    case "mcp":
      // Una conexión de un agente no administra conexiones: eso es de la persona, con su sesión.
      if (ruta.startsWith("/api/conexiones")) return deApi(error(403, MENSAJE_SOLO_DESDE_LA_APP));
      break;
    case "valida": {
      // Se resuelve entre los Workers y no despierta al contenedor.
      const conexiones = await atenderConexiones(peticion, entorno, sesion);
      if (conexiones !== null) return deApi(conexiones);
      break;
    }
  }

  // La librería usa este encabezado para elegir el puerto; con otro, el contenedor
  // quedaría encendido sin atender nada.
  const encabezados = new Headers(peticion.headers);
  encabezados.delete("cf-container-target-port");
  const msSesion = performance.now() - inicioSesion;
  try {
    const inicioContenedor = performance.now();
    const respuesta = await dependencias.contenedor.fetch(new Request(peticion, { headers: encabezados }));
    if (esFallaDeLaLibreria(respuesta)) {
      const noLlego = await noLlegoAlBackend(respuesta);
      return deApi(noLlego ? sinEntrega(MENSAJE_SIN_SERVIDOR) : error(503, MENSAJE_SIN_SERVIDOR));
    }
    const protegida = deApi(respuesta);
    protegida.headers.delete(ENCABEZADO_SIN_ENTREGA);
    protegida.headers.set(
      "Server-Timing",
      conTiempos(protegida.headers.get("Server-Timing"), msSesion, performance.now() - inicioContenedor),
    );
    return protegida;
  } catch {
    // Una excepción del objeto del contenedor puede llegar después de la entrega: sin marca.
    return deApi(error(503, MENSAJE_SIN_SERVIDOR));
  }
}

// En Workers el reloj solo avanza con la E/S: los dos tiempos miden espera a la red
// (las llaves de Supabase y el viaje al contenedor), no CPU.
function conTiempos(delContenedor: string | null, msSesion: number, msContenedor: number): string {
  const propios = `sesion;dur=${msSesion.toFixed(1)}, contenedor;dur=${msContenedor.toFixed(1)}`;
  return delContenedor ? `${delContenedor}, ${propios}` : propios;
}

// @cloudflare/containers no lanza cuando el contenedor falla: devuelve texto plano en inglés
// (503, 500 o 429). FastAPI siempre responde JSON, así que un 5xx o 429 que no sea JSON
// nunca viene del backend.
function esFallaDeLaLibreria(respuesta: Response): boolean {
  if (respuesta.status < 500 && respuesta.status !== 429) return false;
  return !(respuesta.headers.get("Content-Type") ?? "").toLowerCase().includes("json");
}

// Solo estos textos de la librería salen antes de abrir la conexión al contenedor (no hay
// instancia, el arranque falló o fue limitado). «Container suddenly disconnected» y «Error proxying
// request» pueden llegar con el backend ya ejecutando la petición.
async function noLlegoAlBackend(respuesta: Response): Promise<boolean> {
  if (respuesta.status === 429) return true;
  const texto = await respuesta.text().catch(() => "");
  return texto.startsWith("There is no Container instance available") || texto.startsWith("Failed to start container");
}

// Una caché por aislamiento: el JWKS remoto guarda las llaves entre peticiones.
const cacheDeLlaves = new Map<string, JWTVerifyGetKey>();

function llavesDe(url: string): JWTVerifyGetKey {
  let llaves = cacheDeLlaves.get(url);
  if (llaves === undefined) {
    llaves = llavesRemotas(url);
    cacheDeLlaves.set(url, llaves);
  }
  return llaves;
}

export default {
  async fetch(peticion: Request, entorno: Entorno): Promise<Response> {
    const url = urlDeSupabase(entorno);
    return atender(peticion, entorno, {
      // Con URL vacía `atender` responde antes de usar las llaves.
      llaves: (cabecera, token) => llavesDe(url)(cabecera, token),
      contenedor: getContainer(entorno.CONTENEDOR, "api"),
    });
  },
};
