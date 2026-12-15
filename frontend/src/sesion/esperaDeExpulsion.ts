/**
 * La expulsión que espera a un formulario a medio llenar.
 *
 * Cuando la sesión vence con un modal con cambios abierto, sacar a la persona
 * tiraría lo que capturó. La expulsión queda aquí pendiente y el modal la ofrece
 * con «Entrar de nuevo». También se ejecuta en cuanto no queda ningún modal con
 * cambios.
 *
 * Es un módulo y no un contexto porque lo consultan el proveedor de sesión, que
 * está por encima del árbol que se vuelve a montar al cambiar de usuario, y el
 * cliente HTTP, que no es React.
 */

// El orden de apertura de cada modal con cambios. Un mismo orden puede estar
// dos veces si alguien se registra sin darlo.
const conCambios: number[] = [];
let pendientes: (() => void)[] = [];
const oyentes = new Set<() => void>();

function notificar(): void {
  for (const oyente of oyentes) oyente();
}

/**
 * Lo llama cada modal abierto con cambios, con su orden de apertura: el más
 * alto es el de más arriba. Devuelve cómo quitarse.
 */
export function registrarFormularioConCambios(orden = 0): () => void {
  conCambios.push(orden);
  notificar();
  let quitado = false;
  return () => {
    if (quitado) return;
    quitado = true;
    conCambios.splice(conCambios.indexOf(orden), 1);
    notificar();
    if (conCambios.length === 0) ejecutarExpulsion();
  };
}

/**
 * El orden del modal con cambios de más arriba, o `null` si no hay ninguno. Con
 * dos formularios apilados, solo ese avisa que la sesión venció.
 */
export function formularioDeArriba(): number | null {
  return conCambios.length === 0 ? null : Math.max(...conCambios);
}

/** Cuántos modales con cambios hay abiertos. */
export function formulariosConCambios(): number {
  return conCambios.length;
}

/**
 * Si hay un modal con cambios, guarda la expulsión y devuelve `true`. Si no,
 * devuelve `false` y quien llama expulsa en el acto.
 */
export function aplazarExpulsion(accion: () => void): boolean {
  if (conCambios.length === 0) return false;
  pendientes.push(accion);
  notificar();
  return true;
}

/** Si hay una expulsión esperando. Mientras tanto no sale ninguna petición. */
export function hayExpulsionPendiente(): boolean {
  return pendientes.length > 0;
}

/** Ejecuta, en orden, todo lo que se aplazó. */
export function ejecutarExpulsion(): void {
  if (pendientes.length === 0) return;
  const acciones = pendientes;
  pendientes = [];
  notificar();
  for (const accion of acciones) accion();
}

/**
 * Descarta lo aplazado sin ejecutarlo: llegó una sesión nueva. Si es de otra
 * persona, el árbol se vuelve a montar y los modales se van; ejecutar entonces
 * la expulsión cerraría la sesión de quien acaba de entrar. Devuelve si había
 * algo esperando.
 */
export function cancelarExpulsion(): boolean {
  if (pendientes.length === 0) return false;
  pendientes = [];
  notificar();
  return true;
}

/** Para `useSyncExternalStore`. */
export function suscribirExpulsion(oyente: () => void): () => void {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}
