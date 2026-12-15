/**
 * Los errores de Supabase Auth, dichos en español.
 *
 * Supabase responde en inglés y con detalles que no se le deben enseñar a nadie:
 * decir «el correo no existe» o «la contraseña no coincide» le confirmaría a un
 * extraño qué cuentas hay. Ningún texto suyo llega a la pantalla.
 */

export const MENSAJES_SESION = {
  credenciales: "Correo o contraseña incorrectos.",
  sinConexion: "No se pudo contactar al servidor. Revisa tu conexión e intenta de nuevo.",
  demasiadosIntentos: "Demasiados intentos. Espera unos minutos e intenta de nuevo.",
  enlaceInvalido: "El enlace ya no es válido. Pide uno nuevo.",
  mismaContrasena: "Esa ya es tu contraseña. Elige una distinta.",
  contrasenaDebil: "Esa contraseña es muy fácil de adivinar. Elige otra.",
  noSeGuardo: "No se pudo guardar la contraseña. Intenta de nuevo.",
  noSeCambio: "No se pudo cambiar la contraseña. Intenta de nuevo.",
  noSeCambioPorIgual: "No se pudo cambiar la contraseña. Usa una distinta a la anterior.",
  sesionVencida: "Tu sesión expiró. Inicia sesión de nuevo.",
  codigoIncorrecto:
    "El código no coincide. Escribe el que muestra tu app ahora y, si sigue fallando, revisa que la hora de tu celular esté al día.",
  demasiadosIntentosCodigo: "Demasiados intentos. Espera un minuto e intenta de nuevo.",
  noSeVerifico: "No se pudo verificar el código. Intenta de nuevo.",
  faltaCodigo:
    "Primero verifica el código de tu app autenticadora y después podrás definir tu contraseña.",
  nombreRepetido: "Ya tienes un dispositivo con ese nombre.",
  noSeActivo: "No se pudo activar la verificación. Intenta de nuevo.",
  noSeLeyeronDispositivos: "No se pudieron leer tus dispositivos. Intenta de nuevo.",
  noSeQuitoDispositivo: "No se pudo quitar el dispositivo. Intenta de nuevo.",
  desbloqueoCancelado: "No se confirmó tu identidad. Intenta de nuevo.",
  sesionGuardadaNoAbre: "No se pudo abrir la sesión guardada. Inicia sesión con tu contraseña.",
  sinDesbloqueo: "Este equipo no permite desbloquear con Face ID o huella.",
  noSeActivoDesbloqueo: "No se pudo activar el desbloqueo. Intenta de nuevo.",
  noSeDesactivoDesbloqueo: "No se pudo desactivar el desbloqueo. Intenta de nuevo.",
} as const;

interface ErrorDeSupabase {
  name?: unknown;
  status?: unknown;
  code?: unknown;
}

function comoError(error: unknown): ErrorDeSupabase {
  return typeof error === "object" && error !== null ? (error as ErrorDeSupabase) : {};
}

/**
 * Sin red, Supabase devuelve `AuthRetryableFetchError` (con estado 0, o 5xx si
 * el servidor de sesiones no respondió); si algo lanzó antes, un `TypeError`.
 */
function esFallaDeRed(error: unknown): boolean {
  const { name, status } = comoError(error);
  return name === "AuthRetryableFetchError" || error instanceof TypeError || status === 0;
}

export function mensajeAlEntrar(error: unknown): string {
  if (esFallaDeRed(error)) return MENSAJES_SESION.sinConexion;
  if (comoError(error).status === 429) return MENSAJES_SESION.demasiadosIntentos;
  return MENSAJES_SESION.credenciales;
}

export function mensajeAlDefinir(error: unknown): string {
  if (esFallaDeRed(error)) return MENSAJES_SESION.sinConexion;
  const { name, status, code } = comoError(error);
  // Con un dispositivo dado de alta, Supabase no cambia la contraseña de una
  // sesión sin el código; el enlace sigue sirviendo, así que no se pide otro.
  if (code === "insufficient_aal") return MENSAJES_SESION.faltaCodigo;
  if (name === "AuthSessionMissingError" || status === 401 || status === 403) {
    return MENSAJES_SESION.enlaceInvalido;
  }
  if (code === "same_password") return MENSAJES_SESION.mismaContrasena;
  if (code === "weak_password") return MENSAJES_SESION.contrasenaDebil;
  if (status === 429) return MENSAJES_SESION.demasiadosIntentos;
  return MENSAJES_SESION.noSeGuardo;
}

/** Con la sesión ya abierta, una contraseña débil o repetida se dicen igual. */
export function mensajeAlCambiar(error: unknown): string {
  if (esFallaDeRed(error)) return MENSAJES_SESION.sinConexion;
  const { name, status, code } = comoError(error);
  if (name === "AuthSessionMissingError" || status === 401 || status === 403) {
    return MENSAJES_SESION.sesionVencida;
  }
  if (code === "same_password" || code === "weak_password") {
    return MENSAJES_SESION.noSeCambioPorIgual;
  }
  if (status === 429) return MENSAJES_SESION.demasiadosIntentos;
  return MENSAJES_SESION.noSeCambio;
}

function sinSesion(error: unknown): boolean {
  const { name, status } = comoError(error);
  return name === "AuthSessionMissingError" || status === 401 || status === 403;
}

const CODIGO_RECHAZADO = new Set(["mfa_verification_failed", "invalid_credentials", "validation_failed"]);

/**
 * Un código rechazado puede estar equivocado, vencido o venir de un celular con
 * la hora desfasada: Supabase no distingue entre ellos, así que el texto los
 * cubre todos. Lo demás —un factor que ya no existe, un desafío vencido, un
 * error del servidor— no es culpa del código y no manda a revisar la hora.
 */
export function mensajeAlVerificar(error: unknown): string {
  if (esFallaDeRed(error)) return MENSAJES_SESION.sinConexion;
  if (esPorDemasiadosIntentos(error)) return MENSAJES_SESION.demasiadosIntentosCodigo;
  if (sinSesion(error)) return MENSAJES_SESION.sesionVencida;
  if (esCodigoRechazado(error)) return MENSAJES_SESION.codigoIncorrecto;
  return MENSAJES_SESION.noSeVerifico;
}

function esPorDemasiadosIntentos(error: unknown): boolean {
  const { status, code } = comoError(error);
  return status === 429 || code === "over_request_rate_limit";
}

function esCodigoRechazado(error: unknown): boolean {
  const { status, code } = comoError(error);
  if (typeof code === "string") return CODIGO_RECHAZADO.has(code);
  return status === 400 || status === 422;
}

/** Al dar de alta un dispositivo; Ajustes reusa el resto al leerlos o quitarlos. */
export function mensajeAlInscribir(
  error: unknown,
  siFalla: string = MENSAJES_SESION.noSeActivo,
): string {
  if (esFallaDeRed(error)) return MENSAJES_SESION.sinConexion;
  const { status, code } = comoError(error);
  if (status === 429) return MENSAJES_SESION.demasiadosIntentosCodigo;
  if (sinSesion(error)) return MENSAJES_SESION.sesionVencida;
  if (code === "mfa_factor_name_conflict") return MENSAJES_SESION.nombreRepetido;
  return siFalla;
}
