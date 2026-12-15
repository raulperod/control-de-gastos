/**
 * Apariencia: automática —sigue a Windows—, clara u oscura, como en Ajustes de
 * macOS.
 *
 * La preferencia vive en el navegador y no en la base de datos, a propósito: hay
 * que leerla antes del primer cuadro, desde `index.html`, cuando todavía no hay
 * servidor al que preguntar. Si esperara a una consulta, la aplicación se pintaría
 * un instante en el tema equivocado cada vez que se abre.
 *
 * El CSS no pregunta por `prefers-color-scheme`: mira `data-esquema` en `<html>`,
 * que ya trae el esquema resuelto. Así hay un solo bloque de colores oscuros y no
 * dos copias —una para el modo automático y otra para el forzado— que acaben
 * diciendo cosas distintas.
 *
 * El script de `index.html` repite la resolución inicial en unas líneas, porque
 * corre antes de que exista este módulo. Una prueba comprueba que los dos usen la
 * misma clave y el mismo atributo.
 */

export type Apariencia = "automatico" | "claro" | "oscuro";
export type Esquema = "claro" | "oscuro";

export const CLAVE_APARIENCIA = "control-gastos:apariencia";
export const ATRIBUTO_ESQUEMA = "data-esquema";

const APARIENCIAS: readonly Apariencia[] = ["automatico", "claro", "oscuro"];
const CONSULTA_OSCURO = "(prefers-color-scheme: dark)";

function sistemaEnOscuro(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(CONSULTA_OSCURO).matches;
}

/**
 * La preferencia guardada. Cualquier cosa rara —un valor viejo, un almacenamiento
 * bloqueado por el navegador— cae en «automático», que es lo que había antes de
 * que existiera la opción.
 */
export function leerApariencia(): Apariencia {
  try {
    const guardada = window.localStorage.getItem(CLAVE_APARIENCIA);
    return APARIENCIAS.includes(guardada as Apariencia) ? (guardada as Apariencia) : "automatico";
  } catch {
    return "automatico";
  }
}

export function resolverEsquema(apariencia: Apariencia): Esquema {
  if (apariencia === "automatico") return sistemaEnOscuro() ? "oscuro" : "claro";
  return apariencia;
}

/** Pone el esquema en `<html>` y ajusta la barra del navegador al fondo nuevo. */
export function aplicarApariencia(apariencia: Apariencia): void {
  const raiz = document.documentElement;
  raiz.setAttribute(ATRIBUTO_ESQUEMA, resolverEsquema(apariencia));

  // El color de la barra sale del token ya resuelto, no de un hexadecimal escrito
  // aquí: así no puede desincronizarse de la paleta. Vacío en un entorno sin la
  // hoja de estilos, y entonces se deja como estaba.
  const fondo = getComputedStyle(raiz).getPropertyValue("--color-fondo").trim();
  if (fondo) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", fondo);
}

/**
 * Aplica un cambio de tema fundiendo la ventana en vez de saltar. Pasar de claro a
 * oscuro de golpe es un cambio de brillo de toda la pantalla, que es justo lo que
 * Apple pide suavizar. Solo al cambiar: al abrir la aplicación el tema ya viene
 * puesto desde `index.html` y no hay nada que fundir.
 *
 * Se hace con la API de transiciones de vista: el navegador fotografía la
 * ventana, aplica el cambio y funde una imagen en la otra. La primera versión
 * forzaba `transition` con `!important` en todos los elementos, y como es una
 * propiedad abreviada no le agregaba los colores a la lista de cada uno: se la
 * reemplazaba. Durante el cambio se perdían el hundido de los botones —empezando
 * por el que eligió el tema—, el deslizamiento del interruptor y las barras. La
 * foto no toca las transiciones de ningún elemento.
 *
 * Donde no existe la API, el cambio se aplica sin fundido.
 */
function conTransicion(cambio: () => void): void {
  if (typeof document.startViewTransition !== "function") {
    cambio();
    return;
  }
  document.startViewTransition(cambio);
}

/** Guarda la elección y la aplica en el acto. «Automático» borra la clave. */
export function guardarApariencia(apariencia: Apariencia): void {
  try {
    if (apariencia === "automatico") window.localStorage.removeItem(CLAVE_APARIENCIA);
    else window.localStorage.setItem(CLAVE_APARIENCIA, apariencia);
  } catch {
    // Sin almacenamiento la elección dura lo que dure la pestaña, pero se aplica.
  }
  conTransicion(() => aplicarApariencia(apariencia));
}

/**
 * Aplica la preferencia y, mientras sea «automático», sigue a Windows en vivo: si
 * el sistema pasa a oscuro al anochecer, la aplicación lo acompaña sin recargar.
 * Devuelve la función que deja de escuchar.
 */
export function iniciarApariencia(): () => void {
  aplicarApariencia(leerApariencia());
  if (typeof window.matchMedia !== "function") return () => {};

  const consulta = window.matchMedia(CONSULTA_OSCURO);
  const alCambiarElSistema = () => {
    if (leerApariencia() === "automatico") conTransicion(() => aplicarApariencia("automatico"));
  };
  consulta.addEventListener("change", alCambiarElSistema);
  return () => consulta.removeEventListener("change", alCambiarElSistema);
}
