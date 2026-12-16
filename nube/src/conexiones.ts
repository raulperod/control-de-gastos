import type { Entorno } from "./worker";
import type { MetodoDeAcceso } from "./sesion";

export interface SesionVerificada {
  usuario: string;
  amr: MetodoDeAcceso[];
}

// Vigencia del código TOTP que acompaña a «Aceptar»: debe ser de hace poco, no del inicio de sesión.
export const TOTP_RECIENTE_S = 300;

const PERMISOS_VALIDOS = ["gastos:leer", "gastos:escribir", "gastos:borrar"] as const;
const IDENTIFICADOR = /^[A-Za-z0-9_-]{1,128}$/;
const PREFIJO = "/api/conexiones";

const MENSAJE_SIN_SERVICIO = "No se pudo completar; intenta de nuevo en un momento.";
const MENSAJE_SOLICITUD = "La solicitud venció o no existe.";
const MENSAJE_NO_ENCONTRADO = "No encontrado.";
const MENSAJE_CONEXION = "La conexión no existe.";
const MENSAJE_TOTP = "Vuelve a escribir tu código.";
const MENSAJE_IDENTIFICADOR = "El identificador no es válido.";
const MENSAJE_PERMISOS = "Los permisos pedidos no son válidos.";

// El Service Binding entrega la petición sin resolver el host, pero gastos-mcp solo atiende
// /interno/* con este host (`HOST_INTERNO` de nube-mcp/src/interno.ts; deben coincidir).
export const ORIGEN_INTERNO = "https://gastos-mcp.interno";

const error = (estado: number, detalle: string) =>
  new Response(JSON.stringify({ detail: detalle }), {
    status: estado,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

type Resultado = { ok: true; respuesta: Response } | { ok: false; respuesta: Response };

async function llamarMcp(
  entorno: Entorno,
  ruta: string,
  opciones: { parametros?: Record<string, string>; cuerpo?: unknown },
): Promise<Resultado> {
  const secreto = (entorno.MCP_INTERNO ?? "").trim();
  if (secreto === "" || entorno.MCP === undefined) {
    return { ok: false, respuesta: error(503, MENSAJE_SIN_SERVICIO) };
  }
  const url = new URL(ruta, ORIGEN_INTERNO);
  for (const [nombre, valor] of Object.entries(opciones.parametros ?? {})) url.searchParams.set(nombre, valor);
  const encabezados = new Headers({ "X-Gastos-Interno": secreto });
  const init: RequestInit = { method: opciones.cuerpo === undefined ? "GET" : "POST", headers: encabezados };
  if (opciones.cuerpo !== undefined) {
    encabezados.set("Content-Type", "application/json");
    init.body = JSON.stringify(opciones.cuerpo);
  }
  try {
    return { ok: true, respuesta: await entorno.MCP.fetch(new Request(url, init)) };
  } catch {
    return { ok: false, respuesta: error(503, MENSAJE_SIN_SERVICIO) };
  }
}

const listaVacia = () =>
  new Response("[]", { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });

// Pasa la respuesta del MCP tal cual si salió bien; el 404 se explica y el resto es falla del servicio.
async function reenviar(resultado: Resultado, mensajeNoExiste: string): Promise<Response> {
  if (!resultado.ok) return resultado.respuesta;
  const { respuesta } = resultado;
  if (respuesta.status === 404) return error(404, mensajeNoExiste);
  if (!respuesta.ok) return error(503, MENSAJE_SIN_SERVICIO);
  return new Response(await respuesta.text(), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function hayTotpReciente(amr: MetodoDeAcceso[], ahoraMs: number): boolean {
  const ahora = ahoraMs / 1000;
  return amr.some(
    (metodo) =>
      metodo.method === "totp" && metodo.timestamp <= ahora + 10 && ahora - metodo.timestamp <= TOTP_RECIENTE_S,
  );
}

async function permisosDe(peticion: Request): Promise<string[] | null> {
  let cuerpo: unknown;
  try {
    cuerpo = await peticion.json();
  } catch {
    return null;
  }
  const pedidos = (cuerpo as { permisos?: unknown } | null)?.permisos;
  if (!Array.isArray(pedidos)) return null;
  const validos: readonly string[] = PERMISOS_VALIDOS;
  if (!pedidos.every((permiso) => typeof permiso === "string" && validos.includes(permiso))) return null;
  // Leer es la base de toda conexión; si falta se agrega.
  const elegidos = new Set<string>([...pedidos, "gastos:leer"]);
  return PERMISOS_VALIDOS.filter((permiso) => elegidos.has(permiso));
}

async function decidir(
  peticion: Request,
  entorno: Entorno,
  sesion: SesionVerificada,
  solicitud: string,
  aceptar: boolean,
  ahoraMs: number,
): Promise<Response> {
  let permisos: string[] = [];
  if (aceptar) {
    if (!hayTotpReciente(sesion.amr, ahoraMs)) return error(403, MENSAJE_TOTP);
    const elegidos = await permisosDe(peticion);
    if (elegidos === null) return error(400, MENSAJE_PERMISOS);
    permisos = elegidos;
  }
  // El usuario sale de la sesión verificada; ni el cuerpo ni la URL pueden cambiarlo.
  const resultado = await llamarMcp(entorno, "/interno/decidir", {
    cuerpo: { solicitud, usuario_id: sesion.usuario, permisos, aceptar },
  });
  return reenviar(resultado, MENSAJE_SOLICITUD);
}

export async function atenderConexiones(
  peticion: Request,
  entorno: Entorno,
  sesion: SesionVerificada,
  ahora: number = Date.now(),
): Promise<Response | null> {
  const ruta = new URL(peticion.url).pathname;
  if (ruta !== PREFIJO && !ruta.startsWith(`${PREFIJO}/`)) return null;
  const metodo = peticion.method;
  const noPermitido = () => error(405, "Método no permitido.");

  if (ruta === PREFIJO) {
    if (metodo !== "GET") return noPermitido();
    const resultado = await llamarMcp(entorno, "/interno/conexiones", { parametros: { usuario_id: sesion.usuario } });
    // Sin conexiones registradas para la persona no es un error: es una lista vacía.
    if (resultado.ok && resultado.respuesta.status === 404) return listaVacia();
    return reenviar(resultado, MENSAJE_CONEXION);
  }

  const partes = ruta.slice(PREFIJO.length + 1).split("/");
  if (partes.length === 1 && partes[0] === "actividad") {
    // Solo la lectura de la bitácora sigue al contenedor.
    return metodo === "GET" ? null : error(404, MENSAJE_NO_ENCONTRADO);
  }

  if (partes[0] === "solicitudes" && (partes.length === 2 || partes.length === 3)) {
    const id = partes[1];
    if (!IDENTIFICADOR.test(id)) return error(400, MENSAJE_IDENTIFICADOR);
    if (partes.length === 2) {
      if (metodo !== "GET") return noPermitido();
      const resultado = await llamarMcp(entorno, "/interno/solicitud", { parametros: { id } });
      return reenviar(resultado, MENSAJE_SOLICITUD);
    }
    const accion = partes[2];
    if (accion !== "aceptar" && accion !== "rechazar") return error(404, MENSAJE_NO_ENCONTRADO);
    if (metodo !== "POST") return noPermitido();
    return decidir(peticion, entorno, sesion, id, accion === "aceptar", ahora);
  }

  if (partes.length === 1 && partes[0] !== "solicitudes") {
    if (metodo !== "DELETE") return noPermitido();
    if (!IDENTIFICADOR.test(partes[0])) return error(400, MENSAJE_IDENTIFICADOR);
    const resultado = await llamarMcp(entorno, "/interno/revocar", {
      cuerpo: { grant_id: partes[0], usuario_id: sesion.usuario },
    });
    if (resultado.ok && resultado.respuesta.ok) return new Response(null, { status: 204 });
    return reenviar(resultado, MENSAJE_CONEXION);
  }

  return error(404, MENSAJE_NO_ENCONTRADO);
}
