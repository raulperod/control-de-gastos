// Worker `gastos-mcp`: servidor MCP remoto de Control de Gastos, en la dirección de `URL_MCP`
// (fuera de Cloudflare Access). Hace el OAuth 2.1 con `workers-oauth-provider` y atiende `/mcp`;
// la autorización la decide el usuario en la app (`/conectar`), que llega aquí por las rutas
// internas del Service Binding.
//
// Verificación de versiones en npm (Tarea 6, 2026-12-15, `npm view <paquete> version`):
// - `@cloudflare/workers-oauth-provider` 1.4.2 (publicada 2026-12-09), la vigente y la de Kairos.
//   Client ID Metadata Documents (`clientIdMetadataDocumentEnabled`, exige la bandera
//   `global_fetch_strictly_public`), registro dinámico RFC 7591, recurso RFC 8707/9728 con
//   `resourceMetadata.resource`, `revokeGrant`, `listUserGrants`, PKCE S256 y rotación del token
//   de renovación.
// - `agents` 0.37.0 (publicada 2026-12-15; Kairos usa 0.36.0). Su dependencia par exige
//   `@modelcontextprotocol/server` 2.4.0 exacta, igual que la 0.36.
// - `@modelcontextprotocol/server`: la vigente es 2.5.0, pero se fija 2.4.0, la que pide `agents`.
// - `zod` 4.6.7, la vigente y la de Kairos.
// `createMcpHandler` de `agents/mcp/server` es sin estado (Tarea 8): sirve la revisión 2026-07-28 y,
// en el mismo endpoint, a los clientes de 2025 (`legacy: "stateless"`).
import { OAuthProvider, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider";
import { PERMISOS, autorizar, grantDelToken } from "./autorizacion";
import { emisor, recurso } from "./direccion";
import { anotarUso, atenderInterno, esRutaInterna } from "./interno";
import { limitarPorIp } from "./limiteIp";
import { atenderMcp } from "./servidor";
import type { Env, PropsMcp } from "./tipos";

const HORA_S = 60 * 60;
const DIA_S = 24 * HORA_S;

/** Rutas que no son de la API protegida: autorización y rutas internas. */
const manejadorPorOmision: ExportedHandler<Env> = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (esRutaInterna(pathname)) return atenderInterno(request, env);
    if (request.method === "GET" && pathname === "/autorizar") return autorizar(request, env);
    return new Response("No encontrado", { status: 404 });
  },
};

/**
 * `/mcp` con token válido: el proveedor ya respondió 401 a la petición sin token o con uno
 * inválido, vencido, revocado o de otra audiencia, y dejó la conexión en `ctx.props`. El uso se
 * anota aparte, sin retrasar la respuesta.
 */
const manejadorMcp = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const props = (ctx as ExecutionContext & { props: PropsMcp }).props;
    const grant = grantDelToken(request.headers.get("Authorization"));
    if (grant) {
      ctx.waitUntil(
        anotarUso(env, props.usuario_id, grant).catch((error) => console.error("mcp: no se pudo anotar el uso", error)),
      );
    }
    return atenderMcp(request, env, ctx);
  },
};

/**
 * Configuración del proveedor (especificación §4): el recurso, audiencia de todo token, es
 * `<URL_MCP>/mcp` y el emisor, este mismo Worker.
 */
export function opcionesDelProveedor(env: Pick<Env, "URL_MCP">): OAuthProviderOptions<Env> {
  return {
    apiRoute: "/mcp",
    apiHandler: manejadorMcp,
    defaultHandler: manejadorPorOmision,
    authorizeEndpoint: "/autorizar",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/registro",
    scopesSupported: PERMISOS,
    resourceMetadata: { resource: recurso(env), authorization_servers: [emisor(env)] },
    // Se piden los tres de entrada (también los anuncia el desafío del 401); al aceptar, el
    // usuario puede negar escribir y borrar.
    requiredScopes: PERMISOS,
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: HORA_S,
    refreshTokenTTL: 30 * DIA_S,
  };
}

/** El proveedor se crea una vez por dirección: `URL_MCP` llega con la primera petición. */
let proveedorActual: { direccion: string; proveedor: OAuthProvider<Env> } | undefined;

function proveedorDe(env: Env): OAuthProvider<Env> {
  const direccion = emisor(env);
  if (proveedorActual?.direccion !== direccion) {
    proveedorActual = { direccion, proveedor: new OAuthProvider<Env>(opcionesDelProveedor(env)) };
  }
  return proveedorActual.proveedor;
}

/** Antes del proveedor: los límites por IP de las rutas públicas (sin tocar KV). */
export default {
  async fetch(request, env, ctx) {
    return (await limitarPorIp(request, env)) ?? proveedorDe(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
