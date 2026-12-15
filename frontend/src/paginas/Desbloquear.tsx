/**
 * La sesión guardada en este equipo está cifrada y espera a Face ID o la huella.
 *
 * No se pide al montar: iOS exige que la verificación nazca de un toque.
 */

import { useState } from "react";

import { Boton, CLASES_ENLACE_ACCION } from "../componentes/comunes/Basicos";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { useSesion } from "../sesion/contextoSesion";

export default function Desbloquear() {
  const sesion = useSesion();
  const [esperando, setEsperando] = useState(false);
  if (sesion.estado !== "bloqueada") return null;
  const { mensaje, irrecuperable } = sesion;

  async function desbloquear() {
    setEsperando(true);
    try {
      await sesion.desbloquear();
    } finally {
      setEsperando(false);
    }
  }

  return (
    <MarcoSesion
      titulo="Desbloquear"
      descripcion="Confirma tu identidad con Face ID o tu huella para abrir tu sesión."
    >
      <div className="flex flex-col gap-4">
        {mensaje && (
          <p
            role="alert"
            className={`rounded-xl px-4 py-3 text-sm font-medium ${
              irrecuperable ? "bg-negativo-suave text-negativo" : "bg-atencion-suave text-atencion"
            }`}
          >
            {mensaje}
          </p>
        )}
        {!irrecuperable && (
          <Boton
            variante="principal"
            deshabilitado={esperando}
            onClick={() => void desbloquear()}
            className="w-full"
          >
            Desbloquear
          </Boton>
        )}
        <button
          type="button"
          onClick={sesion.usarContrasena}
          className={`${CLASES_ENLACE_ACCION} self-start text-sm`}
        >
          Iniciar sesión con contraseña
        </button>
      </div>
    </MarcoSesion>
  );
}
