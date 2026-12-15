/**
 * El nivel de la sesión, leído sin hablar con Supabase.
 *
 * `getAuthenticatorAssuranceLevel()` no se puede llamar desde
 * `onAuthStateChange`: las dos esperan el mismo candado y se bloquean. Esto hace
 * lo mismo que la biblioteca, sin red ni candado. El token no se verifica aquí:
 * el Worker y el backend lo hacen, y son quienes deciden qué se puede ver.
 */

import type { Session } from "@supabase/supabase-js";

export type Nivel = "aal1" | "aal2";

export function nivelDeSesion(sesion: Session): { actual: Nivel; siguiente: Nivel } {
  const actual = aalDelToken(sesion.access_token);
  const factores = sesion.user.factors ?? [];
  const tieneVerificado = factores.some((factor) => factor.status === "verified");
  return { actual, siguiente: tieneVerificado ? "aal2" : "aal1" };
}

function aalDelToken(token: string): Nivel {
  try {
    const carga = token.split(".")[1];
    if (!carga) return "aal1";
    const base64 = carga.replace(/-/g, "+").replace(/_/g, "/");
    const datos: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    const aal = typeof datos === "object" && datos !== null ? (datos as { aal?: unknown }).aal : null;
    return aal === "aal2" ? "aal2" : "aal1";
  } catch {
    return "aal1";
  }
}
