/** Entrar con correo y contraseña. Las cuentas solo existen por invitación. */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import {
  avisoTexto,
  Boton,
  Campo,
  Chevron,
  CLASES_ENLACE_ACCION,
  CLASES_ENTRADA,
  EstadoCarga,
  MensajeError,
} from "../componentes/comunes/Basicos";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { hayAvisoDeActivacion, leerAvisoDeActivacion } from "../sesion/avisoDeActivacion";
import { useSesion } from "../sesion/contextoSesion";
import { destinoSeguro, RUTA_RECUPERAR_CONTRASENA } from "../sesion/rutas";

export default function IniciarSesion() {
  const sesion = useSesion();
  const [parametros] = useSearchParams();
  const [correo, setCorreo] = useState("");
  const [contrasena, setContrasena] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campoCorreo = useRef<HTMLInputElement>(null);
  const campoContrasena = useRef<HTMLInputElement>(null);

  // Sin sesión no hay alta en curso: un aviso pendiente quedó de una activación que
  // se interrumpió (la pestaña se recargó) y desviaría la próxima entrada al Panel.
  useEffect(() => {
    if (sesion.estado === "sin_sesion") leerAvisoDeActivacion();
  }, [sesion.estado]);

  // Al entrar, el proveedor vuelve a montar la aplicación con la sesión nueva y
  // esta pantalla nace ya con ella: es aquí, y no tras esperar a Supabase, donde
  // se lleva a la persona adonde iba.
  // Recién activado el segundo paso se va al Panel, que muestra el aviso. React
  // Router aplica la navegación del alta como transición, así que esta pantalla
  // puede montarse antes que ella con el `volver` todavía en la dirección.
  if (sesion.estado === "con_sesion") {
    const destino = hayAvisoDeActivacion() ? "/" : destinoSeguro(parametros.get("volver"));
    return <Navigate to={destino} replace />;
  }

  const expirada = parametros.get("motivo") === "expirada";
  const avisoCorreo = avisoTexto(correo, "tu correo");
  const avisoContrasena = avisoTexto(contrasena, "tu contraseña");

  async function entrar(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    if (avisoCorreo || avisoContrasena) {
      (avisoCorreo ? campoCorreo : campoContrasena).current?.focus();
      return;
    }
    setEnviando(true);
    setError(null);
    const mensaje = await sesion.iniciarSesion(correo, contrasena);
    setEnviando(false);
    setError(mensaje);
  }

  return (
    <MarcoSesion titulo="Iniciar sesión" descripcion="Entra con el correo de tu invitación.">
      {sesion.estado === "cargando" ? (
        <EstadoCarga />
      ) : (
        <>
          <form noValidate onSubmit={entrar} className="flex flex-col gap-4">
            {expirada && !error && (
              <p
                role="status"
                className="rounded-xl bg-atencion-suave px-4 py-3 text-sm font-medium text-atencion"
              >
                Tu sesión expiró. Inicia sesión de nuevo.
              </p>
            )}
            <Campo etiqueta="Correo" error={avisoCorreo} mostrarAviso={intentado}>
              <input
                ref={campoCorreo}
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                className={CLASES_ENTRADA}
                value={correo}
                onChange={(evento) => setCorreo(evento.target.value)}
              />
            </Campo>
            <Campo etiqueta="Contraseña" error={avisoContrasena} mostrarAviso={intentado}>
              <input
                ref={campoContrasena}
                type="password"
                autoComplete="current-password"
                className={CLASES_ENTRADA}
                value={contrasena}
                onChange={(evento) => setContrasena(evento.target.value)}
              />
            </Campo>
            {error && <MensajeError error={new Error(error)} />}
            <Boton variante="principal" tipo="submit" deshabilitado={enviando} className="w-full">
              {enviando ? "Entrando…" : "Entrar"}
            </Boton>
          </form>
          <Link to={RUTA_RECUPERAR_CONTRASENA} className={`${CLASES_ENLACE_ACCION} mt-4 text-sm`}>
            ¿Olvidaste tu contraseña?
            <Chevron />
          </Link>
        </>
      )}
    </MarcoSesion>
  );
}
