// Límites por IP de las rutas públicas sin autenticar: `/autorizar`, `/registro` y `/token`. Se
// cuentan antes de que el proveedor OAuth toque KV, para que nadie agote sus cuotas. Son
// aproximados y por ubicación (Rate Limiting de `wrangler.jsonc`).
import { paginaDeError } from "./autorizacion";
import type { Env } from "./tipos";

/** Periodo de todos los limitadores (`simple.period` en wrangler.jsonc). */
export const PERIODO_LIMITE_S = 60;

/** Llave de la IP cuando falta `CF-Connecting-IP` (en Cloudflare siempre llega). */
export const IP_DESCONOCIDA = "desconocida";

interface RutaLimitada {
  limitador: "LIMITE_IP_AUTORIZAR" | "LIMITE_IP_TOKEN";
  /** Ruta que lee una máquina (error JSON) o que abre el navegador (página). */
  json: boolean;
}

/** Cada ruta lleva su propia cuenta (la llave incluye la ruta). */
const RUTAS: Record<string, RutaLimitada> = {
  "/autorizar": { limitador: "LIMITE_IP_AUTORIZAR", json: false },
  "/registro": { limitador: "LIMITE_IP_AUTORIZAR", json: true },
  "/token": { limitador: "LIMITE_IP_TOKEN", json: true },
};

/** «Llegaste al límite de uso; intenta de nuevo en N segundos.» */
export function mensajeDeLimite(segundos: number): string {
  return `Llegaste al límite de uso; intenta de nuevo en ${segundos} segundos.`;
}

/**
 * Cuenta la petición por `"<ruta>:<IP>"` si es de una ruta limitada. `null` si cabe (o no se
 * limita); si no, la respuesta 429 con `Retry-After`. El preflight `OPTIONS` no cuenta.
 */
export async function limitarPorIp(request: Request, env: Env): Promise<Response | null> {
  if (request.method === "OPTIONS") return null;
  const { pathname } = new URL(request.url);
  const ruta = Object.hasOwn(RUTAS, pathname) ? RUTAS[pathname] : undefined;
  if (!ruta) return null;
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || IP_DESCONOCIDA;
  const { success } = await env[ruta.limitador].limit({ key: `${pathname}:${ip}` });
  if (success) return null;
  const mensaje = mensajeDeLimite(PERIODO_LIMITE_S);
  if (ruta.json) {
    return Response.json(
      { error: "slow_down", error_description: mensaje },
      { status: 429, headers: { "Retry-After": String(PERIODO_LIMITE_S), "Cache-Control": "no-store" } },
    );
  }
  const pagina = paginaDeError(mensaje, 429);
  pagina.headers.set("Retry-After", String(PERIODO_LIMITE_S));
  return pagina;
}
