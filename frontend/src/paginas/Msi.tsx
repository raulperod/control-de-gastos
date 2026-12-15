/**
 * Compras a Meses Sin Intereses.
 *
 * Admite dar de alta compras **ya en curso**, indicando cuántas mensualidades se
 * llevan pagadas: es la vía para migrar el control que se llevaba en Excel.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { etiquetasApi, msiApi, tarjetasApi } from "../api/recursos";
import {
  AvisoDeApoyo,
  avisoMonto,
  AVISOS,
  avisoTexto,
  BarraProgreso,
  Boton,
  Campo,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
} from "../componentes/comunes/Basicos";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { CampoPlazoMsi, SimulacionMensualidad } from "../componentes/comunes/CamposMsi";
import { ControlSegmentado } from "../componentes/comunes/Controles";
import { DialogoFechaDePago } from "../componentes/comunes/DialogoFechaDePago";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { SelectorEtiquetas } from "../componentes/comunes/SelectorEtiquetas";
import { Tabla } from "../componentes/comunes/Tabla";
import { GraficaCompromisos } from "../componentes/graficas/GraficaCompromisos";
import type { CompraMSI, Mensualidad } from "../tipos";
import { formatearFecha, hoyISO, nombrePeriodo } from "../utilidades/fechas";
import { guardarMemoria, leerMemoria } from "../utilidades/memoria";
import { formatearMoneda } from "../utilidades/moneda";
import { esOrdenDeuda, ordenarDeudas, type OrdenDeuda } from "../utilidades/ordenDeudas";
import { plural } from "../utilidades/texto";

const CLAVE_ULTIMA_TARJETA_MSI = "gastos:ultima-tarjeta-msi";
const CLAVE_ORDEN_MSI = "gastos:orden-msi";

function esIdentificador(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isInteger(valor);
}

interface FormularioCompra {
  tarjetaId: number | null;
  descripcion: string;
  montoCentavos: number | null;
  numMeses: number;
  fechaCompra: string;
  mesesPagados: number;
  etiquetas: number[];
}

function formularioVacio(): FormularioCompra {
  return {
    tarjetaId: null,
    descripcion: "",
    montoCentavos: null,
    numMeses: 12,
    fechaCompra: hoyISO(),
    mesesPagados: 0,
    etiquetas: [],
  };
}

/**
 * Todo lo que se puede corregir de una compra ya registrada.
 *
 * Los cuatro últimos definen el calendario: cambiarlos obliga a rehacerlo, y el
 * backend se niega si alguna mensualidad ya quedó cubierta por un pago a tarjeta.
 */
interface FormularioEdicionCompra {
  descripcion: string;
  etiquetas: number[];
  tarjetaId: number | null;
  montoCentavos: number | null;
  numMeses: number;
  fechaCompra: string;
}

function edicionVacia(): FormularioEdicionCompra {
  return {
    descripcion: "",
    etiquetas: [],
    tarjetaId: null,
    montoCentavos: null,
    numMeses: 12,
    fechaCompra: hoyISO(),
  };
}

export default function Msi() {
  const clienteConsultas = useQueryClient();
  const [parametros, setParametros] = useSearchParams();
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [formulario, setFormulario] = useState<FormularioCompra>(formularioVacio);
  const [detalle, setDetalle] = useState<CompraMSI | null>(null);
  const [aLiquidar, setALiquidar] = useState<CompraMSI | null>(null);
  const [aEliminar, setAEliminar] = useState<CompraMSI | null>(null);
  const [aEditar, setAEditar] = useState<CompraMSI | null>(null);
  const [aPagar, setAPagar] = useState<Mensualidad | null>(null);
  const [edicion, setEdicion] = useState<FormularioEdicionCompra>(edicionVacia);
  const [confirmarRecalculo, setConfirmarRecalculo] = useState(false);
  const [orden, setOrden] = useState<OrdenDeuda>(
    () => leerMemoria(CLAVE_ORDEN_MSI, esOrdenDeuda) ?? "termina",
  );
  const [verLiquidadas, setVerLiquidadas] = useState(false);
  // Mes seleccionado en la gráfica de compromisos, para desglosarlo.
  const [mesElegido, setMesElegido] = useState<{ anio: number; mes: number } | null>(
    null,
  );

  const consultaCompras = useQuery({
    queryKey: ["msi", "lista"],
    queryFn: () => msiApi.listar(),
  });
  const consultaProyeccion = useQuery({
    queryKey: ["msi", "proyeccion"],
    queryFn: () => msiApi.proyeccion(12),
  });
  const consultaTarjetas = useQuery({
    queryKey: ["tarjetas"],
    queryFn: () => tarjetasApi.listar(),
  });
  const consultaEtiquetas = useQuery({
    queryKey: ["etiquetas"],
    queryFn: () => etiquetasApi.listar(),
  });

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["msi"] });
    clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // El gasto de cada etiqueta en Presupuestos cuelga de los cortes y las MSI.
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
  };

  const crear = useMutation({
    mutationFn: () => {
      if (formulario.tarjetaId === null || formulario.montoCentavos === null) {
        throw new Error("Elige la tarjeta y captura el monto de la compra.");
      }
      return msiApi.crear({
        tarjeta_id: formulario.tarjetaId,
        descripcion: formulario.descripcion.trim(),
        monto_total_centavos: formulario.montoCentavos,
        num_meses: formulario.numMeses,
        fecha_compra: formulario.fechaCompra,
        meses_pagados: formulario.mesesPagados,
        etiquetas: formulario.etiquetas,
      });
    },
    onSuccess: () => {
      if (formulario.tarjetaId !== null) {
        guardarMemoria(CLAVE_ULTIMA_TARJETA_MSI, formulario.tarjetaId);
      }
      invalidar();
      setFormularioAbierto(false);
    },
  });

  const editar = useMutation({
    mutationFn: (compra: CompraMSI) => {
      const descripcion = edicion.descripcion.trim();
      if (descripcion === "") {
        throw new Error("La descripción no puede quedar vacía.");
      }
      if (edicion.tarjetaId === null || edicion.montoCentavos === null) {
        throw new Error("Elige la tarjeta y captura el monto de la compra.");
      }
      return msiApi.actualizar(compra.id, {
        descripcion,
        etiquetas: edicion.etiquetas,
        tarjeta_id: edicion.tarjetaId,
        monto_total_centavos: edicion.montoCentavos,
        num_meses: edicion.numMeses,
        fecha_compra: edicion.fechaCompra,
      });
    },
    onSuccess: (compra) => {
      invalidar();
      setAEditar(null);
      if (detalle) setDetalle(compra);
    },
  });

  const liquidar = useMutation({
    mutationFn: (compra: CompraMSI) => msiApi.liquidar(compra.id, hoyISO()),
    onSuccess: (compra) => {
      invalidar();
      setALiquidar(null);
      if (detalle) setDetalle(compra);
    },
  });

  const eliminar = useMutation({
    mutationFn: (compra: CompraMSI) => msiApi.eliminar(compra.id),
    onSuccess: () => {
      invalidar();
      setAEliminar(null);
      setDetalle(null);
    },
  });

  const alternarMensualidad = useMutation({
    mutationFn: ({ id, fecha }: { id: number; fecha: string | null }) =>
      fecha === null
        ? msiApi.despagarMensualidad(id)
        : msiApi.pagarMensualidad(id, fecha),
    onError: () => setAPagar(null),
    onSuccess: (compra) => {
      invalidar();
      setAPagar(null);
      setDetalle(compra);
    },
  });

  const tarjetas = consultaTarjetas.data ?? [];
  const etiquetas = (consultaEtiquetas.data ?? []).filter((etiqueta) => etiqueta.activa);
  const compras = consultaCompras.data ?? [];
  const activas = compras.filter((compra) => compra.estado === "activa");
  const liquidadas = compras.filter((compra) => compra.estado === "liquidada");

  // El filtro vive en la URL (`?tarjeta=<id>`) para poder enlazarlo. Solo vale si
  // esa tarjeta tiene compras en curso; si no, se muestran todas. Se comprueba contra
  // las compras y no contra la lista de tarjetas: así no parpadea mientras ésta carga.
  const tarjetasConCompras = [
    ...new Map(
      activas.map((compra) => [
        compra.tarjeta_id,
        {
          id: compra.tarjeta_id,
          alias:
            compra.tarjeta_alias ??
            tarjetas.find((tarjeta) => tarjeta.id === compra.tarjeta_id)?.alias ??
            "—",
        },
      ]),
    ).values(),
  ];
  const tarjetaPedida = Number(parametros.get("tarjeta"));
  const tarjetaFiltrada = tarjetasConCompras.some((t) => t.id === tarjetaPedida)
    ? tarjetaPedida
    : null;
  const activasVisibles = ordenarDeudas(
    activas.filter(
      (compra) => tarjetaFiltrada === null || compra.tarjeta_id === tarjetaFiltrada,
    ),
    orden,
    {
      termina: (compra) => compra.fecha_liquidacion,
      saldo: (compra) => compra.saldo_pendiente_centavos,
      mensualidad: (compra) => compra.mensualidad_centavos,
    },
  );

  function elegirOrden(nuevo: OrdenDeuda) {
    setOrden(nuevo);
    guardarMemoria(CLAVE_ORDEN_MSI, nuevo);
  }

  function elegirTarjeta(valor: string) {
    setParametros(
      (actuales) => {
        const nuevos = new URLSearchParams(actuales);
        if (valor === "") nuevos.delete("tarjeta");
        else nuevos.set("tarjeta", valor);
        return nuevos;
      },
      { replace: true },
    );
  }

  // El desglose sale de las compras que la página ya tiene cargadas, con sus
  // mensualidades: no hace falta pedirle nada más al servidor.
  const mensualidadesDelMes = mesElegido
    ? compras
        .flatMap((compra) =>
          compra.mensualidades
            .filter((mensualidad) => {
              const [anio, mes] = mensualidad.fecha_corte.split("-");
              return (
                Number(anio) === mesElegido.anio && Number(mes) === mesElegido.mes
              );
            })
            .map((mensualidad) => ({
              id: mensualidad.id,
              numero: mensualidad.numero,
              monto_centavos: mensualidad.monto_centavos,
              fecha_corte: mensualidad.fecha_corte,
              pagada: mensualidad.pagada,
              compra: compra.descripcion,
              num_meses: compra.num_meses,
              tarjeta: compra.tarjeta_alias ?? "—",
            })),
        )
        .sort((a, b) => a.fecha_corte.localeCompare(b.fecha_corte))
    : [];

  // Solo se avisa del recálculo si de verdad se tocó algo que define el calendario.
  const cambiaElCalendario =
    aEditar !== null &&
    (edicion.tarjetaId !== aEditar.tarjeta_id ||
      edicion.montoCentavos !== aEditar.monto_total_centavos ||
      edicion.numMeses !== aEditar.num_meses ||
      edicion.fechaCompra !== aEditar.fecha_compra);

  // Rehacer el calendario sin mensualidades marcadas no reinterpreta nada: solo se
  // pide confirmar cuando además cambia el monto de lo que ya se dio por pagado.
  const reescribeLoPagado =
    cambiaElCalendario && aEditar !== null && aEditar.mensualidades_pagadas > 0;

  const valido =
    formulario.tarjetaId !== null &&
    formulario.descripcion.trim() !== "" &&
    formulario.montoCentavos !== null &&
    formulario.montoCentavos > 0 &&
    formulario.numMeses >= 2 &&
    formulario.numMeses <= 60 &&
    formulario.mesesPagados >= 0 &&
    formulario.mesesPagados < formulario.numMeses;

  // La tarjeta que se propone: la pedida, si existe; si no, la última con la que
  // se registró una compra, si sigue existiendo; si no, la primera.
  function tarjetaPropuesta(pedida: number | null): number | null {
    const vigente = (id: number | null) =>
      id !== null && tarjetas.some((tarjeta) => tarjeta.id === id) ? id : null;
    return (
      vigente(pedida) ??
      vigente(leerMemoria(CLAVE_ULTIMA_TARJETA_MSI, esIdentificador)) ??
      tarjetas[0]?.id ??
      null
    );
  }

  function abrirNueva(tarjetaPedida: number | null = null) {
    setFormulario({ ...formularioVacio(), tarjetaId: tarjetaPropuesta(tarjetaPedida) });
    crear.reset();
    setFormularioAbierto(true);
  }

  // El detalle de una tarjeta llega aquí con `?nueva=<id>`: el alta se abre sola
  // con esa tarjeta y el parámetro se quita, para que volver atrás o recargar no
  // la reabra. Espera a las tarjetas para poder comprobar que existe.
  const tarjetasListas = consultaTarjetas.isSuccess;
  const tarjetasRecibidas = consultaTarjetas.data;
  // La última versión de `abrirNueva`: como dependencia, la función nueva de cada
  // render volvería a correr el efecto.
  const abrirNuevaVigente = useRef(abrirNueva);
  abrirNuevaVigente.current = abrirNueva;
  // React Router quita `nueva` como transición: hasta que llega, `parametros` lo
  // sigue trayendo y unas tarjetas recargadas volverían a abrir el alta.
  const altaAtendida = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (!parametros.has("nueva") || !tarjetasListas || !tarjetasRecibidas) return;
    if (altaAtendida.current === parametros) return;
    altaAtendida.current = parametros;
    const pedida = Number(parametros.get("nueva"));
    if (tarjetasRecibidas.length > 0) {
      abrirNuevaVigente.current(Number.isInteger(pedida) ? pedida : null);
    }
    setParametros(
      (actuales) => {
        const nuevos = new URLSearchParams(actuales);
        nuevos.delete("nueva");
        return nuevos;
      },
      { replace: true },
    );
  }, [parametros, setParametros, tarjetasListas, tarjetasRecibidas]);

  return (
    <>
      <EncabezadoPagina
        titulo="Meses sin intereses"
        descripcion="Compras diferidas y cuánto de tu ingreso futuro ya está comprometido."
        acciones={
          <Boton
            variante="principal"
            onClick={() => abrirNueva()}
            deshabilitado={tarjetas.length === 0}
          >
            Nueva compra a MSI
          </Boton>
        }
      />

      {tarjetas.length === 0 && consultaTarjetas.isSuccess && (
        <Panel className="mb-5">
          <EstadoVacio
            titulo="Primero necesitas una tarjeta"
            descripcion="Las compras a meses sin intereses se cargan a una tarjeta de crédito. Agrega al menos una en la sección Tarjetas."
          />
        </Panel>
      )}

      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Panel titulo="Saldo pendiente total" className="lg:col-span-1">
          <EstadoConsulta consulta={consultaProyeccion}>
            {(proyeccion) => (
              <>
                <p className="cifra text-3xl font-semibold">
                  {formatearMoneda(proyeccion.saldo_pendiente_total_centavos)}
                </p>
                <p className="mt-1 text-sm text-suave">
                  {plural(activas.length, "compra")} en curso
                </p>
                <p className="cifra mt-4 border-t border-borde pt-4 text-sm">
                  <span className="text-suave">Comprometido a 12 meses: </span>
                  <span className="font-medium">
                    {formatearMoneda(proyeccion.total_comprometido_centavos)}
                  </span>
                </p>
              </>
            )}
          </EstadoConsulta>
        </Panel>

        <Panel titulo="Compromiso mensual por venir" className="lg:col-span-2">
          <EstadoConsulta consulta={consultaProyeccion}>
            {(proyeccion) => (
              <>
                <p className="mb-2 text-xs text-tenue">
                  Elige un mes para ver qué mensualidades lo componen.
                </p>
                <GraficaCompromisos
                  datos={proyeccion.meses}
                  mesElegido={mesElegido}
                  onElegirMes={(anio, mes) =>
                    setMesElegido((actual) =>
                      actual?.anio === anio && actual?.mes === mes
                        ? null
                        : { anio, mes },
                    )
                  }
                />
              </>
            )}
          </EstadoConsulta>
        </Panel>
      </div>

      {mesElegido && (
        <Panel
          titulo={`Mensualidades de ${nombrePeriodo(mesElegido.anio, mesElegido.mes)}`}
          className="mb-5"
          accion={
            <div className="flex items-center gap-3">
              <span className="cifra text-sm font-semibold">
                {formatearMoneda(
                  mensualidadesDelMes.reduce((suma, m) => suma + m.monto_centavos, 0),
                )}
              </span>
              <Boton variante="discreto" onClick={() => setMesElegido(null)}>
                Cerrar
              </Boton>
            </div>
          }
        >
          {mensualidadesDelMes.length === 0 ? (
            <EstadoVacio
              titulo="Ese mes no tiene mensualidades"
              descripcion="No hay ninguna compra a meses cuyo corte caiga en este periodo."
            />
          ) : (
            <Tabla
              columnas={[
                { titulo: "Se carga al corte" },
                { titulo: "Compra" },
                { titulo: "Tarjeta" },
                { titulo: "Estado" },
                { titulo: "Monto", numerica: true },
              ]}
            >
              {mensualidadesDelMes.map((renglon) => (
                <tr
                  key={renglon.id}
                  className="border-b border-borde last:border-0"
                >
                  <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
                    {formatearFecha(renglon.fecha_corte)}
                  </td>
                  <td className="py-2.5 pr-3">
                    {renglon.compra}
                    <span className="block text-xs text-tenue">
                      Mensualidad {renglon.numero} de {renglon.num_meses}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-suave">{renglon.tarjeta}</td>
                  <td className="py-2.5 pr-3">
                    <Insignia tono={renglon.pagada ? "positivo" : "neutro"}>
                      {renglon.pagada ? "Pagada" : "Pendiente"}
                    </Insignia>
                  </td>
                  <td className="cifra py-2.5 text-right font-medium whitespace-nowrap">
                    {formatearMoneda(renglon.monto_centavos)}
                  </td>
                </tr>
              ))}
            </Tabla>
          )}
        </Panel>
      )}

      <Panel titulo={`Compras en curso (${activasVisibles.length})`}>
        <EstadoConsulta
          consulta={consultaCompras}
          estaVacio={(lista) => lista.every((c) => c.estado !== "activa")}
          vacio={
            <EstadoVacio
              titulo="No hay compras a meses sin intereses activas"
              descripcion="Si ya venías pagando compras a MSI, regístralas con las mensualidades que ya llevas pagadas y aquí se calcula el saldo restante."
            />
          }
        >
          {() => (
          <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <ControlSegmentado<OrdenDeuda>
              etiqueta="Ordenar compras"
              valor={orden}
              onCambio={elegirOrden}
              opciones={[
                { valor: "termina", texto: "Termina primero" },
                { valor: "saldo", texto: "Mayor saldo" },
                { valor: "mensualidad", texto: "Mayor mensualidad" },
              ]}
            />
            <select
              aria-label="Filtrar por tarjeta"
              className={`${CLASES_ENTRADA} w-auto`}
              value={tarjetaFiltrada ?? ""}
              onChange={(evento) => elegirTarjeta(evento.target.value)}
            >
              <option value="">Todas</option>
              {tarjetasConCompras.map((tarjeta) => (
                <option key={tarjeta.id} value={tarjeta.id}>
                  {tarjeta.alias}
                </option>
              ))}
            </select>
          </div>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 3xl:grid-cols-3">
            {activasVisibles.map((compra) => (
              <li key={compra.id}>
                {/* Va dentro de un panel blanco: con borde transparente quedaría
                    blanco sobre blanco. Lo que va dentro de un grupo lleva el relleno
                    gris de Apple, sin borde, y se oscurece al pasar el ratón. */}
                <button
                  type="button"
                  onClick={() => setDetalle(compra)}
                  className="pulsable-suave w-full rounded-xl bg-control p-4 text-left hover:bg-control-intenso"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{compra.descripcion}</p>
                      <p className="text-xs text-suave">
                        {compra.tarjeta_alias} · comprada el{" "}
                        {formatearFecha(compra.fecha_compra)}
                      </p>
                    </div>
                    <span className="cifra shrink-0 text-sm font-semibold">
                      {formatearMoneda(compra.mensualidad_centavos)}
                      <span className="block text-right text-xs font-normal text-suave">
                        al mes
                      </span>
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1.5 flex justify-between text-xs text-suave">
                      {/* Dos cuentas distintas y las dos importan: cuántas ya se
                          cargaron a la tarjeta —y el Panel ya cuenta como gasto—
                          y cuántas se marcaron pagadas. Solo «pagadas» dejaba
                          «0 de 12» junto a mensualidades ya cobradas. */}
                      <span>
                        {
                          compra.mensualidades.filter((m) => m.fecha_corte <= hoyISO())
                            .length
                        }{" "}
                        de {compra.num_meses} mensualidades cobradas · {compra.mensualidades_pagadas}{" "}
                        {compra.mensualidades_pagadas === 1
                          ? "registrada como pagada"
                          : "registradas como pagadas"}
                      </span>
                      <span className="cifra">
                        Restan {formatearMoneda(compra.saldo_pendiente_centavos)}
                      </span>
                    </div>
                    <BarraProgreso
                      porcentaje={(compra.mensualidades_pagadas / compra.num_meses) * 100}
                      color="var(--color-acento)"
                      etiqueta={`Mensualidades pagadas de ${compra.descripcion}`}
                    />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {compra.etiquetas.map((etiqueta) => (
                      <Insignia key={etiqueta.id} color={etiqueta.color}>
                        {etiqueta.nombre}
                      </Insignia>
                    ))}
                    <span className="ml-auto text-xs text-suave">
                      Liquida el {formatearFecha(compra.fecha_liquidacion)}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          </>
          )}
        </EstadoConsulta>
      </Panel>

      {liquidadas.length > 0 && (
        <Panel titulo={`Compras liquidadas (${liquidadas.length})`} className="mt-5">
          <Boton variante="discreto" onClick={() => setVerLiquidadas((v) => !v)}>
            {verLiquidadas ? "Ocultar liquidadas" : `Mostrar ${liquidadas.length} liquidadas`}
          </Boton>
          {verLiquidadas && (
          <ul className="mt-2 divide-y divide-borde">
            {liquidadas.map((compra) => (
              <li key={compra.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{compra.descripcion}</p>
                  <p className="text-xs text-suave">
                    {compra.tarjeta_alias} · {compra.num_meses} meses
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="cifra text-sm">
                    {formatearMoneda(compra.monto_total_centavos)}
                  </span>
                  <Insignia tono="positivo">Liquidada</Insignia>
                  <Boton variante="discreto" onClick={() => setDetalle(compra)}>
                    Ver
                  </Boton>
                </div>
              </li>
            ))}
          </ul>
          )}
        </Panel>
      )}

      {/* ------------------------------------------------ alta de compra a MSI */}
      <Modal
        abierto={formularioAbierto}
        titulo="Nueva compra a meses sin intereses"
        onCerrar={() => setFormularioAbierto(false)}
        ancho="max-w-2xl"
      >
        <div className="grid gap-4">
          {crear.isError && <MensajeError error={crear.error} />}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Tarjeta" requerido error={formulario.tarjetaId === null ? AVISOS.tarjeta : null}>
              <select
                className={CLASES_ENTRADA}
                value={formulario.tarjetaId ?? ""}
                onChange={(evento) =>
                  setFormulario({
                    ...formulario,
                    tarjetaId: evento.target.value ? Number(evento.target.value) : null,
                  })
                }
              >
                <option value="">Elige una tarjeta</option>
                {tarjetas.map((tarjeta) => (
                  <option key={tarjeta.id} value={tarjeta.id}>
                    {tarjeta.alias} · corte día {tarjeta.dia_corte}
                  </option>
                ))}
              </select>
              <AvisoDeApoyo
                consultas={[consultaTarjetas]}
                queNoSeCargo="las tarjetas"
              />
            </Campo>
            <Campo etiqueta="Fecha de la compra" requerido error={formulario.fechaCompra === "" ? AVISOS.fecha : null}>
              <input
                type="date"
                className={CLASES_ENTRADA}
                value={formulario.fechaCompra}
                onChange={(evento) =>
                  setFormulario({ ...formulario, fechaCompra: evento.target.value })
                }
              />
            </Campo>
          </div>

          <Campo etiqueta="Descripción" requerido error={avisoTexto(formulario.descripcion, "una descripción")}>
            <input
              type="text"
              maxLength={200}
              placeholder="Ej. refrigerador"
              className={CLASES_ENTRADA}
              value={formulario.descripcion}
              onChange={(evento) =>
                setFormulario({ ...formulario, descripcion: evento.target.value })
              }
            />
          </Campo>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Monto total de la compra" requerido error={avisoMonto(formulario.montoCentavos)}>
              <CampoMonto
                valorCentavos={formulario.montoCentavos}
                onCambio={(centavos) =>
                  setFormulario({ ...formulario, montoCentavos: centavos })
                }
              />
            </Campo>
            <CampoPlazoMsi
              numMeses={formulario.numMeses}
              alCambiar={(numMeses) => setFormulario({ ...formulario, numMeses })}
            />
          </div>

          <Campo
            error={formulario.mesesPagados >= 0 && formulario.mesesPagados < formulario.numMeses ? null : "Tienen que ser menos que el plazo."}
            etiqueta="Mensualidades ya pagadas"
            ayuda="Para compras que ya venías pagando. Déjalo en 0 si la compra es nueva."
          >
            <input
              type="number"
              min={0}
              max={Math.max(0, formulario.numMeses - 1)}
              className={CLASES_ENTRADA}
              value={formulario.mesesPagados}
              onChange={(evento) =>
                setFormulario({ ...formulario, mesesPagados: Number(evento.target.value) })
              }
            />
          </Campo>

          <SimulacionMensualidad
            montoCentavos={formulario.montoCentavos}
            numMeses={formulario.numMeses}
            mesesPagados={formulario.mesesPagados}
            activa={formularioAbierto}
          />

          <div>
            <p className="mb-2 text-xs font-medium text-suave">Etiquetas</p>
            <SelectorEtiquetas
              etiquetas={etiquetas}
              seleccionadas={formulario.etiquetas}
              onCambio={(identificadores) =>
                setFormulario({ ...formulario, etiquetas: identificadores })
              }
            />
            <AvisoDeApoyo
              consultas={[consultaEtiquetas]}
              queNoSeCargo="las etiquetas"
            />
          </div>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={!valido || crear.isPending}
              onClick={() => crear.mutate()}
            >
              {crear.isPending ? "Guardando…" : "Registrar compra"}
            </Boton>
          </div>
        </div>
      </Modal>

      {/* ---------------------------------------------- detalle del calendario */}
      <Modal
        abierto={detalle !== null}
        titulo={detalle?.descripcion ?? "Compra"}
        onCerrar={() => setDetalle(null)}
        ancho="max-w-3xl"
      >
        {detalle && (
          <div className="grid gap-4">
            {alternarMensualidad.isError && (
              <MensajeError error={alternarMensualidad.error} />
            )}

            <dl className="grid grid-cols-2 gap-4 rounded-lg bg-control p-4 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-suave">Monto total</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.monto_total_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Mensualidad</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.mensualidad_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Saldo pendiente</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.saldo_pendiente_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Liquidación estimada</dt>
                <dd className="text-sm font-semibold">
                  {formatearFecha(detalle.fecha_liquidacion)}
                </dd>
              </div>
            </dl>

            <Tabla
              desplazable
              relleno="px-4 py-2"
              columnas={[
                { titulo: "#" },
                { titulo: "Se carga al corte" },
                { titulo: "Monto", numerica: true },
                { titulo: "Estado" },
                { titulo: "Acciones", soloLectores: true },
              ]}
            >
              {detalle.mensualidades.map((mensualidad) => (
                    <tr key={mensualidad.id} className="border-b border-borde last:border-0">
                      <td className="px-4 py-2 text-suave">{mensualidad.numero}</td>
                      <td className="px-4 py-2">{formatearFecha(mensualidad.fecha_corte)}</td>
                      <td className="cifra px-4 py-2 text-right font-medium">
                        {formatearMoneda(mensualidad.monto_centavos)}
                      </td>
                      <td className="px-4 py-2">
                        <Insignia tono={mensualidad.pagada ? "positivo" : "neutro"}>
                          {mensualidad.pagada ? "Pagada" : "Pendiente"}
                        </Insignia>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Boton
                          variante="discreto"
                          deshabilitado={alternarMensualidad.isPending}
                          onClick={() =>
                            mensualidad.pagada
                              ? alternarMensualidad.mutate({
                                  id: mensualidad.id,
                                  fecha: null,
                                })
                              : setAPagar(mensualidad)
                          }
                        >
                          {mensualidad.pagada ? "Deshacer" : "Marcar pagada"}
                        </Boton>
                      </td>
                </tr>
              ))}
            </Tabla>

            <div className="flex flex-wrap justify-end gap-2">
              {/* Lo destructivo va a la izquierda y aparte, como en las hojas de
                  macOS: la mano no llega a él por inercia buscando la principal. */}
              <Boton
                variante="peligro"
                className="mr-auto"
                onClick={() => setAEliminar(detalle)}
              >
                Eliminar compra
              </Boton>
              <Boton
                onClick={() => {
                  setEdicion({
                    descripcion: detalle.descripcion,
                    etiquetas: detalle.etiquetas.map((etiqueta) => etiqueta.id),
                    tarjetaId: detalle.tarjeta_id,
                    montoCentavos: detalle.monto_total_centavos,
                    numMeses: detalle.num_meses,
                    fechaCompra: detalle.fecha_compra,
                  });
                  editar.reset();
                  setAEditar(detalle);
                }}
              >
                Editar datos
              </Boton>
              {detalle.estado === "activa" && (
                <Boton variante="principal" onClick={() => setALiquidar(detalle)}>
                  Liquidar por anticipado
                </Boton>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        abierto={aEditar !== null}
        titulo={aEditar ? `Editar «${aEditar.descripcion}»` : "Editar la compra"}
        onCerrar={() => setAEditar(null)}
        // El mismo ancho que el de alta: son los mismos campos en dos columnas y
        // con el valor por omisión quedaban ciento veinte píxeles más estrechas.
        ancho="max-w-2xl"
      >
        {aEditar && (
          <div className="grid gap-4">
            {editar.isError && <MensajeError error={editar.error} />}

            {cambiaElCalendario && (
              <p className="rounded-lg bg-atencion-suave px-4 py-2.5 text-sm text-atencion">
                Al cambiar el monto, el plazo, la tarjeta o la fecha se vuelve a
                calcular el calendario completo.{" "}
                {aEditar.mensualidades_pagadas === 1
                  ? "Se conserva la mensualidad marcada como pagada, que pasará a ser la primera del calendario nuevo."
                  : `Se conservan las ${aEditar.mensualidades_pagadas} mensualidades marcadas como pagadas, que pasarán a ser las primeras del calendario nuevo.`}
                {aEditar.mensualidades_pagadas > 0 && (
                  <>
                    {" "}
                    Eso sí, su <strong>monto</strong> también se recalcula, así que lo
                    que la app considera «ya pagado» cambiará. Es lo correcto
                    si estás corrigiendo una captura equivocada, pero no si esas
                    mensualidades se pagaron de verdad por otro monto.
                  </>
                )}
              </p>
            )}

            <Campo etiqueta="Descripción" requerido error={avisoTexto(edicion.descripcion, "una descripción")}>
              <input
                type="text"
                maxLength={200}
                className={CLASES_ENTRADA}
                value={edicion.descripcion}
                onChange={(evento) =>
                  setEdicion({ ...edicion, descripcion: evento.target.value })
                }
              />
            </Campo>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo etiqueta="Tarjeta" requerido error={edicion.tarjetaId === null ? AVISOS.tarjeta : null}>
                <select
                  className={CLASES_ENTRADA}
                  value={edicion.tarjetaId ?? ""}
                  onChange={(evento) =>
                    setEdicion({
                      ...edicion,
                      tarjetaId: evento.target.value
                        ? Number(evento.target.value)
                        : null,
                    })
                  }
                >
                  {tarjetas.map((tarjeta) => (
                    <option key={tarjeta.id} value={tarjeta.id}>
                      {tarjeta.alias}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo
                error={edicion.fechaCompra === "" ? AVISOS.fecha : null}
                etiqueta="Fecha de compra"
                requerido
                ayuda="Decide a qué corte entra la primera mensualidad."
              >
                <input
                  type="date"
                  className={CLASES_ENTRADA}
                  value={edicion.fechaCompra}
                  onChange={(evento) =>
                    setEdicion({ ...edicion, fechaCompra: evento.target.value })
                  }
                />
              </Campo>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo etiqueta="Monto total" requerido error={avisoMonto(edicion.montoCentavos)}>
                <CampoMonto
                  valorCentavos={edicion.montoCentavos}
                  onCambio={(centavos) =>
                    setEdicion({ ...edicion, montoCentavos: centavos })
                  }
                />
              </Campo>
              <Campo
                error={edicion.numMeses < 2 || edicion.numMeses > 60 ? "Elige entre 2 y 60 meses." : edicion.numMeses <= aEditar.mensualidades_pagadas ? `Tiene que ser mayor que ${aEditar.mensualidades_pagadas}.` : null}
                etiqueta="Plazo en meses"
                requerido
                ayuda={
                  aEditar.mensualidades_pagadas > 0
                    ? `Mayor que ${aEditar.mensualidades_pagadas}, que es lo que ya llevas pagado.`
                    : "Entre 2 y 60."
                }
              >
                <input
                  type="number"
                  min={Math.max(2, aEditar.mensualidades_pagadas + 1)}
                  max={60}
                  className={CLASES_ENTRADA}
                  value={edicion.numMeses}
                  onChange={(evento) =>
                    setEdicion({ ...edicion, numMeses: Number(evento.target.value) })
                  }
                />
              </Campo>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-suave">Etiquetas</p>
              <SelectorEtiquetas
                etiquetas={etiquetas}
                seleccionadas={edicion.etiquetas}
                onCambio={(identificadores) =>
                  setEdicion({ ...edicion, etiquetas: identificadores })
                }
              />
              <AvisoDeApoyo
                consultas={[consultaEtiquetas]}
                queNoSeCargo="las etiquetas"
              />
            </div>

            <div className="mt-2 flex justify-end gap-2">
              <Boton deshabilitado={editar.isPending} onClick={() => setAEditar(null)}>
                Cancelar
              </Boton>
              <Boton
                variante="principal"
                deshabilitado={
                  edicion.descripcion.trim() === "" ||
                  edicion.tarjetaId === null ||
                  edicion.montoCentavos === null ||
                  edicion.montoCentavos <= 0 ||
                  edicion.numMeses < 2 ||
                  edicion.numMeses > 60 ||
                  edicion.numMeses <= aEditar.mensualidades_pagadas ||
                  edicion.fechaCompra === "" ||
                  editar.isPending
                }
                onClick={() =>
                  reescribeLoPagado
                    ? setConfirmarRecalculo(true)
                    : editar.mutate(aEditar)
                }
              >
                {editar.isPending ? "Guardando…" : "Guardar cambios"}
              </Boton>
            </div>
          </div>
        )}
      </Modal>

      <DialogoFechaDePago
        abierto={aPagar !== null}
        fechaProgramada={aPagar?.fecha_corte ?? ""}
        alConfirmar={(fecha) =>
          aPagar && alternarMensualidad.mutate({ id: aPagar.id, fecha })
        }
        alCancelar={() => setAPagar(null)}
        pendiente={alternarMensualidad.isPending}
      />

      <DialogoConfirmacion
        abierto={aLiquidar !== null}
        titulo="Liquidar la compra por anticipado"
        peligroso={false}
        textoConfirmar="Liquidar"
        mensaje="Todas las mensualidades pendientes quedarán marcadas como pagadas y la compra dejará de aparecer en tus compromisos futuros."
        detalle={
          aLiquidar && (
            <div className="flex justify-between gap-4">
              <span>{aLiquidar.descripcion}</span>
              <span className="cifra font-medium">
                {formatearMoneda(aLiquidar.saldo_pendiente_centavos)} pendientes
              </span>
            </div>
          )
        }
        procesando={liquidar.isPending}
        onCancelar={() => setALiquidar(null)}
        onConfirmar={() => aLiquidar && liquidar.mutate(aLiquidar)}
      />

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo="Eliminar la compra a MSI"
        mensaje="Se eliminará la compra junto con todo su calendario de mensualidades. Esta acción no se puede deshacer."
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>{aEliminar.descripcion}</span>
              <span className="cifra font-medium">
                {formatearMoneda(aEliminar.monto_total_centavos)}
              </span>
            </div>
          )
        }
        procesando={eliminar.isPending}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={() => aEliminar && eliminar.mutate(aEliminar)}
      />

      {/* Rehacer el calendario cambia el monto de mensualidades que ya diste por
          pagadas. El aviso dentro del formulario se lee de paso; esto obliga a
          detenerse y ver el antes y el después, como al mover el día de corte de
          una tarjeta. */}
      <DialogoConfirmacion
        abierto={confirmarRecalculo}
        titulo="Se recalculará lo que ya diste por pagado"
        peligroso={false}
        textoConfirmar="Recalcular el calendario"
        mensaje={
          aEditar
            ? `Esta compra tiene ${plural(aEditar.mensualidades_pagadas, "mensualidad pagada", "mensualidades pagadas")}. Seguirán marcadas, pero su monto se recalcula con los datos nuevos, así que lo que la app considera «ya pagado» cambiará.`
            : ""
        }
        detalle={
          aEditar && (
            <ul className="space-y-1">
              {edicion.montoCentavos !== null &&
                edicion.montoCentavos !== aEditar.monto_total_centavos && (
                  <li className="flex justify-between gap-4">
                    <span>Monto total</span>
                    <span className="cifra">
                      {formatearMoneda(aEditar.monto_total_centavos)} →{" "}
                      <strong>{formatearMoneda(edicion.montoCentavos)}</strong>
                    </span>
                  </li>
                )}
              {edicion.numMeses !== aEditar.num_meses && (
                <li className="flex justify-between gap-4">
                  <span>Plazo</span>
                  <span className="cifra">
                    {aEditar.num_meses} → <strong>{edicion.numMeses}</strong> meses
                  </span>
                </li>
              )}
              {edicion.fechaCompra !== aEditar.fecha_compra && (
                <li className="flex justify-between gap-4">
                  <span>Fecha de compra</span>
                  <span className="cifra">
                    {formatearFecha(aEditar.fecha_compra)} →{" "}
                    <strong>{formatearFecha(edicion.fechaCompra)}</strong>
                  </span>
                </li>
              )}
              {edicion.tarjetaId !== aEditar.tarjeta_id && (
                <li className="flex justify-between gap-4">
                  <span>Tarjeta</span>
                  <span>
                    {aEditar.tarjeta_alias ?? "—"} →{" "}
                    <strong>
                      {tarjetas.find((t) => t.id === edicion.tarjetaId)?.alias ?? "—"}
                    </strong>
                  </span>
                </li>
              )}
            </ul>
          )
        }
        procesando={editar.isPending}
        onCancelar={() => setConfirmarRecalculo(false)}
        onConfirmar={() => {
          setConfirmarRecalculo(false);
          if (aEditar) editar.mutate(aEditar);
        }}
      />
    </>
  );
}
