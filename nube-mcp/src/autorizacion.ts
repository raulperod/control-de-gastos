// Autorización de `gastos-mcp`: `GET /autorizar` valida la petición OAuth, la guarda en KV y manda
// al navegador a la pantalla de consentimiento de la app (`/conectar`). La decisión llega después
// por `/interno/decidir` (ver `interno.ts`).
//
// Solo importa tipos del proveedor: las funciones puras no dependen de `cloudflare:workers`.
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./tipos";

export const PERMISO_LEER = "gastos:leer";
/** Permisos que este servidor concede, en su orden fijo. Leer va siempre. */
export const PERMISOS = [PERMISO_LEER, "gastos:escribir", "gastos:borrar"];
/** Una solicitud de autorización vence a los 10 minutos. */
export const VIGENCIA_SOLICITUD_S = 600;

/** Lo que se guarda en `solicitud:<id>` mientras el usuario decide. */
export interface SolicitudGuardada {
  authRequest: AuthRequest;
  cliente: { nombre: string; redirect_uri: string };
  /** Instante ISO UTC en que vence (la llave de KV vence a la vez). */
  vence_en: string;
}

// ── Funciones puras ─────────────────────────────────────────────────────────────────────────────

/** Llave de KV de una solicitud de autorización. */
export function llaveDeSolicitud(id: string): string {
  return `solicitud:${id}`;
}

/** `<URL_APP>/conectar?solicitud=<id>`: la pantalla de consentimiento de la solicitud. */
export function urlDeConsentimiento(urlApp: string, solicitud: string): string {
  return `${urlApp.trim().replace(/\/+$/, "")}/conectar?solicitud=${encodeURIComponent(solicitud)}`;
}

/**
 * Redirección de error OAuth a la app de IA (RFC 6749 §4.1.2.1) con el `state` y el emisor
 * (`iss`, RFC 9207). Solo con una `redirect_uri` que el proveedor ya validó.
 */
export function redireccionConError(
  codigo: string,
  redirectUri: string,
  state: string,
  emisor?: string,
  descripcion?: string,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", codigo);
  if (descripcion) url.searchParams.set("error_description", descripcion);
  if (state) url.searchParams.set("state", state);
  if (emisor) url.searchParams.set("iss", emisor);
  return url.toString();
}

/** El usuario rechazó: `error=access_denied` con el `state` de la app de IA. */
export function redireccionDeRechazo(redirectUri: string, state: string, emisor?: string): string {
  return redireccionConError("access_denied", redirectUri, state, emisor);
}

/** 127.0.0.0/8, `::1` y `localhost`: los anfitriones loopback de RFC 8252 §7.3, como el proveedor. */
function esLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host === "::1" || host === "[::1]") return true;
  const ipv4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return ipv4 !== null && ipv4.slice(1).every((octeto) => Number(octeto) <= 255);
}

/**
 * `true` si `pedida` es una de las redirecciones registradas con la regla del proveedor: igual
 * exacta, o en loopback (RFC 8252 §7.3) con el mismo protocolo, anfitrión, ruta y consulta y
 * cualquier puerto, porque las apps nativas abren un puerto libre en cada conexión.
 */
export function redireccionRegistrada(pedida: string, registradas: string[]): boolean {
  return registradas.some((registrada) => {
    if (pedida === registrada) return true;
    try {
      const a = new URL(pedida);
      const b = new URL(registrada);
      return (
        esLoopback(a.hostname) &&
        esLoopback(b.hostname) &&
        a.protocol === b.protocol &&
        a.hostname === b.hostname &&
        a.pathname === b.pathname &&
        a.search === b.search
      );
    } catch {
      return false;
    }
  });
}

/**
 * El id del grant de un encabezado `Authorization: Bearer <token>`. El proveedor emite sus tokens
 * con la forma `usuario:grant:secreto` (documentada en su configuración avanzada) y no expone el
 * grant en `ctx.props`. `null` si el encabezado no tiene esa forma.
 */
export function grantDelToken(authorization: string | null): string | null {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? "")?.[1];
  const partes = token?.split(":") ?? [];
  return partes.length === 3 && /^[A-Za-z0-9_-]+$/.test(partes[1]) ? partes[1] : null;
}

/**
 * Permisos pedidos que la pantalla de consentimiento muestra: solo los conocidos, en orden fijo y
 * con leer siempre. Si la app de IA no pidió ninguno conocido, se ofrecen los tres.
 */
export function permisosPedidos(pedidos: string[]): string[] {
  const conocidos = PERMISOS.filter((p) => pedidos.includes(p));
  if (conocidos.length === 0) return [...PERMISOS];
  return PERMISOS.filter((p) => p === PERMISO_LEER || conocidos.includes(p));
}

/** Lo concedido: lo pedido que el usuario aceptó, en orden fijo y con leer siempre. */
export function permisosConcedidos(pedidos: string[], aceptados: string[]): string[] {
  return PERMISOS.filter((p) => p === PERMISO_LEER || (pedidos.includes(p) && aceptados.includes(p)));
}

/** Instante ISO UTC sin milisegundos (`AAAA-MM-DDTHH:MM:SSZ`). */
export function instante(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

/** Id de una solicitud: 32 bytes aleatorios en base64url sin relleno. */
export function idAleatorio(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ── Ruta ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `GET /autorizar`: valida la petición OAuth (cliente, redirección, PKCE, `resource`), guarda la
 * solicitud 10 minutos y manda al navegador a la app. Una petición inválida con redirección ya
 * validada vuelve a la app de IA con el error; sin ella, página de error.
 */
export async function autorizar(request: Request, env: Env): Promise<Response> {
  let peticion: AuthRequest;
  try {
    peticion = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (error) {
    return errorDePeticion(error);
  }
  // El proveedor ya exige PKCE S256 a los clientes públicos; aquí también a los confidenciales.
  if (!peticion.codeChallenge || peticion.codeChallengeMethod !== "S256") {
    return redirigir(
      redireccionConError("invalid_request", peticion.redirectUri, peticion.state, peticion.issuer, "PKCE con S256 es obligatorio"),
    );
  }
  let nombre: string;
  try {
    const cliente = await env.OAUTH_PROVIDER.lookupClient(peticion.clientId);
    if (!cliente) return paginaDeError("La app de IA no está registrada.");
    nombre = cliente.clientName?.trim() || peticion.clientId;
  } catch (error) {
    console.error("mcp: no se pudo resolver el cliente", error);
    return paginaDeError("No se pudieron leer los datos de la app de IA. Intenta de nuevo.");
  }
  const id = idAleatorio();
  const solicitud: SolicitudGuardada = {
    authRequest: peticion,
    cliente: { nombre, redirect_uri: peticion.redirectUri },
    vence_en: instante(Date.now() + VIGENCIA_SOLICITUD_S * 1000),
  };
  await env.OAUTH_KV.put(llaveDeSolicitud(id), JSON.stringify(solicitud), { expirationTtl: VIGENCIA_SOLICITUD_S });
  return redirigir(urlDeConsentimiento(env.URL_APP, id));
}

// ── Respuestas ──────────────────────────────────────────────────────────────────────────────────

function redirigir(destino: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: destino, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

/**
 * Error de `parseAuthRequest`: con `redirectTo` (la redirección ya se validó) vuelve a la app de
 * IA; sin él, página local.
 */
function errorDePeticion(error: unknown): Response {
  if (error instanceof Error && error.name === "AuthorizationError") {
    const { redirectTo, description } = error as Error & { redirectTo?: string; description?: string };
    if (redirectTo) return redirigir(redirectTo);
    return paginaDeError(`La app de IA envió una solicitud de conexión no válida: ${description ?? error.message}`);
  }
  console.error("mcp: solicitud de autorización ilegible", error);
  return paginaDeError("La app de IA envió una solicitud de conexión no válida.");
}

function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Página de error (400 por omisión) sin redirección ni recursos externos. */
export function paginaDeError(mensaje: string, estado = 400): Response {
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>No se pudo conectar · Control de Gastos</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         font: 400 1rem/1.5 system-ui, "Segoe UI", Roboto, Arial, sans-serif; }
  main { max-width: 32rem; margin: 24px; padding: 32px; border-radius: 6px;
         border: 1px solid rgb(180 35 24 / 0.45); background: rgb(180 35 24 / 0.06); }
  h1 { margin: 0 0 12px; font-size: 1.25rem; line-height: 1.2; }
  p { margin: 0; }
</style>
</head>
<body>
<main>
<h1>Error: no se pudo conectar la app</h1>
<p>${escapar(mensaje)}</p>
</main>
</body>
</html>`;
  return new Response(html, {
    status: estado,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}
