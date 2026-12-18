/** Las apps conectadas: la solicitud de consentimiento, las conexiones vigentes y su actividad. */

import type {
  ActividadMcp,
  Conexion,
  DecisionConexion,
  PermisoConexion,
  SolicitudConexion,
} from "../tipos";
import { api } from "./cliente";

/**
 * La dirección que se pega en la app que se quiere conectar, o `null` si no se fijó. La pone
 * scripts/desplegar.py al compilar para producción (`VITE_URL_MCP`); el dominio no se versiona.
 */
export function direccionMcp(): string | null {
  return import.meta.env.VITE_URL_MCP?.trim() || null;
}

const solicitudes = (id: string) => `/conexiones/solicitudes/${encodeURIComponent(id)}`;

export const conexionesApi = {
  /** 404 si no existe o ya venció. */
  solicitud: (id: string) => api.obtener<SolicitudConexion>(solicitudes(id)),
  /** El Worker exige un código TOTP de los últimos 5 minutos; sin él responde 403. */
  aceptar: (id: string, permisos: PermisoConexion[]) =>
    api.crear<DecisionConexion>(`${solicitudes(id)}/aceptar`, { permisos }),
  rechazar: (id: string) => api.crear<DecisionConexion>(`${solicitudes(id)}/rechazar`, {}),
  lista: () => api.obtener<Conexion[]>("/conexiones"),
  revocar: (grant: string) => api.eliminar(`/conexiones/${encodeURIComponent(grant)}`),
  /** Las últimas 50 escrituras y borrados de las apps conectadas. */
  actividad: () => api.obtener<ActividadMcp[]>("/conexiones/actividad"),
};
