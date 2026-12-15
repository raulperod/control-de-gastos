/** Metas de ahorro con aportaciones y ritmo sugerido. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { metasApi } from "../api/recursos";
import {
  avisoMonto,
  avisoTexto,
  AvisoGuardado,
  BarraProgreso,
  Boton,
  Campo,
  CLASES_ENTRADA,
  Desplegable,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import { Interruptor } from "../componentes/comunes/Controles";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import type { Aportacion, Meta } from "../tipos";
import { formatearFecha, hoyISO, nombrePeriodo } from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";
import { estimarMeta } from "../utilidades/ritmoMeta";
import { plural } from "../utilidades/texto";

/** Una aportación junto con la meta a la que pertenece, para el diálogo de borrado. */
interface AportacionDeMeta {
  meta: Meta;
  aportacion: Aportacion;
}

/** Qué pasa si sigues aportando al ritmo de hasta ahora. */
function EstimacionRitmo({ meta }: { meta: Meta }) {
  const estimacion = estimarMeta(
    meta.aportaciones,
    meta.monto_objetivo_centavos,
    meta.total_aportado_centavos,
    meta.fecha_objetivo,
    hoyISO(),
    meta.ritmo_mensual_sugerido_centavos,
  );
  if (estimacion.tipo === "insuficiente") {
    return (
      <p className="mt-3 text-sm text-suave">
        Todavía no hay suficientes aportaciones para estimar cuándo la alcanzas.
      </p>
    );
  }
  if (estimacion.tipo === "atrasado") {
    return (
      <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <Insignia tono="atencion">Atrasada</Insignia>
        <span>
          Tu ritmo es de {formatearMoneda(estimacion.ritmoCentavos)} al mes y necesitas{" "}
          {formatearMoneda(estimacion.necesarioCentavos)} para llegar a tiempo.
        </span>
      </p>
    );
  }
  return (
    <p className="mt-3 text-sm text-suave">
      Al ritmo actual, de unos {formatearMoneda(estimacion.ritmoCentavos)} al mes, la alcanzas en{" "}
      {nombrePeriodo(estimacion.anio, estimacion.mes)}.
    </p>
  );
}

export default function Metas() {
  const clienteConsultas = useQueryClient();
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [objetivo, setObjetivo] = useState<number | null>(null);
  const [fechaObjetivo, setFechaObjetivo] = useState("");
  // La meta que se edita, o null al crear una nueva: el mismo formulario sirve
  // para las dos cosas.
  const [enEdicion, setEnEdicion] = useState<Meta | null>(null);

  const [aportacionEn, setAportacionEn] = useState<Meta | null>(null);
  const [montoAportacion, setMontoAportacion] = useState<number | null>(null);
  const [fechaAportacion, setFechaAportacion] = useState(hoyISO());
  const [notaAportacion, setNotaAportacion] = useState("");

  const [aEliminar, setAEliminar] = useState<Meta | null>(null);
  const [aportacionAEliminar, setAportacionAEliminar] =
    useState<AportacionDeMeta | null>(null);
  const [mostrarArchivadas, setMostrarArchivadas] = useState(false);
  const [avisoAportacion, setAvisoAportacion] = useTemporal<string>();

  const consulta = useQuery({
    queryKey: ["metas", { archivadas: mostrarArchivadas }],
    queryFn: () => metasApi.listar(mostrarArchivadas),
  });

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["metas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const crear = useMutation({
    mutationFn: () => {
      if (objetivo === null) {
        throw new Error("Captura el monto objetivo de la meta.");
      }
      const datos = {
        nombre: nombre.trim(),
        monto_objetivo_centavos: objetivo,
        fecha_objetivo: fechaObjetivo || null,
      };
      return enEdicion ? metasApi.actualizar(enEdicion.id, datos) : metasApi.crear(datos);
    },
    onSuccess: () => {
      invalidar();
      setFormularioAbierto(false);
    },
  });

  // El monto viaja en las variables: el aviso dice lo que se mandó, aunque el
  // campo haya cambiado mientras se guardaba.
  const aportar = useMutation({
    mutationFn: ({ meta, montoCentavos }: { meta: Meta; montoCentavos: number | null }) => {
      if (montoCentavos === null) {
        throw new Error("Captura el monto de la aportación.");
      }
      return metasApi.aportar(meta.id, {
        fecha: fechaAportacion,
        monto_centavos: montoCentavos,
        nota: notaAportacion.trim(),
      });
    },
    onSuccess: (_meta, { meta, montoCentavos }) => {
      invalidar();
      setAvisoAportacion(
        `Aportación de ${formatearMoneda(montoCentavos ?? 0)} registrada en «${meta.nombre}»`,
      );
      setAportacionEn(null);
      setMontoAportacion(null);
      setNotaAportacion("");
    },
  });

  const eliminar = useMutation({
    mutationFn: (meta: Meta) => metasApi.eliminar(meta.id),
    onSuccess: () => {
      invalidar();
      setAEliminar(null);
    },
  });

  const eliminarAportacion = useMutation({
    mutationFn: ({ aportacion }: AportacionDeMeta) =>
      metasApi.eliminarAportacion(aportacion.id),
    onSuccess: () => {
      invalidar();
      setAportacionAEliminar(null);
    },
  });

  // Archivar es la alternativa a eliminar: la meta y sus aportaciones se conservan,
  // solo dejan de estorbar en la lista y en el panel.
  const cambiarEstado = useMutation({
    mutationFn: ({ meta, estado }: { meta: Meta; estado: string }) =>
      metasApi.actualizar(meta.id, { estado }),
    onSuccess: () => invalidar(),
  });

  function abrirNueva() {
    setEnEdicion(null);
    setNombre("");
    setObjetivo(null);
    setFechaObjetivo("");
    crear.reset();
    setFormularioAbierto(true);
  }

  function abrirEdicion(meta: Meta) {
    setEnEdicion(meta);
    setNombre(meta.nombre);
    setObjetivo(meta.monto_objetivo_centavos);
    setFechaObjetivo(meta.fecha_objetivo ?? "");
    crear.reset();
    setFormularioAbierto(true);
  }

  function abrirAportacion(meta: Meta) {
    setAportacionEn(meta);
    setMontoAportacion(null);
    setFechaAportacion(hoyISO());
    setNotaAportacion("");
    aportar.reset();
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Metas de ahorro"
        // Metas y cajas se confundían: las dos dicen «ahorro». Cada una dice qué es
        // y lleva a la otra.
        descripcion={
          <>
            Para qué estás ahorrando y cuánto llevas. El dinero en sí vive en tus{" "}
            <Link to="/cuentas" className="pulsable-texto font-medium text-acento underline underline-offset-2">
              cuentas
            </Link>
            .
          </>
        }
        acciones={
          <div className="flex items-center gap-3">
            <Interruptor
              etiqueta="Ver archivadas"
              activo={mostrarArchivadas}
              onCambio={setMostrarArchivadas}
            />
            <Boton variante="principal" onClick={abrirNueva}>
              Nueva meta
            </Boton>
          </div>
        }
      />

      <AvisoGuardado className="mb-3" mensaje={avisoAportacion} />
      {cambiarEstado.isError && <MensajeError error={cambiarEstado.error} />}
      {eliminarAportacion.isError && (
        <MensajeError error={eliminarAportacion.error} />
      )}

      <EstadoConsulta
        consulta={consulta}
        estaVacio={(lista) => lista.length === 0}
        vacio={
          <Panel>
            <EstadoVacio
              titulo="Todavía no tienes metas de ahorro"
              descripcion="Agrega una meta con su monto objetivo y registra tus aportaciones para ver el avance."
            />
          </Panel>
        }
      >
        {(metas) => (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {metas.map((meta) => (
            <Panel key={meta.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">{meta.nombre}</h2>
                  <p className="text-xs text-suave">
                    Objetivo: {formatearMoneda(meta.monto_objetivo_centavos)}
                    {meta.fecha_objetivo &&
                      ` · para el ${formatearFecha(meta.fecha_objetivo)}`}
                  </p>
                </div>
                {meta.estado === "archivada" ? (
                  <Insignia tono="neutro">Archivada</Insignia>
                ) : meta.estado === "completada" ? (
                  <Insignia tono="positivo">Completada</Insignia>
                ) : (
                  <Insignia tono="acento">En curso</Insignia>
                )}
              </div>

              <div className="mt-4">
                <div className="mb-1.5 flex items-baseline justify-between text-sm">
                  <span className="cifra font-semibold">
                    {formatearMoneda(meta.total_aportado_centavos)}
                  </span>
                  <span className="cifra text-suave">{meta.porcentaje.toFixed(1)}%</span>
                </div>
                <BarraProgreso
                  etiqueta={`Avance de la meta ${meta.nombre}`}
                  porcentaje={meta.porcentaje}
                  color={
                    meta.estado === "completada"
                      ? "var(--color-positivo)"
                      : "var(--color-acento)"
                  }
                  altura="h-2.5"
                />
                <p className="cifra mt-1.5 text-xs text-suave">
                  {meta.restante_centavos > 0
                    ? `Faltan ${formatearMoneda(meta.restante_centavos)}`
                    : "¡Meta alcanzada!"}
                </p>
              </div>

              {meta.ritmo_mensual_sugerido_centavos !== null && (
                <p className="mt-4 rounded-lg bg-control px-4 py-3 text-sm">
                  Para llegar a tiempo necesitas aportar{" "}
                  <span className="cifra font-semibold">
                    {formatearMoneda(meta.ritmo_mensual_sugerido_centavos)}
                  </span>{" "}
                  al mes
                  {meta.meses_restantes !== null &&
                    meta.meses_restantes > 0 &&
                    ` durante ${plural(meta.meses_restantes, "mes")}`}
                  .
                </p>
              )}

              {meta.estado === "activa" && meta.restante_centavos > 0 && (
                <EstimacionRitmo meta={meta} />
              )}

              {meta.aportaciones.length > 0 && (
                <Desplegable
                  className="mt-4"
                  resumen={
                    meta.aportaciones.length === 1
                      ? "Ver la aportación"
                      : `Ver las ${meta.aportaciones.length} aportaciones`
                  }
                >
                  <ul className="mt-2 divide-y divide-borde">
                    {meta.aportaciones.map((aportacion) => (
                      <li
                        key={aportacion.id}
                        className="flex items-center justify-between gap-3 py-1.5 text-sm"
                      >
                        <span className="min-w-0 truncate text-suave">
                          {formatearFecha(aportacion.fecha)}
                          {aportacion.nota && ` · ${aportacion.nota}`}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="cifra font-medium">
                            {formatearMoneda(aportacion.monto_centavos)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Eliminar la aportación del ${formatearFecha(
                              aportacion.fecha,
                            )} por ${formatearMoneda(aportacion.monto_centavos)}`}
                            className="pulsable rounded px-1.5 py-1 text-xs text-suave hover:bg-control hover:text-negativo"
                            onClick={() =>
                              setAportacionAEliminar({ meta, aportacion })
                            }
                          >
                            Eliminar
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Desplegable>
              )}

              <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-borde-suave pt-4">
                {/* Eliminar vive dentro de «Editar», como en Cuentas: junto a
                    las acciones de todos los días, borrar la meta y sus
                    aportaciones quedaba a un clic por descuido. */}
                <Boton
                  variante="discreto"
                  className="mr-auto"
                  aria-label={`Editar la meta «${meta.nombre}»`}
                  onClick={() => abrirEdicion(meta)}
                >
                  Editar
                </Boton>
                {meta.estado === "archivada" ? (
                  <Boton
                    deshabilitado={cambiarEstado.isPending}
                    onClick={() =>
                      cambiarEstado.mutate({ meta, estado: "activa" })
                    }
                  >
                    Reactivar
                  </Boton>
                ) : (
                  <>
                    <Boton
                      deshabilitado={cambiarEstado.isPending}
                      onClick={() =>
                        cambiarEstado.mutate({ meta, estado: "archivada" })
                      }
                    >
                      Archivar
                    </Boton>
                    {/* Secundario: con varias metas, un azul por tarjeta más el de
                        «Nueva meta» eran cinco acentos compitiendo. */}
                    <Boton onClick={() => abrirAportacion(meta)}>
                      Registrar aportación
                    </Boton>
                  </>
                )}
              </div>
            </Panel>
          ))}
        </div>
        )}
      </EstadoConsulta>

      <Modal
        abierto={formularioAbierto}
        titulo={enEdicion ? `Editar «${enEdicion.nombre}»` : "Nueva meta de ahorro"}
        onCerrar={() => setFormularioAbierto(false)}
      >
        <div className="grid gap-4">
          {crear.isError && <MensajeError error={crear.error} />}

          <Campo etiqueta="Nombre de la meta" requerido error={avisoTexto(nombre, "un nombre")}>
            <input
              type="text"
              maxLength={120}
              placeholder="Ej. fondo de emergencia"
              className={CLASES_ENTRADA}
              value={nombre}
              onChange={(evento) => setNombre(evento.target.value)}
            />
          </Campo>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Monto objetivo" requerido error={avisoMonto(objetivo)}>
              <CampoMonto valorCentavos={objetivo} onCambio={setObjetivo} />
            </Campo>
            <Campo etiqueta="Fecha objetivo" ayuda="Opcional. Sirve para sugerir un ritmo.">
              <input
                type="date"
                className={CLASES_ENTRADA}
                value={fechaObjetivo}
                onChange={(evento) => setFechaObjetivo(evento.target.value)}
              />
            </Campo>
          </div>

          <div className="mt-2 flex justify-end gap-2">
            {enEdicion && (
              <Boton
                variante="borrar"
                className="mr-auto"
                onClick={() => {
                  setFormularioAbierto(false);
                  setAEliminar(enEdicion);
                }}
              >
                Eliminar meta
              </Boton>
            )}
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={
                nombre.trim() === "" || objetivo === null || objetivo <= 0 || crear.isPending
              }
              onClick={() => crear.mutate()}
            >
              {crear.isPending ? "Guardando…" : enEdicion ? "Guardar" : "Crear meta"}
            </Boton>
          </div>
        </div>
      </Modal>

      <Modal
        abierto={aportacionEn !== null}
        titulo={`Aportar a «${aportacionEn?.nombre ?? ""}»`}
        onCerrar={() => setAportacionEn(null)}
      >
        <div className="grid gap-4">
          {aportar.isError && <MensajeError error={aportar.error} />}

          {/* La meta y la cuenta llevan registros distintos, y no quedaba claro si
              había que registrar el dinero en las dos. */}
          <p className="text-sm text-suave">
            Esto lleva el avance de la meta. Si además mueves el dinero a una cuenta de
            ahorro, regístralo también ahí como transferencia, porque la cuenta es la que
            lleva el saldo del banco.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Fecha" requerido>
              <input
                type="date"
                className={CLASES_ENTRADA}
                value={fechaAportacion}
                onChange={(evento) => setFechaAportacion(evento.target.value)}
              />
            </Campo>
            <Campo etiqueta="Monto" requerido error={avisoMonto(montoAportacion)}>
              <CampoMonto
                valorCentavos={montoAportacion}
                onCambio={setMontoAportacion}
                autoFocus
              />
            </Campo>
          </div>

          {aportacionEn &&
            aportacionEn.ritmo_mensual_sugerido_centavos !== null &&
            aportacionEn.ritmo_mensual_sugerido_centavos > 0 && (
            <div>
              <button
                type="button"
                className="pulsable rounded-full bg-control px-3 py-1 text-sm font-medium text-acento"
                onClick={() =>
                  setMontoAportacion(aportacionEn.ritmo_mensual_sugerido_centavos)
                }
              >
                Usar sugerido {formatearMoneda(aportacionEn.ritmo_mensual_sugerido_centavos)}
              </button>
            </div>
          )}

          <Campo etiqueta="Nota">
            <input
              type="text"
              maxLength={200}
              className={CLASES_ENTRADA}
              value={notaAportacion}
              onChange={(evento) => setNotaAportacion(evento.target.value)}
            />
          </Campo>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setAportacionEn(null)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={
                montoAportacion === null || montoAportacion <= 0 || aportar.isPending
              }
              onClick={() =>
                aportacionEn &&
                aportar.mutate({ meta: aportacionEn, montoCentavos: montoAportacion })
              }
            >
              {aportar.isPending ? "Guardando…" : "Registrar aportación"}
            </Boton>
          </div>
        </div>
      </Modal>

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo="Eliminar meta"
        mensaje="Se eliminará la meta junto con todas sus aportaciones registradas."
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>{aEliminar.nombre}</span>
              <span className="cifra font-medium">
                {formatearMoneda(aEliminar.total_aportado_centavos)} aportados
              </span>
            </div>
          )
        }
        procesando={eliminar.isPending}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={() => aEliminar && eliminar.mutate(aEliminar)}
      />

      <DialogoConfirmacion
        abierto={aportacionAEliminar !== null}
        titulo="Eliminar la aportación"
        mensaje="Se descontará del avance de la meta. Solo se elimina esta aportación y se conservan la meta y las demás."
        detalle={
          aportacionAEliminar && (
            <div className="grid gap-1">
              <div className="flex justify-between gap-4">
                <span>
                  {formatearFecha(aportacionAEliminar.aportacion.fecha)}
                  {aportacionAEliminar.aportacion.nota &&
                    ` · ${aportacionAEliminar.aportacion.nota}`}
                </span>
                <span className="cifra font-medium">
                  {formatearMoneda(aportacionAEliminar.aportacion.monto_centavos)}
                </span>
              </div>
              <span className="text-xs text-suave">
                De la meta «{aportacionAEliminar.meta.nombre}»
              </span>
            </div>
          )
        }
        procesando={eliminarAportacion.isPending}
        onCancelar={() => setAportacionAEliminar(null)}
        onConfirmar={() =>
          aportacionAEliminar && eliminarAportacion.mutate(aportacionAEliminar)
        }
      />
    </>
  );
}
