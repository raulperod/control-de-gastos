/**
 * De qué correo viene la persona que abre la aplicación.
 *
 * Una invitación mandada desde el tablero de Supabase lleva a la raíz del sitio,
 * no a `/definir-contrasena`: hay que reconocerla en cualquier ruta. Con el
 * flujo implícito —el de este cliente— Supabase redirige con los datos en el
 * fragmento (`#access_token=…&type=invite`); un enlace vencido o ya usado llega
 * con `#error=…&error_code=otp_expired`. Se mira también la búsqueda porque
 * ahí los pone un enlace con `token_hash`.
 *
 * Un código de PKCE (`?code=`) no dice de qué tipo es: para la recuperación,
 * Supabase avisa con el evento `PASSWORD_RECOVERY`.
 */

export type EnlaceDeCorreo = "invitacion" | "recuperacion" | "invalido";

/**
 * Un enlace de correo y de quién es.
 *
 * Que la dirección diga `type=invite` no basta: si Supabase no logra recoger la
 * sesión del enlace —sin red, o un enlace viejo que se vuelve a abrir— conserva
 * la que ya había en el navegador, que puede ser de otra persona, y se le
 * ofrecería cambiarle la contraseña a ella. Por eso el enlace guarda el usuario
 * de su token y solo vale cuando la sesión que llega es de ese usuario.
 */
export interface EnlacePendiente {
  tipo: EnlaceDeCorreo;
  /** El `sub` del token del enlace; `null` si no trae uno legible. */
  usuario: string | null;
  /** Ya se comparó con la sesión que llegó. */
  confirmado: boolean;
}

export function enlaceDeCorreo(direccion: string): EnlaceDeCorreo | null {
  const tipo = parametrosDe(direccion);
  if (tipo.has("error") || tipo.has("error_code")) return "invalido";
  switch (tipo.get("type")) {
    case "invite":
      return "invitacion";
    case "recovery":
      return "recuperacion";
    default:
      return null;
  }
}

/** El enlace con que se abrió la aplicación, todavía sin comparar con la sesión. */
export function enlacePendienteDe(direccion: string): EnlacePendiente | null {
  const tipo = enlaceDeCorreo(direccion);
  if (!tipo) return null;
  const token = parametrosDe(direccion).get("access_token");
  return {
    tipo,
    usuario: tipo === "invalido" || !token ? null : usuarioDelToken(token),
    confirmado: tipo === "invalido",
  };
}

/**
 * El enlace frente a la primera sesión que llega: vale si es de su mismo
 * usuario; si no, es un enlace que no se pudo usar.
 */
export function confirmarEnlace(
  pendiente: EnlacePendiente | null,
  usuarioDeLaSesion: string | null,
): EnlacePendiente | null {
  if (!pendiente || pendiente.confirmado) return pendiente;
  if (pendiente.usuario !== null && pendiente.usuario === usuarioDeLaSesion) {
    return { ...pendiente, confirmado: true };
  }
  return { tipo: "invalido", usuario: null, confirmado: true };
}

/**
 * El `sub` de un JWT, sin verificar la firma: solo sirve para emparejar el
 * enlace con la sesión que Supabase ya verificó, nunca para autorizar nada.
 */
export function usuarioDelToken(token: string): string | null {
  try {
    const carga = token.split(".")[1];
    if (!carga) return null;
    const base64 = carga.replace(/-/g, "+").replace(/_/g, "/");
    const datos: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    const sub = typeof datos === "object" && datos !== null ? (datos as { sub?: unknown }).sub : null;
    return typeof sub === "string" && sub !== "" ? sub : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------- entre recargas

/*
  Si la persona recarga antes de guardar su contraseña, Supabase ya limpió la
  dirección y el enlace se perdería: entraría al Panel sin contraseña. Se guarda
  en `sessionStorage`, que muere con la pestaña, y solo una vez confirmado.
*/
const CLAVE_ALMACEN = "control-gastos.enlace-pendiente";

/** El enlace guardado antes de recargar; vuelve sin confirmar. */
export function leerEnlaceGuardado(): EnlacePendiente | null {
  try {
    const texto = window.sessionStorage.getItem(CLAVE_ALMACEN);
    if (!texto) return null;
    const datos = JSON.parse(texto) as { tipo?: unknown; usuario?: unknown };
    if (
      (datos.tipo === "invitacion" || datos.tipo === "recuperacion") &&
      typeof datos.usuario === "string"
    ) {
      return { tipo: datos.tipo, usuario: datos.usuario, confirmado: false };
    }
  } catch {
    // Sin almacenamiento (modo privado estricto) o con basura: no hay enlace.
  }
  return null;
}

/** Guarda el enlace si está confirmado y vale; si no, borra el que hubiera. */
export function guardarEnlace(pendiente: EnlacePendiente | null): void {
  try {
    if (
      pendiente?.confirmado &&
      pendiente.tipo !== "invalido" &&
      pendiente.usuario !== null
    ) {
      window.sessionStorage.setItem(
        CLAVE_ALMACEN,
        JSON.stringify({ tipo: pendiente.tipo, usuario: pendiente.usuario }),
      );
    } else {
      window.sessionStorage.removeItem(CLAVE_ALMACEN);
    }
  } catch {
    // Sin almacenamiento, el enlace solo dura lo que dure la página.
  }
}

function parametrosDe(direccion: string): URLSearchParams {
  const url = new URL(direccion);
  const parametros = new URLSearchParams(url.hash.slice(1));
  url.searchParams.forEach((valor, clave) => parametros.set(clave, valor));
  return parametros;
}
