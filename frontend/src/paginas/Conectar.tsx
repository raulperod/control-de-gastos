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
import { Link, useSearchParams } from "react-router-dom";

import { ErrorApi, reintentarConsulta } from "../api/cliente";
import { conexionesApi } from "../api/conexiones";
import {
  Boton,
  Chevron,
  CLASES_ENLACE_ACCION,
  EstadoConsulta,
  Insignia,
  MensajeError,
} from "../componentes/comunes/Basicos";
import {
  AVISO_CODIGO_INCOMPLETO,
  CampoCodigo,
  DIGITOS_CODIGO,
} from "../componentes/comunes/CampoCodigo";
import { MarcoSesion } from "../componentes/comunes/MarcoSesion";
import { useSesion } from "../sesion/contextoSesion";
import type { DecisionConexion, PermisoConexion, SolicitudConexion } from "../tipos";
import {
  destinoDe,
  mismoDestino,
  PERMISOS_CONEXION,
  TEXTO_IRREVERSIBLE,
  type SeguridadDestino,
} from "../utilidades/conexiones";
import { formatearMarcaMexico } from "../utilidades/fechas";

type Salida = "vencida" | "invalida" | "otro_destino";

const TEXTO_SALIDA: Record<Salida, { prefijo: string; texto: string }> = {
  vencida: { prefijo: "Solicitud vencida:", texto: "vuelve a conectar desde tu app." },
  invalida: { prefijo: "Enlace inválido:", texto: "abre la conexión desde tu app." },
  // La decisión ya se registró y la solicitud no se puede repetir: no se vuelve al formulario.
  otro_destino: {
    prefijo: "No se abrió la app:",
    texto:
      "devolvió una dirección distinta de la que se mostraba aquí y no se siguió por seguridad. Vuelve a conectar desde tu app.",
  },
};

const AVISO_DESTINO: Record<Exclude<SeguridadDestino, "segura">, string> = {
  app_local: "Esta dirección abre una app instalada en tu equipo, no una página web.",
  sin_cifrar: "Esta dirección no usa conexión segura (https): el código viajaría sin cifrar.",
};

/** Lo que se dice si, pasado un momento, la app no se abrió y la pestaña sigue aquí. */
const TEXTO_YA_DECIDIDO = {
  aceptada: "La conexión ya quedó autorizada; puedes cerrar esta pestaña.",
  rechazada: "La conexión quedó rechazada; puedes cerrar esta pestaña.",
};

/** Espera antes de suponer que la app no se abrió. */
const ESPERA_AVISO_SALIDA_MS = 5000;

const esVencida = (error: unknown) => error instanceof ErrorApi && error.codigo === 404;
const esInvalida = (error: unknown) => error instanceof ErrorApi && error.codigo === 400;

function irA(direccion: string) {
  window.location.assign(direccion);
}

export default function Conectar({
  navegarFuera = irA,
  esperaAvisoSalida = ESPERA_AVISO_SALIDA_MS,
}: {
  /** Se sustituye en las pruebas: jsdom no deja observar `location.assign`. */
  navegarFuera?: (direccion: string) => void;
  esperaAvisoSalida?: number;
}) {
  const [parametros] = useSearchParams();
  const id = parametros.get("solicitud") ?? "";

  const consulta = useQuery({
    queryKey: ["conexiones", "solicitud", id],
    queryFn: () => conexionesApi.solicitud(id),
    enabled: id !== "",
    // Una solicitud vencida o un enlace inválido no se arreglan por insistir.
    retry: (fallos, error) => !esVencida(error) && !esInvalida(error) && reintentarConsulta(fallos, error),
  });

  return (
    <MarcoSesion
      titulo="Conectar una app"
      descripcion="Una app pide acceso a tu cuenta de Control de Gastos."
    >
      {id === "" || esInvalida(consulta.error) ? (
        <SinSolicitud salida="invalida" />
      ) : esVencida(consulta.error) ? (
        <SinSolicitud salida="vencida" />
      ) : (
        <EstadoConsulta consulta={consulta}>
          {(solicitud) => (
            <Formulario
              key={solicitud.id}
              solicitud={solicitud}
              navegarFuera={navegarFuera}
              esperaAvisoSalida={esperaAvisoSalida}
            />
          )}
        </EstadoConsulta>
      )}
    </MarcoSesion>
  );
}

function SinSolicitud({ salida }: { salida: Salida }) {
  const { prefijo, texto } = TEXTO_SALIDA[salida];
  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="rounded-xl bg-atencion-suave px-4 py-3 text-sm text-atencion">
        <strong className="font-semibold">{prefijo}</strong> {texto}
      </p>
      <Link to="/" className={`${CLASES_ENLACE_ACCION} text-sm`}>
        Ir al Panel
        <Chevron />
      </Link>
    </div>
  );
}

function Formulario({
  solicitud,
  navegarFuera,
  esperaAvisoSalida,
}: {
  solicitud: SolicitudConexion;
  navegarFuera: (direccion: string) => void;
  esperaAvisoSalida: number;
}) {
  const { verificarCodigo } = useSesion();
  const pedidos = PERMISOS_CONEXION.filter(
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
  const [saliendo, setSaliendo] = useState<"aceptada" | "rechazada" | null>(null);
  const [sinAbrir, setSinAbrir] = useState(false);
  const [final, setFinal] = useState<Exclude<Salida, "invalida"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const enCurso = useRef(false);
  const idAviso = useId();

  useEffect(() => {
    if (pidiendoCodigo && !ocupado) campo.current?.focus();
  }, [pidiendoCodigo, ocupado, error]);

  useEffect(() => {
    if (saliendo === null) return;
    const temporizador = setTimeout(() => setSinAbrir(true), esperaAvisoSalida);
    return () => clearTimeout(temporizador);
  }, [saliendo, esperaAvisoSalida]);

  if (final) return <SinSolicitud salida={final} />;

  function alternar(permiso: PermisoConexion) {
    setMarcados((actuales) => {
      const nuevos = new Set(actuales);
      if (nuevos.has(permiso)) nuevos.delete(permiso);
      else nuevos.add(permiso);
      return nuevos;
    });
  }

  async function decidir(
    accion: () => Promise<DecisionConexion>,
    resultado: "aceptada" | "rechazada",
  ): Promise<boolean> {
    try {
      const { redireccion } = await accion();
      // El Worker arma la redirección; aun así, solo se sigue al destino que la persona vio.
      if (!mismoDestino(redireccion, solicitud.cliente.redirect_uri)) {
        setFinal("otro_destino");
        return true;
      }
      setSaliendo(resultado);
      navegarFuera(redireccion);
      return true;
    } catch (fallo) {
      if (esVencida(fallo)) setFinal("vencida");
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
      const permisos = PERMISOS_CONEXION.map(({ permiso }) => permiso).filter((permiso) =>
        marcados.has(permiso) || permiso === "gastos:leer",
      );
      const salio = await decidir(() => conexionesApi.aceptar(solicitud.id, permisos), "aceptada");
      if (salio) return; // `enCurso` queda en true: la decisión ya se tomó y no se repite.
      setCodigo("");
    }
    enCurso.current = false;
    setOcupado(false);
  }

  async function rechazar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    const salio = await decidir(() => conexionesApi.rechazar(solicitud.id), "rechazada");
    if (salio) return;
    enCurso.current = false;
    setOcupado(false);
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enCurso.current) return;
    if (pidiendoCodigo) void aceptar(codigo);
    else {
      setError(null);
      setPidiendoCodigo(true);
    }
  }

  function cambiarPermisos() {
    setPidiendoCodigo(false);
    setCodigo("");
    setError(null);
  }

  const bloqueado = ocupado || saliendo !== null;
  const vence = formatearMarcaMexico(solicitud.vence_en);
  const destino = destinoDe(solicitud.cliente.redirect_uri);

  return (
    <form noValidate onSubmit={enviar} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        {/* Quién recibe el acceso lo dice el destino; el nombre lo escribe la app y puede mentir. */}
        <div className="rounded-lg bg-elevada px-3 py-2.5">
          <p className="text-xs text-suave">Al aceptar, el acceso se entrega a</p>
          <h2 className="break-all text-base font-semibold">{destino.texto}</h2>
          <p className="mt-1 break-all font-mono text-xs text-suave">{solicitud.cliente.redirect_uri}</p>
        </div>
        {destino.seguridad !== "segura" && (
          <p className="rounded-lg bg-atencion-suave px-3 py-2.5 text-sm text-atencion">
            <strong className="font-semibold">Ojo:</strong> {AVISO_DESTINO[destino.seguridad]}
          </p>
        )}
        <dl className="grid gap-1 text-sm">
          <dt className="text-xs text-suave">Nombre que declara la app</dt>
          <dd className="break-words font-medium">{solicitud.cliente.nombre}</dd>
          {solicitud.client_id && (
            <>
              <dt className="mt-1 text-xs text-suave">Identificador de la app</dt>
              <dd className="break-all font-mono text-xs text-suave">{solicitud.client_id}</dd>
            </>
          )}
        </dl>
        <p
          id={idAviso}
          className="rounded-lg bg-atencion-suave px-3 py-2.5 text-sm text-atencion"
        >
          <strong className="font-semibold">Atención:</strong> Revisa que sea la app que crees
          estar autorizando: fíjate en la dirección, no solo en el nombre. Si no la reconoces o no
          empezaste tú la conexión, recházala.
        </p>
      </div>

      <fieldset className="flex flex-col gap-3" disabled={bloqueado || pidiendoCodigo}>
        <legend className="mb-2 text-sm font-semibold">Lo que podrá hacer</legend>
        {pedidos.map(({ permiso, titulo, descripcion, irreversible }) => {
          const fijo = permiso === "gastos:leer";
          const idDescripcion = `${idAviso}-${permiso}`;
          return (
            <label key={permiso} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={fijo || marcados.has(permiso)}
                disabled={fijo}
                aria-describedby={idDescripcion}
                onChange={() => alternar(permiso)}
              />
              <span className="grid gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5 font-medium">
                  {titulo}
                  {fijo && <span className="text-xs font-normal text-suave">Siempre incluido</span>}
                  {irreversible && <Insignia tono="atencion">{TEXTO_IRREVERSIBLE}</Insignia>}
                </span>
                <span id={idDescripcion} className="text-xs text-suave">
                  {descripcion}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {vence !== "—" && <p className="text-xs text-suave">Esta solicitud vence el {vence}.</p>}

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
          {sinAbrir ? TEXTO_YA_DECIDIDO[saliendo] : "Volviendo a la app…"}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {pidiendoCodigo && (
          <Boton variante="discreto" onClick={cambiarPermisos} deshabilitado={bloqueado}>
            Cambiar permisos
          </Boton>
        )}
        <Boton onClick={() => void rechazar()} deshabilitado={bloqueado}>
          Rechazar
        </Boton>
        <Boton variante="principal" tipo="submit" deshabilitado={bloqueado}>
          {pidiendoCodigo ? (ocupado ? "Verificando…" : "Confirmar y aceptar") : "Continuar"}
        </Boton>
      </div>
    </form>
  );
}
