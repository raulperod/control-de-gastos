/**
 * Cliente de Supabase Auth para toda la interfaz.
 *
 * La llave es la publicable: está hecha para viajar al navegador. La sesión se
 * guarda en el equipo a través de `almacenSesion`: en claro en `localStorage`,
 * como siempre, o cifrada si la persona activó el desbloqueo con Face ID o
 * huella. Se renueva sola, y `detectSessionInUrl` recoge la que llega en el
 * enlace de los correos de invitación y de recuperación.
 */

import { createClient } from "@supabase/supabase-js";

import { crearAlmacenSesion } from "./desbloqueo/almacenSesion";
import { enlacePendienteDe, type EnlacePendiente } from "./enlaceDeCorreo";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const llavePublicable = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

if (!url || !llavePublicable) {
  throw new Error(
    "Falta la configuración de Supabase: define VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.",
  );
}

// Se lee antes de crear el cliente: al recoger la sesión del enlace, Supabase
// borra el fragmento de la dirección y con él el `type=invite`.
export const enlaceAlAbrir: EnlacePendiente | null = enlacePendienteDe(window.location.href);

function crearAlmacenEnMemoria(): Storage {
  const datos = new Map<string, string>();
  return {
    get length() {
      return datos.size;
    },
    key: (indice) => [...datos.keys()][indice] ?? null,
    getItem: (clave) => datos.get(clave) ?? null,
    setItem: (clave, valor) => void datos.set(clave, String(valor)),
    removeItem: (clave) => void datos.delete(clave),
    clear: () => datos.clear(),
  };
}

function localStorageDisponible(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * `null` si el navegador bloquea `localStorage` (modo privado estricto, datos
 * del sitio bloqueados). La sesión vive entonces solo en memoria y el
 * desbloqueo no se ofrece: no habría dónde recordar la llave de acceso.
 */
export const almacenamientoDelEquipo: Storage | null = localStorageDisponible();

export const almacenSesion = crearAlmacenSesion(almacenamientoDelEquipo ?? crearAlmacenEnMemoria());

export const clienteSupabase = createClient(url, llavePublicable, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: almacenSesion,
  },
});
