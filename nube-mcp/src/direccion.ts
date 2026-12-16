// La dirección pública de este Worker sale de la variable `URL_MCP` (wrangler.jsonc), no del
// código: de ella dependen el emisor OAuth, el recurso (audiencia) de los tokens y sus metadatos.
import type { Env } from "./tipos";

/**
 * `URL_MCP` sin barra final, por ejemplo `https://mcp-gastos.raulperod.com`. Es el emisor OAuth.
 * Lanza si falta: sin ella no hay recurso al que atar los tokens.
 */
export function emisor(env: Pick<Env, "URL_MCP">): string {
  const base = (env.URL_MCP ?? "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("falta URL_MCP");
  return base;
}

/** Recurso protegido y audiencia de todo token: `<URL_MCP>/mcp`. */
export function recurso(env: Pick<Env, "URL_MCP">): string {
  return `${emisor(env)}/mcp`;
}

/** Metadatos del recurso protegido (RFC 9728), los mismos que anuncia el proveedor OAuth. */
export function metadatosDelRecurso(env: Pick<Env, "URL_MCP">): string {
  return `${emisor(env)}/.well-known/oauth-protected-resource/mcp`;
}
