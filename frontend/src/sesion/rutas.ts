/** Las rutas de las pantallas de sesión y adónde se vuelve después de entrar. */

export const RUTA_INICIAR_SESION = "/iniciar-sesion";
export const RUTA_RECUPERAR_CONTRASENA = "/recuperar-contrasena";
export const RUTA_DEFINIR_CONTRASENA = "/definir-contrasena";

const RUTAS_DE_SESION = [RUTA_INICIAR_SESION, RUTA_RECUPERAR_CONTRASENA, RUTA_DEFINIR_CONTRASENA];

/** Si la ruta —sin búsqueda ni fragmento— es una de las tres pantallas de sesión. */
export function esRutaDeSesion(ruta: string): boolean {
  const camino = ruta.split(/[?#]/, 1)[0];
  return RUTAS_DE_SESION.includes(camino);
}

/**
 * Adónde llevar a la persona al entrar. `volver` llega en la dirección y
 * cualquiera puede escribirlo: solo se acepta una ruta de esta misma
 * aplicación.
 *
 * No basta con mirar el principio del texto: el navegador lee `/\sitio` como
 * `//sitio`, y antes de interpretar una dirección le quita tabuladores y saltos
 * de línea, así que `/\t/sitio` también es otro sitio. Por eso se rechaza
 * cualquier carácter de control, diagonal invertida o diagonal codificada, y lo
 * que queda se resuelve como lo haría el navegador para exigir el mismo origen.
 */
export function destinoSeguro(volver: string | null): string {
  if (!volver || !volver.startsWith("/")) return "/";
  if (/[\u0000-\u001f\u007f\\]|%(2f|5c)/i.test(volver)) return "/";
  let url: URL;
  try {
    url = new URL(volver, ORIGEN_DE_REFERENCIA);
  } catch {
    return "/";
  }
  if (url.origin !== ORIGEN_DE_REFERENCIA) return "/";
  if (esRutaDeSesion(url.pathname)) return "/";
  return url.pathname + url.search + url.hash;
}

// Un origen cualquiera, fijo: solo sirve para saber si `volver` se sale de él.
const ORIGEN_DE_REFERENCIA = "http://aplicacion.invalid";

/** La dirección de la pantalla de entrada que, al entrar, regresa a `volver`. */
export function rutaParaIniciarSesion(volver: string, motivo?: "expirada"): string {
  const parametros = new URLSearchParams({ volver });
  if (motivo) parametros.set("motivo", motivo);
  return `${RUTA_INICIAR_SESION}?${parametros.toString()}`;
}
