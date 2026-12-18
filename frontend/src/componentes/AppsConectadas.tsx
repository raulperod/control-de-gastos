/** «Apps conectadas» de Ajustes: quién tiene acceso, qué hizo y cómo quitárselo. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { ErrorApi } from "../api/cliente";
import { conexionesApi, direccionMcp } from "../api/conexiones";
import type { ActividadMcp, Conexion, PermisoConexion } from "../tipos";
import { fraseDeActividad, TITULO_PERMISO } from "../utilidades/conexiones";
import { formatearMarcaMexico } from "../utilidades/fechas";
import {
  AvisoGuardado,
  Boton,
  EstadoConsulta,
  Insignia,
  Panel,
  useTemporal,
} from "./comunes/Basicos";
import { Tabla } from "./comunes/Tabla";
import { DialogoConfirmacion } from "./comunes/Modal";

const CLAVE_CONEXIONES = ["conexiones"];
const CLAVE_LISTA = [...CLAVE_CONEXIONES, "lista"];
const CLAVE_ACTIVIDAD = [...CLAVE_CONEXIONES, "actividad"];

const TITULO_ACTIVIDAD = "Actividad de las apps conectadas";

/** Borrar no se deshace: la insignia lo dice con texto además del color. */
const textoDeInsignia = (permiso: PermisoConexion) =>
  permiso === "gastos:borrar" ? `${TITULO_PERMISO[permiso]} (irreversible)` : (TITULO_PERMISO[permiso] ?? permiso);

const yaNoExistia = (error: unknown) => error instanceof ErrorApi && error.codigo === 404;

export function AppsConectadas() {
  const clienteConsultas = useQueryClient();
  const [porRevocar, setPorRevocar] = useState<Conexion | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [enfocarTitulo, setEnfocarTitulo] = useState(false);
  const [aviso, setAviso] = useTemporal<string>(4000);
  const titulo = useRef<HTMLHeadingElement>(null);

  const conexiones = useQuery({ queryKey: CLAVE_LISTA, queryFn: conexionesApi.lista });
  const actividad = useQuery({ queryKey: CLAVE_ACTIVIDAD, queryFn: conexionesApi.actividad });

  const revocar = useMutation({
    mutationFn: (grant: string) => conexionesApi.revocar(grant),
    onSuccess: () => {
      setConfirmando(false);
      setEnfocarTitulo(true);
      setAviso(`Se quitó el acceso de «${porRevocar?.cliente ?? ""}».`);
      void clienteConsultas.invalidateQueries({ queryKey: CLAVE_CONEXIONES });
    },
    onError: (error) => {
      // Ya revocada (otra pestaña, o venció): no hay nada que reintentar; se refresca la lista.
      if (!yaNoExistia(error)) return;
      setConfirmando(false);
      setEnfocarTitulo(true);
      setAviso(`«${porRevocar?.cliente ?? ""}» ya no tenía acceso.`);
      void clienteConsultas.invalidateQueries({ queryKey: CLAVE_CONEXIONES });
    },
  });

  // El botón «Revocar» que tenía el foco desaparece con la conexión; el diálogo, al cerrarse,
  // se lo devuelve primero, y aquí pasa al título de la sección.
  useEffect(() => {
    if (!enfocarTitulo || confirmando) return;
    titulo.current?.focus();
    setEnfocarTitulo(false);
  }, [enfocarTitulo, confirmando]);

  return (
    <Panel titulo="Apps conectadas" refTitulo={titulo}>
      <div className="grid gap-6">
        <p className="text-sm text-suave">
          Las apps que conectaste pueden consultar y, si les diste permiso, capturar o borrar
          datos tuyos. Aquí ves cuáles son y puedes quitarles el acceso. El último uso es
          aproximado: se actualiza como mucho cada hora.
        </p>

        <EstadoConsulta consulta={conexiones} textoCarga="Consultando tus apps conectadas…">
          {(lista) =>
            lista.length === 0 ? (
              <p className="rounded-lg bg-control px-4 py-3 text-sm">
                Ninguna app tiene acceso todavía. Para conectar una, pega la dirección de
                «Conectar una app» (más abajo) en la configuración de la app y autoriza el acceso
                cuando se abra esta página.
              </p>
            ) : (
              <ul className="divide-y divide-borde">
                {lista.map((conexion) => (
                  <li
                    key={conexion.grant_id}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="grid min-w-0 gap-1.5">
                      <p className="text-sm font-medium break-words">{conexion.cliente}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {conexion.permisos.map((permiso) => (
                          <Insignia key={permiso} tono={permiso === "gastos:borrar" ? "atencion" : "neutro"}>
                            <span className="sr-only">Permiso:</span> {textoDeInsignia(permiso)}
                          </Insignia>
                        ))}
                      </div>
                      <p className="text-xs text-suave">
                        Conectada el {formatearMarcaMexico(conexion.creada_en)}
                        {" · "}
                        {conexion.ultimo_uso
                          ? `Último uso aprox. el ${formatearMarcaMexico(conexion.ultimo_uso)}`
                          : "Sin usar todavía"}
                      </p>
                    </div>
                    <Boton
                      variante="borrar"
                      aria-label={`Revocar el acceso de «${conexion.cliente}»`}
                      onClick={() => {
                        revocar.reset();
                        setPorRevocar(conexion);
                        setConfirmando(true);
                      }}
                    >
                      Revocar
                    </Boton>
                  </li>
                ))}
              </ul>
            )
          }
        </EstadoConsulta>

        <AvisoGuardado mensaje={aviso} />

        <TablaActividad consulta={actividad} />
        <ConectarUnaApp />
      </div>

      <DialogoConfirmacion
        abierto={confirmando}
        titulo={`¿Revocar el acceso de «${porRevocar?.cliente ?? ""}»?`}
        mensaje={`«${porRevocar?.cliente ?? ""}» dejará de poder consultar y modificar tus datos. Para volver a darle acceso tendrás que conectarla de nuevo.`}
        textoConfirmar="Revocar acceso"
        procesando={revocar.isPending}
        error={revocar.isError && !yaNoExistia(revocar.error) ? revocar.error : undefined}
        onCancelar={() => setConfirmando(false)}
        onConfirmar={() => porRevocar && revocar.mutate(porRevocar.grant_id)}
      />
    </Panel>
  );
}

function TablaActividad({
  consulta,
}: {
  consulta: Parameters<typeof EstadoConsulta<ActividadMcp[]>>[0]["consulta"];
}) {
  return (
    <section className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Actividad</h3>
        <p className="text-sm text-suave">
          Las últimas 50 veces que una app registró, cambió o borró algo. No se guardan montos
          ni textos, solo qué herramienta se usó.
        </p>
      </div>
      <EstadoConsulta consulta={consulta} textoCarga="Consultando la actividad…">
        {(filas) =>
          filas.length === 0 ? (
            <p className="text-sm text-suave">
              Todavía no hay actividad: aquí aparecerá lo que las apps conectadas registren o
              borren.
            </p>
          ) : (
            <Tabla
              titulo={TITULO_ACTIVIDAD}
              columnas={[{ titulo: "Fecha" }, { titulo: "App" }, { titulo: "Qué hizo" }]}
            >
              {filas.map((fila) => (
                <tr key={fila.id} className="border-b border-borde-suave last:border-0">
                  <td className="cifra py-2 pr-3 align-top">{formatearMarcaMexico(fila.creada_en)}</td>
                  <td className="break-words py-2 pr-3 align-top">{fila.cliente}</td>
                  <td className="py-2 align-top">
                    <QueHizo fila={fila} />
                    {fila.registro_id !== null && (
                      <span className="ml-2 text-xs text-suave">Ref. {fila.registro_id}</span>
                    )}
                  </td>
                </tr>
              ))}
            </Tabla>
          )
        }
      </EstadoConsulta>
    </section>
  );
}

/** «Registró un gasto»; un borrado lleva «Borró» en una insignia, que se lee además del color. */
function QueHizo({ fila }: { fila: ActividadMcp }) {
  const frase = fraseDeActividad(fila);
  if (fila.metodo !== "DELETE" || !frase.startsWith("Borró ")) return <span>{frase}</span>;
  return (
    <span>
      <Insignia tono="atencion">Borró</Insignia> {frase.slice("Borró ".length)}
    </span>
  );
}

function ConectarUnaApp() {
  const direccion = direccionMcp();
  const [copiada, setCopiada] = useTemporal<true>(3000);
  const [errorAlCopiar, setErrorAlCopiar] = useState(false);

  async function copiar() {
    if (!direccion) return;
    setErrorAlCopiar(false);
    try {
      await navigator.clipboard.writeText(direccion);
      setCopiada(true);
    } catch {
      setErrorAlCopiar(true);
    }
  }

  return (
    <section className="grid gap-3 border-t border-borde-suave pt-5">
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Conectar una app</h3>
        <p className="text-sm text-suave">
          Esta es la dirección del servidor. Cada app te pedirá autorizar el acceso aquí mismo,
          con el código de tu app autenticadora.
        </p>
      </div>
      {direccion ? (
        <div className="flex flex-wrap items-center gap-3">
          <code className="cifra min-w-0 break-all rounded-lg bg-control px-3 py-2 text-sm">
            {direccion}
          </code>
          <Boton onClick={() => void copiar()}>Copiar dirección</Boton>
        </div>
      ) : (
        <p className="rounded-lg bg-control px-3 py-2 text-sm text-suave">
          La dirección del servidor MCP se fija al publicar la app con su dominio propio. En esta
          copia local no hay una que copiar.
        </p>
      )}
      <AvisoGuardado mensaje={copiada ? "Dirección copiada" : null} />
      {errorAlCopiar && (
        <p role="alert" className="text-sm text-negativo">
          No se pudo copiar. Selecciona la dirección y cópiala a mano.
        </p>
      )}

      <details className="rounded-lg bg-control px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">En Claude</summary>
        <ol className="mt-2 grid list-decimal gap-1 pl-5 text-suave">
          <li>Abre Customize → Connectors, pulsa «+ Add» y luego «Add custom connector».</li>
          <li>Escribe un nombre, por ejemplo «Control de gastos», pega la dirección y pulsa «Continue».</li>
          <li>Elige OAuth como método de acceso y pulsa «Add» y luego «Connect».</li>
          <li>Se abrirá esta página para autorizar. Revisa los permisos y escribe tu código.</li>
        </ol>
        <p className="mt-2 text-xs text-suave">
          Los nombres de los menús de Claude pueden variar entre versiones; busca la opción de
          conectores personalizados.
        </p>
      </details>
      <details className="rounded-lg bg-control px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">En otras apps</summary>
        <ol className="mt-2 grid list-decimal gap-1 pl-5 text-suave">
          <li>Busca la opción para agregar un servidor MCP remoto (tipo Streamable HTTP).</li>
          <li>Pega la dirección y elige OAuth. La app descubre sola cómo autorizarse.</li>
          <li>Autoriza el acceso en la página que se abra y revisa a dónde vuelve.</li>
        </ol>
      </details>
    </section>
  );
}
