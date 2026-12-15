/**
 * El marco de las pantallas de sesión: sin barra lateral, una sola columna
 * angosta al centro, como la ventana de inicio de sesión de una app de macOS.
 */

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { useSesion } from "../../sesion/contextoSesion";
import { RUTA_INICIAR_SESION } from "../../sesion/rutas";
import { CLASES_ENLACE_ACCION, EncabezadoPagina, Panel } from "./Basicos";
import { MarcaQuincenas } from "./MarcaAplicacion";

export function MarcoSesion({
  titulo,
  descripcion,
  children,
  pie,
}: {
  titulo: string;
  descripcion?: ReactNode;
  children: ReactNode;
  /** Lo que va debajo de la tarjeta: el enlace a la pantalla hermana. */
  pie?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen justify-center px-5 py-10 sm:items-center sm:py-16">
      <div className="w-full max-w-sm">
        {/* El icono de la aplicación, el mismo del favicon y de la pantalla de
            inicio del teléfono: dice de qué aplicación es esta ventana. */}
        <div className="mb-8 flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] bg-acento-relleno text-white"
          >
            <MarcaQuincenas className="h-6 w-6" />
          </span>
          <div>
            <p className="text-base font-bold">Control de Gastos</p>
            <p className="text-xs text-suave">Finanzas personales</p>
          </div>
        </div>

        <EncabezadoPagina titulo={titulo} descripcion={descripcion} />
        <Panel>{children}</Panel>
        {pie && <div className="mt-5 px-1 text-sm">{pie}</div>}
      </div>
    </main>
  );
}

/**
 * El pie de las pantallas del segundo paso: salir sin terminar de entrar, para
 * entrar con otra cuenta. Navega y cierra en el mismo turno, como «Cerrar
 * sesión»: así la pantalla de entrada no recibe como `volver` la ruta de quien se
 * fue.
 */
export function UsarOtraCuenta() {
  const { cerrarSesion } = useSesion();
  const navegar = useNavigate();
  return (
    <button
      type="button"
      onClick={() => {
        navegar(RUTA_INICIAR_SESION, { replace: true });
        void cerrarSesion();
      }}
      className={CLASES_ENLACE_ACCION}
    >
      Usar otra cuenta
    </button>
  );
}
