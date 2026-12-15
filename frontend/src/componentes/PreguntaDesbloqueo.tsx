/** La pregunta que sigue a entrar con contraseña: proteger la sesión con Face ID o no. */

import { useState } from "react";

import { useSesion } from "../sesion/contextoSesion";
import { Boton, MensajeError } from "./comunes/Basicos";
import { Modal } from "./comunes/Modal";

/** Se muestra antes de activar, en Ajustes y en la pregunta tras entrar. */
export const AVISO_CODIGO_DEL_TELEFONO =
  "Si Face ID falla, el celular ofrece su código de desbloqueo, así que quien lo conozca podrá abrir la app en este equipo.";

export function PreguntaDesbloqueo() {
  const { debePreguntarDesbloqueo, activarDesbloqueo, noPreguntarDesbloqueo } = useSesion();
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function proteger() {
    setProcesando(true);
    setError(null);
    const mensaje = await activarDesbloqueo();
    setProcesando(false);
    if (mensaje) setError(mensaje);
  }

  return (
    <Modal
      abierto={debePreguntarDesbloqueo}
      titulo="¿Proteger esta sesión con Face ID o huella?"
      onCerrar={() => {
        if (!procesando) noPreguntarDesbloqueo();
      }}
      ancho="max-w-md"
    >
      <div className="grid gap-4">
        {error && <MensajeError error={new Error(error)} />}
        <p className="text-sm">
          La próxima vez que abras la app en este equipo, entrarás con Face ID o huella en vez de
          tu contraseña.
        </p>
        <p className="text-sm text-suave">{AVISO_CODIGO_DEL_TELEFONO}</p>
        <div className="flex justify-end gap-2">
          <Boton deshabilitado={procesando} onClick={() => noPreguntarDesbloqueo()}>
            Ahora no
          </Boton>
          <Boton variante="principal" deshabilitado={procesando} onClick={() => void proteger()}>
            {procesando ? "Protegiendo…" : "Proteger"}
          </Boton>
        </div>
      </div>
    </Modal>
  );
}
