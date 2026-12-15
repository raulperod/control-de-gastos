/**
 * Memoria local de lo último que se usó. Es la única puerta a `localStorage`: la
 * pantalla debe funcionar igual si el navegador lo bloquea o está vacío.
 */

/** Lo guardado en `clave`, o `null` si falta, está corrupto, no pasa `valida` o el acceso falla. */
export function leerMemoria<T>(clave: string, valida: (valor: unknown) => valor is T): T | null {
  try {
    const texto = localStorage.getItem(clave);
    if (texto === null) return null;
    const valor: unknown = JSON.parse(texto);
    return valida(valor) ? valor : null;
  } catch {
    return null;
  }
}

/** Guarda `valor` en `clave`; si el navegador lo impide, no pasa nada. */
export function guardarMemoria(clave: string, valor: unknown): void {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    // Sin memoria local la pantalla sigue funcionando.
  }
}
