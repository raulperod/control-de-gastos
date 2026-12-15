/**
 * El segundo paso al entrar: el código del dispositivo ya dado de alta.
 *
 * App la muestra en cualquier ruta mientras falte el código, sin cambiar la
 * dirección: al verificar, la sesión pasa sola a `con_sesion` y la persona sigue
 * adonde iba.
 */

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Boton, MensajeError } from "../componentes/comunes/Basicos";
import {
  AVISO_CODIGO_INCOMPLETO,
  CampoCodigo,
  DIGITOS_CODIGO,
} from "../componentes/comunes/CampoCodigo";
import { MarcoSesion, UsarOtraCuenta } from "../componentes/comunes/MarcoSesion";
import { useSesion } from "../sesion/contextoSesion";

export default function CodigoVerificacion() {
  const { verificarCodigo } = useSesion();
  const [codigo, setCodigo] = useState("");
  const [verificando, setVerificando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const enCurso = useRef(false);

  // Al llegar y tras cada intento fallido, el foco vuelve al campo: el campo se
  // deshabilita mientras verifica y el navegador le quita el foco.
  useEffect(() => {
    if (!verificando) campo.current?.focus();
  }, [verificando, error]);

  async function verificar(valor: string) {
    if (enCurso.current) return;
    if (valor.length < DIGITOS_CODIGO) {
      setError(AVISO_CODIGO_INCOMPLETO);
      campo.current?.focus();
      return;
    }
    enCurso.current = true;
    setVerificando(true);
    setError(null);
    const mensaje = await verificarCodigo(valor);
    enCurso.current = false;
    // Si salió bien, esta pantalla ya no está: App pasa a la ruta pedida.
    if (mensaje) {
      setCodigo("");
      setError(mensaje);
    }
    setVerificando(false);
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    void verificar(codigo);
  }

  return (
    <MarcoSesion
      titulo="Código de verificación"
      descripcion="Abre tu app autenticadora y escribe el código de 6 dígitos de Control de Gastos."
      pie={<UsarOtraCuenta />}
    >
      <form noValidate onSubmit={enviar} className="flex flex-col gap-4">
        <CampoCodigo
          ref={campo}
          valor={codigo}
          onCambio={setCodigo}
          onCompleto={(completo) => void verificar(completo)}
          deshabilitado={verificando}
          error={error}
        />
        {error && <MensajeError error={new Error(error)} />}
        <Boton variante="principal" tipo="submit" deshabilitado={verificando} className="w-full">
          {verificando ? "Verificando…" : "Verificar"}
        </Boton>
      </form>
    </MarcoSesion>
  );
}
