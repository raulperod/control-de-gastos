/**
 * Lo que la app autenticadora necesita para dar de alta un dispositivo: el QR
 * y, para quien no puede escanearlo —el celular es el mismo aparato en que se
 * ve la pantalla—, la clave para escribirla a mano.
 */

import { Check, Copy } from "lucide-react";

import { Boton, useTemporal } from "./Basicos";

/** «ABCDEFGHIJKL» → «ABCD EFGH IJKL»: en grupos de 4 se copia sin perder el hilo. */
export function claveEnGrupos(clave: string): string {
  return clave.replace(/(.{4})(?=.)/g, "$1 ");
}

export function AltaTotp({ qr, clave }: { qr: string; clave: string }) {
  const [copiada, setCopiada] = useTemporal<true>(2500);

  async function copiar() {
    try {
      // Sin los espacios: algunas apps no los aceptan al pegar.
      await navigator.clipboard.writeText(clave);
      setCopiada(true);
    } catch {
      // Sin permiso del navegador la clave sigue a la vista para copiarla a mano.
    }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Blanco fijo, también en oscuro: las apps autenticadoras leen un QR
          oscuro sobre claro, y el margen blanco es la zona en silencio que
          necesitan para encontrarlo. */}
      <div className="rounded-xl bg-white p-3">
        <img
          src={qr}
          alt="Código QR para tu app autenticadora"
          width={176}
          height={176}
          className="block h-44 w-44"
        />
      </div>
      <div className="w-full rounded-lg bg-control px-4 py-3">
        <p className="text-xs text-suave">¿No puedes escanearlo? Escribe esta clave:</p>
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <code className="min-w-0 select-all break-words font-mono text-sm font-medium tracking-wide text-texto">
            {claveEnGrupos(clave)}
          </code>
          <Boton variante="discreto" onClick={copiar} className="shrink-0">
            {copiada ? (
              <Check aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
            ) : (
              <Copy aria-hidden="true" className="h-4 w-4" strokeWidth={2.25} />
            )}
            {copiada ? "Copiada" : "Copiar"}
          </Boton>
        </div>
      </div>
    </div>
  );
}
