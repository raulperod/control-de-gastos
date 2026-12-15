/** Entrega un archivo generado en el navegador como una descarga normal. */
export function guardarArchivo(contenido: Blob, nombre: string): void {
  const url = URL.createObjectURL(contenido);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  // Revocarla en el mismo instante puede cancelar la descarga en Firefox y Safari.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Los bytes de un archivo que eligió la persona. */
export async function leerBytes(archivo: Blob): Promise<Uint8Array> {
  return new Uint8Array(await archivo.arrayBuffer());
}
