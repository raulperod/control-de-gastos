// Rutas internas de `gastos-mcp`, que solo llama `control-gastos` por su Service Binding con el
// secreto compartido `MCP_INTERNO`. Sin el secreto correcto no existen: 404.
import {
  PERMISOS,
  instante,
  llaveDeSolicitud,
  permisosConcedidos,
  permisosPedidos,
  redireccionDeRechazo,
  redireccionRegistrada,
  type SolicitudGuardada,
} from "./autorizacion";
import type { Env, PropsMcp } from "./tipos";

/**
 * Host con que `control-gastos` llama por el Service Binding (`ORIGEN_INTERNO` de
 * `nube/src/conexiones.ts`; deben coincidir). No existe en DNS: una petición de internet llega con el
 * host público (`URL_MCP`) y nunca con este.
 */
export const HOST_INTERNO = "gastos-mcp.interno";

/** Encabezado con el secreto compartido, el mismo que envía `control-gastos`. */
export const ENCABEZADO_INTERNO = "X-Gastos-Interno";
/** El último uso de un grant se escribe como mucho una vez por hora (regla 8 de costos). */
export const INTERVALO_USO_S = 60 * 60;
/** La marca de último uso dura lo que el token de renovación: sin uso en ese plazo, el grant muere. */
const VIGENCIA_USO_S = 30 * 24 * 60 * 60;

/** UUID de Supabase, en minúsculas como lo emite. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Ids del proveedor y de las solicitudes: sin `:` ni otros separadores de llaves de KV. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * `true` si `recibido` es el secreto esperado. Compara los SHA-256 de ambos en tiempo constante;
 * sin secreto configurado, nunca.
 */
export async function secretoValido(recibido: string | null, esperado: string | undefined): Promise<boolean> {
  if (!esperado || recibido === null) return false;
  const [a, b] = await Promise.all([resumen(recibido), resumen(esperado)]);
  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a[i] ^ b[i];
  return diferencia === 0;
}

async function resumen(texto: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
}

/** `true` si la ruta es interna (`/interno/...`). */
export function esRutaInterna(pathname: string): boolean {
  return pathname === "/interno" || pathname.startsWith("/interno/");
}

function llaveDeUso(usuario: string, grant: string): string {
  return `uso:${usuario}:${grant}`;
}

/** Anota el último uso del grant, salvo que la marca guardada tenga menos de una hora. */
export async function anotarUso(env: Env, usuario: string, grant: string): Promise<void> {
  const llave = llaveDeUso(usuario, grant);
  const guardado = await env.OAUTH_KV.get(llave);
  const ahora = Date.now();
  if (guardado !== null && ahora - Date.parse(guardado) <= INTERVALO_USO_S * 1000) return;
  await env.OAUTH_KV.put(llave, instante(ahora), { expirationTtl: VIGENCIA_USO_S });
}

/**
 * Atiende `/interno/*` solo por el host del Service Binding y tras comprobar el secreto. Por el
 * host público la ruta no existe aunque traiga el secreto. No se usa `CF-Connecting-IP`: no está
 * garantizado que una petición por binding llegue sin él.
 */
export async function atenderInterno(request: Request, env: Env): Promise<Response> {
  if (new URL(request.url).hostname !== HOST_INTERNO) return noEncontrado();
  if (!(await secretoValido(request.headers.get(ENCABEZADO_INTERNO), env.MCP_INTERNO))) return noEncontrado();
  const url = new URL(request.url);
  const rutas: Record<string, [string, () => Promise<Response>]> = {
    "/interno/solicitud": ["GET", () => solicitud(env, url.searchParams.get("id"))],
    "/interno/conexiones": ["GET", () => conexiones(env, url.searchParams.get("usuario_id"))],
    "/interno/decidir": ["POST", async () => decidir(env, await leerJson(request))],
    "/interno/revocar": ["POST", async () => revocar(env, await leerJson(request))],
  };
  const ruta = Object.hasOwn(rutas, url.pathname) ? rutas[url.pathname] : undefined;
  if (!ruta) return noEncontrado();
  if (request.method !== ruta[0]) {
    return new Response("Método no permitido", { status: 405, headers: { Allow: ruta[0] } });
  }
  try {
    return await ruta[1]();
  } catch (error) {
    if (error instanceof CuerpoInvalido) return errorDeDatos("El cuerpo no es JSON");
    throw error;
  }
}

class CuerpoInvalido extends Error {}

async function leerJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const cuerpo: unknown = await request.json();
    if (cuerpo && typeof cuerpo === "object" && !Array.isArray(cuerpo)) return cuerpo as Record<string, unknown>;
  } catch {
    // Se informa abajo.
  }
  throw new CuerpoInvalido();
}

async function leerSolicitud(env: Env, id: string): Promise<SolicitudGuardada | null> {
  if (!ID.test(id)) return null;
  const guardada = await env.OAUTH_KV.get<SolicitudGuardada>(llaveDeSolicitud(id), { type: "json" });
  // KV borra la llave al vencer, pero no al segundo: la fecha guardada manda.
  if (!guardada || Date.parse(guardada.vence_en) <= Date.now()) return null;
  return guardada;
}

/** `GET /interno/solicitud?id=` → `{id, client_id, cliente, permisos, vence_en}`; inexistente o vencida → 404. */
async function solicitud(env: Env, id: string | null): Promise<Response> {
  const guardada = id === null ? null : await leerSolicitud(env, id);
  if (!guardada || id === null) return noEncontrado();
  return json({
    id,
    client_id: guardada.authRequest.clientId,
    cliente: guardada.cliente,
    permisos: permisosPedidos(guardada.authRequest.scope),
    vence_en: guardada.vence_en,
  });
}

/**
 * `POST /interno/decidir {solicitud, usuario_id, permisos, aceptar}` → `{redireccion}`. La solicitud
 * se borra antes de completar: no se puede decidir dos veces.
 */
async function decidir(env: Env, cuerpo: Record<string, unknown>): Promise<Response> {
  const { solicitud: id, usuario_id, permisos, aceptar } = cuerpo;
  if (
    typeof id !== "string" ||
    typeof usuario_id !== "string" ||
    !UUID.test(usuario_id) ||
    !Array.isArray(permisos) ||
    !permisos.every((p) => typeof p === "string") ||
    typeof aceptar !== "boolean"
  ) {
    return errorDeDatos("Faltan solicitud, usuario_id, permisos o aceptar válidos");
  }
  // Leer y borrar no es atómico: dos decisiones simultáneas podrían leer la misma solicitud. Se
  // acepta porque solo llama `control-gastos` con la sesión del usuario y el secreto, el código que
  // resulta es de un solo uso y `revokeExistingGrants` deja un único grant por app y usuario.
  const guardada = await leerSolicitud(env, id);
  if (!guardada) return noEncontrado();
  await env.OAUTH_KV.delete(llaveDeSolicitud(id));
  const peticion = guardada.authRequest;

  try {
    if (!aceptar) {
      // La redirección se validó al pedir la autorización; antes de usarla otra vez se comprueba
      // que el cliente siga registrado con ella (pudo borrarse en estos minutos).
      const cliente = await env.OAUTH_PROVIDER.lookupClient(peticion.clientId);
      if (!cliente || !redireccionRegistrada(peticion.redirectUri, cliente.redirectUris)) return noEncontrado();
      return json({ redireccion: redireccionDeRechazo(peticion.redirectUri, peticion.state, peticion.issuer) });
    }

    const concedidos = permisosConcedidos(permisosPedidos(peticion.scope), permisos as string[]);
    const props: PropsMcp = { usuario_id, permisos: concedidos, cliente: guardada.cliente.nombre };
    const previos = (await todosLosGrants(env, usuario_id)).filter((g) => g.clientId === peticion.clientId);
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: peticion,
      userId: usuario_id,
      scope: concedidos,
      props,
      metadata: { cliente: guardada.cliente.nombre },
      // Una app, una conexión por usuario: también con Client ID Metadata Documents.
      revokeExistingGrants: true,
    });
    await Promise.all(previos.map((g) => env.OAUTH_KV.delete(llaveDeUso(usuario_id, g.id))));
    return json({ redireccion: redirectTo });
  } catch (error) {
    console.error("mcp: no se pudo completar la decisión", error);
    return Response.json(
      { detail: "No se pudo completar la conexión. Vuelve a intentarlo desde tu app." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}

/** `GET /interno/conexiones?usuario_id=` → `[{grant_id, cliente, permisos, creada_en, ultimo_uso}]`. */
async function conexiones(env: Env, usuario: string | null): Promise<Response> {
  if (usuario === null || !UUID.test(usuario)) return errorDeDatos("Falta un usuario_id válido");
  const grants = await todosLosGrants(env, usuario);
  const lista = await Promise.all(
    grants.map(async (g) => ({
      grant_id: g.id,
      cliente: typeof g.metadata?.cliente === "string" ? g.metadata.cliente : g.clientId,
      permisos: PERMISOS.filter((p) => g.scope.includes(p)),
      creada_en: instante(g.createdAt * 1000),
      ultimo_uso: await env.OAUTH_KV.get(llaveDeUso(usuario, g.id)),
    })),
  );
  return json(lista);
}

async function todosLosGrants(env: Env, usuario: string) {
  const grants = [];
  let cursor: string | undefined;
  do {
    const pagina = await env.OAUTH_PROVIDER.listUserGrants(usuario, { cursor });
    grants.push(...pagina.items);
    cursor = pagina.cursor;
  } while (cursor);
  return grants;
}

/** `POST /interno/revocar {grant_id, usuario_id}`: borra el grant y sus tokens → 204; ajeno o inexistente → 404. */
async function revocar(env: Env, cuerpo: Record<string, unknown>): Promise<Response> {
  const { grant_id, usuario_id } = cuerpo;
  if (typeof grant_id !== "string" || !ID.test(grant_id) || typeof usuario_id !== "string" || !UUID.test(usuario_id)) {
    return errorDeDatos("Faltan grant_id o usuario_id válidos");
  }
  const grants = await todosLosGrants(env, usuario_id);
  if (!grants.some((g) => g.id === grant_id)) return noEncontrado();
  await env.OAUTH_PROVIDER.revokeGrant(grant_id, usuario_id);
  await env.OAUTH_KV.delete(llaveDeUso(usuario_id, grant_id));
  return new Response(null, { status: 204 });
}

function json(datos: unknown): Response {
  return Response.json(datos, { headers: { "Cache-Control": "no-store" } });
}

function errorDeDatos(mensaje: string): Response {
  return new Response(mensaje, { status: 400 });
}

function noEncontrado(): Response {
  return new Response("No encontrado", { status: 404 });
}
