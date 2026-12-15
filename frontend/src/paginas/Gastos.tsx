/** Registro, búsqueda y edición de gastos. */

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { cuentasApi, etiquetasApi, gastosApi, msiApi, tarjetasApi } from "../api/recursos";
import {
  AvisoDeApoyo,
  avisoMonto,
  AVISOS,
  avisoTexto,
  AvisoGuardado,
  Boton,
  Campo,
  Chevron,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import {
  ControlSegmentado,
  Interruptor,
  SelectorDeMes,
  type Periodo,
} from "../componentes/comunes/Controles";
import { CampoFecha } from "../componentes/comunes/CampoFecha";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import {
  CampoPlazoMsi,
  plazoValido,
  SimulacionMensualidad,
} from "../componentes/comunes/CamposMsi";
import { AvisoDeshacer } from "../componentes/comunes/AvisoDeshacer";
import { BotonFlotanteNuevoGasto } from "../componentes/comunes/BotonFlotanteNuevoGasto";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { RenglonMovimiento } from "../componentes/comunes/RenglonMovimiento";
import { Tabla } from "../componentes/comunes/Tabla";
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { SelectorEtiquetas } from "../componentes/comunes/SelectorEtiquetas";
import type { FiltrosGastos, Gasto, GastoEntrada, MetodoPago } from "../tipos";
import {
  diasDelMes,
  formatearFecha,
  hoyISO,
  periodoActual,
} from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";
import { guardarMemoria, leerMemoria } from "../utilidades/memoria";
import { useBusqueda } from "../utilidades/busqueda";
import {
  filtrosAUrl,
  filtrosDesdeUrl,
  useFiltrosEnUrl,
  type EsquemaFiltros,
} from "../utilidades/filtrosEnUrl";
import { ordenablePor } from "../utilidades/orden";
import { cuentaPorOmision } from "../utilidades/cuentas";
import { plural } from "../utilidades/texto";

const ETIQUETAS_METODO: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  debito: "Débito",
  credito: "Crédito",
};

const FILTROS_INICIALES: FiltrosGastos = {
  pagina: 1,
  por_pagina: 50,
  orden: "fecha",
  direccion: "desc",
};

const dosDigitos = (n: number) => String(n).padStart(2, "0");

function filtrosDePeriodo({ anio, mes }: Periodo): FiltrosGastos {
  return {
    ...FILTROS_INICIALES,
    desde: `${anio}-${dosDigitos(mes)}-01`,
    hasta: `${anio}-${dosDigitos(mes)}-${dosDigitos(diasDelMes(anio, mes))}`,
  };
}

/** El mes que cubren exactamente `desde` y `hasta`, o `null` si es otro rango. */
function periodoDeRango(desde?: string, hasta?: string): Periodo | null {
  if (!desde || !hasta) return null;
  const [anio, mes] = desde.split("-").map(Number);
  const mesCompleto = filtrosDePeriodo({ anio, mes });
  return mesCompleto.desde === desde && mesCompleto.hasta === hasta ? { anio, mes } : null;
}

/** Filtros que acotan la lista al mes de `hoyISO`, del primer al último día. */
export function filtrosDelMes(hoyISO: string): FiltrosGastos {
  const [anio, mes] = hoyISO.split("-").map(Number);
  return filtrosDePeriodo({ anio, mes });
}

const ESQUEMA_URL: EsquemaFiltros<FiltrosGastos> = {
  desde: { clave: "desde", tipo: "fecha" },
  hasta: { clave: "hasta", tipo: "fecha" },
  etiquetas: { clave: "etiquetas", tipo: "enteros" },
  metodo_pago: { clave: "metodo", tipo: "opcion", opciones: ["efectivo", "debito", "credito"] },
  tarjeta_id: { clave: "tarjeta", tipo: "entero" },
  monto_min_centavos: { clave: "min", tipo: "entero" },
  monto_max_centavos: { clave: "max", tipo: "entero" },
  texto: { clave: "texto", tipo: "texto" },
  orden: { clave: "orden", tipo: "opcion", opciones: ["fecha", "descripcion", "monto"] },
  direccion: { clave: "dir", tipo: "opcion", opciones: ["asc", "desc"] },
  pagina: { clave: "pagina", tipo: "pagina" },
};

// La URL sin fechas es el mes de hoy, no todo el historial: así se abre la
// pantalla y así la deja «Limpiar filtros». Todo el historial lleva `todo=1`.
const CLAVE_TODO = "todo";

function filtrosDeLaUrl(parametros: URLSearchParams): FiltrosGastos {
  const filtros = filtrosDesdeUrl(parametros, FILTROS_INICIALES, ESQUEMA_URL);
  if (filtros.desde || filtros.hasta || parametros.get(CLAVE_TODO) === "1") return filtros;
  const delMes = filtrosDelMes(hoyISO());
  return { ...filtros, desde: delMes.desde, hasta: delMes.hasta };
}

function filtrosALaUrl(filtros: FiltrosGastos, actuales: URLSearchParams): URLSearchParams {
  const parametros = filtrosAUrl(filtros, FILTROS_INICIALES, ESQUEMA_URL, actuales);
  parametros.delete(CLAVE_TODO);
  const delMes = filtrosDelMes(hoyISO());
  if (!filtros.desde && !filtros.hasta) {
    parametros.set(CLAVE_TODO, "1");
  } else if (filtros.desde === delMes.desde && filtros.hasta === delMes.hasta) {
    parametros.delete("desde");
    parametros.delete("hasta");
  }
  return parametros;
}

interface FormularioGasto {
  fecha: string;
  descripcion: string;
  montoCentavos: number | null;
  metodoPago: MetodoPago;
  tarjetaId: number | null;
  /** Lo que la persona eligió; solo vale si `cuentaTocada`. */
  cuentaId: number | null;
  cuentaTocada: boolean;
  /**
   * La cuenta con que llegó un gasto que se edita o se repite, y con qué método.
   * Mientras la persona no elija otra, vale si el método sigue siendo el mismo.
   */
  cuentaCopiada: { metodoPago: MetodoPago; cuentaId: number | null } | null;
  etiquetas: number[];
  /** Solo en un alta a crédito: se guarda como compra a MSI y no como gasto. */
  aMeses: boolean;
  numMeses: number;
}

const PLAZO_INICIAL = 12;

/** Lo que se dice tras registrar una compra a MSI desde aquí. */
interface CompraMsiGuardada {
  descripcion: string;
  montoCentavos: number;
  numMeses: number;
}

const CLAVE_ULTIMO_GASTO = "gastos:ultimo-gasto";

/** Lo que se recuerda del último gasto nuevo para arrancar el siguiente. */
interface UltimoGasto {
  metodo_pago: MetodoPago;
  tarjeta_id: number | null;
  etiquetas: number[];
}

function esUltimoGasto(valor: unknown): valor is UltimoGasto {
  if (typeof valor !== "object" || valor === null) return false;
  const candidato = valor as Record<string, unknown>;
  return (
    (candidato.metodo_pago === "efectivo" ||
      candidato.metodo_pago === "debito" ||
      candidato.metodo_pago === "credito") &&
    (candidato.tarjeta_id === null || typeof candidato.tarjeta_id === "number") &&
    Array.isArray(candidato.etiquetas) &&
    candidato.etiquetas.every((id) => typeof id === "number")
  );
}

function formularioVacio(): FormularioGasto {
  return {
    fecha: hoyISO(),
    descripcion: "",
    montoCentavos: null,
    metodoPago: "efectivo",
    tarjetaId: null,
    cuentaId: null,
    cuentaTocada: false,
    cuentaCopiada: null,
    etiquetas: [],
    aMeses: false,
    numMeses: PLAZO_INICIAL,
  };
}

export default function Gastos() {
  const clienteConsultas = useQueryClient();
  const [filtros, setFiltros] = useFiltrosEnUrl(filtrosDeLaUrl, filtrosALaUrl);
  // Solo el último mes visto: las flechas necesitan saber desde dónde moverse
  // cuando las fechas son un rango a mano o están quitadas.
  const [ultimoMes, setUltimoMes] = useState<Periodo>(
    () => periodoDeRango(filtros.desde, filtros.hasta) ?? periodoActual(),
  );
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<Gasto | null>(null);
  const [formulario, setFormulario] = useState<FormularioGasto>(formularioVacio);
  const [aEliminar, setAEliminar] = useState<Gasto | null>(null);
  const [eliminado, setEliminado] = useState<Gasto | null>(null);
  const [textoBusqueda, setTextoBusqueda] = useBusqueda(setFiltros, 300, filtros.texto);
  const [masFiltros, setMasFiltros] = useState(false);

  const [ultimoGuardado, setUltimoGuardado] = useTemporal<Gasto>();
  // No aparece en la lista: hay que decir dónde quedó. No se borra solo, porque
  // el enlace es la única forma de llegar a ella desde aquí; se va al abrir otra
  // alta o edición.
  const [msiGuardada, setMsiGuardada] = useState<CompraMsiGuardada | null>(null);
  // Confirmación dentro del modal tras «Guardar y agregar otro».
  const [avisoEnModal, setAvisoEnModal] = useTemporal<string>(4000);
  const entradaMonto = useRef<HTMLInputElement>(null);

  const consultaGastos = useQuery({
    queryKey: ["gastos", filtros],
    queryFn: () => gastosApi.listar(filtros),
    // Mientras llega el resultado nuevo se conserva el anterior en pantalla.
    placeholderData: keepPreviousData,
  });

  const consultaEtiquetas = useQuery({
    queryKey: ["etiquetas", true],
    queryFn: () => etiquetasApi.listar(true),
  });
  const consultaTarjetas = useQuery({
    queryKey: ["tarjetas"],
    queryFn: () => tarjetasApi.listar(),
  });

  // Solo con el alta abierta: la lista no se pide para quien nada más mira gastos.
  const consultaDescripciones = useQuery({
    queryKey: ["gastos", "descripciones_recientes"],
    queryFn: () => gastosApi.descripcionesRecientes(),
    enabled: formularioAbierto && !enEdicion,
  });
  const descripciones = consultaDescripciones.data ?? [];

  // La clave y la configuración global bastan: sin refetch al enfocar ni consultas
  // periódicas (regla 8).
  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];

  const etiquetas = consultaEtiquetas.data ?? [];
  const tarjetas = consultaTarjetas.data ?? [];
  const etiquetasActivas = etiquetas.filter((etiqueta) => etiqueta.activa);

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["gastos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
    // Un gasto a crédito cambia el saldo del periodo y el pago para no generar
    // intereses de su tarjeta: sin esto, el detalle mostraría la cifra anterior.
    clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
    // Lo que sale o entra de una cuenta mueve su saldo y, en una de ahorro, su
    // rendimiento: sin esto, Cuentas seguiría con la cifra anterior 30 s.
    clienteConsultas.invalidateQueries({ queryKey: ["cuentas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
  };

  const guardar = useMutation({
    mutationFn: async ({
      datos,
      numMeses,
    }: {
      datos: GastoEntrada;
      agregarOtro: boolean;
      numMeses: number | null;
    }): Promise<Gasto | null> => {
      if (numMeses === null) {
        return enEdicion ? gastosApi.actualizar(enEdicion.id, datos) : gastosApi.crear(datos);
      }
      if (datos.tarjeta_id == null) throw new Error("Elige la tarjeta de la compra.");
      await msiApi.crear({
        tarjeta_id: datos.tarjeta_id,
        descripcion: datos.descripcion,
        monto_total_centavos: datos.monto_centavos,
        num_meses: numMeses,
        fecha_compra: datos.fecha,
        meses_pagados: 0,
        etiquetas: datos.etiquetas,
      });
      return null;
    },
    onSuccess: (gasto, { datos, agregarOtro, numMeses }) => {
      setUltimoGuardado(gasto);
      invalidar();
      if (numMeses !== null) clienteConsultas.invalidateQueries({ queryKey: ["msi"] });
      if (!enEdicion) {
        guardarMemoria(CLAVE_ULTIMO_GASTO, {
          metodo_pago: datos.metodo_pago,
          tarjeta_id: datos.tarjeta_id ?? null,
          etiquetas: datos.etiquetas,
        } satisfies UltimoGasto);
      }
      if (agregarOtro) {
        const monto = formatearMoneda(datos.monto_centavos);
        setAvisoEnModal(
          numMeses === null
            ? `Gasto guardado: ${datos.descripcion} · ${monto}`
            : `Compra a ${numMeses} meses guardada en Meses sin intereses: ${datos.descripcion} · ${monto}`,
        );
        // Una compra a meses es la excepción: el siguiente arranca como gasto.
        setFormulario((actual) => ({
          ...actual,
          descripcion: "",
          montoCentavos: null,
          aMeses: false,
          numMeses: PLAZO_INICIAL,
        }));
        // `autoFocus` solo actúa al montar el campo; el modal sigue abierto.
        entradaMonto.current?.focus();
      } else {
        if (numMeses !== null) {
          setMsiGuardada({
            descripcion: datos.descripcion,
            montoCentavos: datos.monto_centavos,
            numMeses,
          });
        }
        cerrarFormulario();
      }
    },
  });

  const eliminar = useMutation({
    mutationFn: (gasto: Gasto) => gastosApi.eliminar(gasto.id),
    onSuccess: (_, gasto) => {
      invalidar();
      setAEliminar(null);
      // Un Deshacer anterior todavía en curso no se olvida: si falla, su error
      // tiene que verse aunque el aviso ya sea de este otro.
      if (!deshacer.isPending) deshacer.reset();
      setEliminado(gasto);
    },
  });

  // Lo borrado se vuelve a crear con otro id: no hay papelera. Un gasto nacido
  // de un fijo no se recrea, porque la copia ya no sería la ocurrencia confirmada.
  const deshacer = useMutation({
    mutationFn: (gasto: Gasto) =>
      gastosApi.crear({
        fecha: gasto.fecha,
        descripcion: gasto.descripcion,
        monto_centavos: gasto.monto_centavos,
        metodo_pago: gasto.metodo_pago,
        tarjeta_id: gasto.tarjeta_id,
        ...(gasto.cuenta_id != null ? { cuenta_id: gasto.cuenta_id } : {}),
        etiquetas: gasto.etiquetas.map((etiqueta) => etiqueta.id),
      }),
    onSuccess: (_, gasto) => {
      invalidar();
      setEliminado((actual) => (actual?.id === gasto.id ? null : actual));
    },
  });

  // El alta rechaza etiquetas y tarjetas desactivadas: ofrecer «Deshacer» con
  // ellas solo llevaría a un error y el gasto se perdería igual. La lista de
  // tarjetas trae solo las activas.
  function sePuedeDeshacer(gasto: Gasto): boolean {
    if (gasto.gasto_recurrente_id !== null) return false;
    const etiquetasVigentes = gasto.etiquetas.every(
      (etiqueta) => etiquetas.find((e) => e.id === etiqueta.id)?.activa === true,
    );
    const tarjetaVigente =
      gasto.tarjeta_id === null || tarjetas.some((t) => t.id === gasto.tarjeta_id && t.activa);
    const cuentaVigente =
      gasto.cuenta_id == null || cuentas.some((c) => c.id === gasto.cuenta_id && c.activa);
    return etiquetasVigentes && tarjetaVigente && cuentaVigente;
  }

  // La fecha siempre es la de hoy; tarjeta y etiquetas que ya no sirven se omiten.
  // Si el crédito recordado ya no tiene tarjeta, cae a efectivo.
  function formularioConLoUltimoUsado(): FormularioGasto {
    const vacio = formularioVacio();
    const recordado = leerMemoria(CLAVE_ULTIMO_GASTO, esUltimoGasto);
    if (!recordado) return vacio;
    const tarjetaVigente =
      recordado.tarjeta_id !== null && tarjetas.some((t) => t.id === recordado.tarjeta_id);
    const esCredito = recordado.metodo_pago === "credito" && tarjetaVigente;
    return {
      ...vacio,
      metodoPago: recordado.metodo_pago === "credito" && !esCredito ? "efectivo" : recordado.metodo_pago,
      tarjetaId: esCredito ? recordado.tarjeta_id : null,
      etiquetas: recordado.etiquetas.filter((id) => etiquetasActivas.some((e) => e.id === id)),
    };
  }

  // Si el alta se abre antes de que lleguen tarjetas y etiquetas, lo recordado se
  // aplica cuando llegan, solo a lo que el usuario todavía no tocó.
  const baseDelAlta = useRef<FormularioGasto | null>(null);
  const tarjetasListas = consultaTarjetas.isSuccess;
  const etiquetasListas = consultaEtiquetas.isSuccess;
  useEffect(() => {
    const base = baseDelAlta.current;
    if (!base || !formularioAbierto || enEdicion || !tarjetasListas || !etiquetasListas) return;
    baseDelAlta.current = null;
    const recordado = formularioConLoUltimoUsado();
    setFormulario((actual) => {
      const metodoIntacto =
        actual.metodoPago === base.metodoPago && actual.tarjetaId === base.tarjetaId;
      const etiquetasIntactas =
        actual.etiquetas.length === base.etiquetas.length &&
        actual.etiquetas.every((id, i) => id === base.etiquetas[i]);
      return {
        ...actual,
        ...(metodoIntacto
          ? { metodoPago: recordado.metodoPago, tarjetaId: recordado.tarjetaId }
          : {}),
        ...(etiquetasIntactas ? { etiquetas: recordado.etiquetas } : {}),
      };
    });
  }, [tarjetasListas, etiquetasListas, formularioAbierto, enEdicion]);

  // «Repetir» abierto antes de que carguen las tarjetas: si al llegar la tarjeta
  // copiada no está y el usuario no tocó el método, cae a efectivo.
  const repeticionPendiente = useRef<{ metodoPago: MetodoPago; tarjetaId: number | null } | null>(
    null,
  );
  // La lista de la consulta, no `tarjetas`: esa es un arreglo nuevo en cada
  // render mientras no llegan, y volvería a correr el efecto sin motivo.
  const tarjetasRecibidas = consultaTarjetas.data;
  useEffect(() => {
    const base = repeticionPendiente.current;
    if (!base || !formularioAbierto || enEdicion || !tarjetasListas || !tarjetasRecibidas) return;
    repeticionPendiente.current = null;
    if (tarjetasRecibidas.some((t) => t.id === base.tarjetaId)) return;
    setFormulario((actual) =>
      actual.metodoPago === base.metodoPago && actual.tarjetaId === base.tarjetaId
        ? { ...actual, metodoPago: "efectivo", tarjetaId: null }
        : actual,
    );
  }, [tarjetasListas, tarjetasRecibidas, formularioAbierto, enEdicion]);

  // Lo que el usuario cambió a mano en este formulario: el autocompletado de la
  // descripción solo rellena lo que sigue intacto. Lo que llegó por lo recordado
  // o por «Repetir» no cuenta como tocado.
  const tocado = useRef({ metodo: false, etiquetas: false });

  function autocompletarDesde(descripcion: string) {
    if (enEdicion) return;
    const buscada = descripcion.trim().toLowerCase();
    if (buscada === "") return;
    const sugerencia = descripciones.find((d) => d.descripcion.trim().toLowerCase() === buscada);
    if (!sugerencia) return;
    const tarjetaVigente =
      sugerencia.tarjeta_id !== null && tarjetas.some((t) => t.id === sugerencia.tarjeta_id);
    const esCredito = sugerencia.metodo_pago === "credito" && tarjetaVigente;
    setFormulario((actual) => ({
      ...actual,
      ...(tocado.current.metodo
        ? {}
        : {
            metodoPago:
              sugerencia.metodo_pago === "credito" && !esCredito ? "efectivo" : sugerencia.metodo_pago,
            tarjetaId: esCredito ? sugerencia.tarjeta_id : null,
          }),
      ...(tocado.current.etiquetas
        ? {}
        : {
            etiquetas: sugerencia.etiquetas.filter((id) =>
              etiquetasActivas.some((e) => e.id === id),
            ),
          }),
    }));
  }

  function abrirNuevo() {
    tocado.current = { metodo: false, etiquetas: false };
    repeticionPendiente.current = null;
    setEnEdicion(null);
    const inicial = formularioConLoUltimoUsado();
    setFormulario(inicial);
    baseDelAlta.current = tarjetasListas && etiquetasListas ? null : inicial;
    setAvisoEnModal(null);
    setMsiGuardada(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  // «Nuevo gasto» del Panel llega aquí con `?nuevo`: el formulario se abre solo
  // y el parámetro se quita, para que volver atrás o recargar no lo reabra. Los
  // filtros que vengan con él se quedan.
  const [parametros, setParametros] = useSearchParams();
  useEffect(() => {
    if (!parametros.has("nuevo")) return;
    abrirNuevo();
    const sinNuevo = new URLSearchParams(parametros);
    sinNuevo.delete("nuevo");
    setParametros(sinNuevo, { replace: true });
  }, [parametros]);

  // Un alta nueva con los datos de `gasto` y la fecha de hoy. No hereda el vínculo
  // con un gasto fijo: la copia es un gasto suelto.
  function abrirRepeticion(gasto: Gasto) {
    tocado.current = { metodo: false, etiquetas: false };
    const archivadas = etiquetas.filter((e) => !e.activa).map((e) => e.id);
    const sinTarjeta =
      gasto.metodo_pago === "credito" &&
      tarjetasListas &&
      !tarjetas.some((t) => t.id === gasto.tarjeta_id);
    baseDelAlta.current = null;
    repeticionPendiente.current =
      gasto.metodo_pago === "credito" && !tarjetasListas
        ? { metodoPago: gasto.metodo_pago, tarjetaId: gasto.tarjeta_id }
        : null;
    setEnEdicion(null);
    setFormulario({
      fecha: hoyISO(),
      descripcion: gasto.descripcion,
      montoCentavos: gasto.monto_centavos,
      metodoPago: sinTarjeta ? "efectivo" : gasto.metodo_pago,
      tarjetaId: sinTarjeta ? null : gasto.tarjeta_id,
      cuentaId: null,
      cuentaTocada: false,
      // Una cuenta que ya se desactivó no se copia: se propone la de costumbre.
      cuentaCopiada:
        gasto.cuenta_id != null && cuentas.some((c) => c.id === gasto.cuenta_id && c.activa)
          ? { metodoPago: gasto.metodo_pago, cuentaId: gasto.cuenta_id }
          : null,
      etiquetas: gasto.etiquetas.map((e) => e.id).filter((id) => !archivadas.includes(id)),
      aMeses: false,
      numMeses: PLAZO_INICIAL,
    });
    setAvisoEnModal(null);
    setMsiGuardada(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  function abrirEdicion(gasto: Gasto) {
    tocado.current = { metodo: false, etiquetas: false };
    baseDelAlta.current = null;
    repeticionPendiente.current = null;
    setEnEdicion(gasto);
    setFormulario({
      fecha: gasto.fecha,
      descripcion: gasto.descripcion,
      montoCentavos: gasto.monto_centavos,
      metodoPago: gasto.metodo_pago,
      tarjetaId: gasto.tarjeta_id,
      cuentaId: null,
      cuentaTocada: false,
      cuentaCopiada: { metodoPago: gasto.metodo_pago, cuentaId: gasto.cuenta_id ?? null },
      etiquetas: gasto.etiquetas.map((etiqueta) => etiqueta.id),
      aMeses: false,
      numMeses: PLAZO_INICIAL,
    });
    setAvisoEnModal(null);
    setMsiGuardada(null);
    guardar.reset();
    setFormularioAbierto(true);
  }

  function cerrarFormulario() {
    setFormularioAbierto(false);
    setEnEdicion(null);
  }

  const esCompraAMeses = !enEdicion && formulario.metodoPago === "credito" && formulario.aMeses;

  const formularioValido =
    formulario.descripcion.trim() !== "" &&
    formulario.montoCentavos !== null &&
    formulario.montoCentavos > 0 &&
    (formulario.metodoPago !== "credito" || formulario.tarjetaId !== null) &&
    (!esCompraAMeses || plazoValido(formulario.numMeses));

  // Con crédito no hay cuenta: la compra no sale de ninguna, sale el pago a la
  // tarjeta. Sin que la persona elija, sigue a lo copiado y, si no, a lo habitual.
  const cuentaCopiadaVigente =
    formulario.cuentaCopiada?.metodoPago === formulario.metodoPago
      ? formulario.cuentaCopiada
      : null;
  const cuentaEfectiva: number | null =
    formulario.metodoPago === "credito"
      ? null
      : formulario.cuentaTocada
        ? formulario.cuentaId
        : cuentaCopiadaVigente
          ? cuentaCopiadaVigente.cuentaId
          : cuentaPorOmision(
              formulario.metodoPago === "debito" ? "gasto_debito" : "gasto_efectivo",
              cuentas,
            );

  // Al editar, omitir la cuenta la deja como está; solo se manda si cambió o si
  // el método cambió y la que tenía ya no corresponde.
  function datosDeCuenta(): { cuenta_id?: number | null } {
    if (formulario.metodoPago === "credito") return {};
    if (enEdicion) {
      return !formulario.cuentaTocada && cuentaCopiadaVigente ? {} : { cuenta_id: cuentaEfectiva };
    }
    return cuentaEfectiva === null ? {} : { cuenta_id: cuentaEfectiva };
  }

  function enviar(agregarOtro = false) {
    if (!formularioValido || formulario.montoCentavos === null || guardar.isPending) return;
    setAvisoEnModal(null);
    setMsiGuardada(null);
    guardar.mutate({
      agregarOtro,
      numMeses: esCompraAMeses ? formulario.numMeses : null,
      datos: {
        fecha: formulario.fecha,
        descripcion: formulario.descripcion.trim(),
        monto_centavos: formulario.montoCentavos,
        metodo_pago: formulario.metodoPago,
        tarjeta_id: formulario.metodoPago === "credito" ? formulario.tarjetaId : null,
        ...datosDeCuenta(),
        etiquetas: formulario.etiquetas,
      },
    });
  }

  // Filtros que viven dentro de «Más filtros»: se cuentan para decirlos en el
  // botón aunque estén plegados.
  const filtrosOcultos = [
    filtros.metodo_pago,
    filtros.tarjeta_id,
    filtros.monto_min_centavos,
    filtros.monto_max_centavos,
    filtros.etiquetas?.length ? filtros.etiquetas : undefined,
  ].filter((valor) => valor !== undefined).length;
  const delMesActual = filtrosDelMes(hoyISO());
  const hayFiltros =
    filtrosOcultos > 0 ||
    textoBusqueda !== "" ||
    filtros.desde !== delMesActual.desde ||
    filtros.hasta !== delMesActual.hasta;

  const todoElHistorial = !filtros.desde && !filtros.hasta;
  const mesDelRango = periodoDeRango(filtros.desde, filtros.hasta);
  const periodo = mesDelRango ?? ultimoMes;

  // El mes también puede llegar por la URL sin pasar por las flechas.
  useEffect(() => {
    if (mesDelRango) setUltimoMes(mesDelRango);
  }, [mesDelRango?.anio, mesDelRango?.mes]);

  function irAlMes(nuevo: Periodo) {
    const delMes = filtrosDePeriodo(nuevo);
    setUltimoMes(nuevo);
    setFiltros({ ...filtros, desde: delMes.desde, hasta: delMes.hasta, pagina: 1 });
  }

  function verTodoElHistorial() {
    setUltimoMes(periodo);
    setFiltros({ ...filtros, desde: undefined, hasta: undefined, pagina: 1 });
  }

  const pagina = consultaGastos.data;
  // Solo se confirma si lo guardado no quedó en la lista: si está ahí, el
  // renglón es la confirmación. Se espera a que la lista termine de refrescarse,
  // o se avisaría de un gasto que está a punto de aparecer.
  const guardadoFueraDeVista =
    ultimoGuardado &&
    pagina &&
    !consultaGastos.isFetching &&
    !pagina.elementos.some((gasto) => gasto.id === ultimoGuardado.id)
      ? ultimoGuardado
      : null;

  return (
    <>
      <EncabezadoPagina
        titulo="Gastos"
        // «Gastos» en el Panel es el dinero que sale en el mes: una compra a
        // crédito cuenta cuando se paga la tarjeta. Aquí se listan las compras por
        // su fecha, y el total no tiene por qué coincidir. Se dice.
        descripcion="Tus compras, por la fecha en que las hiciste. En el Panel, una compra a crédito cuenta como gasto el mes en que pagas la tarjeta."
        acciones={
          <Boton
            variante="principal"
            onClick={abrirNuevo}
            aria-keyshortcuts="n"
            title="Nuevo gasto (tecla N)"
          >
            Nuevo gasto
          </Boton>
        }
      />

      <BotonFlotanteNuevoGasto alPulsar={abrirNuevo} />

      {/* A la vista, lo que se usa casi siempre: buscar y acotar las fechas. El
          resto —método, tarjeta, montos, etiquetas— se despliega: eran 19
          controles abiertos antes de llegar a un solo gasto. El botón dice
          cuántos hay activos para que un filtro escondido no confunda. */}
      <Panel
        titulo="Filtros"
        className="mb-5"
        accion={
          hayFiltros ? (
            <Boton
              variante="discreto"
              onClick={() => {
                setTextoBusqueda("");
                setUltimoMes(periodoActual());
                // El orden no es un filtro: limpiar no debe reacomodar la tabla.
                // Se vuelve al mes de hoy, no a todo el historial.
                setFiltros({
                  ...delMesActual,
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
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {/* Sin un mes exacto el texto central no nombra ninguno; las flechas
              siguen desde el último mes visto. */}
          <SelectorDeMes
            valor={periodo}
            onCambio={irAlMes}
            texto={
              mesDelRango
                ? undefined
                : todoElHistorial
                  ? "Todo el historial"
                  : "Rango personalizado"
            }
          />
          <button
            type="button"
            aria-pressed={todoElHistorial}
            onClick={verTodoElHistorial}
            className={`pulsable min-h-6 rounded-md px-2 text-xs font-medium hover:bg-control ${
              todoElHistorial ? "bg-control text-texto" : "text-acento"
            }`}
          >
            Todo el historial
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Campo etiqueta="Buscar en la descripción">
            <input
              type="text"
              placeholder="Ej. supermercado"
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
                setFiltros({ ...filtros, desde: evento.target.value || undefined, pagina: 1 })
              }
            />
          </Campo>
          <Campo etiqueta="Hasta">
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={filtros.hasta ?? ""}
              onChange={(evento) =>
                setFiltros({ ...filtros, hasta: evento.target.value || undefined, pagina: 1 })
              }
            />
          </Campo>
        </div>

        <button
          type="button"
          onClick={() => setMasFiltros(!masFiltros)}
          aria-expanded={masFiltros}
          aria-controls="mas-filtros"
          className="pulsable mt-3 inline-flex min-h-6 items-center gap-1 text-sm font-medium text-texto"
        >
          <Chevron
            className={`text-suave transition-transform duration-200 ease-entrada ${
              masFiltros ? "rotate-90" : ""
            }`}
          />
          Más filtros
          {filtrosOcultos > 0 && (
            <span className="text-suave">
              {" "}· {plural(filtrosOcultos, "activo")}
            </span>
          )}
        </button>

        {masFiltros && (
          <div id="mas-filtros" className="mt-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <Campo etiqueta="Método de pago" agrupa>
                  {/* La cadena vacía es «Todos»: el filtro sin método. */}
                  <ControlSegmentado<"" | MetodoPago>
                    etiqueta="Método de pago"
                    extendido
                    valor={filtros.metodo_pago ?? ""}
                    onCambio={(metodo) =>
                      setFiltros({ ...filtros, metodo_pago: metodo || undefined, pagina: 1 })
                    }
                    opciones={[
                      { valor: "", texto: "Todos" },
                      { valor: "efectivo", texto: "Efectivo" },
                      { valor: "debito", texto: "Débito" },
                      { valor: "credito", texto: "Crédito" },
                    ]}
                  />
                </Campo>
              </div>
              <Campo etiqueta="Tarjeta">
                <select
                  className={CLASES_ENTRADA}
                  value={filtros.tarjeta_id ?? ""}
                  onChange={(evento) =>
                    setFiltros({
                      ...filtros,
                      tarjeta_id: evento.target.value
                        ? Number(evento.target.value)
                        : undefined,
                      pagina: 1,
                    })
                  }
                >
                  <option value="">Todas</option>
                  {tarjetas.map((tarjeta) => (
                    <option key={tarjeta.id} value={tarjeta.id}>
                      {tarjeta.alias}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Campo etiqueta="Monto desde">
                <CampoMonto
                  valorCentavos={filtros.monto_min_centavos ?? null}
                  onCambio={(centavos) =>
                    setFiltros({
                      ...filtros,
                      monto_min_centavos: centavos ?? undefined,
                      pagina: 1,
                    })
                  }
                />
              </Campo>
              <Campo etiqueta="Monto hasta">
                <CampoMonto
                  valorCentavos={filtros.monto_max_centavos ?? null}
                  onCambio={(centavos) =>
                    setFiltros({
                      ...filtros,
                      monto_max_centavos: centavos ?? undefined,
                      pagina: 1,
                    })
                  }
                />
              </Campo>
            </div>

            {filtros.monto_min_centavos !== undefined &&
              filtros.monto_max_centavos !== undefined &&
              filtros.monto_min_centavos > filtros.monto_max_centavos && (
                <p className="mt-2 text-xs text-negativo">
                  El monto inicial es mayor que el final, así que ningún gasto puede
                  cumplir el filtro.
                </p>
              )}

            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-suave">Etiquetas</p>
              <SelectorEtiquetas
                etiquetas={etiquetas}
                seleccionadas={filtros.etiquetas ?? []}
                onCambio={(identificadores) =>
                  setFiltros({ ...filtros, etiquetas: identificadores, pagina: 1 })
                }
              />
            </div>
          </div>
        )}
      </Panel>

      <Panel
        titulo={
          pagina
            ? plural(pagina.total, "gasto encontrado", "gastos encontrados")
            : "Gastos"
        }
        accion={
          // El mismo total que Ingresos, y de todo el filtro: la suma de la
          // página cambiaba al pasar de página y no decía cuánto se gastó.
          pagina && pagina.total > 0 ? (
            <span className="text-sm">
              <span className="text-suave">Total de compras </span>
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
            `Se guardó el gasto de ${formatearMoneda(
              guardadoFueraDeVista.monto_centavos,
            )} del ${formatearFecha(
              guardadoFueraDeVista.fecha,
            )}. No aparece aquí por los filtros o la página que estás viendo.`
          }
        />
        <AvisoGuardado
          className="mb-3"
          mensaje={
            msiGuardada && (
              <span>
                «{msiGuardada.descripcion}» quedó a {msiGuardada.numMeses} meses sin
                intereses por {formatearMoneda(msiGuardada.montoCentavos)}. No es un gasto
                de esta lista: la encuentras en{" "}
                <Link to="/msi" className="font-medium underline">
                  Meses sin intereses
                </Link>
                .
              </span>
            )
          }
        />
        <AvisoDeshacer
          key={eliminado?.id ?? "ninguno"}
          className="mb-3"
          mensaje={eliminado && "Gasto eliminado"}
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
                  : new Error(`No se recuperó «${deshacer.variables.descripcion}». ${deshacer.error instanceof Error ? deshacer.error.message : ""}`.trim())
              }
            />
          )}
        </AvisoDeshacer>
        <div
          aria-busy={consultaGastos.isPlaceholderData}
          className={consultaGastos.isPlaceholderData ? "opacity-60" : undefined}
        >
          <EstadoConsulta
            consulta={consultaGastos}
            estaVacio={(resultados) => resultados.elementos.length === 0}
            vacio={
              <EstadoVacio
                titulo="No hay gastos que coincidan"
                descripcion="Ajusta los filtros o registra tu primer gasto con el botón «Nuevo gasto»."
              />
            }
          >
            {(resultados) => (
              <>
                {/* En el celular la tabla obliga a desplazarse de lado: ahí se lista
                    como renglones. Las dos vistas leen los mismos gastos. */}
                <ul aria-label="Gastos" className="sm:hidden">
                  {resultados.elementos.map((gasto) => (
                    <RenglonMovimiento
                      key={gasto.id}
                      descripcion={gasto.descripcion}
                      montoCentavos={gasto.monto_centavos}
                      fecha={gasto.fecha}
                      detalle={
                        <>
                          <span>
                            {ETIQUETAS_METODO[gasto.metodo_pago]}
                            {gasto.tarjeta_alias && ` · ${gasto.tarjeta_alias}`}
                          </span>
                          {gasto.etiquetas.map((etiqueta) => (
                            <Insignia key={etiqueta.id} color={etiqueta.color}>
                              {etiqueta.nombre}
                            </Insignia>
                          ))}
                        </>
                      }
                      alAbrir={() => abrirEdicion(gasto)}
                      acciones={[
                        { etiqueta: "Repetir", alElegir: () => abrirRepeticion(gasto) },
                        {
                          etiqueta: "Eliminar",
                          alElegir: () => setAEliminar(gasto),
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
                      { titulo: "Etiquetas" },
                      { titulo: "Método" },
                      {
                        titulo: "Monto",
                        numerica: true,
                        ordenable: ordenablePor(filtros, setFiltros, "monto"),
                      },
                      { titulo: "Acciones", soloLectores: true },
                    ]}
                  >
                    {resultados.elementos.map((gasto) => (
                      <tr key={gasto.id} className="border-b border-borde last:border-0">
                        <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
                          {formatearFecha(gasto.fecha)}
                        </td>
                        <td className="py-2.5 pr-3 font-medium">{gasto.descripcion}</td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap gap-1">
                            {gasto.etiquetas.map((etiqueta) => (
                              <Insignia key={etiqueta.id} color={etiqueta.color}>
                                {etiqueta.nombre}
                              </Insignia>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
                          {ETIQUETAS_METODO[gasto.metodo_pago]}
                          {gasto.tarjeta_alias && ` · ${gasto.tarjeta_alias}`}
                        </td>
                        <td className="cifra py-2.5 pr-3 text-right font-medium whitespace-nowrap">
                          {formatearMoneda(gasto.monto_centavos)}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {/* El contenedor no es decorativo: sin él los dos botones
                              quedan pegados y sus fondos de hover se tocan. */}
                          <div className="flex justify-end gap-1">
                            <Boton
                              variante="discreto"
                              aria-label={`Editar «${gasto.descripcion}» del ${formatearFecha(gasto.fecha)}`}
                              onClick={() => abrirEdicion(gasto)}
                            >
                              Editar
                            </Boton>
                            <Boton
                              variante="discreto"
                              aria-label={`Repetir «${gasto.descripcion}» del ${formatearFecha(gasto.fecha)}`}
                              onClick={() => abrirRepeticion(gasto)}
                            >
                              Repetir
                            </Boton>
                            <Boton
                              variante="borrar"
                              aria-label={`Eliminar «${gasto.descripcion}» del ${formatearFecha(gasto.fecha)}`}
                              onClick={() => setAEliminar(gasto)}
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
        titulo={enEdicion ? "Editar gasto" : "Nuevo gasto"}
        onCerrar={cerrarFormulario}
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
            <Campo
              etiqueta={esCompraAMeses ? "Monto total" : "Monto"}
              requerido
              error={avisoMonto(formulario.montoCentavos)}
            >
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

          <Campo etiqueta="Descripción" requerido error={avisoTexto(formulario.descripcion, "una descripción")}>
            <input
              type="text"
              maxLength={200}
              placeholder="Ej. despensa de la semana"
              className={CLASES_ENTRADA}
              list="descripciones-recientes"
              value={formulario.descripcion}
              onChange={(evento) => {
                setFormulario({ ...formulario, descripcion: evento.target.value });
                autocompletarDesde(evento.target.value);
              }}
            />
            <datalist id="descripciones-recientes">
              {(enEdicion ? [] : descripciones).map((d) => (
                <option key={d.descripcion} value={d.descripcion} />
              ))}
            </datalist>
          </Campo>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Método de pago" requerido agrupa>
              <ControlSegmentado<MetodoPago>
                etiqueta="Método de pago"
                extendido
                valor={formulario.metodoPago}
                onCambio={(metodoPago) => {
                  tocado.current.metodo = true;
                  setFormulario({
                    ...formulario,
                    metodoPago,
                    tarjetaId: metodoPago === "credito" ? formulario.tarjetaId : null,
                    ...(metodoPago === "credito" ? { cuentaId: null, cuentaTocada: false } : {}),
                  });
                }}
                opciones={[
                  { valor: "efectivo", texto: "Efectivo" },
                  { valor: "debito", texto: "Débito" },
                  { valor: "credito", texto: "Crédito" },
                ]}
              />
            </Campo>

            {formulario.metodoPago === "credito" && (
              <Campo
                error={formulario.tarjetaId === null ? AVISOS.tarjeta : null}
                etiqueta="Tarjeta"
                requerido
                ayuda={
                  tarjetas.length === 0
                    ? "Primero agrega una tarjeta en la sección Tarjetas."
                    : undefined
                }
              >
                <select
                  className={CLASES_ENTRADA}
                  value={formulario.tarjetaId ?? ""}
                  onChange={(evento) => {
                    tocado.current.metodo = true;
                    setFormulario({
                      ...formulario,
                      tarjetaId: evento.target.value ? Number(evento.target.value) : null,
                    });
                  }}
                >
                  <option value="">Elige una tarjeta</option>
                  {tarjetas.map((tarjeta) => (
                    <option key={tarjeta.id} value={tarjeta.id}>
                      {tarjeta.alias} — {tarjeta.banco}
                    </option>
                  ))}
                </select>
              </Campo>
            )}
          </div>

          {formulario.metodoPago === "credito" && !enEdicion && (
            <div className="grid gap-4">
              <Interruptor
                etiqueta="A meses sin intereses"
                activo={formulario.aMeses}
                onCambio={(aMeses) => setFormulario({ ...formulario, aMeses })}
              />
              {formulario.aMeses && (
                <>
                  <CampoPlazoMsi
                    numMeses={formulario.numMeses}
                    alCambiar={(numMeses) => setFormulario({ ...formulario, numMeses })}
                  />
                  <SimulacionMensualidad
                    montoCentavos={formulario.montoCentavos}
                    numMeses={formulario.numMeses}
                    activa={formularioAbierto}
                  />
                </>
              )}
            </div>
          )}

          {formulario.metodoPago !== "credito" && (
            <CampoCuenta
              valor={cuentaEfectiva}
              cuentas={cuentas}
              onCambio={(cuentaId) =>
                setFormulario({ ...formulario, cuentaId, cuentaTocada: true })
              }
            />
          )}

          <div>
            <p className="mb-2 text-xs font-medium text-suave">Etiquetas</p>
            <SelectorEtiquetas
              etiquetas={enEdicion ? etiquetas : etiquetasActivas}
              seleccionadas={formulario.etiquetas}
              onCambio={(identificadores) => {
                tocado.current.etiquetas = true;
                setFormulario({ ...formulario, etiquetas: identificadores });
              }}
            />
            <AvisoDeApoyo
              consultas={[consultaEtiquetas, consultaTarjetas]}
              queNoSeCargo="las etiquetas y las tarjetas"
            />
          </div>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={cerrarFormulario}>Cancelar</Boton>
            {!enEdicion && (
              <Boton
                onClick={() => enviar(true)}
                deshabilitado={!formularioValido || guardar.isPending}
                aria-keyshortcuts="Control+Enter"
                title="Ctrl+Enter"
              >
                Guardar y agregar otro
              </Boton>
            )}
            <Boton
              variante="principal"
              tipo="submit"
              deshabilitado={!formularioValido || guardar.isPending}
            >
              {guardar.isPending ? "Guardando…" : "Guardar"}
            </Boton>
          </div>
        </form>
      </Modal>

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo="Eliminar gasto"
        mensaje={
          aEliminar && sePuedeDeshacer(aEliminar)
            ? "Se eliminará el gasto. Podrás deshacerlo durante unos segundos."
            : "Se eliminará el gasto. Esta acción no se puede deshacer."
        }
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>
                {formatearFecha(aEliminar.fecha)} · {aEliminar.descripcion}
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
