// Tipos compartidos del Worker `gastos-mcp`.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { z } from "zod";
import type { RespuestaApp } from "./app";
import type { OpcionesDeResolucion, TipoDeNombre } from "./nombres";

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

/** Permiso y limitadores que usa una herramienta. */
export type TipoDeHerramienta = "lectura" | "escritura" | "borrado";

/** Anotaciones MCP de una herramienta (especificación §7). */
export interface Anotaciones {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: false;
}

/** Lo que responde una herramienta: texto compacto y, si hay, los datos con sus `*_centavos`. */
export type Resultado = { texto: string; datos?: Record<string, unknown> };

/** La conexión y el nombre de la herramienta ya puestos. */
export interface ContextoHerramienta {
  /** `pedirApp` (ver `app.ts`). */
  pedir(metodo: string, ruta: string, cuerpo?: unknown): Promise<RespuestaApp>;
  /** `resolver` (ver `nombres.ts`): id de una tarjeta, cuenta, etc. dada por id o por nombre. */
  resolver(tipo: TipoDeNombre, valor: number | string, opciones?: OpcionesDeResolucion): Promise<number>;
}

/** Una herramienta MCP: su esquema de entrada y lo que hace con la app. */
export interface Herramienta<E extends z.ZodObject = z.ZodObject> {
  nombre: string;
  tipo: TipoDeHerramienta;
  descripcion: string;
  esquema: E;
  anotaciones: Anotaciones;
  /** Los errores para el agente se lanzan como `ErrorDeHerramienta`. */
  ejecutar(contexto: ContextoHerramienta, args: z.infer<E>): Promise<Resultado>;
}
