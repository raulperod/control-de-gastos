// Utilidades de los scripts de ensayo: lectura del entorno e inicio de sesión.
// Nunca se imprimen ni el token ni la contraseña.

export interface EntornoDeEnsayo {
  urlApp: string;
  urlSupabase: string;
  llavePublica: string;
  correo: string;
  contrasena: string;
}

const VARIABLES = {
  urlApp: "FINANZAS_URL_APP",
  urlSupabase: "VITE_SUPABASE_URL",
  llavePublica: "VITE_SUPABASE_PUBLISHABLE_KEY",
  correo: "FINANZAS_CORREO_PRUEBA",
  contrasena: "FINANZAS_CONTRASENA_PRUEBA",
} as const;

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
  };
}

export async function iniciarSesion(
  urlSupabase: string,
  llavePublica: string,
  correo: string,
  contrasena: string,
): Promise<string> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`${urlSupabase}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: llavePublica, "Content-Type": "application/json" },
      body: JSON.stringify({ email: correo, password: contrasena }),
    });
  } catch {
    throw new Error(`No se pudo conectar con Supabase en ${urlSupabase}.`);
  }
  if (!respuesta.ok) {
    throw new Error(`No se pudo iniciar sesión como ${correo}: Supabase respondió HTTP ${respuesta.status}.`);
  }
  const cuerpo = (await respuesta.json()) as { access_token?: string };
  if (!cuerpo.access_token) throw new Error("Supabase no devolvió un token de sesión.");
  return cuerpo.access_token;
}
