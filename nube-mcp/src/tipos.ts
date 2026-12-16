// Tipos compartidos del Worker `gastos-mcp`.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

/** Lo que el proveedor OAuth guarda en cada grant y entrega a `/mcp` en `ctx.props`. */
export type PropsMcp = {
  /** UUID del usuario en Supabase. */
  usuario_id: string;
  /** Permisos concedidos al aceptar (`gastos:leer` siempre). */
  permisos: string[];
  /** Nombre de la app conectada, para la bitácora. */
  cliente: string;
};

/** Bindings y variables de `wrangler.jsonc` / `wrangler.produccion.jsonc`. */
export interface Env {
  /** Clientes, grants, tokens, solicitudes de autorización y último uso. */
  OAUTH_KV: KVNamespace;
  /** El Worker `control-gastos` (Service Binding). */
  APP: Fetcher;
  /** Base de la app: ahí está la pantalla de consentimiento `/conectar`. */
  URL_APP: string;
  /** Dirección pública de este Worker (ver `direccion.ts`): emisor OAuth y base del recurso `/mcp`. */
  URL_MCP: string;
  /** Secreto compartido con `control-gastos` (`X-Gastos-Interno`). Sin él, `/interno/*` no existe. */
  MCP_INTERNO?: string;
  /** JWK privada Ed25519 con que se firma el token interno hacia la app. */
  LLAVE_PRIVADA_INTERNA?: string;
  /** Límites por minuto de `/mcp` (Rate Limiting, periodo de 60 s): por app y por usuario. */
  LIMITE_APP_LECTURA: RateLimit;
  LIMITE_APP_ESCRITURA: RateLimit;
  LIMITE_USUARIO_LECTURA: RateLimit;
  LIMITE_USUARIO_ESCRITURA: RateLimit;
  /** Límites por minuto por IP de las rutas públicas sin autenticar (ver `limiteIp.ts`). */
  LIMITE_IP_AUTORIZAR: RateLimit;
  LIMITE_IP_TOKEN: RateLimit;
  /** Lo inyecta `OAuthProvider` en las peticiones que no son de la API. */
  OAUTH_PROVIDER: OAuthHelpers;
}
