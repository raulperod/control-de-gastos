// Ayudantes de las pruebas: un KV en memoria que respeta la vigencia (según `Date.now()`, que las
// pruebas mueven con `vi.setSystemTime`), limitadores falsos y el `Env` completo. Vive fuera de
// `src/` para que el Worker no lo empaquete.
import type { Env } from "../src/tipos";

export const SECRETO_PRUEBA = "secreto-de-prueba-unitaria";
export const URL_MCP_PRUEBA = "https://mcp.example.com";
export const URL_APP_PRUEBA = "https://gastos.example.com";
/** Usuarios ficticios de Supabase. */
export const USUARIO = "11111111-2222-4333-8444-555555555555";
export const OTRO_USUARIO = "99999999-8888-4777-8666-555555555555";

interface Entrada {
  valor: string;
  /** Segundos Unix en que vence, si vence. */
  vence?: number;
  metadata?: unknown;
}

interface OpcionesPut {
  expirationTtl?: number;
  expiration?: number;
  metadata?: unknown;
}

/** KV en memoria con lo que usa el proveedor: get, put con vigencia y metadatos, delete y list. */
export class KvEnMemoria {
  readonly datos = new Map<string, Entrada>();
  /** Opciones de cada `put`, por llave (la última). */
  readonly opciones = new Map<string, OpcionesPut | undefined>();

  private vigente(llave: string): Entrada | undefined {
    const entrada = this.datos.get(llave);
    if (entrada?.vence !== undefined && entrada.vence * 1000 <= Date.now()) {
      this.datos.delete(llave);
      return undefined;
    }
    return entrada;
  }

  async get(llave: string, opciones?: string | { type?: string }): Promise<unknown> {
    const entrada = this.vigente(llave);
    if (!entrada) return null;
    const tipo = typeof opciones === "string" ? opciones : opciones?.type;
    return tipo === "json" ? JSON.parse(entrada.valor) : entrada.valor;
  }

  async put(llave: string, valor: string, opciones?: OpcionesPut): Promise<void> {
    this.opciones.set(llave, opciones);
    const ahora = Math.floor(Date.now() / 1000);
    const vence = opciones?.expiration ?? (opciones?.expirationTtl ? ahora + opciones.expirationTtl : undefined);
    this.datos.set(llave, { valor, vence, metadata: opciones?.metadata });
  }

  async delete(llave: string): Promise<void> {
    this.datos.delete(llave);
  }

  async list(opciones: { prefix?: string; limit?: number; cursor?: string } = {}) {
    const prefijo = opciones.prefix ?? "";
    const llaves = [...this.datos.keys()].filter((l) => l.startsWith(prefijo) && this.vigente(l)).sort();
    const inicio = opciones.cursor ? Number(opciones.cursor) : 0;
    const limite = opciones.limit ?? 1000;
    const pagina = llaves.slice(inicio, inicio + limite);
    const completa = inicio + limite >= llaves.length;
    return {
      keys: pagina.map((name) => {
        const e = this.datos.get(name)!;
        return { name, expiration: e.vence, metadata: e.metadata };
      }),
      list_complete: completa,
      cursor: completa ? "" : String(inicio + limite),
    };
  }
}

export const LIMITADORES = [
  "LIMITE_APP_LECTURA",
  "LIMITE_APP_ESCRITURA",
  "LIMITE_USUARIO_LECTURA",
  "LIMITE_USUARIO_ESCRITURA",
  "LIMITE_IP_AUTORIZAR",
  "LIMITE_IP_TOKEN",
] as const;

export interface EntornoDePrueba {
  env: Env;
  kv: KvEnMemoria;
  /** «LIMITADOR llave» de cada consulta a un limitador, en orden. */
  limites: string[];
  /** «MÉTODO /ruta» de cada llamada a la app (Service Binding `APP`), en orden. */
  llamadasApp: string[];
  /** Respuestas de la app por «MÉTODO /ruta»; lo demás responde 404. Se pueden agregar después. */
  rutasApp: Record<string, () => Response>;
}

/** `Env` de prueba; `rechazar` lista los limitadores que dicen que no. */
export function entornoDePrueba(rechazar: string[] = []): EntornoDePrueba {
  const kv = new KvEnMemoria();
  const limites: string[] = [];
  const llamadasApp: string[] = [];
  const rutasApp: Record<string, () => Response> = {};
  const limitador = (nombre: string) => ({
    limit: async ({ key }: { key: string }) => {
      limites.push(`${nombre} ${key}`);
      return { success: !rechazar.includes(nombre) };
    },
  });
  const env = {
    OAUTH_KV: kv,
    APP: {
      fetch: async (entrada: RequestInfo, init?: RequestInit) => {
        const peticion = new Request(entrada, init);
        const llamada = `${peticion.method} ${new URL(peticion.url).pathname}`;
        llamadasApp.push(llamada);
        return rutasApp[llamada]?.() ?? new Response("No", { status: 404 });
      },
    },
    URL_APP: URL_APP_PRUEBA,
    URL_MCP: URL_MCP_PRUEBA,
    MCP_INTERNO: SECRETO_PRUEBA,
    ...Object.fromEntries(LIMITADORES.map((n) => [n, limitador(n)])),
  } as unknown as Env;
  return { env, kv, limites, llamadasApp, rutasApp };
}

/** Contexto de ejecución mínimo: las promesas de `waitUntil` se esperan con `pendientes`. */
export function contexto(): ExecutionContext & { pendientes: Promise<unknown>[] } {
  const pendientes: Promise<unknown>[] = [];
  return {
    pendientes,
    props: {},
    waitUntil(p: Promise<unknown>) {
      pendientes.push(p);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext & { pendientes: Promise<unknown>[] };
}
