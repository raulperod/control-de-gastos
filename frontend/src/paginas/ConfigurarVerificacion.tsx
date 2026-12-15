/**
 * El alta del primer dispositivo: quien todavía no tiene ninguno no puede ver
 * sus datos hasta darlo de alta, porque la verificación es obligatoria.
 *
 * El alta se pide una sola vez al llegar. Si la persona cierra la pestaña a la
 * mitad, el proveedor borra el factor a medias la próxima vez.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { AltaTotp } from "../componentes/comunes/AltaTotp";
import { Boton, EstadoCarga, MensajeError } from "../componentes/comunes/Basicos";
import {
  AVISO_CODIGO_INCOMPLETO,
  CampoCodigo,
  DIGITOS_CODIGO,
} from "../componentes/comunes/CampoCodigo";
import { MarcoSesion, UsarOtraCuenta } from "../componentes/comunes/MarcoSesion";
import { leerAvisoDeActivacion, marcarAvisoDeActivacion } from "../sesion/avisoDeActivacion";
import { useSesion } from "../sesion/contextoSesion";

type Alta = { qr: string; clave: string } | { error: string } | null;

export default function ConfigurarVerificacion() {
  const { iniciarInscripcion, confirmarInscripcion } = useSesion();
  const navegar = useNavigate();
  const [alta, setAlta] = useState<Alta>(null);
  const [codigo, setCodigo] = useState("");
  const [activando, setActivando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const pedida = useRef(false);

  const pedirAlta = useCallback(async () => {
    setAlta(null);
    setAlta(await iniciarInscripcion());
  }, [iniciarInscripcion]);

  // Una sola vez aunque el modo estricto corra el efecto dos veces: dos altas a
  // la vez dejarían en pantalla un QR distinto del que espera el código.
  useEffect(() => {
    if (pedida.current) return;
    pedida.current = true;
    void pedirAlta();
  }, [pedirAlta]);

  // Tras un intento fallido el foco vuelve al campo. Al llegar no se enfoca: en
  // el celular, el teclado taparía el QR que hay que escanear.
  useEffect(() => {
    if (!activando && error) campo.current?.focus();
  }, [activando, error]);

  async function activar(evento: FormEvent) {
    evento.preventDefault();
    if (activando) return;
    if (codigo.length < DIGITOS_CODIGO) {
      setError(AVISO_CODIGO_INCOMPLETO);
      campo.current?.focus();
      return;
    }
    setActivando(true);
    setError(null);
    // Bandera y ruta, antes de confirmar y no después: al aceptarse el código la
    // sesión pasa a `aal2` y las rutas se montan antes de que esta llamada
    // regrese. Así se entra al Panel con el aviso y no a la ruta de `volver`.
    // Mientras tanto App sigue mostrando esta pantalla, en cualquier ruta.
    marcarAvisoDeActivacion();
    navegar("/", { replace: true });
    const mensaje = await confirmarInscripcion(codigo);
    if (mensaje) {
      leerAvisoDeActivacion();
      setCodigo("");
      setError(mensaje);
    }
    setActivando(false);
  }

  return (
    <MarcoSesion
      titulo="Configura la verificación en dos pasos"
      descripcion="Además de tu contraseña, te pediremos un código de tu celular, así nadie entra aunque la conozca."
      pie={<UsarOtraCuenta />}
    >
      {alta === null ? (
        <EstadoCarga texto="Preparando el código QR…" />
      ) : "error" in alta ? (
        <div className="flex flex-col gap-4">
          <MensajeError error={new Error(alta.error)} />
          <Boton onClick={() => void pedirAlta()} className="w-full">
            Intentar de nuevo
          </Boton>
        </div>
      ) : (
        <form noValidate onSubmit={activar} className="flex flex-col gap-5">
          <AltaTotp qr={alta.qr} clave={alta.clave} />
          <div className="flex flex-col gap-1.5">
            <p className="text-sm">Escribe el código de 6 dígitos que muestra tu app.</p>
            <CampoCodigo
              ref={campo}
              valor={codigo}
              onCambio={setCodigo}
              deshabilitado={activando}
              error={error}
            />
          </div>
          {error && <MensajeError error={new Error(error)} />}
          <Boton variante="principal" tipo="submit" deshabilitado={activando} className="w-full">
            {activando ? "Activando…" : "Activar"}
          </Boton>
        </form>
      )}
    </MarcoSesion>
  );
}
