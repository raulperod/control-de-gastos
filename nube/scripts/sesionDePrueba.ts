// Utilidades de los scripts de ensayo: lectura del entorno e inicio de sesión.
// Nunca se imprimen ni el token, ni la contraseña, ni la clave o el código TOTP.
import { createHmac } from "node:crypto";
import { createInterface } from "node:readline/promises";

export interface EntornoDeEnsayo {
  urlApp: string;
  urlSupabase: string;
  llavePublica: string;
  correo: string;
  contrasena: string;
  /** Clave TOTP en base32 de la cuenta de prueba. Sin ella, el código se pide en la terminal. */
  claveTotp?: string;
}

const VARIABLES = {
  urlApp: "FINANZAS_URL_APP",
  urlSupabase: "VITE_SUPABASE_URL",
  llavePublica: "VITE_SUPABASE_PUBLISHABLE_KEY",
  correo: "FINANZAS_CORREO_PRUEBA",
  contrasena: "FINANZAS_CONTRASENA_PRUEBA",
} as const;

const VARIABLE_TOTP = "FINANZAS_TOTP_PRUEBA";

export function leerEntornoDeEnsayo(entorno: NodeJS.ProcessEnv = process.env): EntornoDeEnsayo {
  const faltan = Object.values(VARIABLES).filter((nombre) => !entorno[nombre]);
  if (faltan.length > 0) throw new Error(`Faltan variables de entorno: ${faltan.join(", ")}.`);
  const valor = (clave: keyof typeof VARIABLES) => entorno[VARIABLES[clave]] as string;
  return {
    urlApp: valor("urlApp").replace(/\/+$/, ""),
    urlSupabase: valor("urlSupabase").replace(/\/+$/, ""),
    llavePublica: valor("llavePublica"),
    correo: valor("correo"),
    contrasena: valor("contrasena"),
    claveTotp: entorno[VARIABLE_TOTP] || undefined,
  };
}

/** RFC 6238 con SHA-1, pasos de 30 s y 6 dígitos, como una app autenticadora. */
export function codigoTotp(claveBase32: string, ahoraMs = Date.now()): string {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const letra of claveBase32.replace(/\s+/g, "").replace(/=+$/, "").toUpperCase()) {
    const valor = alfabeto.indexOf(letra);
    if (valor < 0) throw new Error("La clave TOTP no es base32.");
    bits += valor.toString(2).padStart(5, "0");
  }
  const clave = Buffer.from((bits.match(/.{8}/g) ?? []).map((octeto) => parseInt(octeto, 2)));
  const paso = Buffer.alloc(8);
  paso.writeBigUInt64BE(BigInt(Math.floor(ahoraMs / 30_000)));
  const resumen = createHmac("sha1", clave).update(paso).digest();
  const desplazamiento = resumen[resumen.length - 1] & 0x0f;
  return String((resumen.readUInt32BE(desplazamiento) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * Cómo obtener el código del segundo paso: de la clave TOTP si está en el entorno (cuentas de
 * prueba locales) o, si no, preguntándolo en la terminal (la app autenticadora del dueño).
 */
export function obtenedorDeCodigo(entorno: EntornoDeEnsayo): () => Promise<string> {
  if (entorno.claveTotp) {
    const clave = entorno.claveTotp;
    return async () => codigoTotp(clave);
  }
  return async () => {
    if (!process.stdin.isTTY) {
      throw new Error(`La cuenta pide verificación en dos pasos: fija ${VARIABLE_TOTP} o corre el script en una terminal.`);
    }
    const lector = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await lector.question("Código de verificación (6 dígitos): ");
    } finally {
      lector.close();
    }
  };
}

async function llamarAuth(
  urlSupabase: string,
  llavePublica: string,
  ruta: string,
  opciones: { cuerpo?: unknown; token?: string; metodo?: string },
): Promise<Response> {
  try {
    return await fetch(`${urlSupabase}/auth/v1${ruta}`, {
      method: opciones.metodo ?? "POST",
      headers: {
        apikey: llavePublica,
        "Content-Type": "application/json",
        ...(opciones.token ? { Authorization: `Bearer ${opciones.token}` } : {}),
      },
      body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
    });
  } catch {
    throw new Error(`No se pudo conectar con Supabase en ${urlSupabase}.`);
  }
}

/**
 * Entra con contraseña y, si la cuenta tiene un factor TOTP verificado, completa el segundo paso
 * para que el token sea `aal2`, que es lo que exige el backend.
 */
export async function iniciarSesion(
  urlSupabase: string,
  llavePublica: string,
  correo: string,
  contrasena: string,
  pedirCodigo: () => Promise<string>,
): Promise<string> {
  const entrada = await llamarAuth(urlSupabase, llavePublica, "/token?grant_type=password", {
    cuerpo: { email: correo, password: contrasena },
  });
  if (!entrada.ok) {
    throw new Error(`No se pudo iniciar sesión como ${correo}: Supabase respondió HTTP ${entrada.status}.`);
  }
  const primerPaso = (await entrada.json()) as { access_token?: string };
  if (!primerPaso.access_token) throw new Error("Supabase no devolvió un token de sesión.");

  const usuario = await llamarAuth(urlSupabase, llavePublica, "/user", { metodo: "GET", token: primerPaso.access_token });
  if (!usuario.ok) throw new Error(`No se pudieron leer los factores de la cuenta: HTTP ${usuario.status}.`);
  const { factors = [] } = (await usuario.json()) as { factors?: { id: string; factor_type: string; status: string }[] };
  const factor = factors.find((f) => f.factor_type === "totp" && f.status === "verified");
  if (!factor) return primerPaso.access_token;

  const codigo = (await pedirCodigo()).trim();
  if (!/^\d{6}$/.test(codigo)) throw new Error("El código de verificación son 6 dígitos.");

  const reto = await llamarAuth(urlSupabase, llavePublica, `/factors/${factor.id}/challenge`, {
    cuerpo: {},
    token: primerPaso.access_token,
  });
  if (!reto.ok) throw new Error(`Supabase no inició la verificación en dos pasos (HTTP ${reto.status}).`);
  const { id: idReto } = (await reto.json()) as { id: string };

  const verificacion = await llamarAuth(urlSupabase, llavePublica, `/factors/${factor.id}/verify`, {
    cuerpo: { challenge_id: idReto, code: codigo },
    token: primerPaso.access_token,
  });
  if (!verificacion.ok) {
    throw new Error(`Supabase rechazó el código de verificación (HTTP ${verificacion.status}).`);
  }
  const segundoPaso = (await verificacion.json()) as { access_token?: string };
  if (!segundoPaso.access_token) throw new Error("Supabase no devolvió el token del segundo paso.");
  return segundoPaso.access_token;
}
