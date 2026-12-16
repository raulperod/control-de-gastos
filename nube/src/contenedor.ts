import { Container } from "@cloudflare/containers";
import { DORMIR_TRAS, ESPERA_ARRANQUE_MS, PUERTO_CONTENEDOR } from "./ajustesContenedor";

export interface VariablesDelContenedor {
  FINANZAS_URL_BASE_DATOS: string;
  FINANZAS_SUPABASE_URL: string;
  FINANZAS_URL_LLAVES?: string;
  FINANZAS_LLAVE_PUBLICA_MCP?: string;
}

export function variablesDe(env: VariablesDelContenedor): Record<string, string> {
  const variables: Record<string, string> = {
    FINANZAS_URL_BASE_DATOS: env.FINANZAS_URL_BASE_DATOS,
    FINANZAS_SUPABASE_URL: env.FINANZAS_SUPABASE_URL,
  };
  if (env.FINANZAS_URL_LLAVES) variables.FINANZAS_URL_LLAVES = env.FINANZAS_URL_LLAVES;
  if (env.FINANZAS_LLAVE_PUBLICA_MCP) variables.FINANZAS_LLAVE_PUBLICA_MCP = env.FINANZAS_LLAVE_PUBLICA_MCP;
  return variables;
}

export class ContenedorApi extends Container<VariablesDelContenedor> {
  defaultPort = PUERTO_CONTENEDOR;
  sleepAfter = DORMIR_TRAS;
  // Alcanza Postgres y el JWKS de Supabase.
  enableInternet = true;

  constructor(ctx: ConstructorParameters<typeof Container>[0], env: VariablesDelContenedor) {
    super(ctx, env);
    this.envVars = variablesDe(env);
  }

  // `containerFetch` espera 20 s fijos y no deja cambiarlo; se arranca antes con plazo propio.
  // Si el arranque falla se responde con el texto de la librería: el Worker sabe así que la
  // petición no llegó al backend y marca su 503 (una excepción no lo distinguiría).
  override async fetch(peticion: Request): Promise<Response> {
    // Como la librería: tras reiniciar el objeto, el estado guardado puede seguir sano con el contenedor apagado.
    if (!this.ctx.container?.running || (await this.getState()).status !== "healthy") {
      try {
        await this.startAndWaitForPorts({
          ports: PUERTO_CONTENEDOR,
          cancellationOptions: { portReadyTimeoutMS: ESPERA_ARRANQUE_MS },
        });
      } catch (error) {
        console.error("Falla del contenedor:", error instanceof Error ? error.message : "error desconocido");
        return new Response("Failed to start container", { status: 500 });
      }
    }
    return super.fetch(peticion);
  }

  // El error puede arrastrar la cadena de conexión: solo se registra el mensaje.
  override onError(error: unknown): never {
    const mensaje = error instanceof Error ? error.message : "error desconocido";
    console.error("Falla del contenedor:", mensaje);
    throw error;
  }
}
