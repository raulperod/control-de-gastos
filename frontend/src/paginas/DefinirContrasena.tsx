/**
 * Definir la contraseña: adonde llevan la invitación y la recuperación.
 *
 * El enlace del correo ya abrió una sesión; aquí solo se le pone contraseña.
 * Sin sesión —el enlace venció o ya se usó— no hay a quién ponérsela.
 */

import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import {
  Boton,
  Campo,
  Chevron,
  CLASES_ENLACE_ACCION,
  CLASES_ENTRADA,
  EstadoCarga,
  MensajeError,
} from "../componentes/comunes/Basicos";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { MENSAJES_SESION } from "../sesion/errores";
import { useSesion } from "../sesion/contextoSesion";
import { RUTA_RECUPERAR_CONTRASENA } from "../sesion/rutas";
import { AVISOS_CONTRASENA, LARGO_MINIMO_CONTRASENA, validarContrasena } from "../sesion/validacion";

export default function DefinirContrasena() {
  const sesion = useSesion();
  const { enlace, olvidarEnlace } = sesion;
  const navegar = useNavigate();
  // Un enlace que Supabase rechazó deja la sesión como estaba, que puede ser la
  // de otra persona: el aviso se decide por el enlace y no por la sesión. Se
  // guarda en el proveedor y no aquí porque, si llega una sesión, el proveedor
  // vuelve a montar esta pantalla y un estado propio se perdería.
  const rechazado = enlace === "invalido";
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campoNueva = useRef<HTMLInputElement>(null);
  const campoRepetida = useRef<HTMLInputElement>(null);

  const aviso = validarContrasena(nueva, repetida);
  const avisoNueva = aviso === AVISOS_CONTRASENA.corta ? aviso : null;
  const avisoRepetida = aviso === AVISOS_CONTRASENA.noCoinciden ? aviso : null;

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    if (aviso) {
      (avisoNueva ? campoNueva : campoRepetida).current?.focus();
      return;
    }
    setGuardando(true);
    setError(null);
    const mensaje = await sesion.definirContrasena(nueva);
    setGuardando(false);
    if (mensaje) {
      setError(mensaje);
      return;
    }
    navegar("/", { replace: true });
  }

  if (rechazado || sesion.estado === "sin_sesion") {
    return (
      <MarcoSesion titulo="Define tu contraseña">
        <p className="text-sm">{MENSAJES_SESION.enlaceInvalido}</p>
        {/* Al pedir otro, el enlace rechazado ya está atendido y deja de traer
            a la persona aquí. */}
        <Link
          to={RUTA_RECUPERAR_CONTRASENA}
          onClick={olvidarEnlace}
          className={`${CLASES_ENLACE_ACCION} mt-3 text-sm`}
        >
          Pedir un enlace nuevo
          <Chevron />
        </Link>
      </MarcoSesion>
    );
  }

  return (
    <MarcoSesion
      titulo="Define tu contraseña"
      descripcion={
        "correo" in sesion ? `Con ella entrarás como ${sesion.correo}.` : undefined
      }
    >
      {sesion.estado === "cargando" || sesion.estado === "bloqueada" ? (
        <EstadoCarga />
      ) : (
        <form noValidate onSubmit={guardar} className="flex flex-col gap-4">
          {/* Para que el gestor de contraseñas sepa de qué cuenta es la nueva. */}
          <input type="email" autoComplete="username" value={sesion.correo} readOnly hidden />
          <Campo
            etiqueta="Contraseña nueva"
            ayuda={`Al menos ${LARGO_MINIMO_CONTRASENA} caracteres.`}
            error={avisoNueva}
            mostrarAviso={intentado}
          >
            <input
              ref={campoNueva}
              type="password"
              autoComplete="new-password"
              className={CLASES_ENTRADA}
              value={nueva}
              onChange={(evento) => setNueva(evento.target.value)}
            />
          </Campo>
          <Campo etiqueta="Repite la contraseña" error={avisoRepetida} mostrarAviso={intentado}>
            <input
              ref={campoRepetida}
              type="password"
              autoComplete="new-password"
              className={CLASES_ENTRADA}
              value={repetida}
              onChange={(evento) => setRepetida(evento.target.value)}
            />
          </Campo>
          {error && <MensajeError error={new Error(error)} />}
          <Boton variante="principal" tipo="submit" deshabilitado={guardando} className="w-full">
            {guardando ? "Guardando…" : "Guardar contraseña"}
          </Boton>
        </form>
      )}
    </MarcoSesion>
  );
}
