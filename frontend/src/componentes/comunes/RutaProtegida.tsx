/**
 * Lo que solo se ve con la sesión abierta. Sin sesión lleva a la pantalla de
 * entrada con la ruta pedida —con su búsqueda: `/gastos?nuevo` abre el
 * formulario— para volver a ella al entrar. Si la sesión terminó sin que la
 * persona la cerrara, la pantalla de entrada se lo explica.
 */

import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useSesion } from "../../sesion/contextoSesion";
import { rutaParaIniciarSesion } from "../../sesion/rutas";
import { EstadoCarga } from "./Basicos";

export function RutaProtegida({ children }: { children: ReactNode }) {
  const sesion = useSesion();
  const { pathname, search } = useLocation();

  if (sesion.estado === "cargando") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <EstadoCarga />
      </div>
    );
  }
  if (sesion.estado === "sin_sesion") {
    return (
      <Navigate
        to={rutaParaIniciarSesion(pathname + search, sesion.expirada ? "expirada" : undefined)}
        replace
      />
    );
  }
  // Lista permitida: con el segundo paso pendiente —que App ya atiende antes de
  // las rutas— o con cualquier estado nuevo, no se monta nada que consulte la API.
  if (sesion.estado !== "con_sesion") return null;
  return <>{children}</>;
}
