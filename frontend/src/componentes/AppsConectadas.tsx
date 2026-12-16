/** «Apps conectadas» de Ajustes: quién tiene acceso, qué hizo y cómo quitárselo. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { conexionesApi, DIRECCION_MCP } from "../api/conexiones";
import type { ActividadMcp, Conexion, PermisoConexion } from "../tipos";
import { formatearMarcaMexico } from "../utilidades/fechas";
import {
  AvisoGuardado,
  Boton,
  EstadoConsulta,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "./comunes/Basicos";
import { DialogoConfirmacion } from "./comunes/Modal";

const CLAVE_CONEXIONES = ["conexiones"];
const CLAVE_LISTA = [...CLAVE_CONEXIONES, "lista"];
const CLAVE_ACTIVIDAD = [...CLAVE_CONEXIONES, "actividad"];

const TEXTO_PERMISO: Record<PermisoConexion, string> = {
  "gastos:leer": "Consultar",
  "gastos:escribir": "Escribir",
  "gastos:borrar": "Borrar",
};

const TEXTO_METODO: Record<ActividadMcp["metodo"], string> = {
  POST: "Registró",
  PUT: "Modificó",
  DELETE: "Borró",
};

export function AppsConectadas() {
  const clienteConsultas = useQueryClient();
  const [porRevocar, setPorRevocar] = useState<Conexion | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [aviso, setAviso] = useTemporal<string>(4000);

  const conexiones = useQuery({ queryKey: CLAVE_LISTA, queryFn: conexionesApi.lista });
  const actividad = useQuery({ queryKey: CLAVE_ACTIVIDAD, queryFn: conexionesApi.actividad });

  const revocar = useMutation({
    mutationFn: (grant: string) => conexionesApi.revocar(grant),
    onSuccess: () => {
      setConfirmando(false);
      setAviso(`Se quitó el acceso de «${porRevocar?.cliente ?? ""}».`);
      void clienteConsultas.invalidateQueries({ queryKey: CLAVE_CONEXIONES });
    },
    onError: () => setConfirmando(false),
  });

  return (
    <Panel titulo="Apps conectadas">
      <div className="grid gap-6">
        <p className="text-sm text-suave">
          Las apps de IA que conectaste pueden consultar y, si les diste permiso, capturar o
          borrar datos tuyos. Aquí ves cuáles son y puedes quitarles el acceso.
        </p>

        {revocar.isError && <MensajeError error={revocar.error} />}

        <EstadoConsulta consulta={conexiones} textoCarga="Consultando tus apps conectadas…">
          {(lista) =>
            lista.length === 0 ? (
              <p className="rounded-lg bg-control px-4 py-3 text-sm">
                Ninguna app tiene acceso todavía. Para conectar una, pega la dirección de
                «Conectar una IA» (más abajo) en la configuración de la app y autoriza el acceso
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
                            {TEXTO_PERMISO[permiso] ?? permiso}
                          </Insignia>
                        ))}
                      </div>
                      <p className="text-xs text-suave">
                        Conectada el {formatearMarcaMexico(conexion.creada_en)}
                        {" · "}
                        {conexion.ultimo_uso
                          ? `Último uso el ${formatearMarcaMexico(conexion.ultimo_uso)}`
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
        <ConectarUnaIA />
      </div>

      <DialogoConfirmacion
        abierto={confirmando}
        titulo="¿Quitar el acceso?"
        mensaje={`«${porRevocar?.cliente ?? ""}» dejará de poder consultar y modificar tus datos. Para volver a darle acceso tendrás que conectarla de nuevo.`}
        textoConfirmar="Revocar acceso"
        procesando={revocar.isPending}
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
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-suave">
                  <tr>
                    <th scope="col" className="py-1.5 pr-4 font-medium">Fecha</th>
                    <th scope="col" className="py-1.5 pr-4 font-medium">App</th>
                    <th scope="col" className="py-1.5 pr-4 font-medium">Herramienta</th>
                    <th scope="col" className="py-1.5 pr-4 font-medium">Tipo</th>
                    <th scope="col" className="py-1.5 font-medium">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borde">
                  {filas.map((fila, indice) => (
                    <tr key={`${fila.creada_en}-${indice}`}>
                      <td className="cifra whitespace-nowrap py-2 pr-4">
                        {formatearMarcaMexico(fila.creada_en)}
                      </td>
                      <td className="py-2 pr-4">{fila.cliente}</td>
                      <td className="py-2 pr-4">{fila.herramienta}</td>
                      <td className="py-2 pr-4">{fila.tipo}</td>
                      <td className="whitespace-nowrap py-2">
                        <span>{TEXTO_METODO[fila.metodo] ?? fila.metodo}</span>
                        {fila.registro_id !== null && (
                          <span className="ml-2 text-xs text-suave">Ref. {fila.registro_id}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </EstadoConsulta>
    </section>
  );
}

function ConectarUnaIA() {
  const [copiada, setCopiada] = useTemporal<true>(3000);
  const [errorAlCopiar, setErrorAlCopiar] = useState(false);

  async function copiar() {
    setErrorAlCopiar(false);
    try {
      await navigator.clipboard.writeText(DIRECCION_MCP);
      setCopiada(true);
    } catch {
      setErrorAlCopiar(true);
    }
  }

  return (
    <section className="grid gap-3 border-t border-borde-suave pt-5">
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Conectar una IA</h3>
        <p className="text-sm text-suave">
          Esta es la dirección del servidor. Cada app te pedirá autorizar el acceso aquí mismo,
          con el código de tu app autenticadora.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <code className="cifra min-w-0 break-all rounded-lg bg-control px-3 py-2 text-sm">
          {DIRECCION_MCP}
        </code>
        <Boton onClick={() => void copiar()}>Copiar dirección</Boton>
      </div>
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
