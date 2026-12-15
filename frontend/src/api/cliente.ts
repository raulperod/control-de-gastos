/**
 * Cliente HTTP del sistema.
 *
 * La API vive en el mismo origen que la interfaz, así que basta con rutas
 * relativas. Cada petición lleva el token de la sesión de Supabase: sin él, el
 * servidor responde 401.
 */

import { hayExpulsionPendiente } from "../sesion/esperaDeExpulsion";
import { guardarArchivo } from "../utilidades/archivos";

const BASE = "/api";

/** De dónde sale el token de cada petición. Se reemplaza en las pruebas. */
export type ObtenerToken = () => Promise<string | null>;

// Se importa al vuelo para que cargar este módulo no exija la configuración de
// Supabase: las pruebas que solo usan `ErrorApi` o `construirParametros` no la tienen.
// La promesa se guarda para que una ráfaga de peticiones importe una sola vez.
let moduloSupabase: Promise<typeof import("../sesion/clienteSupabase")> | null = null;

const MENSAJE_SESION_NO_VERIFICABLE =
  "No se pudo verificar tu sesión. Intenta de nuevo en un momento.";

/**
 * Supabase no pudo decir si hay sesión: con el token vencido, la renovación
 * falló por la red o porque su servicio no respondió. La sesión sigue guardada
 * y puede renovarse después, así que no es lo mismo que no tener sesión.
 */
export class ErrorSesionNoVerificable extends Error {
  constructor() {
    super(MENSAJE_SESION_NO_VERIFICABLE);
    this.name = "ErrorSesionNoVerificable";
  }
}

const tokenDeSupabase: ObtenerToken = async () => {
  moduloSupabase ??= import("../sesion/clienteSupabase");
  const { clienteSupabase } = await moduloSupabase;
  const { data, error } = await clienteSupabase.auth.getSession();
  if (error) throw new ErrorSesionNoVerificable();
  return data.session?.access_token ?? null;
};

/** Cómo se renueva la sesión ante una 401. Devuelve el token nuevo o `null`. */
export type RenovarSesion = () => Promise<string | null>;

const renovacionDeSupabase: RenovarSesion = async () => {
  moduloSupabase ??= import("../sesion/clienteSupabase");
  const { clienteSupabase } = await moduloSupabase;
  const { data, error } = await clienteSupabase.auth.refreshSession();
  if (error) return null;
  return data.session?.access_token ?? null;
};

// Igual que el backend y el Worker. Esa 401 no es de un token vencido: renovar
// daría otro token con el mismo nivel y la misma respuesta.
const MENSAJE_SIN_SEGUNDO_PASO = "Falta la verificación en dos pasos.";

const MENSAJE_SESION_EN_ESPERA = "Tu sesión expiró. Entra de nuevo para continuar.";

let obtenerToken: ObtenerToken = tokenDeSupabase;
let renovarSesion: RenovarSesion = renovacionDeSupabase;
// Una ráfaga de 401 comparte la misma renovación: Supabase invalida el token de
// renovación al usarlo, así que una segunda llamada simultánea fallaría.
let renovacionEnCurso: Promise<string | null> | null = null;
let oyenteSesionExpirada: (() => void) | null = null;
// El token con el que ya se avisó. Una ráfaga de 401 con la misma sesión avisa
// una sola vez; con otro token (otra sesión o una renovada) se vuelve a avisar.
let tokenYaAvisado: string | undefined = undefined;

/** Cambia la fuente del token; sin argumento vuelve a la de Supabase. */
export function establecerObtenerToken(fuente: ObtenerToken = tokenDeSupabase): void {
  obtenerToken = fuente;
  tokenYaAvisado = undefined;
}

/** Cambia cómo se renueva la sesión; sin argumento vuelve a la de Supabase. */
export function establecerRenovarSesion(fuente: RenovarSesion = renovacionDeSupabase): void {
  renovarSesion = fuente;
  renovacionEnCurso = null;
}

/**
 * El `sub` del token, leído sin verificar: la firma la revisan el Worker y el
 * backend. Aquí solo hace falta saber de quién es.
 */
function sujetoDelToken(token: string): string | null {
  try {
    const carga = token.split(".")[1];
    if (!carga) return null;
    const base64 = carga.replace(/-/g, "+").replace(/_/g, "/");
    const datos: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    const sub = typeof datos === "object" && datos !== null ? (datos as { sub?: unknown }).sub : null;
    return typeof sub === "string" && sub !== "" ? sub : null;
  } catch {
    return null;
  }
}

// Si otra persona entró en este navegador mientras la petición viajaba, el
// token nuevo es suyo: reenviar con él dejaría lo capturado en su cuenta. Sin
// poder leer de quién es cada uno, tampoco se reenvía.
function mismaPersona(fallido: string, nuevo: string): boolean {
  const antes = sujetoDelToken(fallido);
  return antes !== null && antes === sujetoDelToken(nuevo);
}

// Si mientras la petición viajaba ya llegó otro token (otra petición renovó, o
// Supabase lo hizo solo), basta con reenviar con ese.
async function tokenParaReenviar(fallido: string): Promise<string | null> {
  let vigente: string | null = null;
  try {
    vigente = await obtenerToken();
  } catch {
    // Sin saber cuál es el vigente, se intenta renovar.
  }
  if (vigente && vigente !== fallido) return vigente;
  // La espera pudo empezar mientras se leía el token vigente.
  if (hayExpulsionPendiente()) throw new ErrorApi(MENSAJE_SESION_EN_ESPERA, 401);
  return renovarUnaVez();
}

function renovarUnaVez(): Promise<string | null> {
  renovacionEnCurso ??= renovarSesion()
    .catch(() => null)
    .finally(() => {
      renovacionEnCurso = null;
    });
  return renovacionEnCurso;
}

/**
 * Registra quién se entera de que la sesión expiró. Devuelve cómo quitarlo.
 *
 * Hay un solo oyente: registrar otro reemplaza al anterior.
 */
export function alSesionExpirada(oyente: () => void): () => void {
  oyenteSesionExpirada = oyente;
  tokenYaAvisado = undefined;
  return () => {
    if (oyenteSesionExpirada === oyente) oyenteSesionExpirada = null;
  };
}

// Solo se avisa de una 401 a una petición que llevaba token: sin él no hay
// sesión que cerrar, y si la sesión de verdad se fue, Supabase emite SIGNED_OUT
// y la ruta protegida lleva a entrar.
async function avisarSesionExpirada(token: string): Promise<void> {
  if (tokenYaAvisado === token) return;
  // Una 401 que llega tarde con un token ya reemplazado (renovado u otra sesión)
  // no dice nada de la sesión actual; si ni siquiera se sabe cuál es la actual,
  // tampoco hay base para cerrarla.
  let vigente: string | null;
  try {
    vigente = await obtenerToken();
  } catch {
    return;
  }
  if (vigente !== token) return;
  if (tokenYaAvisado === token) return;
  tokenYaAvisado = token;
  oyenteSesionExpirada?.();
}

async function pedir(url: string, opciones: RequestInit = {}): Promise<Response> {
  let token: string | null;
  try {
    token = await obtenerToken();
  } catch {
    // Mandar la petición sin token traería una 401 que expulsaría a la persona
    // con una sesión todavía válida.
    throw new ErrorApi(MENSAJE_SESION_NO_VERIFICABLE, 503);
  }

  let respuesta = await enviar(url, opciones, token);
  if (respuesta.status === 401 && token) {
    const mensaje = await extraerMensaje(respuesta);
    if (mensaje === MENSAJE_SIN_SEGUNDO_PASO) {
      await avisarSesionExpirada(token);
      throw new ErrorApi(mensaje, 401);
    }
    // Si la sesión venció mientras la petición viajaba, ya se sabe que terminó:
    // renovar solo gastaría el token de renovación para un reenvío que no saldría.
    if (hayExpulsionPendiente()) throw new ErrorApi(MENSAJE_SESION_EN_ESPERA, 401);
    // Un token vencido no es una sesión cerrada: se renueva y se reenvía la
    // misma petición. Todos los cuerpos de la API son texto JSON, así que
    // mandarlo dos veces es seguro.
    const renovado = await tokenParaReenviar(token);
    if (!renovado || renovado === token || !mismaPersona(token, renovado)) {
      await avisarSesionExpirada(token);
      throw new ErrorApi(mensaje, 401);
    }
    token = renovado;
    respuesta = await enviar(url, opciones, token);
  }

  if (!respuesta.ok) {
    const error = new ErrorApi(await extraerMensaje(respuesta), respuesta.status);
    if (respuesta.status === 401 && token) await avisarSesionExpirada(token);
    throw error;
  }
  return respuesta;
}

async function enviar(
  url: string,
  opciones: RequestInit,
  token: string | null,
): Promise<Response> {
  // La sesión ya terminó y solo se espera a que la persona deje el formulario:
  // no sale nada, ni con el token viejo ni sin token. Se mira aquí y no al
  // empezar `pedir` porque la espera puede empezar durante la renovación.
  if (hayExpulsionPendiente()) throw new ErrorApi(MENSAJE_SESION_EN_ESPERA, 401);
  const encabezados = new Headers(opciones.headers);
  if (opciones.body && !encabezados.has("Content-Type")) {
    encabezados.set("Content-Type", "application/json");
  }
  if (token) encabezados.set("Authorization", `Bearer ${token}`);

  try {
    return await fetch(url, { ...opciones, headers: encabezados });
  } catch {
    throw new ErrorApi(
      "No hay conexión con el servidor. Revisa tu conexión a internet e intenta de nuevo.",
      0,
    );
  }
}

/** Error de la API con el mensaje en español que devolvió el servidor. */
export class ErrorApi extends Error {
  readonly codigo: number;

  constructor(mensaje: string, codigo: number) {
    super(mensaje);
    this.name = "ErrorApi";
    this.codigo = codigo;
  }
}

/**
 * Si una consulta fallida se vuelve a intentar. Un 401 o un 403 no cambian por
 * insistir: repetirlos solo retrasa el mensaje. Lo demás se intenta una vez más.
 */
export function reintentarConsulta(fallosPrevios: number, error: unknown): boolean {
  if (error instanceof ErrorApi && (error.codigo === 401 || error.codigo === 403)) return false;
  return fallosPrevios < 1;
}

interface DetalleValidacion {
  loc?: (string | number)[];
  msg?: string;
}

async function extraerMensaje(respuesta: Response): Promise<string> {
  try {
    const cuerpo: unknown = await respuesta.json();
    const detalle =
      typeof cuerpo === "object" && cuerpo !== null && "detail" in cuerpo
        ? (cuerpo as { detail: unknown }).detail
        : undefined;

    if (typeof detalle === "string") return detalle;

    // Errores de validación de FastAPI: llegan como lista de problemas por campo.
    if (Array.isArray(detalle)) {
      const mensajes = (detalle as DetalleValidacion[])
        .map((problema) => {
          const campo = problema.loc?.filter((p) => p !== "body").join(" → ");
          const texto = problema.msg?.replace("Value error, ", "") ?? "dato inválido";
          return campo ? `${campo}: ${texto}` : texto;
        })
        .filter(Boolean);
      if (mensajes.length > 0) return mensajes.join(". ");
    }
  } catch {
    // Sin cuerpo JSON: se usa el mensaje genérico de abajo.
  }
  return `No se pudo completar la operación (código ${respuesta.status}). Intenta de nuevo en un momento.`;
}

async function peticion<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
  const respuesta = await pedir(`${BASE}${ruta}`, opciones);
  if (respuesta.status === 204) {
    return undefined as T;
  }
  return (await respuesta.json()) as T;
}

/** Construye la cadena de consulta omitiendo los valores vacíos. */
export function construirParametros(
  parametros: Record<string, unknown> | undefined,
): string {
  if (!parametros) return "";
  const busqueda = new URLSearchParams();

  for (const [clave, valor] of Object.entries(parametros)) {
    if (valor === undefined || valor === null || valor === "") continue;
    if (Array.isArray(valor)) {
      for (const elemento of valor) busqueda.append(clave, String(elemento));
    } else {
      busqueda.append(clave, String(valor));
    }
  }

  const texto = busqueda.toString();
  return texto ? `?${texto}` : "";
}

export const api = {
  obtener: <T>(ruta: string, parametros?: Record<string, unknown>) =>
    peticion<T>(`${ruta}${construirParametros(parametros)}`),

  crear: <T>(ruta: string, cuerpo: unknown) =>
    peticion<T>(ruta, { method: "POST", body: JSON.stringify(cuerpo) }),

  crearConParametros: <T>(ruta: string, parametros?: Record<string, unknown>) =>
    peticion<T>(`${ruta}${construirParametros(parametros)}`, { method: "POST" }),

  reemplazar: <T>(ruta: string, cuerpo: unknown) =>
    peticion<T>(ruta, { method: "PUT", body: JSON.stringify(cuerpo) }),

  eliminar: <T = void>(ruta: string) => peticion<T>(ruta, { method: "DELETE" }),
};

/** Descarga un archivo generado por el servidor. */
export async function descargar(
  ruta: string,
  parametros?: Record<string, unknown>,
): Promise<void> {
  const respuesta = await pedir(`${BASE}${ruta}${construirParametros(parametros)}`);

  const cabecera = respuesta.headers.get("content-disposition") ?? "";
  const coincidencia = /filename="?([^"]+)"?/.exec(cabecera);
  const nombre = coincidencia?.[1] ?? "descarga";

  guardarArchivo(await respuesta.blob(), nombre);
}
