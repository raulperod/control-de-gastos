/**
 * Pedir un enlace para restablecer la contraseña.
 *
 * La respuesta es siempre la misma, haya o no cuenta con ese correo y aunque
 * Supabase falle: otra cosa le diría a un extraño qué correos tienen cuenta.
 */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import {
  avisoTexto,
  Boton,
  Campo,
  CLASES_ENLACE_ACCION,
  CLASES_ENTRADA,
} from "../componentes/comunes/Basicos";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { useSesion } from "../sesion/contextoSesion";
import { RUTA_INICIAR_SESION } from "../sesion/rutas";

export default function RecuperarContrasena() {
  const { pedirEnlaceDeRecuperacion } = useSesion();
  const [correo, setCorreo] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const avisoCorreo = avisoTexto(correo, "tu correo");
  const campoCorreo = useRef<HTMLInputElement>(null);
  const confirmacion = useRef<HTMLParagraphElement>(null);

  // El formulario desaparece con el foco dentro: sin moverlo, el teclado
  // volvería al principio de la página.
  useEffect(() => {
    if (enviado) confirmacion.current?.focus();
  }, [enviado]);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    if (avisoCorreo) {
      campoCorreo.current?.focus();
      return;
    }
    setEnviando(true);
    await pedirEnlaceDeRecuperacion(correo);
    setEnviando(false);
    setEnviado(true);
  }

  return (
    <MarcoSesion
      titulo="Recuperar contraseña"
      descripcion="Te mandaremos un enlace para que definas una nueva."
      pie={
        // Regresa: un chevron hacia adelante diría lo contrario.
        <Link to={RUTA_INICIAR_SESION} className={CLASES_ENLACE_ACCION}>
          Volver a iniciar sesión
        </Link>
      }
    >
      {/* La región existe desde el principio: un lector de pantalla solo anuncia
          los cambios de una región que ya estaba ahí. */}
      <div role="status">
        {enviado && (
          <p ref={confirmacion} tabIndex={-1} className="text-sm">
            Si el correo tiene una cuenta, te enviamos un enlace para restablecer la contraseña.
          </p>
        )}
      </div>
      {!enviado && (
        <form noValidate onSubmit={enviar} className="flex flex-col gap-4">
          <Campo etiqueta="Correo" error={avisoCorreo} mostrarAviso={intentado}>
            <input
              ref={campoCorreo}
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              className={CLASES_ENTRADA}
              value={correo}
              onChange={(evento) => setCorreo(evento.target.value)}
            />
          </Campo>
          <Boton variante="principal" tipo="submit" deshabilitado={enviando} className="w-full">
            {enviando ? "Enviando…" : "Enviar enlace"}
          </Boton>
        </form>
      )}
    </MarcoSesion>
  );
}
