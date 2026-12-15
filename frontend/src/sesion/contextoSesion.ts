/**
 * Lo que las pantallas saben de la sesión, sin el cliente de Supabase.
 *
 * Vive aparte de `ProveedorSesion` a propósito: este módulo lo importan la
 * estructura general y las pantallas, que se cargan desde el principio. Si
 * arrastrara al cliente, una configuración de Supabase que falta reventaría la
 * página entera antes de poder decir qué falta. El proveedor se carga al vuelo.
 */

import { createContext, useContext } from "react";

import type { EnlaceDeCorreo } from "./enlaceDeCorreo";

export type EstadoSesion =
  | { estado: "cargando" }
  /**
   * `expirada`: la sesión terminó sin que nadie pulsara «Cerrar sesión», ni aquí
   * ni en otra pestaña; Supabase la dio por perdida (token de renovación
   * revocado, usuario borrado).
   */
  | { estado: "sin_sesion"; expirada?: boolean }
  | { estado: "con_sesion"; correo: string }
  /**
   * Entró con su contraseña pero el token sigue en `aal1`, que el servidor
   * rechaza. `verificar`: ya tiene un dispositivo y falta el código.
   * `inscribir`: todavía no tiene ninguno y debe dar de alta el primero.
   */
  | { estado: "falta_segundo_paso"; correo: string; paso: "inscribir" | "verificar" }
  /**
   * Hay una sesión guardada cifrada que espera Face ID o huella. `irrecuperable`:
   * no hay forma de abrirla en este equipo y solo queda entrar con contraseña.
   */
  | { estado: "bloqueada"; mensaje?: string; irrecuperable?: boolean };

export type Dispositivo = { id: string; nombre: string; creadoEn: string };

export type ValorSesion = EstadoSesion & {
  /**
   * El enlace de correo que todavía hay que atender: con una invitación o una
   * recuperación, la persona tiene que definir su contraseña antes que nada.
   */
  enlace: EnlaceDeCorreo | null;
  /** El enlace ya se atendió: no vuelve a llevar a definir la contraseña. */
  olvidarEnlace(): void;
  /** `null` si entró; si no, el mensaje que se le muestra. */
  iniciarSesion(correo: string, contrasena: string): Promise<string | null>;
  /** Nunca falla: la respuesta es la misma haya o no cuenta con ese correo. */
  pedirEnlaceDeRecuperacion(correo: string): Promise<void>;
  /** `null` si se guardó; si no, el mensaje que se le muestra. */
  definirContrasena(contrasena: string): Promise<string | null>;
  /** Con la sesión abierta, desde Ajustes. `null` si se cambió; si no, el mensaje. */
  cambiarContrasena(contrasena: string): Promise<string | null>;
  /** Nunca falla: la sesión sale de este navegador aunque no haya red. */
  cerrarSesion(): Promise<void>;
  /*
    Verificación en dos pasos. Las que devuelven texto dan `null` si salió bien;
    si no, el mensaje en español. La sesión `aal2` llega sola por el oyente de
    Supabase: nadie tiene que tocar el estado a mano.
  */
  /** El código del dispositivo ya dado de alta. */
  verificarCodigo(codigo: string): Promise<string | null>;
  /** Da de alta el primer dispositivo, borrando antes el que quedó a medias. */
  iniciarInscripcion(): Promise<{ qr: string; clave: string } | { error: string }>;
  /** El primer código del alta que empezó `iniciarInscripcion`. */
  confirmarInscripcion(codigo: string): Promise<string | null>;
  /** Solo los verificados; `creadoEn` en ISO. */
  listarDispositivos(): Promise<Dispositivo[] | { error: string }>;
  /** Un dispositivo de respaldo, desde Ajustes. */
  agregarDispositivo(nombre: string): Promise<{ id: string; qr: string; clave: string } | { error: string }>;
  confirmarDispositivo(id: string, codigo: string): Promise<string | null>;
  quitarDispositivo(id: string): Promise<string | null>;
  /*
    Desbloqueo con Face ID o huella. Abrir o descartar la sesión guardada no
    cambia el estado a mano: la sesión llega después por el oyente de Supabase.
  */
  /** Si no se pudo, el estado sigue en `bloqueada` con el mensaje. */
  desbloquear(): Promise<void>;
  /** Descarta la sesión cifrada; la llave de acceso del equipo se conserva. */
  usarContrasena(): void;
  estadoDesbloqueo(): Promise<{ soportado: boolean; activo: boolean }>;
  /** `null` si quedó activo; si no, el mensaje. */
  activarDesbloqueo(): Promise<string | null>;
  desactivarDesbloqueo(): Promise<string | null>;
  /**
   * Acaba de entrar con contraseña en esta pestaña, el equipo recuerda su llave
   * de acceso y el desbloqueo está apagado. Restaurar una sesión no pregunta.
   */
  debePreguntarDesbloqueo: boolean;
  /** «Ahora no»: no vuelve a preguntar hasta la siguiente entrada con contraseña. */
  noPreguntarDesbloqueo(): void;
};

export const ContextoSesion = createContext<ValorSesion | null>(null);

export function useSesion(): ValorSesion {
  const valor = useContext(ContextoSesion);
  if (!valor) {
    throw new Error("useSesion debe usarse dentro de ProveedorSesion.");
  }
  return valor;
}
