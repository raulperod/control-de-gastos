/** Registro y consulta de ingresos: nómina, bonos y trabajos extra. */

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";

import { cuentasApi, ingresosApi } from "../api/recursos";
import {
  AvisoGuardado,
  avisoMonto,
  Boton,
  Campo,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import { AvisoDeshacer } from "../componentes/comunes/AvisoDeshacer";
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { CampoFecha } from "../componentes/comunes/CampoFecha";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { RenglonMovimiento } from "../componentes/comunes/RenglonMovimiento";
import { Tabla } from "../componentes/comunes/Tabla";
import type { FiltrosIngresos, Ingreso, IngresoEntrada, TipoIngreso } from "../tipos";
import { formatearFecha, hoyISO } from "../utilidades/fechas";
import { cuentaPorOmision } from "../utilidades/cuentas";
import { formatearMoneda } from "../utilidades/moneda";
import { useBusqueda } from "../utilidades/busqueda";
import {
  filtrosAUrl,
  filtrosDesdeUrl,
  useFiltrosEnUrl,
  type EsquemaFiltros,
} from "../utilidades/filtrosEnUrl";
import { ordenablePor } from "../utilidades/orden";
import { plural } from "../utilidades/texto";

const ETIQUETAS_TIPO: Record<TipoIngreso, string> = {
  nomina: "Nómina",
  bono: "Bono",
  trabajo_extra: "Trabajo extra",
  rendimiento: "Rendimiento",
};

/** Cómo se nombra un ingreso en voz alta: su descripción o, sin ella, su tipo. */
function nombreDeIngreso(ingreso: Ingreso): string {
  return ingreso.descripcion
    ? `«${ingreso.descripcion}»`
    : `el ingreso de ${ETIQUETAS_TIPO[ingreso.tipo].toLowerCase()}`;
}

const TONOS_TIPO: Record<TipoIngreso, "acento" | "neutro"> = {
  nomina: "acento",
  bono: "neutro",
  trabajo_extra: "neutro",
  rendimiento: "neutro",
};

interface FormularioIngreso {
  fecha: string;
  tipo: TipoIngreso;
  montoCentavos: number | null;
  descripcion: string;
  /** Lo que la persona eligió; solo vale si `cuentaTocada`. */
  cuentaId: number | null;
  cuentaTocada: boolean;
}

function formularioVacio(): FormularioIngreso {
  return {
    fecha: hoyISO(),
    tipo: "nomina",
    montoCentavos: null,
    descripcion: "",
    cuentaId: null,
    cuentaTocada: false,
  };
}

const FILTROS_INICIALES: FiltrosIngresos = { pagina: 1, por_pagina: 50 };

const ESQUEMA_URL: EsquemaFiltros<FiltrosIngresos> = {
  desde: { clave: "desde", tipo: "fecha" },
  hasta: { clave: "hasta", tipo: "fecha" },
  tipo: {
    clave: "tipo",
    tipo: "opcion",
    opciones: ["nomina", "bono", "trabajo_extra", "rendimiento"],
  },
  texto: { clave: "texto", tipo: "texto" },
  orden: { clave: "orden", tipo: "opcion", opciones: ["fecha", "descripcion", "monto"] },
  direccion: { clave: "dir", tipo: "opcion", opciones: ["asc", "desc"] },
  pagina: { clave: "pagina", tipo: "pagina" },
};

const filtrosDeLaUrl = (parametros: URLSearchParams) =>
  filtrosDesdeUrl(parametros, FILTROS_INICIALES, ESQUEMA_URL);
const filtrosALaUrl = (filtros: FiltrosIngresos, actuales: URLSearchParams) =>
  filtrosAUrl(filtros, FILTROS_INICIALES, ESQUEMA_URL, actuales);

export default function Ingresos() {
  const clienteConsultas = useQueryClient();
  const [filtros, setFiltros] = useFiltrosEnUrl(filtrosDeLaUrl, filtrosALaUrl);
  const [textoBusqueda, setTextoBusqueda] = useBusqueda(setFiltros, 300, filtros.texto);
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<Ingreso | null>(null);
  const [formulario, setFormulario] = useState<FormularioIngreso>(formularioVacio);
  const [aEliminar, setAEliminar] = useState<Ingreso | null>(null);
  const [eliminado, setEliminado] = useState<Ingreso | null>(null);

  const consulta = useQuery({
    queryKey: ["ingresos", filtros],
    queryFn: () => ingresosApi.listar(filtros),
    // Al cambiar de página se conserva la tabla anterior hasta que llegue la nueva.
    placeholderData: keepPreviousData,
  });

  // La clave y la configuración global bastan: sin refetch al enfocar ni consultas
  // periódicas (regla 8).
  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["ingresos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // Lo que sale o entra de una cuenta mueve su saldo y, en una de ahorro, su
    // rendimiento: sin esto, Cuentas seguiría con la cifra anterior 30 s.
    clienteConsultas.invalidateQueries({ queryKey: ["cuentas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
  };

  const [ultimoGuardado, setUltimoGuardado] = useTemporal<Ingreso>();
  // Confirmación dentro del modal tras «Guardar y agregar otro».
  const [avisoEnModal, setAvisoEnModal] = useTemporal<string>(4000);
  const entradaMonto = useRef<HTMLInputElement>(null);

  const guardar = useMutation({
    mutationFn: ({ datos }: { datos: IngresoEntrada; agregarOtro: boolean }) =>
      enEdicion ? ingresosApi.actualizar(enEdicion.id, datos) : ingresosApi.crear(datos),
    onSuccess: (ingreso, { datos, agregarOtro }) => {
      setUltimoGuardado(ingreso);
      invalidar();
      if (agregarOtro) {
        setAvisoEnModal(
          `Ingreso guardado: ${datos.descripcion || ETIQUETAS_TIPO[datos.tipo]} · ${formatearMoneda(datos.monto_centavos)}`,
        );
        setFormulario((actual) => ({ ...actual, descripcion: "", montoCentavos: null }));
        // `autoFocus` solo actúa al montar el campo; el modal sigue abierto.
        entradaMonto.current?.focus();
      } else {
        setFormularioAbierto(false);
        setEnEdicion(null);
      }
    },
  });

  const eliminar = useMutation({
    mutationFn: (ingreso: Ingreso) => ingresosApi.eliminar(ingreso.id),
    onSuccess: (_, ingreso) => {
      invalidar();
      setAEliminar(null);
      // Un Deshacer anterior todavía en curso no se olvida: si falla, su error
      // tiene que verse aunque el aviso ya sea de este otro.
      if (!deshacer.isPending) deshacer.reset();
      setEliminado(ingreso);
    },
  });

  // Lo borrado se vuelve a crear con otro id: no hay papelera. Un ingreso nacido
  // de un fijo no se recrea, porque la copia ya no sería la ocurrencia confirmada.
  const deshacer = useMutation({
    mutationFn: (ingreso: Ingreso) =>
      ingresosApi.crear({
        fecha: ingreso.fecha,
        tipo: ingreso.tipo,
        monto_centavos: ingreso.monto_centavos,
        descripcion: ingreso.descripcion,
        ...(ingreso.cuenta_id != null ? { cuenta_id: ingreso.cuenta_id } : {}),
      }),
    onSuccess: (_, ingreso) => {
      invalidar();
      setEliminado((actual) => (actual?.id === ingreso.id ? null : actual));
    },
  });

  // Un rendimiento nace al confirmarlo en Ahorro, ligado a ese movimiento: una
  // copia suelta creada aquí ya no le correspondería. Por eso no se recrea ni se
  // repite.
  function sePuedeDeshacer(ingreso: Ingreso): boolean {
    const cuentaVigente =
      ingreso.cuenta_id == null || cuentas.some((c) => c.id === ingreso.cuenta_id && c.activa);
    return (
      ingreso.ingreso_recurrente_id === null && ingreso.tipo !== "rendimiento" && cuentaVigente
    );
  }

  function abrirNuevo() {
    setEnEdicion(null);
    setFormulario(formularioVacio());
    setAvisoEnModal(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  // Un alta nueva con los datos de `ingreso` y la fecha de hoy. No hereda el
  // vínculo con un ingreso fijo: la copia es un ingreso suelto.
  function abrirRepeticion(ingreso: Ingreso) {
    setEnEdicion(null);
    setFormulario({
      fecha: hoyISO(),
      tipo: ingreso.tipo,
      montoCentavos: ingreso.monto_centavos,
      descripcion: ingreso.descripcion,
      // Una cuenta que ya se desactivó no se copia: se propone la de costumbre.
      cuentaId: ingreso.cuenta_id,
      cuentaTocada:
        ingreso.cuenta_id != null && cuentas.some((c) => c.id === ingreso.cuenta_id && c.activa),
    });
    setAvisoEnModal(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  function abrirEdicion(ingreso: Ingreso) {
    setEnEdicion(ingreso);
    setFormulario({
      fecha: ingreso.fecha,
      tipo: ingreso.tipo,
      montoCentavos: ingreso.monto_centavos,
      descripcion: ingreso.descripcion,
      cuentaId: null,
      cuentaTocada: false,
    });
    setAvisoEnModal(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  // Un rendimiento ya entra a su cuenta por su propio movimiento: no lleva cuenta.
  const llevaCuenta = formulario.tipo !== "rendimiento";
  const cuentaEfectiva: number | null = formulario.cuentaTocada
    ? formulario.cuentaId
    : enEdicion
      ? enEdicion.cuenta_id
      : cuentaPorOmision("ingreso", cuentas);

  // Al editar, omitir la cuenta la deja como está; solo se manda si la persona la
  // cambió.
  function datosDeCuenta(): { cuenta_id?: number | null } {
    // Si un ingreso con cuenta pasa a rendimiento, se le quita: el backend rechaza
    // la combinación y no debe quedarse ligado.
    if (!llevaCuenta) return enEdicion && enEdicion.tipo !== "rendimiento" ? { cuenta_id: null } : {};
    if (enEdicion) return formulario.cuentaTocada ? { cuenta_id: cuentaEfectiva } : {};
    return cuentaEfectiva === null ? {} : { cuenta_id: cuentaEfectiva };
  }

  const valido = formulario.montoCentavos !== null && formulario.montoCentavos > 0;

  function enviar(agregarOtro = false) {
    if (!valido || formulario.montoCentavos === null || guardar.isPending) return;
    setAvisoEnModal(null);
    guardar.mutate({
      agregarOtro,
      datos: {
        fecha: formulario.fecha,
        tipo: formulario.tipo,
        monto_centavos: formulario.montoCentavos,
        descripcion: formulario.descripcion.trim(),
        ...datosDeCuenta(),
      },
    });
  }

  const pagina = consulta.data;
  // Como en Gastos: solo si lo guardado no quedó en la lista que se ve.
  const guardadoFueraDeVista =
    ultimoGuardado &&
    pagina &&
    !consulta.isFetching &&
    !pagina.elementos.some((ingreso) => ingreso.id === ultimoGuardado.id)
      ? ultimoGuardado
      : null;

  return (
    <>
      <EncabezadoPagina
        titulo="Ingresos"
        descripcion="Nómina, bonos y trabajos extra."
        acciones={
          <Boton variante="principal" onClick={abrirNuevo}>
            Nuevo ingreso
          </Boton>
        }
      />

      {/* Mismos filtros y misma forma que en Gastos: las dos pantallas listan,
          filtran y editan un movimiento, y buscarlos de dos maneras distintas
          obligaba a reaprender la que se usara menos. */}
      <Panel
        titulo="Filtros"
        className="mb-5"
        accion={
          filtros.desde || filtros.hasta || filtros.tipo || textoBusqueda ? (
            <Boton
              variante="discreto"
              // El orden no es un filtro: limpiar no debe reacomodar la tabla.
              onClick={() => {
                setTextoBusqueda("");
                setFiltros({
                  ...FILTROS_INICIALES,
                  orden: filtros.orden,
                  direccion: filtros.direccion,
                });
              }}
            >
              Limpiar filtros
            </Boton>
          ) : undefined
        }
      >
        {/* El mismo orden que en Gastos: buscar primero, luego las fechas. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Campo etiqueta="Buscar en la descripción">
            <input
              type="text"
              placeholder="Ej. bono"
              className={CLASES_ENTRADA}
              value={textoBusqueda}
              onChange={(evento) => setTextoBusqueda(evento.target.value)}
            />
          </Campo>
          <Campo etiqueta="Desde">
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={filtros.desde ?? ""}
              onChange={(evento) =>
                setFiltros({
                  ...filtros,
                  desde: evento.target.value || undefined,
                  pagina: 1,
                })
              }
            />
          </Campo>
          <Campo etiqueta="Hasta">
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={filtros.hasta ?? ""}
              onChange={(evento) =>
                setFiltros({
                  ...filtros,
                  hasta: evento.target.value || undefined,
                  pagina: 1,
                })
              }
            />
          </Campo>
          <Campo etiqueta="Tipo">
            <select
              className={CLASES_ENTRADA}
              value={filtros.tipo ?? ""}
              onChange={(evento) =>
                setFiltros({
                  ...filtros,
                  tipo: (evento.target.value || undefined) as TipoIngreso | undefined,
                  pagina: 1,
                })
              }
            >
              <option value="">Todos</option>
              <option value="nomina">Nómina</option>
              <option value="bono">Bonos</option>
              <option value="trabajo_extra">Trabajos extra</option>
              <option value="rendimiento">Rendimientos del ahorro</option>
            </select>
          </Campo>
        </div>
      </Panel>

      <Panel
        titulo={
          pagina
            ? plural(pagina.total, "ingreso encontrado", "ingresos encontrados")
            : "Ingresos"
        }
        accion={
          pagina && pagina.total > 0 ? (
            <span className="text-sm">
              <span className="text-suave">Total </span>
              <span className="cifra font-semibold">
                {formatearMoneda(pagina.total_centavos)}
              </span>
            </span>
          ) : undefined
        }
      >
        <AvisoGuardado
          className="mb-3"
          mensaje={
            guardadoFueraDeVista &&
            `Se guardó el ingreso de ${formatearMoneda(
              guardadoFueraDeVista.monto_centavos,
            )} del ${formatearFecha(
              guardadoFueraDeVista.fecha,
            )}. No aparece aquí por los filtros o la página que estás viendo.`
          }
        />
        <AvisoDeshacer
          key={eliminado?.id ?? "ninguno"}
          className="mb-3"
          mensaje={eliminado && "Ingreso eliminado"}
          alDeshacer={
            eliminado && sePuedeDeshacer(eliminado)
              ? () => deshacer.mutate(eliminado)
              : undefined
          }
          deshabilitado={deshacer.isPending}
        >
          {deshacer.isError && (
            <MensajeError
              error={
                deshacer.variables.id === eliminado?.id
                  ? deshacer.error
                  : new Error(`No se recuperó «${deshacer.variables.descripcion || formatearMoneda(deshacer.variables.monto_centavos)}». ${deshacer.error instanceof Error ? deshacer.error.message : ""}`.trim())
              }
            />
          )}
        </AvisoDeshacer>
        <div
          aria-busy={consulta.isPlaceholderData}
          className={consulta.isPlaceholderData ? "opacity-60" : undefined}
        >
          <EstadoConsulta
            consulta={consulta}
            estaVacio={(resultados) => resultados.elementos.length === 0}
            vacio={
              <EstadoVacio
                titulo="No hay ingresos que coincidan"
                descripcion="Ajusta los filtros o captura tu nómina, un bono o un trabajo extra con el botón «Nuevo ingreso»."
              />
            }
          >
            {({ elementos: ingresos }) => (
              <>
                {/* En el celular la tabla obliga a desplazarse de lado: ahí se lista
                    como renglones. Las dos vistas leen los mismos ingresos. */}
                <ul aria-label="Ingresos" className="sm:hidden">
                  {ingresos.map((ingreso) => (
                    <RenglonMovimiento
                      key={ingreso.id}
                      descripcion={ingreso.descripcion || ETIQUETAS_TIPO[ingreso.tipo]}
                      montoCentavos={ingreso.monto_centavos}
                      fecha={ingreso.fecha}
                      detalle={
                        <Insignia tono={TONOS_TIPO[ingreso.tipo]}>
                          {ETIQUETAS_TIPO[ingreso.tipo]}
                        </Insignia>
                      }
                      alAbrir={() => abrirEdicion(ingreso)}
                      acciones={[
                        ...(ingreso.tipo === "rendimiento"
                          ? []
                          : [{ etiqueta: "Repetir", alElegir: () => abrirRepeticion(ingreso) }]),
                        {
                          etiqueta: "Eliminar",
                          alElegir: () => setAEliminar(ingreso),
                          peligrosa: true,
                        },
                      ]}
                    />
                  ))}
                </ul>
                <div className="hidden sm:block">
                  <Tabla
                    columnas={[
                      { titulo: "Fecha", ordenable: ordenablePor(filtros, setFiltros, "fecha") },
                      {
                        titulo: "Descripción",
                        ordenable: ordenablePor(filtros, setFiltros, "descripcion"),
                      },
                      { titulo: "Tipo" },
                      {
                        titulo: "Monto",
                        numerica: true,
                        ordenable: ordenablePor(filtros, setFiltros, "monto"),
                      },
                      { titulo: "Acciones", soloLectores: true },
                    ]}
                  >
                    {ingresos.map((ingreso) => (
                      <tr key={ingreso.id} className="border-b border-borde last:border-0">
                        <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
                          {formatearFecha(ingreso.fecha)}
                        </td>
                        <td className="py-2.5 pr-3">{ingreso.descripcion || "—"}</td>
                        <td className="py-2.5 pr-3">
                          <Insignia tono={TONOS_TIPO[ingreso.tipo]}>
                            {ETIQUETAS_TIPO[ingreso.tipo]}
                          </Insignia>
                        </td>
                        <td className="cifra py-2.5 pr-3 text-right font-medium whitespace-nowrap text-texto">
                          {formatearMoneda(ingreso.monto_centavos)}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <div className="flex justify-end gap-1">
                            <Boton
                              variante="discreto"
                              aria-label={`Editar ${nombreDeIngreso(ingreso)} del ${formatearFecha(ingreso.fecha)}`}
                              onClick={() => abrirEdicion(ingreso)}
                            >
                              Editar
                            </Boton>
                            {ingreso.tipo !== "rendimiento" && (
                              <Boton
                                variante="discreto"
                                aria-label={`Repetir ${nombreDeIngreso(ingreso)} del ${formatearFecha(ingreso.fecha)}`}
                                onClick={() => abrirRepeticion(ingreso)}
                              >
                                Repetir
                              </Boton>
                            )}
                            <Boton
                              variante="borrar"
                              aria-label={`Eliminar ${nombreDeIngreso(ingreso)} del ${formatearFecha(ingreso.fecha)}`}
                              onClick={() => setAEliminar(ingreso)}
                            >
                              Eliminar
                            </Boton>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Tabla>
                </div>
              </>
            )}
          </EstadoConsulta>
        </div>

        {pagina && pagina.total > pagina.por_pagina && (
          <div className="mt-4 flex items-center justify-between text-sm">
            <Boton
              deshabilitado={pagina.pagina <= 1}
              onClick={() => setFiltros({ ...filtros, pagina: (filtros.pagina ?? 1) - 1 })}
            >
              Anteriores
            </Boton>
            <span className="text-suave">
              Página {pagina.pagina} de {Math.ceil(pagina.total / pagina.por_pagina)}
            </span>
            <Boton
              deshabilitado={pagina.pagina * pagina.por_pagina >= pagina.total}
              onClick={() => setFiltros({ ...filtros, pagina: (filtros.pagina ?? 1) + 1 })}
            >
              Siguientes
            </Boton>
          </div>
        )}
      </Panel>

      <Modal
        abierto={formularioAbierto}
        titulo={enEdicion ? "Editar ingreso" : "Nuevo ingreso"}
        onCerrar={() => setFormularioAbierto(false)}
      >
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(evento) => {
            evento.preventDefault();
            enviar();
          }}
          onKeyDown={(evento) => {
            if (evento.key === "Enter" && (evento.ctrlKey || evento.metaKey) && !enEdicion) {
              evento.preventDefault();
              enviar(true);
            }
          }}
        >
          <AvisoGuardado mensaje={avisoEnModal} />
          {guardar.isError && <MensajeError error={guardar.error} />}

          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <CampoFecha
              etiqueta="Fecha"
              valor={formulario.fecha}
              alCambiar={(fecha) => setFormulario({ ...formulario, fecha })}
              conAtajos
            />
            <Campo etiqueta="Monto" requerido error={avisoMonto(formulario.montoCentavos)}>
              <CampoMonto
                autoFocus={!enEdicion}
                refEntrada={entradaMonto}
                valorCentavos={formulario.montoCentavos}
                onCambio={(centavos) =>
                  setFormulario({ ...formulario, montoCentavos: centavos })
                }
              />
            </Campo>
          </div>

          <Campo etiqueta="Tipo de ingreso" requerido>
            <select
              className={CLASES_ENTRADA}
              value={formulario.tipo}
              onChange={(evento) =>
                setFormulario({ ...formulario, tipo: evento.target.value as TipoIngreso })
              }
            >
              <option value="nomina">Nómina</option>
              <option value="bono">Bono</option>
              <option value="trabajo_extra">Trabajo extra</option>
              {/* «Rendimiento» no se ofrece al capturar: lo genera una caja de
                  ahorro al confirmarlo. Pero si se está editando uno, la opción
                  tiene que existir o el desplegable aparecería vacío. */}
              {formulario.tipo === "rendimiento" && (
                <option value="rendimiento">Rendimiento del ahorro</option>
              )}
            </select>
          </Campo>
          {formulario.tipo === "rendimiento" && (
            <p className="text-xs text-suave">
              Este ingreso viene de una cuenta de ahorro y, si cambias aquí su monto, el
              saldo de la cuenta no cambia. Para ajustarlo ve a{" "}
              <Link to="/cuentas" className="pulsable-texto text-acento underline underline-offset-2">
                Cuentas
              </Link>
              .
            </p>
          )}

          {llevaCuenta && (
            <CampoCuenta
              valor={cuentaEfectiva}
              cuentas={cuentas}
              onCambio={(cuentaId) =>
                setFormulario({ ...formulario, cuentaId, cuentaTocada: true })
              }
            />
          )}

          <Campo etiqueta="Descripción">
            <input
              type="text"
              maxLength={200}
              placeholder="Ej. primera quincena"
              className={CLASES_ENTRADA}
              value={formulario.descripcion}
              onChange={(evento) =>
                setFormulario({ ...formulario, descripcion: evento.target.value })
              }
            />
          </Campo>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            {!enEdicion && (
              <Boton
                onClick={() => enviar(true)}
                deshabilitado={!valido || guardar.isPending}
                aria-keyshortcuts="Control+Enter"
                title="Ctrl+Enter"
              >
                Guardar y agregar otro
              </Boton>
            )}
            <Boton
              variante="principal"
              tipo="submit"
              deshabilitado={!valido || guardar.isPending}
            >
              {guardar.isPending ? "Guardando…" : "Guardar"}
            </Boton>
          </div>
        </form>
      </Modal>

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo="Eliminar ingreso"
        mensaje={
          aEliminar && sePuedeDeshacer(aEliminar)
            ? "Se eliminará el ingreso. Podrás deshacerlo durante unos segundos."
            : "Se eliminará el ingreso. Esta acción no se puede deshacer."
        }
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>
                {formatearFecha(aEliminar.fecha)} · {ETIQUETAS_TIPO[aEliminar.tipo]}
              </span>
              <span className="cifra font-medium">
                {formatearMoneda(aEliminar.monto_centavos)}
              </span>
            </div>
          )
        }
        procesando={eliminar.isPending}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={() => aEliminar && eliminar.mutate(aEliminar)}
      />
    </>
  );
}
