/** Lo que se le pide a una contraseña nueva antes de mandarla a Supabase. */

/** El mismo mínimo que `minimum_password_length` en `supabase/config.toml`. */
export const LARGO_MINIMO_CONTRASENA = 8;

export const AVISOS_CONTRASENA = {
  corta: `Debe tener al menos ${LARGO_MINIMO_CONTRASENA} caracteres.`,
  noCoinciden: "Las contraseñas no coinciden.",
} as const;

/** El aviso de la contraseña nueva y su repetición, o `null` si están bien. */
export function validarContrasena(nueva: string, repetida: string): string | null {
  if (nueva.length < LARGO_MINIMO_CONTRASENA) return AVISOS_CONTRASENA.corta;
  if (nueva !== repetida) return AVISOS_CONTRASENA.noCoinciden;
  return null;
}
