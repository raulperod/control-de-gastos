/**
 * La bandera que lleva el aviso «Verificación en dos pasos activada» de la
 * pantalla del alta al Panel. Al activarse, la sesión pasa sola a `aal2` y la
 * pantalla del alta desaparece antes de poder decir nada: el aviso tiene que
 * sobrevivirle. Vive en `sessionStorage` para que no salga en otra pestaña ni al
 * volver otro día.
 */

const CLAVE = "finanzas.aviso_dos_pasos";

export function marcarAvisoDeActivacion(): void {
  try {
    window.sessionStorage.setItem(CLAVE, "1");
  } catch {
    // Sin almacenamiento solo se pierde el aviso; la verificación ya quedó activa.
  }
}

/** Si hay aviso pendiente, sin borrarlo: para decidir adónde ir, no para mostrarlo. */
export function hayAvisoDeActivacion(): boolean {
  try {
    return window.sessionStorage.getItem(CLAVE) !== null;
  } catch {
    return false;
  }
}

/** Si hay aviso pendiente. Lo borra al leerlo: se muestra una sola vez. */
export function leerAvisoDeActivacion(): boolean {
  try {
    const pendiente = window.sessionStorage.getItem(CLAVE) !== null;
    window.sessionStorage.removeItem(CLAVE);
    return pendiente;
  } catch {
    return false;
  }
}
