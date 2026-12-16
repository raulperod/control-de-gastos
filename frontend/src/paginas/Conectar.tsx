/**
 * El consentimiento de una app que quiere conectarse a la cuenta (Claude u otro
 * agente). El servidor MCP manda aquí al navegador con `?solicitud=<id>`; al
 * decidir, el Worker devuelve la dirección de vuelta a la app y se sigue a ella
 * tal cual: armarla aquí permitiría mandar el código a donde no se pidió.
 *
 * Aceptar pide un código nuevo de la app autenticadora aunque la sesión ya tenga
 * el segundo paso: el Worker exige uno de los últimos 5 minutos. Rechazar no.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import { ErrorApi, reintentarConsulta } from "../api/cliente";
import { conexionesApi } from "../api/conexiones";
import { Boton, EstadoConsulta, MensajeError } from "../componentes/comunes/Basicos";
import {
  AVISO_CODIGO_INCOMPLETO,
  CampoCodigo,
  DIGITOS_CODIGO,
} from "../componentes/comunes/CampoCodigo";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { useSesion } from "../sesion/contextoSesion";
import type { DecisionConexion, PermisoConexion, SolicitudConexion } from "../tipos";

const MENSAJE_VENCIDA = "La solicitud venció. Vuelve a conectar desde tu app.";

const PERMISOS: { permiso: PermisoConexion; titulo: string; descripcion: string }[] = [
  {
    permiso: "gastos:leer",
    titulo: "Consultar tus datos",
    descripcion:
      "Ver gastos, ingresos, tarjetas, cuentas, presupuestos y resúmenes. Toda conexión lo incluye.",
  },
  {
    permiso: "gastos:escribir",
    titulo: "Capturar y editar",
    descripcion: "Registrar y cambiar gastos, ingresos y pagos, y confirmar fijos y nómina.",
  },
  {
    permiso: "gastos:borrar",
    titulo: "Borrar registros",
    descripcion: "Eliminar gastos, ingresos y otros registros. Lo eliminado no se recupera.",
  },
];

const esVencida = (error: unknown) => error instanceof ErrorApi && error.codigo === 404;

function hostDe(direccion: string): string {
  try {
    return new URL(direccion).host || direccion;
  } catch {
    return direccion;
  }
}

function horaDe(instante: string): string | null {
  const marca = Date.parse(instante);
  if (Number.isNaN(marca)) return null;
  return new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit" }).format(marca);
}

function irA(direccion: string) {
  window.location.assign(direccion);
}

export default function Conectar({
  navegarFuera = irA,
}: {
  /** Se sustituye en las pruebas: jsdom no deja observar `location.assign`. */
  navegarFuera?: (direccion: string) => void;
}) {
  const [parametros] = useSearchParams();
  const id = parametros.get("solicitud") ?? "";

  const consulta = useQuery({
    queryKey: ["conexiones", "solicitud", id],
    queryFn: () => conexionesApi.solicitud(id),
    enabled: id !== "",
    // Una solicitud vencida no vuelve a existir por insistir.
    retry: (fallos, error) => !esVencida(error) && reintentarConsulta(fallos, error),
  });

  return (
    <MarcoSesion
      titulo="Conectar una app"
      descripcion="Una app pide acceso a tu cuenta de Control de Gastos."
    >
      {id === "" || esVencida(consulta.error) ? (
        <Vencida />
      ) : (
        <EstadoConsulta consulta={consulta}>
          {(solicitud) => (
            <Formulario key={solicitud.id} solicitud={solicitud} navegarFuera={navegarFuera} />
          )}
        </EstadoConsulta>
      )}
    </MarcoSesion>
  );
}

function Vencida() {
  return (
    <p className="rounded-xl bg-atencion-suave px-4 py-3 text-sm font-medium text-atencion">
      {MENSAJE_VENCIDA}
    </p>
  );
}

function Formulario({
  solicitud,
  navegarFuera,
}: {
  solicitud: SolicitudConexion;
  navegarFuera: (direccion: string) => void;
}) {
  const { verificarCodigo } = useSesion();
  const pedidos = PERMISOS.filter(
    ({ permiso }) => permiso === "gastos:leer" || solicitud.permisos.includes(permiso),
  );
  // Borrar empieza desmarcado: lo que no se recupera se concede a propósito.
  const [marcados, setMarcados] = useState<Set<PermisoConexion>>(
    () =>
      new Set(
        pedidos
          .map(({ permiso }) => permiso)
          .filter((permiso) => permiso !== "gastos:borrar"),
      ),
  );
  const [pidiendoCodigo, setPidiendoCodigo] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [saliendo, setSaliendo] = useState(false);
  const [vencida, setVencida] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const enCurso = useRef(false);
  const idAviso = useId();

  useEffect(() => {
    if (pidiendoCodigo && !ocupado) campo.current?.focus();
  }, [pidiendoCodigo, ocupado, error]);

  if (vencida) return <Vencida />;

  function alternar(permiso: PermisoConexion) {
    setMarcados((actuales) => {
      const nuevos = new Set(actuales);
      if (nuevos.has(permiso)) nuevos.delete(permiso);
      else nuevos.add(permiso);
      return nuevos;
    });
  }

  async function decidir(accion: () => Promise<DecisionConexion>): Promise<boolean> {
    try {
      const { redireccion } = await accion();
      setSaliendo(true);
      navegarFuera(redireccion);
      return true;
    } catch (fallo) {
      if (esVencida(fallo)) setVencida(true);
      else setError(fallo instanceof Error ? fallo.message : "No se pudo completar. Intenta de nuevo.");
      return false;
    }
  }

  async function aceptar(valor: string) {
    if (enCurso.current) return;
    if (valor.length < DIGITOS_CODIGO) {
      setError(AVISO_CODIGO_INCOMPLETO);
      campo.current?.focus();
      return;
    }
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    const mensaje = await verificarCodigo(valor);
    if (mensaje) {
      setCodigo("");
      setError(mensaje);
    } else {
      const permisos = PERMISOS.map(({ permiso }) => permiso).filter((permiso) =>
        marcados.has(permiso) || permiso === "gastos:leer",
      );
      const salio = await decidir(() => conexionesApi.aceptar(solicitud.id, permisos));
      if (!salio) setCodigo("");
    }
    enCurso.current = false;
    setOcupado(false);
  }

  async function rechazar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    await decidir(() => conexionesApi.rechazar(solicitud.id));
    enCurso.current = false;
    setOcupado(false);
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (pidiendoCodigo) void aceptar(codigo);
    else {
      setError(null);
      setPidiendoCodigo(true);
    }
  }

  const bloqueado = ocupado || saliendo;
  const hora = horaDe(solicitud.vence_en);

  return (
    <form noValidate onSubmit={enviar} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          <strong className="text-base font-semibold">{solicitud.cliente.nombre}</strong>{" "}
          quiere conectarse a tu cuenta.
        </p>
        <div className="rounded-lg bg-elevada px-3 py-2.5">
          <p className="text-xs text-suave">Al terminar volverás a</p>
          <p className="text-sm font-semibold">{hostDe(solicitud.cliente.redirect_uri)}</p>
          <p className="mt-1 break-all font-mono text-xs">{solicitud.cliente.redirect_uri}</p>
        </div>
        <p
          id={idAviso}
          className="rounded-lg bg-atencion-suave px-3 py-2.5 text-sm text-atencion"
        >
          <strong className="font-semibold">Atención:</strong> Revisa que sea la app que crees
          estar autorizando. Si no la reconoces o no empezaste tú la conexión, recházala.
        </p>
      </div>

      <fieldset className="flex flex-col gap-3" disabled={bloqueado || pidiendoCodigo}>
        <legend className="mb-2 text-sm font-semibold">Lo que podrá hacer</legend>
        {pedidos.map(({ permiso, titulo, descripcion }) => {
          const fijo = permiso === "gastos:leer";
          const idDescripcion = `${idAviso}-${permiso}`;
          return (
            <div key={permiso} className="flex items-start gap-2 text-sm">
              <input
                id={`${idDescripcion}-casilla`}
                type="checkbox"
                className="mt-0.5"
                checked={fijo || marcados.has(permiso)}
                disabled={fijo}
                aria-describedby={idDescripcion}
                onChange={() => alternar(permiso)}
              />
              <div>
                <label htmlFor={`${idDescripcion}-casilla`} className="font-medium">
                  {titulo}
                </label>
                <p id={idDescripcion} className="text-xs text-suave">
                  {descripcion}
                </p>
              </div>
            </div>
          );
        })}
      </fieldset>

      {hora && <p className="text-xs text-suave">Esta solicitud vence a las {hora}.</p>}

      {pidiendoCodigo && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            Para aceptar, escribe el código de 6 dígitos de tu app autenticadora.
          </p>
          <CampoCodigo
            ref={campo}
            valor={codigo}
            onCambio={setCodigo}
            onCompleto={(completo) => void aceptar(completo)}
            deshabilitado={bloqueado}
            error={error}
          />
        </div>
      )}

      {error && <MensajeError error={new Error(error)} />}
      {saliendo && (
        <p role="status" className="text-sm text-suave">
          Volviendo a la app…
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Boton onClick={() => void rechazar()} deshabilitado={bloqueado}>
          Rechazar
        </Boton>
        <Boton variante="principal" tipo="submit" deshabilitado={bloqueado}>
          {pidiendoCodigo ? (ocupado ? "Verificando…" : "Confirmar y aceptar") : "Aceptar"}
        </Boton>
      </div>
    </form>
  );
}
