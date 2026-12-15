/** Nómina y gastos fijos: plantillas y confirmación de lo que ya venció. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { cuentasApi, etiquetasApi, recurrentesApi, tarjetasApi } from "../api/recursos";
import {
  AvisoDeApoyo,
  avisoDia,
  avisoMonto,
  AVISOS,
  avisoTexto,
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
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { ControlSegmentado, Interruptor } from "../componentes/comunes/Controles";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import type { MetodoPago, OcurrenciaPendiente } from "../tipos";
import { confirmarEnLote, ordenarParaConfirmar } from "../utilidades/confirmacionEnLote";
import { cuentaPorOmision } from "../utilidades/cuentas";
import { formatearFecha, hoyISO, periodoActual } from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";
import { plural } from "../utilidades/texto";

const NOMBRES_PERIODICIDAD: Record<string, string> = {
  quincenal: "Quincenal",
  mensual: "Mensual",
  bimestral: "Bimestral",
  anual: "Anual",
};

type TipoPendiente = "ingreso" | "gasto";

interface Confirmacion {
  tipo: TipoPendiente;
  ocurrencia: OcurrenciaPendiente;
}

/**
 * Una ocurrencia pendiente con lo que se puede hacer con ella.
 *
 * Si ya hay un movimiento capturado a mano que se le parece, lo dice y pone
 * primero «Ya lo registré»: confirmar ahí duplicaría el ingreso o el gasto.
 */
function RenglonPendiente({
  tipo,
  ocurrencia,
  anterior,
  onConfirmar,
  onOmitir,
}: {
  tipo: TipoPendiente;
  ocurrencia: OcurrenciaPendiente;
  /** Una ocurrencia más antigua de la misma plantilla que va primero. */
  anterior: OcurrenciaPendiente | undefined;
  onConfirmar: () => void;
  onOmitir: () => void;
}) {
  const { parecido } = ocurrencia;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {ocurrencia.descripcion}{" "}
          <Insignia tono={tipo === "ingreso" ? "positivo" : "atencion"}>
            {tipo === "ingreso" ? "Ingreso" : "Gasto fijo"}
          </Insignia>
        </p>
        <p className="text-xs text-suave">
          Correspondía al {formatearFecha(ocurrencia.fecha)} · hace{" "}
          {plural(ocurrencia.dias_de_retraso, "día")}
        </p>
        {parecido && (
          <p className="mt-1 text-xs text-atencion">
            Parece que ya lo capturaste: {parecido.descripcion} del{" "}
            {formatearFecha(parecido.fecha)} por{" "}
            <span className="cifra">{formatearMoneda(parecido.monto_centavos)}</span>.
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        <span className="cifra text-sm font-medium">
          {formatearMoneda(ocurrencia.monto_sugerido_centavos)}
        </span>
        {anterior ? (
          <span className="text-xs text-suave">
            Primero la del {formatearFecha(anterior.fecha)}
          </span>
        ) : (
          <>
            <Boton variante={parecido ? "secundario" : "discreto"} onClick={onOmitir}>
              Ya lo registré
            </Boton>
            <Boton variante={parecido ? "discreto" : "secundario"} onClick={onConfirmar}>
              Confirmar
            </Boton>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * Plantilla que se está editando o dando de baja, con su tipo.
 *
 * Ingresos y gastos recurrentes tienen endpoints distintos pero comparten los dos
 * campos que se corrigen a diario: la descripción y el monto.
 */
interface PlantillaEnEdicion {
  tipo: TipoPendiente;
  id: number;
  descripcion: string;
  monto_centavos: number;
  /** Solo en nóminas quincenales que pagan distinto cada quincena. */
  monto_centavos_2?: number | null;
  esQuincenal?: boolean;
  activa: boolean;
  cuenta_id: number | null;
  /** Un gasto fijo a crédito no sale de ninguna cuenta: no lleva el campo. */
  aCredito?: boolean;
}

/** Botonera común a las dos listas de plantillas. */
function AccionesPlantilla({
  plantilla,
  procesando,
  onEditar,
  onCambiarAlta,
  onEliminar,
}: {
  plantilla: PlantillaEnEdicion;
  procesando: boolean;
  onEditar: (plantilla: PlantillaEnEdicion) => void;
  onCambiarAlta: (plantilla: PlantillaEnEdicion) => void;
  onEliminar: (plantilla: PlantillaEnEdicion) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {!plantilla.activa && <Insignia tono="neutro">Dada de baja</Insignia>}
      <div className="ml-auto flex gap-2">
        <Boton
          variante="discreto"
          aria-label={`Editar «${plantilla.descripcion}»`}
          onClick={() => onEditar(plantilla)}
        >
          Editar
        </Boton>
        <Boton
          variante="discreto"
          deshabilitado={procesando}
          onClick={() => onCambiarAlta(plantilla)}
        >
          {plantilla.activa ? "Dar de baja" : "Reactivar"}
        </Boton>
        {/* En rojo: junto a «Dar de baja», que es reversible, el gris no
            distinguía la acción que borra el registro para siempre. Como texto y
            no como píldora, porque se repite en cada renglón. */}
        <Boton
          variante="borrar"
          aria-label={`Eliminar «${plantilla.descripcion}»`}
          onClick={() => onEliminar(plantilla)}
        >
          Eliminar
        </Boton>
      </div>
    </div>
  );
}

/** Una ocurrencia dentro del lote. Los ids de ingresos y de gastos son espacios distintos. */
interface OcurrenciaDeLote {
  clave: string;
  plantillaId: string;
  fecha: string;
  tipo: TipoPendiente;
  ocurrencia: OcurrenciaPendiente;
}

/**
 * Diálogo de «Confirmar todos». Registra con el monto sugerido, de la más antigua
 * a la más reciente dentro de cada plantilla.
 *
 * Desmarcar una desmarca y deshabilita las posteriores de su plantilla: la marca
 * de confirmación es una sola y saltarse una haría desaparecer las anteriores.
 */
function ContenidoConfirmarTodos({
  grupos,
  procesando,
  onProcesando,
  onTerminar,
  onCerrar,
}: {
  grupos: OcurrenciaDeLote[][];
  /** Lo guarda quien abre el diálogo: mientras dura, el diálogo no se cierra. */
  procesando: boolean;
  onProcesando: (procesando: boolean) => void;
  /** Se llama cuando el lote terminó, para refrescar las consultas. */
  onTerminar: () => void;
  onCerrar: () => void;
}) {
  const [seleccion, setSeleccion] = useState<Set<string>>(() => {
    const inicial = new Set<string>();
    for (const grupo of grupos) {
      for (const elemento of grupo) {
        if (elemento.ocurrencia.parecido) break;
        inicial.add(elemento.clave);
      }
    }
    return inicial;
  });
  const [resumen, setResumen] = useState<{
    registradas: OcurrenciaDeLote[];
    omitidas: OcurrenciaDeLote[];
    motivos: Map<OcurrenciaDeLote, string | null>;
  } | null>(null);

  const elegidas = grupos.flatMap((grupo) => grupo.filter((e) => seleccion.has(e.clave)));
  const total = elegidas.reduce((suma, e) => suma + e.ocurrencia.monto_sugerido_centavos, 0);

  function alternar(grupo: OcurrenciaDeLote[], indice: number) {
    setSeleccion((anterior) => {
      const nueva = new Set(anterior);
      if (nueva.has(grupo[indice].clave)) {
        for (const e of grupo.slice(indice)) nueva.delete(e.clave);
      } else {
        nueva.add(grupo[indice].clave);
      }
      return nueva;
    });
  }

  async function confirmarElegidas() {
    onProcesando(true);
    const resultado = await confirmarEnLote(
      grupos
        .map((grupo) => grupo.filter((e) => seleccion.has(e.clave)))
        .filter((grupo) => grupo.length > 0),
      async ({ tipo, ocurrencia }) => {
        const datos = {
          fecha: ocurrencia.fecha,
          monto_centavos: ocurrencia.monto_sugerido_centavos,
        };
        if (tipo === "ingreso") {
          await recurrentesApi.confirmarIngreso(ocurrencia.recurrente_id, datos);
        } else {
          await recurrentesApi.confirmarGasto(ocurrencia.recurrente_id, datos);
        }
      },
    );
    onProcesando(false);
    setResumen(resultado);
    onTerminar();
  }

  const renglon = (e: OcurrenciaDeLote) =>
    `${e.ocurrencia.descripcion} · ${formatearFecha(e.fecha)} · ${formatearMoneda(
      e.ocurrencia.monto_sugerido_centavos,
    )}`;

  if (resumen) {
    return (
      <div className="grid gap-4">
        {resumen.registradas.length > 0 && (
          <div>
            <p className="text-sm font-medium text-positivo">
              Se registraron {resumen.registradas.length}
            </p>
            <ul aria-label="Se registraron" className="mt-1 list-disc pl-5 text-sm">
              {resumen.registradas.map((e) => (
                <li key={e.clave}>{renglon(e)}</li>
              ))}
            </ul>
          </div>
        )}
        {resumen.omitidas.length > 0 && (
          <div>
            <p className="text-sm font-medium text-negativo">
              No se registraron {resumen.omitidas.length}
            </p>
            <ul aria-label="No se registraron" className="mt-1 list-disc pl-5 text-sm">
              {resumen.omitidas.map((e) => (
                <li key={e.clave}>
                  {renglon(e)}
                  <span className="block text-xs text-negativo">
                    {resumen.motivos.get(e) ??
                      "No se intentó porque falló una anterior del mismo movimiento."}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-suave">
              Si una falla, se detienen las siguientes del mismo movimiento para no
              saltarse ninguna. Puedes reintentarlas con «Confirmar» en cada renglón.
            </p>
          </div>
        )}
        <div className="flex justify-end">
          <Boton variante="principal" onClick={onCerrar}>
            Cerrar
          </Boton>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-suave">
        Se registran con el monto sugerido, de la más antigua a la más reciente. Para
        ajustar un monto usa «Confirmar» en el renglón.
      </p>
      <ul className="divide-y divide-borde">
        {grupos.flatMap((grupo) =>
          grupo.map((e, indice) => {
            const bloqueada = grupo.slice(0, indice).some((otra) => !seleccion.has(otra.clave));
            return (
              <li key={e.clave} className="py-2 first:pt-0 last:pb-0">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 rounded border-borde"
                    checked={seleccion.has(e.clave)}
                    disabled={bloqueada || procesando}
                    onChange={() => alternar(grupo, indice)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{e.ocurrencia.descripcion}</span>
                    <span className="block text-xs text-suave">
                      {formatearFecha(e.fecha)}
                      {e.ocurrencia.parecido &&
                        " · Parece que ya lo capturaste, por eso no está marcado"}
                    </span>
                    {e.ocurrencia.parecido && indice < grupo.length - 1 && (
                      <span className="mt-0.5 block text-xs text-suave">
                        Las siguientes de este movimiento quedan sin marcar porque se confirman en orden.
                      </span>
                    )}
                  </span>
                  <span className="cifra font-medium">
                    {formatearMoneda(e.ocurrencia.monto_sugerido_centavos)}
                  </span>
                </label>
              </li>
            );
          }),
        )}
      </ul>
      <p className="flex justify-between text-sm">
        <span>Total</span>
        <span className="cifra font-medium">{formatearMoneda(total)}</span>
      </p>
      <div className="flex justify-end gap-2">
        <Boton deshabilitado={procesando} onClick={onCerrar}>
          Cancelar
        </Boton>
        <Boton
          variante="principal"
          deshabilitado={procesando || elegidas.length === 0}
          onClick={confirmarElegidas}
        >
          {procesando ? "Registrando…" : "Confirmar seleccionados"}
        </Boton>
      </div>
    </div>
  );
}

export default function Recurrentes() {
  const clienteConsultas = useQueryClient();
  const [confirmacion, setConfirmacion] = useState<Confirmacion | null>(null);
  const [montoConfirmado, setMontoConfirmado] = useState<number | null>(null);
  const [formularioIngreso, setFormularioIngreso] = useState(false);
  const [formularioGasto, setFormularioGasto] = useState(false);
  const [mostrarInactivas, setMostrarInactivas] = useState(false);
  const [enEdicion, setEnEdicion] = useState<PlantillaEnEdicion | null>(null);
  const [descripcionEditada, setDescripcionEditada] = useState("");
  const [montoEditado, setMontoEditado] = useState<number | null>(null);
  const [montoEditado2, setMontoEditado2] = useState<number | null>(null);
  const [editaDosQuincenas, setEditaDosQuincenas] = useState(false);
  const [cuentaEditada, setCuentaEditada] = useState<number | null>(null);
  const [aEliminar, setAEliminar] = useState<PlantillaEnEdicion | null>(null);
  const [aOmitir, setAOmitir] = useState<Confirmacion | null>(null);
  const [lote, setLote] = useState<OcurrenciaDeLote[][] | null>(null);
  const [loteProcesando, setLoteProcesando] = useState(false);

  const consultaPendientes = useQuery({
    queryKey: ["recurrentes", "pendientes"],
    queryFn: () => recurrentesApi.pendientes(),
  });
  const consultaIngresos = useQuery({
    queryKey: ["recurrentes", "ingresos", { inactivas: mostrarInactivas }],
    queryFn: () => recurrentesApi.listarIngresos(mostrarInactivas),
  });
  const consultaGastos = useQuery({
    queryKey: ["recurrentes", "gastos", { inactivas: mostrarInactivas }],
    queryFn: () => recurrentesApi.listarGastos(mostrarInactivas),
  });
  const { anio, mes } = periodoActual();
  const plantillasCargadas =
    consultaIngresos.data !== undefined && consultaGastos.data !== undefined;
  // Solo cuentan las activas: con el interruptor «Ver archivados» encendido las
  // listas traen también las inactivas, que no generan nada por confirmar.
  const hayRecurrentes =
    (consultaIngresos.data ?? []).some((plantilla) => plantilla.activa) ||
    (consultaGastos.data ?? []).some((plantilla) => plantilla.activa);
  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const consultaComprometido = useQuery({
    queryKey: ["recurrentes", "comprometido", anio, mes],
    queryFn: () => recurrentesApi.comprometido(anio, mes),
  });

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["recurrentes"] });
    clienteConsultas.invalidateQueries({ queryKey: ["gastos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ingresos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // Al confirmar un fijo se crea un gasto real, que puede ir a una tarjeta y
    // consume el presupuesto de su etiqueta.
    clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
    // Lo que sale o entra de una cuenta mueve su saldo y, en una de ahorro, su
    // rendimiento: sin esto, Cuentas seguiría con la cifra anterior 30 s.
    clienteConsultas.invalidateQueries({ queryKey: ["cuentas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
  };

  const confirmar = useMutation({
    mutationFn: async ({ tipo, ocurrencia }: Confirmacion) => {
      const datos = {
        fecha: ocurrencia.fecha,
        monto_centavos: montoConfirmado ?? ocurrencia.monto_sugerido_centavos,
      };
      if (tipo === "ingreso") {
        await recurrentesApi.confirmarIngreso(ocurrencia.recurrente_id, datos);
      } else {
        await recurrentesApi.confirmarGasto(ocurrencia.recurrente_id, datos);
      }
    },
    onSuccess: () => {
      invalidar();
      setConfirmacion(null);
    },
  });

  // Para lo que ya se capturó a mano: avanza la lista sin registrar nada. Sin
  // esto solo quedaba confirmar, que lo duplicaba, o dejarlo pendiente para
  // siempre, y el Simulador lo sumaba otra vez como quincena proyectada.
  const omitir = useMutation({
    mutationFn: async ({ tipo, ocurrencia }: Confirmacion) => {
      if (tipo === "ingreso") {
        await recurrentesApi.omitirIngreso(ocurrencia.recurrente_id, ocurrencia.fecha);
      } else {
        await recurrentesApi.omitirGasto(ocurrencia.recurrente_id, ocurrencia.fecha);
      }
    },
    onSuccess: () => {
      invalidar();
      setAOmitir(null);
    },
  });

  const editarPlantilla = useMutation({
    mutationFn: async (plantilla: PlantillaEnEdicion) => {
      const descripcion = descripcionEditada.trim();
      if (descripcion === "" || montoEditado === null || montoEditado <= 0) {
        throw new Error("Captura una descripción y un monto mayor que cero.");
      }
      const datos = {
        descripcion,
        monto_centavos: montoEditado,
        // Solo si cambió: reenviar una cuenta ya desactivada la rechazaría.
        ...(!plantilla.aCredito && cuentaEditada !== plantilla.cuenta_id
          ? { cuenta_id: cuentaEditada }
          : {}),
      };
      if (plantilla.tipo === "ingreso") {
        if (editaDosQuincenas && montoEditado2 === null) {
          throw new Error("Captura el monto de la segunda quincena.");
        }
        await recurrentesApi.actualizarIngreso(plantilla.id, {
          ...datos,
          // Nulo explícito iguala las dos quincenas.
          monto_centavos_2: editaDosQuincenas ? montoEditado2 : null,
        });
      } else {
        await recurrentesApi.actualizarGasto(plantilla.id, datos);
      }
    },
    onSuccess: () => {
      invalidar();
      setEnEdicion(null);
    },
  });

  // Dar de baja no borra el historial: la plantilla deja de sugerir ocurrencias,
  // pero los movimientos ya confirmados siguen en su sitio.
  const cambiarAlta = useMutation({
    mutationFn: async (plantilla: PlantillaEnEdicion) => {
      const datos = { activa: !plantilla.activa };
      if (plantilla.tipo === "ingreso") {
        await recurrentesApi.actualizarIngreso(plantilla.id, datos);
      } else {
        await recurrentesApi.actualizarGasto(plantilla.id, datos);
      }
    },
    onSuccess: () => invalidar(),
  });

  const eliminarPlantilla = useMutation({
    mutationFn: async (plantilla: PlantillaEnEdicion) => {
      if (plantilla.tipo === "ingreso") {
        await recurrentesApi.eliminarIngreso(plantilla.id);
      } else {
        await recurrentesApi.eliminarGasto(plantilla.id);
      }
    },
    onSuccess: () => {
      invalidar();
      setAEliminar(null);
    },
  });

  function abrirEdicion(plantilla: PlantillaEnEdicion) {
    setDescripcionEditada(plantilla.descripcion);
    setMontoEditado(plantilla.monto_centavos);
    setMontoEditado2(plantilla.monto_centavos_2 ?? null);
    setEditaDosQuincenas(plantilla.monto_centavos_2 != null);
    setCuentaEditada(plantilla.cuenta_id);
    editarPlantilla.reset();
    setEnEdicion(plantilla);
  }

  function abrirConfirmacion(tipo: TipoPendiente, ocurrencia: OcurrenciaPendiente) {
    setConfirmacion({ tipo, ocurrencia });
    setMontoConfirmado(ocurrencia.monto_sugerido_centavos);
    confirmar.reset();
  }

  function abrirLote(datos: { ingresos: OcurrenciaPendiente[]; gastos: OcurrenciaPendiente[] }) {
    const todas: OcurrenciaDeLote[] = (
      [
        ["ingreso", datos.ingresos],
        ["gasto", datos.gastos],
      ] as const
    ).flatMap(([tipo, lista]) =>
      lista.map((ocurrencia) => ({
        clave: `${tipo}:${ocurrencia.recurrente_id}:${ocurrencia.fecha}`,
        plantillaId: `${tipo}:${ocurrencia.recurrente_id}`,
        fecha: ocurrencia.fecha,
        tipo,
        ocurrencia,
      })),
    );
    setLote(ordenarParaConfirmar(todas));
  }

  const pendientes = consultaPendientes.data;
  const totalPendientes =
    (pendientes?.ingresos.length ?? 0) + (pendientes?.gastos.length ?? 0);

  return (
    <>
      <EncabezadoPagina
        titulo="Fijos y nómina"
        descripcion="Movimientos que se repiten. Nada se registra sin tu confirmación."
        acciones={
          <>
            <span className="mr-1 flex items-center">
              <Interruptor
                etiqueta="Ver dados de baja"
                activo={mostrarInactivas}
                onCambio={setMostrarInactivas}
              />
            </span>
            <Boton onClick={() => setFormularioIngreso(true)}>Nueva nómina</Boton>
            <Boton onClick={() => setFormularioGasto(true)}>
              Nuevo gasto fijo
            </Boton>
          </>
        }
      />

      <Panel
        titulo={`Por confirmar (${totalPendientes})`}
        className="mb-5"
        accion={
          consultaComprometido.data || totalPendientes >= 2 ? (
            <span className="flex flex-wrap items-center gap-3">
              {consultaComprometido.data && (
                <span className="cifra text-sm text-suave">
                  Gastos fijos de este mes:{" "}
                  <span className="font-medium text-texto">
                    {formatearMoneda(consultaComprometido.data.total_centavos)}
                  </span>
                </span>
              )}
              {pendientes && totalPendientes >= 2 && (
                <Boton onClick={() => abrirLote(pendientes)}>Confirmar todos</Boton>
              )}
            </span>
          ) : undefined
        }
      >
        <EstadoConsulta
          consulta={consultaPendientes}
          estaVacio={(datos) => datos.ingresos.length + datos.gastos.length === 0}
          vacio={
            // «Todo al día» solo es cierto si hay algo que mantener al día. Con la
            // lista de plantillas aún sin llegar no se afirma nada.
            !plantillasCargadas ? null : hayRecurrentes ? (
              <EstadoVacio
                titulo="Todo al día"
                descripcion="No hay quincenas ni servicios pendientes de confirmar."
              />
            ) : (
              <EstadoVacio
                titulo="Nada configurado todavía"
                descripcion="Agrega tu nómina y tus gastos fijos para que la app te recuerde confirmarlos."
                accion={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Boton onClick={() => setFormularioIngreso(true)}>Nueva nómina</Boton>
                    <Boton onClick={() => setFormularioGasto(true)}>Nuevo gasto fijo</Boton>
                  </div>
                }
              />
            )
          }
        >
          {(pendientes) => (
            <ul className="divide-y divide-borde">
              {(
                [
                  ["ingreso", pendientes.ingresos],
                  ["gasto", pendientes.gastos],
                ] as const
              ).flatMap(([tipo, lista]) =>
                lista.map((ocurrencia) => (
                  <RenglonPendiente
                    key={`${tipo}-${ocurrencia.recurrente_id}-${ocurrencia.fecha}`}
                    tipo={tipo}
                    ocurrencia={ocurrencia}
                    // Solo la más antigua de cada plantilla se puede atender: la
                    // marca de confirmación es una sola y saltarse una borraría
                    // las anteriores. Las demás dicen cuál va primero.
                    anterior={lista.find(
                      (otra) =>
                        otra.recurrente_id === ocurrencia.recurrente_id &&
                        otra.fecha < ocurrencia.fecha,
                    )}
                    onConfirmar={() => abrirConfirmacion(tipo, ocurrencia)}
                    onOmitir={() => {
                      omitir.reset();
                      setAOmitir({ tipo, ocurrencia });
                    }}
                  />
                )),
              )}
            </ul>
          )}
        </EstadoConsulta>
      </Panel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel titulo="Nómina">
          <EstadoConsulta
            consulta={consultaIngresos}
            estaVacio={(lista) => lista.length === 0}
            vacio={
              <EstadoVacio
                titulo="Sin nómina configurada"
                descripcion="Agrega tu nómina para que cada quincena te la proponga."
              />
            }
          >
            {(plantillas) => (
            <ul className="divide-y divide-borde">
              {plantillas.map((plantilla) => (
                <li key={plantilla.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium">{plantilla.descripcion}</p>
                    <span className="cifra text-sm">
                      {formatearMoneda(plantilla.monto_centavos)}
                      {plantilla.monto_centavos_2 !== null && (
                        <>
                          {" y "}
                          {formatearMoneda(plantilla.monto_centavos_2)}
                        </>
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-suave">
                    {NOMBRES_PERIODICIDAD[plantilla.periodicidad]} · días{" "}
                    {plantilla.dia_pago_1}
                    {plantilla.dia_pago_2 ? ` y ${plantilla.dia_pago_2}` : ""} · próxima:{" "}
                    {formatearFecha(plantilla.proxima_ocurrencia)}
                  </p>
                  {plantilla.monto_centavos_2 !== null && (
                    <p className="mt-0.5 text-xs text-tenue">
                      Cada quincena tiene su propio monto.
                    </p>
                  )}
                  <AccionesPlantilla
                    plantilla={{
                      tipo: "ingreso",
                      id: plantilla.id,
                      descripcion: plantilla.descripcion,
                      monto_centavos: plantilla.monto_centavos,
                      monto_centavos_2: plantilla.monto_centavos_2,
                      esQuincenal: plantilla.periodicidad === "quincenal",
                      activa: plantilla.activa,
                      cuenta_id: plantilla.cuenta_id ?? null,
                    }}
                    procesando={cambiarAlta.isPending}
                    onEditar={abrirEdicion}
                    onCambiarAlta={(p) => cambiarAlta.mutate(p)}
                    onEliminar={setAEliminar}
                  />
                </li>
              ))}
            </ul>
            )}
          </EstadoConsulta>
        </Panel>

        <Panel titulo="Gastos fijos y suscripciones">
          <EstadoConsulta
            consulta={consultaGastos}
            estaVacio={(lista) => lista.length === 0}
            vacio={
              <EstadoVacio
                titulo="Sin gastos fijos registrados"
                descripcion="Agrega tus servicios y suscripciones para no perderlos de vista."
              />
            }
          >
            {(plantillas) => (
            <ul className="divide-y divide-borde">
              {plantillas.map((plantilla) => (
                <li key={plantilla.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium">{plantilla.descripcion}</p>
                    <span className="cifra text-sm">
                      {formatearMoneda(plantilla.monto_centavos)}
                    </span>
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-suave">
                    {NOMBRES_PERIODICIDAD[plantilla.periodicidad]} · día{" "}
                    {plantilla.dia_cobro} · próxima:{" "}
                    {formatearFecha(plantilla.proxima_ocurrencia)}
                    {plantilla.etiqueta_nombre && plantilla.etiqueta_color && (
                      <Insignia color={plantilla.etiqueta_color}>
                        {plantilla.etiqueta_nombre}
                      </Insignia>
                    )}
                  </p>
                  <AccionesPlantilla
                    plantilla={{
                      tipo: "gasto",
                      id: plantilla.id,
                      descripcion: plantilla.descripcion,
                      monto_centavos: plantilla.monto_centavos,
                      activa: plantilla.activa,
                      cuenta_id: plantilla.cuenta_id ?? null,
                      aCredito: plantilla.metodo_pago === "credito",
                    }}
                    procesando={cambiarAlta.isPending}
                    onEditar={abrirEdicion}
                    onCambiarAlta={(p) => cambiarAlta.mutate(p)}
                    onEliminar={setAEliminar}
                  />
                </li>
              ))}
            </ul>
            )}
          </EstadoConsulta>
        </Panel>
      </div>

      <Modal
        abierto={enEdicion !== null}
        titulo={enEdicion ? `Editar «${enEdicion.descripcion}»` : "Editar el movimiento"}
        onCerrar={() => setEnEdicion(null)}
      >
        {enEdicion && (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(evento) => {
              evento.preventDefault();
              if (
                descripcionEditada.trim() === "" ||
                montoEditado === null ||
                montoEditado <= 0 ||
                editarPlantilla.isPending
              ) {
                return;
              }
              editarPlantilla.mutate(enEdicion);
            }}
          >
            {editarPlantilla.isError && <MensajeError error={editarPlantilla.error} />}

            <p className="text-sm text-suave">
              El monto nuevo aplica de aquí en adelante y no cambia los
              movimientos que ya confirmaste.
            </p>

            <Campo etiqueta="Descripción" requerido error={avisoTexto(descripcionEditada, "una descripción")}>
              <input
                type="text"
                maxLength={200}
                className={CLASES_ENTRADA}
                value={descripcionEditada}
                onChange={(evento) => setDescripcionEditada(evento.target.value)}
              />
            </Campo>

            <Campo
              error={avisoMonto(montoEditado)}
              etiqueta={
                editaDosQuincenas ? "Monto de la primera quincena" : "Monto"
              }
              requerido
            >
              <CampoMonto valorCentavos={montoEditado} onCambio={setMontoEditado} />
            </Campo>

            {!enEdicion.aCredito && (
              <CampoCuenta
                valor={cuentaEditada}
                onCambio={setCuentaEditada}
                cuentas={consultaCuentas.data ?? []}
              />
            )}

            {enEdicion.tipo === "ingreso" && enEdicion.esQuincenal && (
              <div className="rounded-lg bg-control px-4 py-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="rounded border-borde"
                    checked={editaDosQuincenas}
                    onChange={(evento) => setEditaDosQuincenas(evento.target.checked)}
                  />
                  Las dos quincenas me pagan distinto
                </label>
                {editaDosQuincenas ? (
                  <div className="mt-3">
                    <Campo etiqueta="Monto de la segunda quincena" requerido>
                      <CampoMonto
                        valorCentavos={montoEditado2}
                        onCambio={setMontoEditado2}
                      />
                    </Campo>
                  </div>
                ) : (
                  <p className="mt-1.5 text-xs text-tenue">
                    Se propondrá el mismo monto para las dos.
                  </p>
                )}
              </div>
            )}

            <div className="mt-2 flex justify-end gap-2">
              <Boton
                deshabilitado={editarPlantilla.isPending}
                onClick={() => setEnEdicion(null)}
              >
                Cancelar
              </Boton>
              <Boton
                variante="principal"
                tipo="submit"
                deshabilitado={
                  descripcionEditada.trim() === "" ||
                  montoEditado === null ||
                  montoEditado <= 0 ||
                  editarPlantilla.isPending
                }
              >
                {editarPlantilla.isPending ? "Guardando…" : "Guardar cambios"}
              </Boton>
            </div>
          </form>
        )}
      </Modal>

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo={
          aEliminar?.tipo === "ingreso"
            ? "Eliminar la nómina configurada"
            : "Eliminar el gasto fijo"
        }
        mensaje="Dejará de proponerte cobros y pagos, y los movimientos que ya confirmaste se conservan. Si solo quieres pausarlo, usa «Dar de baja»."
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>{aEliminar.descripcion}</span>
              <span className="cifra font-medium">
                {formatearMoneda(aEliminar.monto_centavos)}
              </span>
            </div>
          )
        }
        procesando={eliminarPlantilla.isPending}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={() => aEliminar && eliminarPlantilla.mutate(aEliminar)}
      />

      <DialogoConfirmacion
        abierto={aOmitir !== null}
        titulo="Ya lo registré"
        peligroso={false}
        textoConfirmar="Dar por registrado"
        procesando={omitir.isPending}
        mensaje={
          aOmitir
            ? `${aOmitir.ocurrencia.descripcion} del ${formatearFecha(
                aOmitir.ocurrencia.fecha,
              )} se quitará de la lista sin registrar nada nuevo. Úsalo solo si ya lo capturaste a mano.`
            : ""
        }
        detalle={
          aOmitir?.ocurrencia.parecido || omitir.isError ? (
            <>
              {omitir.isError && <MensajeError error={omitir.error} />}
              {aOmitir?.ocurrencia.parecido && (
                <>
                  <p className="text-xs text-suave">Lo que ya capturaste</p>
                  <p className="mt-0.5">
                    {aOmitir.ocurrencia.parecido.descripcion} ·{" "}
                    {formatearFecha(aOmitir.ocurrencia.parecido.fecha)} ·{" "}
                    <span className="cifra">
                      {formatearMoneda(aOmitir.ocurrencia.parecido.monto_centavos)}
                    </span>
                  </p>
                </>
              )}
            </>
          ) : undefined
        }
        onCancelar={() => setAOmitir(null)}
        onConfirmar={() => aOmitir && omitir.mutate(aOmitir)}
      />

      {/* Cerrar a medio lote dejaría registros en curso sin resumen de qué entró. */}
      <Modal
        abierto={lote !== null}
        titulo="Confirmar todos"
        onCerrar={() => {
          if (!loteProcesando) setLote(null);
        }}
      >
        {lote && (
          <ContenidoConfirmarTodos
            grupos={lote}
            procesando={loteProcesando}
            onProcesando={setLoteProcesando}
            onTerminar={invalidar}
            onCerrar={() => setLote(null)}
          />
        )}
      </Modal>

      {/* Confirmación de una ocurrencia vencida, con monto ajustable */}
      <Modal
        abierto={confirmacion !== null}
        titulo="Confirmar movimiento"
        onCerrar={() => setConfirmacion(null)}
      >
        {confirmacion && (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(evento) => {
              evento.preventDefault();
              if (montoConfirmado === null || montoConfirmado <= 0 || confirmar.isPending) {
                return;
              }
              confirmar.mutate(confirmacion);
            }}
          >
            {confirmar.isError && <MensajeError error={confirmar.error} />}

            <p className="text-sm">
              Se registrará <strong>{confirmacion.ocurrencia.descripcion}</strong> con
              fecha {formatearFecha(confirmacion.ocurrencia.fecha)}.
            </p>

            <Campo
              error={avisoMonto(montoConfirmado)}
              etiqueta="Monto real"
              requerido
              ayuda="Ajústalo si el cobro fue distinto al estimado."
            >
              <CampoMonto
                valorCentavos={montoConfirmado}
                onCambio={setMontoConfirmado}
                autoFocus
              />
            </Campo>

            <div className="mt-2 flex justify-end gap-2">
              <Boton onClick={() => setConfirmacion(null)}>Cancelar</Boton>
              <Boton
                variante="principal"
                tipo="submit"
                deshabilitado={
                  montoConfirmado === null || montoConfirmado <= 0 || confirmar.isPending
                }
              >
                {confirmar.isPending ? "Registrando…" : "Registrar"}
              </Boton>
            </div>
          </form>
        )}
      </Modal>

      {/* La clave fuerza un componente nuevo en cada apertura: así el formulario
          arranca vacío y sin el error del intento anterior. */}
      {formularioIngreso && (
        <FormularioIngresoRecurrente
          key="nueva-nomina"
          abierto
          onCerrar={() => setFormularioIngreso(false)}
          onGuardado={invalidar}
        />
      )}
      {formularioGasto && (
        <FormularioGastoRecurrente
          key="nuevo-gasto-fijo"
          abierto
          onCerrar={() => setFormularioGasto(false)}
          onGuardado={invalidar}
        />
      )}
    </>
  );
}

// --------------------------------------------------------------- formularios

function FormularioIngresoRecurrente({
  abierto,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [descripcion, setDescripcion] = useState("Nómina");
  const [monto, setMonto] = useState<number | null>(null);
  const [periodicidad, setPeriodicidad] = useState<"quincenal" | "mensual">("quincenal");
  const [dia1, setDia1] = useState(15);
  const [dia2, setDia2] = useState(31);
  const [fechaInicio, setFechaInicio] = useState(hoyISO());
  // Muchas nóminas no pagan igual las dos quincenas: la segunda suele traer los
  // ajustes del mes. Mientras esté apagado, ambas proponen el mismo monto.
  const [quincenasDistintas, setQuincenasDistintas] = useState(false);
  const [monto2, setMonto2] = useState<number | null>(null);
  // Mientras no se toque el campo, la cuenta es la de costumbre para un ingreso.
  const [cuentaElegida, setCuentaElegida] = useState<number | null>(null);
  const [cuentaTocada, setCuentaTocada] = useState(false);
  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];
  const cuentaId = cuentaTocada ? cuentaElegida : cuentaPorOmision("ingreso", cuentas);

  const dosMontos = periodicidad === "quincenal" && quincenasDistintas;

  const crear = useMutation({
    mutationFn: () => {
      if (monto === null) throw new Error("Captura un monto válido.");
      if (dosMontos && monto2 === null) {
        throw new Error("Captura el monto de la segunda quincena.");
      }
      return recurrentesApi.crearIngreso({
        descripcion: descripcion.trim(),
        tipo: "nomina",
        monto_centavos: monto,
        monto_centavos_2: dosMontos ? monto2 : null,
        periodicidad,
        dia_pago_1: dia1,
        dia_pago_2: periodicidad === "quincenal" ? dia2 : null,
        fecha_inicio: fechaInicio,
        ...(cuentaId !== null ? { cuenta_id: cuentaId } : {}),
      });
    },
    onSuccess: () => {
      onGuardado();
      onCerrar();
    },
  });

  const diaValido = (dia: number) => Number.isInteger(dia) && dia >= 1 && dia <= 31;
  const valido =
    descripcion.trim() !== "" &&
    monto !== null &&
    monto > 0 &&
    diaValido(dia1) &&
    (periodicidad !== "quincenal" || (diaValido(dia2) && dia2 !== dia1)) &&
    (!dosMontos || (monto2 !== null && monto2 > 0)) &&
    fechaInicio !== "";

  return (
    <Modal abierto={abierto} titulo="Nueva nómina" onCerrar={onCerrar}>
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(evento) => {
          evento.preventDefault();
          if (valido && !crear.isPending) crear.mutate();
        }}
      >
        {crear.isError && <MensajeError error={crear.error} />}

        <Campo etiqueta="Descripción" requerido error={avisoTexto(descripcion, "una descripción")}>
          <input
            type="text"
            className={CLASES_ENTRADA}
            value={descripcion}
            onChange={(evento) => setDescripcion(evento.target.value)}
          />
        </Campo>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo
            error={avisoMonto(monto)}
            etiqueta={dosMontos ? "Monto de la primera quincena" : "Monto por periodo"}
            requerido
          >
            <CampoMonto valorCentavos={monto} onCambio={setMonto} />
          </Campo>
          <Campo etiqueta="Periodicidad" requerido agrupa>
            <ControlSegmentado<"quincenal" | "mensual">
              etiqueta="Periodicidad"
              extendido
              valor={periodicidad}
              onCambio={setPeriodicidad}
              opciones={[
                { valor: "quincenal", texto: "Quincenal" },
                { valor: "mensual", texto: "Mensual" },
              ]}
            />
          </Campo>
        </div>

        {periodicidad === "quincenal" && (
          <div className="rounded-lg bg-control px-4 py-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="rounded border-borde"
                checked={quincenasDistintas}
                onChange={(evento) => setQuincenasDistintas(evento.target.checked)}
              />
              Las dos quincenas me pagan distinto
            </label>
            {quincenasDistintas ? (
              <div className="mt-3">
                <Campo
                  error={avisoMonto(monto2)}
                  etiqueta="Monto de la segunda quincena"
                  requerido
                  ayuda="El que te pagan el segundo día. Podrás ajustarlo al confirmar."
                >
                  <CampoMonto valorCentavos={monto2} onCambio={setMonto2} />
                </Campo>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-tenue">
                Se propondrá el mismo monto para las dos.
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Campo etiqueta="Primer día de pago" requerido error={avisoDia(dia1)}>
            <input
              type="number"
              min={1}
              max={31}
              className={CLASES_ENTRADA}
              value={dia1}
              onChange={(evento) => setDia1(Number(evento.target.value))}
            />
          </Campo>
          {periodicidad === "quincenal" && (
            <Campo etiqueta="Segundo día" requerido ayuda="Si eliges 31, en meses más cortos se ajusta al último día." error={avisoDia(dia2) ?? (dia2 === dia1 ? AVISOS.diaRepetido : null)}>
              <input
                type="number"
                min={1}
                max={31}
                className={CLASES_ENTRADA}
                value={dia2}
                onChange={(evento) => setDia2(Number(evento.target.value))}
              />
            </Campo>
          )}
          <CampoCuenta
            valor={cuentaId}
            onCambio={(id) => {
              setCuentaElegida(id);
              setCuentaTocada(true);
            }}
            cuentas={cuentas}
          />
          <Campo etiqueta="Empieza a contar desde" requerido error={fechaInicio === "" ? AVISOS.fecha : null}>
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={fechaInicio}
              onChange={(evento) => setFechaInicio(evento.target.value)}
            />
          </Campo>
        </div>

        <div className="mt-2 flex justify-end gap-2">
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton
            variante="principal"
            tipo="submit"
            deshabilitado={!valido || crear.isPending}
          >
            {crear.isPending ? "Guardando…" : "Guardar"}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}

function FormularioGastoRecurrente({
  abierto,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [descripcion, setDescripcion] = useState("");
  const [monto, setMonto] = useState<number | null>(null);
  const [periodicidad, setPeriodicidad] = useState<"mensual" | "bimestral" | "anual">(
    "mensual",
  );
  const [diaCobro, setDiaCobro] = useState(1);
  const [mesAncla, setMesAncla] = useState(1);
  const [metodoPago, setMetodoPago] = useState<MetodoPago>("debito");
  const [tarjetaId, setTarjetaId] = useState<number | null>(null);
  const [etiquetaId, setEtiquetaId] = useState<number | null>(null);
  const [fechaInicio, setFechaInicio] = useState(hoyISO());
  // Mientras no se toque el campo, la cuenta es la de costumbre para ese método.
  const [cuentaElegida, setCuentaElegida] = useState<number | null>(null);
  const [cuentaTocada, setCuentaTocada] = useState(false);

  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];
  // Un fijo a crédito no sale de ninguna cuenta: la compra no la toca.
  const cuentaId =
    metodoPago === "credito"
      ? null
      : cuentaTocada
        ? cuentaElegida
        : cuentaPorOmision(metodoPago === "debito" ? "gasto_debito" : "gasto_efectivo", cuentas);

  const consultaTarjetas = useQuery({
    queryKey: ["tarjetas"],
    queryFn: () => tarjetasApi.listar(),
  });
  const consultaEtiquetas = useQuery({
    queryKey: ["etiquetas"],
    queryFn: () => etiquetasApi.listar(),
  });

  const crear = useMutation({
    mutationFn: () => {
      if (monto === null) throw new Error("Captura un monto válido.");
      return recurrentesApi.crearGasto({
        descripcion: descripcion.trim(),
        monto_centavos: monto,
        periodicidad,
        dia_cobro: diaCobro,
        mes_ancla: periodicidad === "mensual" ? null : mesAncla,
        metodo_pago: metodoPago,
        tarjeta_id: metodoPago === "credito" ? tarjetaId : null,
        etiqueta_id: etiquetaId,
        fecha_inicio: fechaInicio,
        ...(cuentaId !== null ? { cuenta_id: cuentaId } : {}),
      });
    },
    onSuccess: () => {
      onGuardado();
      onCerrar();
    },
  });

  const valido =
    descripcion.trim() !== "" &&
    monto !== null &&
    monto > 0 &&
    Number.isInteger(diaCobro) &&
    diaCobro >= 1 &&
    diaCobro <= 31 &&
    (periodicidad === "mensual" || (mesAncla >= 1 && mesAncla <= 12)) &&
    fechaInicio !== "" &&
    (metodoPago !== "credito" || tarjetaId !== null);

  return (
    <Modal abierto={abierto} titulo="Nuevo gasto fijo" onCerrar={onCerrar}>
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(evento) => {
          evento.preventDefault();
          if (valido && !crear.isPending) crear.mutate();
        }}
      >
        {crear.isError && <MensajeError error={crear.error} />}

        <Campo etiqueta="Descripción" requerido error={avisoTexto(descripcion, "una descripción")}>
          <input
            type="text"
            placeholder="Ej. internet"
            className={CLASES_ENTRADA}
            value={descripcion}
            onChange={(evento) => setDescripcion(evento.target.value)}
          />
        </Campo>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Monto estimado" requerido ayuda="Podrás ajustarlo al confirmar" error={avisoMonto(monto)}>
            <CampoMonto valorCentavos={monto} onCambio={setMonto} />
          </Campo>
          <Campo etiqueta="Periodicidad" requerido agrupa>
            <ControlSegmentado<"mensual" | "bimestral" | "anual">
              etiqueta="Periodicidad"
              extendido
              valor={periodicidad}
              onCambio={setPeriodicidad}
              opciones={[
                { valor: "mensual", texto: "Mensual" },
                { valor: "bimestral", texto: "Bimestral" },
                { valor: "anual", texto: "Anual" },
              ]}
            />
          </Campo>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Campo etiqueta="Día de cobro" requerido error={avisoDia(diaCobro)}>
            <input
              type="number"
              min={1}
              max={31}
              className={CLASES_ENTRADA}
              value={diaCobro}
              onChange={(evento) => setDiaCobro(Number(evento.target.value))}
            />
          </Campo>
          {periodicidad !== "mensual" && (
            <Campo etiqueta="Mes de referencia" requerido ayuda="Un mes en que sí se cobra">
              <input
                type="number"
                min={1}
                max={12}
                className={CLASES_ENTRADA}
                value={mesAncla}
                onChange={(evento) => setMesAncla(Number(evento.target.value))}
              />
            </Campo>
          )}
          <Campo etiqueta="Empieza a contar desde" requerido error={fechaInicio === "" ? AVISOS.fecha : null}>
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={fechaInicio}
              onChange={(evento) => setFechaInicio(evento.target.value)}
            />
          </Campo>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Método de pago" requerido agrupa>
            <ControlSegmentado<MetodoPago>
              etiqueta="Método de pago"
              extendido
              valor={metodoPago}
              onCambio={setMetodoPago}
              opciones={[
                { valor: "efectivo", texto: "Efectivo" },
                { valor: "debito", texto: "Débito" },
                { valor: "credito", texto: "Crédito" },
              ]}
            />
          </Campo>
          {metodoPago === "credito" && (
            <Campo etiqueta="Tarjeta" requerido error={tarjetaId === null ? AVISOS.tarjeta : null}>
              <select
                className={CLASES_ENTRADA}
                value={tarjetaId ?? ""}
                onChange={(evento) =>
                  setTarjetaId(evento.target.value ? Number(evento.target.value) : null)
                }
              >
                <option value="">Elige una tarjeta</option>
                {(consultaTarjetas.data ?? []).map((tarjeta) => (
                  <option key={tarjeta.id} value={tarjeta.id}>
                    {tarjeta.alias}
                  </option>
                ))}
              </select>
              <AvisoDeApoyo
                consultas={[consultaTarjetas]}
                queNoSeCargo="las tarjetas"
              />
            </Campo>
          )}
        </div>

        {metodoPago !== "credito" && (
          <CampoCuenta
            valor={cuentaId}
            onCambio={(id) => {
              setCuentaElegida(id);
              setCuentaTocada(true);
            }}
            cuentas={cuentas}
          />
        )}

        <Campo etiqueta="Etiqueta">
          <select
            className={CLASES_ENTRADA}
            value={etiquetaId ?? ""}
            onChange={(evento) =>
              setEtiquetaId(evento.target.value ? Number(evento.target.value) : null)
            }
          >
            <option value="">Sin etiqueta</option>
            {(consultaEtiquetas.data ?? []).map((etiqueta) => (
              <option key={etiqueta.id} value={etiqueta.id}>
                {etiqueta.nombre}
              </option>
            ))}
          </select>
          <AvisoDeApoyo
            consultas={[consultaEtiquetas]}
            queNoSeCargo="las etiquetas"
          />
        </Campo>

        <div className="mt-2 flex justify-end gap-2">
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton
            variante="principal"
            tipo="submit"
            deshabilitado={!valido || crear.isPending}
          >
            {crear.isPending ? "Guardando…" : "Guardar"}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}
