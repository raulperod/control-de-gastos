/**
 * La marca: el mes partido en sus dos quincenas, los dos arcos que cobran el 15 y
 * el último día. Es la misma geometría de `public/favicon.svg`; si una cambia,
 * cambia la otra.
 */

/** Los dos arcos sueltos, en el color del texto que los rodea. */
export function MarcaQuincenas({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className} fill="none">
      <path
        d="M 41.37755 9.90788 A 24 24 0 0 1 41.37755 54.09212"
        stroke="currentColor"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path
        d="M 22.62245 54.09212 A 24 24 0 0 1 22.62245 9.90788"
        stroke="currentColor"
        strokeWidth="10"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * La marca con el nombre de la aplicación. El azul es el del botón relleno, igual
 * en claro y en oscuro: la marca no cambia con el tema, como el icono en el Dock.
 */
export function MarcaConNombre() {
  return (
    <div className="flex items-center gap-2.5">
      <MarcaQuincenas className="h-7 w-7 shrink-0 text-acento-relleno" />
      <div>
        <p className="text-base font-bold leading-tight">Control de Gastos</p>
        <p className="mt-0.5 text-xs text-suave">Finanzas personales</p>
      </div>
    </div>
  );
}
