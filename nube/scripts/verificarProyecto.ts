// Revisa la configuración pública de un proyecto de Supabase: registro cerrado, sin usuarios
// anónimos y firma ES256. Uso: node scripts/verificarProyecto.ts <url> <llave pública>
// Sale con 1 si algo no cumple. Nunca imprime la llave.
import { pathToFileURL } from "node:url";

type Pedir = typeof fetch;

async function leerJson(pedir: Pedir, url: string, llave: string, que: string): Promise<{ cuerpo?: unknown; falla?: string }> {
  let respuesta: Response;
  try {
    respuesta = await pedir(url, { headers: { apikey: llave } });
  } catch {
    return { falla: `No se pudo conectar para leer ${que}.` };
  }
  if (!respuesta.ok) return { falla: `No se pudo leer ${que}: HTTP ${respuesta.status}.` };
  try {
    return { cuerpo: await respuesta.json() };
  } catch {
    return { falla: `La respuesta de ${que} no es JSON válido.` };
  }
}

// Devuelve la lista de comprobaciones que fallan, cada una con su nombre en español.
export async function verificarProyecto(urlProyecto: string, llavePublica: string, pedir: Pedir = fetch): Promise<string[]> {
  const base = urlProyecto.replace(/\/+$/, "");
  const fallas: string[] = [];

  const ajustes = await leerJson(pedir, `${base}/auth/v1/settings`, llavePublica, "la configuración de autenticación");
  if (ajustes.falla) {
    fallas.push(ajustes.falla);
  } else {
    const datos = (ajustes.cuerpo ?? {}) as { disable_signup?: unknown; external?: { anonymous_users?: unknown } };
    if (datos.disable_signup !== true) fallas.push("El registro de usuarios no está deshabilitado (disable_signup).");
    if (datos.external?.anonymous_users === true) {
      fallas.push("Los usuarios anónimos están habilitados (external.anonymous_users).");
    }
  }

  const llaves = await leerJson(pedir, `${base}/auth/v1/.well-known/jwks.json`, llavePublica, "las llaves de firma");
  if (llaves.falla) {
    fallas.push(llaves.falla);
  } else {
    const lista = (llaves.cuerpo as { keys?: { alg?: unknown }[] } | null)?.keys ?? [];
    if (!Array.isArray(lista) || !lista.some((llave) => llave?.alg === "ES256")) {
      fallas.push("El proyecto no publica ninguna llave de firma ES256.");
    }
  }
  return fallas;
}

async function main(): Promise<void> {
  const [url, llave] = process.argv.slice(2);
  if (!url || !llave) {
    console.error("Uso: node scripts/verificarProyecto.ts <url del proyecto> <llave pública>");
    process.exit(2);
  }
  const fallas = await verificarProyecto(url, llave);
  if (fallas.length === 0) {
    console.log("El proyecto cumple: registro cerrado, sin usuarios anónimos y con firma ES256.");
    return;
  }
  for (const falla of fallas) console.error(`Falla: ${falla}`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(`Falló la verificación: ${error.message}`);
    process.exit(1);
  });
}
