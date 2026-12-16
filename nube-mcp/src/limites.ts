// Límites por minuto de las herramientas (especificación §9) con los bindings de Rate Limiting.
// Son aproximados por ubicación; no hay tope diario en esta versión.
import type { Env, PropsMcp } from "./tipos";

/** Periodo de todos los limitadores (`simple.period` en wrangler.jsonc). */
export const PERIODO_LIMITE_S = 60;

export type TipoDeUso = "lectura" | "escritura";

/**
 * Cuenta una llamada de `tipo` por app (llave `"<usuario>:<grant>"`) y por usuario (llave
 * `"<usuario>"`). `null` si ambas caben; si no, los segundos para reintentar.
 */
export async function limitar(
  env: Env,
  props: PropsMcp,
  grant: string,
  tipo: TipoDeUso,
): Promise<null | { reintentarEnSeg: number }> {
  const [porApp, porUsuario] =
    tipo === "lectura"
      ? [env.LIMITE_APP_LECTURA, env.LIMITE_USUARIO_LECTURA]
      : [env.LIMITE_APP_ESCRITURA, env.LIMITE_USUARIO_ESCRITURA];
  const [app, usuario] = await Promise.all([
    porApp.limit({ key: `${props.usuario_id}:${grant}` }),
    porUsuario.limit({ key: props.usuario_id }),
  ]);
  return app.success && usuario.success ? null : { reintentarEnSeg: PERIODO_LIMITE_S };
}

/** «Llegaste al límite de uso; intenta de nuevo en N segundos». */
export function mensajeDeLimite(reintentarEnSeg: number): string {
  return `Llegaste al límite de uso; intenta de nuevo en ${reintentarEnSeg} segundos`;
}
