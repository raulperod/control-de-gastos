/**
 * Créditos con pagos fijos: nómina, automotriz, personal e hipotecario.
 *
 * Admite dar de alta créditos **ya en curso**, indicando cuántos pagos llevas
 * hechos: es la vía para migrar el control que se llevaba en Excel.
 *
 * Si capturas la tasa, la pantalla muestra la tabla de amortización con el
 * desglose de capital e interés de cada pago.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { creditosApi, cuentasApi, etiquetasApi } from "../api/recursos";
import {
  AvisoDeApoyo,
  avisoDia,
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
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { ControlSegmentado } from "../componentes/comunes/Controles";
import { DialogoAbonoCapital } from "../componentes/comunes/DialogoAbonoCapital";
import { DialogoFechaDePago } from "../componentes/comunes/DialogoFechaDePago";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { Tabla } from "../componentes/comunes/Tabla";
import { GraficaCompromisos } from "../componentes/graficas/GraficaCompromisos";
import type {
  AbonoCredito,
  Credito,
  FormaPagoCredito,
  PagoCredito,
  PeriodicidadCredito,
  TipoCredito,
} from "../tipos";
import { porcentajeDeAvance } from "../utilidades/avanceCredito";
import { cuentaPorOmision } from "../utilidades/cuentas";
import { formatearFecha, hoyISO, nombrePeriodo } from "../utilidades/fechas";
import { guardarMemoria, leerMemoria } from "../utilidades/memoria";
import { formatearMoneda } from "../utilidades/moneda";
import { esOrdenDeuda, ordenarDeudas, type OrdenDeuda } from "../utilidades/ordenDeudas";
import { plural } from "../utilidades/texto";

const CLAVE_ORDEN_CREDITOS = "gastos:orden-creditos";

const TIPOS: { valor: TipoCredito; texto: string }[] = [
  { valor: "nomina", texto: "De nómina" },
  { valor: "automotriz", texto: "Automotriz" },
  { valor: "personal", texto: "Personal" },
  { valor: "hipotecario", texto: "Hipotecario" },
];

const FORMAS_PAGO: { valor: FormaPagoCredito; texto: string; ayuda: string }[] = [
  {
    valor: "descuento_nomina",
    texto: "Descuento de nómina",
    ayuda: "No cuenta como gasto del mes porque tu sueldo ya llega neto.",
  },
  {
    valor: "debito",
    texto: "Cargo a cuenta o débito",
    ayuda: "Cuenta como gasto del mes y consume el presupuesto de su etiqueta.",
  },
  {
    valor: "efectivo",
    texto: "Efectivo",
    ayuda: "Cuenta como gasto del mes y consume el presupuesto de su etiqueta.",
  },
];

const PLAZOS_SUGERIDOS = [12, 24, 36, 48, 60];

/** Traduce puntos base a texto: 1250 → "12.5 %". */
function formatearTasa(puntosBase: number | null): string {
  if (puntosBase === null) return "Sin tasa capturada";
  return `${(puntosBase / 100).toLocaleString("es-MX", {
    maximumFractionDigits: 2,
  })} % anual`;
}

function textoTipo(tipo: TipoCredito): string {
  return TIPOS.find((t) => t.valor === tipo)?.texto ?? tipo;
}

interface FormularioCredito {
  descripcion: string;
  tipo: TipoCredito;
  institucion: string;
  montoCentavos: number | null;
  numPagos: number;
  pagoCentavos: number | null;
  /** Texto libre en por ciento; se convierte a puntos base al enviar. */
  tasa: string;
  periodicidad: PeriodicidadCredito;
  fechaPrimerPago: string;
  diaPago1: number;
  diaPago2: number;
  formaPago: FormaPagoCredito;
  pagosRealizados: number;
  etiquetaId: number | null;
  cuentaPagoId: number | null;
}

function formularioVacio(): FormularioCredito {
  return {
    descripcion: "",
    tipo: "nomina",
    institucion: "",
    montoCentavos: null,
    numPagos: 24,
    pagoCentavos: null,
    tasa: "",
    periodicidad: "quincenal",
    fechaPrimerPago: hoyISO(),
    diaPago1: 15,
    diaPago2: 31,
    formaPago: "descuento_nomina",
    pagosRealizados: 0,
    etiquetaId: null,
    cuentaPagoId: null,
  };
}

/**
 * Lo único editable de un crédito. El calendario ya está comprometido: cambiar el
 * monto o el plazo exigiría regenerarlo y perdería los pagos ya marcados.
 */
interface FormularioEdicion {
  descripcion: string;
  institucion: string;
  etiquetaId: number | null;
  cuentaPagoId: number | null;
}

function edicionVacia(): FormularioEdicion {
  return { descripcion: "", institucion: "", etiquetaId: null, cuentaPagoId: null };
}

/** Convierte el porcentaje escrito a puntos base enteros; null si está vacío. */
function tasaAPuntosBase(texto: string): number | null | "invalida" {
  const limpio = texto.trim().replace("%", "").replace(",", ".");
  if (limpio === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(limpio)) return "invalida";
  const puntosBase = Math.round(Number(limpio) * 100);
  return puntosBase > 20_000 ? "invalida" : puntosBase;
}

export default function Creditos() {
  const clienteConsultas = useQueryClient();
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [formulario, setFormulario] = useState<FormularioCredito>(formularioVacio);
  const [detalle, setDetalle] = useState<Credito | null>(null);
  const [aLiquidar, setALiquidar] = useState<Credito | null>(null);
  const [aEliminar, setAEliminar] = useState<Credito | null>(null);
  const [aEditar, setAEditar] = useState<Credito | null>(null);
  const [aPagar, setAPagar] = useState<PagoCredito | null>(null);
  const [aAbonar, setAAbonar] = useState<Credito | null>(null);
  const [abonoABorrar, setAbonoABorrar] = useState<AbonoCredito | null>(null);
  const [confirmarAtrasados, setConfirmarAtrasados] = useState(false);
  const [orden, setOrden] = useState<OrdenDeuda>(
    () => leerMemoria(CLAVE_ORDEN_CREDITOS, esOrdenDeuda) ?? "termina",
  );
  const [verLiquidados, setVerLiquidados] = useState(false);
  // Mes seleccionado en la gráfica de compromisos, para desglosarlo.
  const [mesElegido, setMesElegido] = useState<{ anio: number; mes: number } | null>(
    null,
  );
  const [edicion, setEdicion] = useState<FormularioEdicion>(edicionVacia);
  // La cuenta del pago que se marca: sigue a la habitual del crédito mientras la
  // persona no toque el campo.
  const [cuentaDelPagoElegida, setCuentaDelPagoElegida] = useState<number | null>(null);
  const [cuentaDelPagoTocada, setCuentaDelPagoTocada] = useState(false);

  const consultaCreditos = useQuery({
    queryKey: ["creditos", "lista"],
    queryFn: () => creditosApi.listar(),
  });
  const consultaProyeccion = useQuery({
    queryKey: ["creditos", "proyeccion"],
    queryFn: () => creditosApi.proyeccion(12),
  });
  const consultaEtiquetas = useQuery({
    queryKey: ["etiquetas"],
    queryFn: () => etiquetasApi.listar(),
  });

  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];
  const hayCuentas = cuentas.some((cuenta) => cuenta.activa);

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["creditos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
    // Lo que sale o entra de una cuenta mueve su saldo y, en una de ahorro, su
    // rendimiento: sin esto, Cuentas seguiría con la cifra anterior 30 s.
    clienteConsultas.invalidateQueries({ queryKey: ["cuentas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
  };

  const tasaConvertida = tasaAPuntosBase(formulario.tasa);
  const tasaInvalida = tasaConvertida === "invalida";

  const crear = useMutation({
    mutationFn: () => {
      if (formulario.montoCentavos === null || formulario.pagoCentavos === null) {
        throw new Error("Captura el monto del crédito y el monto del pago.");
      }
      if (tasaConvertida === "invalida") {
        throw new Error("La tasa debe ser un porcentaje válido, por ejemplo 13.5.");
      }
      return creditosApi.crear({
        descripcion: formulario.descripcion.trim(),
        tipo: formulario.tipo,
        institucion: formulario.institucion.trim(),
        monto_original_centavos: formulario.montoCentavos,
        num_pagos: formulario.numPagos,
        pago_centavos: formulario.pagoCentavos,
        tasa_anual_bps: tasaConvertida,
        periodicidad: formulario.periodicidad,
        fecha_primer_pago: formulario.fechaPrimerPago,
        dia_pago_1: formulario.diaPago1,
        dia_pago_2:
          formulario.periodicidad === "quincenal" ? formulario.diaPago2 : null,
        forma_pago: formulario.formaPago,
        pagos_realizados: formulario.pagosRealizados,
        etiqueta_id: formulario.etiquetaId,
        ...(formulario.cuentaPagoId !== null
          ? { cuenta_pago_id: formulario.cuentaPagoId }
          : {}),
      });
    },
    onSuccess: () => {
      invalidar();
      setFormularioAbierto(false);
    },
  });

  const editar = useMutation({
    mutationFn: (credito: Credito) => {
      const descripcion = edicion.descripcion.trim();
      if (descripcion === "") {
        throw new Error("La descripción no puede quedar vacía.");
      }
      // etiqueta_id viaja siempre, incluso en nulo: así el servidor distingue
      // «quitar la etiqueta» de «no la toques».
      return creditosApi.actualizar(credito.id, {
        descripcion,
        institucion: edicion.institucion.trim(),
        etiqueta_id: edicion.etiquetaId,
        // Solo si cambió: reenviar una cuenta ya desactivada la rechazaría.
        ...(edicion.cuentaPagoId !== credito.cuenta_pago_id
          ? { cuenta_pago_id: edicion.cuentaPagoId }
          : {}),
      });
    },
    onSuccess: (credito) => {
      invalidar();
      setAEditar(null);
      if (detalle) setDetalle(credito);
    },
  });

  const liquidar = useMutation({
    mutationFn: (credito: Credito) => creditosApi.liquidar(credito.id, hoyISO()),
    onSuccess: (credito) => {
      invalidar();
      setALiquidar(null);
      if (detalle) setDetalle(credito);
    },
  });

  const eliminar = useMutation({
    mutationFn: (credito: Credito) => creditosApi.eliminar(credito.id),
    onSuccess: () => {
      invalidar();
      setAEliminar(null);
      setDetalle(null);
    },
  });

  const alternarPago = useMutation({
    mutationFn: ({
      id,
      fecha,
      cuenta,
    }: {
      id: number;
      fecha: string | null;
      /** Ausente, el servidor usa la habitual del crédito; `null`, «Sin cuenta». */
      cuenta?: number | null;
    }) => {
      if (fecha === null) return creditosApi.despagar(id);
      return cuenta === undefined
        ? creditosApi.pagar(id, fecha)
        : creditosApi.pagar(id, fecha, cuenta);
    },
    onError: () => setAPagar(null),
    onSuccess: (credito) => {
      invalidar();
      setAPagar(null);
      setDetalle(credito);
    },
  });

  const borrarUltimoAbono = useMutation({
    mutationFn: (credito: Credito) => creditosApi.borrarUltimoAbono(credito.id),
    onSuccess: (credito) => {
      invalidar();
      setAbonoABorrar(null);
      setDetalle(credito);
    },
  });

  const marcarAtrasados = useMutation({
    mutationFn: async (credito: Credito) => {
      // Se manda el mismo «hoy» con que se armó la vista previa, para que se
      // marquen exactamente los pagos que el usuario vio listados.
      await creditosApi.marcarAtrasados(credito.id, hoyISO());
      // La ruta solo devuelve cuántos marcó: el detalle se vuelve a pedir. Si eso
      // falla, lo marcado ya quedó y basta con cerrar el detalle.
      return creditosApi.obtener(credito.id).catch(() => null);
    },
    onSuccess: (credito) => {
      invalidar();
      setConfirmarAtrasados(false);
      setDetalle(credito);
    },
    onError: () => setConfirmarAtrasados(false),
  });

  // El pago sugerido se pide al servidor: la fórmula de amortización vive en el
  // dominio y no debe duplicarse aquí.
  const puedeSimular =
    formulario.montoCentavos !== null &&
    formulario.montoCentavos > 0 &&
    formulario.numPagos >= 2 &&
    typeof tasaConvertida === "number" &&
    tasaConvertida > 0;

  const consultaSimulacion = useQuery({
    queryKey: [
      "creditos",
      "simular",
      formulario.montoCentavos,
      formulario.numPagos,
      tasaConvertida,
      formulario.periodicidad,
    ],
    queryFn: () => {
      // `enabled` ya garantiza estos dos valores, pero TypeScript no lo sabe:
      // estrecharlos aquí evita las aserciones y deja la garantía en el código.
      if (formulario.montoCentavos === null || typeof tasaConvertida !== "number") {
        throw new Error("Faltan el monto o la tasa para simular el pago.");
      }
      return creditosApi.simular(
        formulario.montoCentavos,
        formulario.numPagos,
        tasaConvertida,
        formulario.periodicidad,
      );
    },
    enabled: formularioAbierto && puedeSimular,
  });

  const etiquetas = (consultaEtiquetas.data ?? []).filter((etiqueta) => etiqueta.activa);
  const creditos = consultaCreditos.data ?? [];
  const activos = creditos.filter((credito) => credito.estado === "activo");
  const liquidados = creditos.filter((credito) => credito.estado === "liquidado");
  const activosOrdenados = ordenarDeudas(activos, orden, {
    termina: (credito) => credito.fecha_liquidacion,
    saldo: (credito) => credito.saldo_pendiente_centavos,
    mensualidad: (credito) => credito.pago_centavos,
  });

  function elegirOrden(nuevo: OrdenDeuda) {
    setOrden(nuevo);
    guardarMemoria(CLAVE_ORDEN_CREDITOS, nuevo);
  }

  const diaValido = (dia: number) => Number.isInteger(dia) && dia >= 1 && dia <= 31;
  const valido =
    formulario.descripcion.trim() !== "" &&
    formulario.montoCentavos !== null &&
    formulario.montoCentavos > 0 &&
    formulario.pagoCentavos !== null &&
    formulario.pagoCentavos > 0 &&
    formulario.numPagos >= 2 &&
    formulario.numPagos <= 360 &&
    formulario.pagosRealizados >= 0 &&
    formulario.pagosRealizados < formulario.numPagos &&
    formulario.fechaPrimerPago !== "" &&
    diaValido(formulario.diaPago1) &&
    (formulario.periodicidad !== "quincenal" ||
      (diaValido(formulario.diaPago2) && formulario.diaPago2 !== formulario.diaPago1)) &&
    !tasaInvalida;

  function abrirNuevo() {
    setFormulario(formularioVacio());
    crear.reset();
    setFormularioAbierto(true);
  }

  function abrirEdicion(credito: Credito) {
    setEdicion({
      descripcion: credito.descripcion,
      institucion: credito.institucion,
      etiquetaId: credito.etiqueta?.id ?? null,
      cuentaPagoId: credito.cuenta_pago_id,
    });
    editar.reset();
    setAEditar(credito);
  }

  // El desglose sale de los créditos que la página ya tiene cargados, con su
  // calendario: no hace falta pedirle nada más al servidor.
  const pagosDelMes = mesElegido
    ? creditos
        .flatMap((credito) =>
          credito.pagos
            .filter((pago) => {
              const [anio, mes] = pago.fecha_programada.split("-");
              return (
                Number(anio) === mesElegido.anio && Number(mes) === mesElegido.mes
              );
            })
            .map((pago) => ({
              id: pago.id,
              numero: pago.numero,
              monto_centavos: pago.monto_centavos,
              fecha_programada: pago.fecha_programada,
              pagado: pago.pagado,
              credito: credito.descripcion,
              num_pagos: credito.num_pagos,
              institucion: credito.institucion,
              descuenta_de_nomina: credito.descuenta_de_nomina,
            })),
        )
        .sort((a, b) => a.fecha_programada.localeCompare(b.fecha_programada))
    : [];

  const totalDelMes = pagosDelMes.reduce((suma, p) => suma + p.monto_centavos, 0);
  // La proyección incluye a propósito los créditos de nómina, porque son
  // compromisos futuros. Pero de esos el usuario no tiene que hacer nada, así que
  // conviene separar lo que de verdad va a salir de su bolsillo.
  const saleDeTuBolsillo = pagosDelMes
    .filter((p) => !p.descuenta_de_nomina)
    .reduce((suma, p) => suma + p.monto_centavos, 0);

  const conAtraso = activos.filter((credito) => credito.pagos_vencidos > 0).length;

  // Mismo criterio que el servidor: sin pagar y programados antes de hoy.
  const hoy = hoyISO();
  const pagosAtrasados =
    detalle?.estado === "activo"
      ? detalle.pagos.filter((pago) => !pago.pagado && pago.fecha_programada < hoy)
      : [];
  const totalAtrasados = pagosAtrasados.reduce((suma, pago) => suma + pago.monto_centavos, 0);

  // Con descuento de nómina el pago no sale de ninguna cuenta: ni campo ni cuenta.
  const pagoConCuenta = detalle !== null && detalle.forma_pago !== "descuento_nomina";
  const cuentaDelPago = cuentaDelPagoTocada
    ? cuentaDelPagoElegida
    : cuentaPorOmision("pago_credito", cuentas, detalle?.cuenta_pago_id);

  function abrirPago(pago: PagoCredito) {
    setCuentaDelPagoTocada(false);
    setAPagar(pago);
  }

  function abrirDetalle(credito: Credito) {
    marcarAtrasados.reset();
    setDetalle(credito);
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Créditos"
        descripcion="Cuánto llevas pagado y cuánto te falta de tus créditos de nómina, automotrices, personales e hipotecarios."
        acciones={
          <Boton variante="principal" onClick={abrirNuevo}>
            Nuevo crédito
          </Boton>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Panel titulo="Saldo pendiente total" className="lg:col-span-1">
          <EstadoConsulta consulta={consultaProyeccion}>
            {(proyeccion) => (
            <>
              <p className="cifra text-3xl font-semibold">
                {formatearMoneda(proyeccion.saldo_pendiente_total_centavos)}
              </p>
              <p className="mt-1 text-sm text-suave">
                {plural(activos.length, "crédito")} en curso
              </p>
              {conAtraso > 0 && (
                <p className="mt-2">
                  <Insignia tono="atencion">
                    {conAtraso} con pagos sin registrar
                  </Insignia>
                </p>
              )}
              {proyeccion.capital_pendiente_total_centavos > 0 && (
                <p className="cifra mt-4 border-t border-borde pt-4 text-sm">
                  <span className="text-suave">Capital que debes: </span>
                  <span className="font-medium">
                    {formatearMoneda(proyeccion.capital_pendiente_total_centavos)}
                  </span>
                  <span className="mt-1 block text-xs text-suave">
                    Solo de los créditos con tasa capturada. De los demás no se sabe
                    cuánto del saldo es capital y cuánto interés.
                  </span>
                </p>
              )}
            </>
            )}
          </EstadoConsulta>
        </Panel>

        <Panel titulo="Compromiso mensual por venir" className="lg:col-span-2">
          <EstadoConsulta consulta={consultaProyeccion}>
            {(proyeccion) => (
              <>
                <p className="mb-2 text-xs text-tenue">
                  Incluye los que se descuentan de la nómina. Elige un mes para ver
                  qué pagos lo componen.
                </p>
                <GraficaCompromisos
                  datos={proyeccion.meses}
                  textoVacio="No tienes pagos de crédito comprometidos en los próximos meses."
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
          titulo={`Pagos de ${nombrePeriodo(mesElegido.anio, mesElegido.mes)}`}
          className="mb-5"
          accion={
            <div className="flex items-center gap-3">
              <span className="cifra text-sm font-semibold">
                {formatearMoneda(
                  pagosDelMes.reduce((suma, p) => suma + p.monto_centavos, 0),
                )}
              </span>
              <Boton variante="discreto" onClick={() => setMesElegido(null)}>
                Cerrar
              </Boton>
            </div>
          }
        >
          {pagosDelMes.length === 0 ? (
            <EstadoVacio
              titulo="Ese mes no tiene pagos"
              descripcion="Ningún crédito tiene un pago programado en este periodo."
            />
          ) : (
            <>
              {saleDeTuBolsillo < totalDelMes && (
                <p className="mb-4 rounded-lg bg-control px-4 py-2.5 text-sm">
                  De ese total tú pagas{" "}
                  <span className="cifra font-semibold">
                    {formatearMoneda(saleDeTuBolsillo)}
                  </span>
                  . El resto se descuenta de tu nómina, así que no tienes que hacer
                  nada.
                </p>
              )}
              <Tabla
                columnas={[
                  { titulo: "Fecha" },
                  { titulo: "Crédito" },
                  { titulo: "Cómo se paga" },
                  { titulo: "Estado" },
                  { titulo: "Monto", numerica: true },
                ]}
              >
                {pagosDelMes.map((renglon) => (
                  <tr key={renglon.id} className="border-b border-borde last:border-0">
                    <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
                      {formatearFecha(renglon.fecha_programada)}
                    </td>
                    <td className="py-2.5 pr-3">
                      {renglon.credito}
                      <span className="block text-xs text-tenue">
                        Pago {renglon.numero} de {renglon.num_pagos}
                        {renglon.institucion && ` · ${renglon.institucion}`}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {renglon.descuenta_de_nomina ? (
                        <Insignia tono="neutro">Descuento de nómina</Insignia>
                      ) : (
                        <span className="text-sm text-suave">Lo pagas tú</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Insignia tono={renglon.pagado ? "positivo" : "neutro"}>
                        {renglon.pagado ? "Pagado" : "Pendiente"}
                      </Insignia>
                    </td>
                    <td className="cifra py-2.5 text-right font-medium whitespace-nowrap">
                      {formatearMoneda(renglon.monto_centavos)}
                    </td>
                  </tr>
                ))}
              </Tabla>
            </>
          )}
        </Panel>
      )}

      <Panel titulo={`Créditos en curso (${activos.length})`}>
        <EstadoConsulta
          consulta={consultaCreditos}
          estaVacio={(lista) => lista.every((c) => c.estado !== "activo")}
          vacio={
            // «En curso» y no «registrados»: el vacío también aparece cuando los
            // créditos existen pero ya están todos liquidados.
            <EstadoVacio
              titulo="No tienes créditos en curso"
              descripcion="Si ya venías pagando un crédito de nómina o automotriz, regístralo con los pagos que ya llevas y aquí se calcula el saldo restante y la fecha de liquidación."
            />
          }
        >
          {() => (
          <>
          <div className="mb-4">
            <ControlSegmentado<OrdenDeuda>
              etiqueta="Ordenar créditos"
              valor={orden}
              onCambio={elegirOrden}
              opciones={[
                { valor: "termina", texto: "Termina primero" },
                { valor: "saldo", texto: "Mayor saldo" },
                { valor: "mensualidad", texto: "Mayor mensualidad" },
              ]}
            />
          </div>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 3xl:grid-cols-3">
            {activosOrdenados.map((credito) => (
              <li key={credito.id}>
                {/* Va dentro de un panel blanco: con borde transparente quedaría
                    blanco sobre blanco. Lo que va dentro de un grupo lleva el relleno
                    gris de Apple, sin borde, y se oscurece al pasar el ratón. */}
                <button
                  type="button"
                  onClick={() => abrirDetalle(credito)}
                  className="pulsable-suave w-full rounded-xl bg-control p-4 text-left hover:bg-control-intenso"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {credito.descripcion}
                      </p>
                      <p className="text-xs text-suave">
                        {textoTipo(credito.tipo)}
                        {credito.institucion && ` · ${credito.institucion}`}
                      </p>
                    </div>
                    <span className="cifra shrink-0 text-right text-sm font-semibold">
                      {formatearMoneda(credito.pago_centavos)}
                      <span className="block text-xs font-normal text-suave">
                        {credito.periodicidad === "quincenal"
                          ? "por quincena"
                          : "al mes"}
                      </span>
                    </span>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1.5 flex justify-between text-xs text-suave">
                      <span>
                        {credito.pagos_realizados} de {credito.num_pagos}{" "}
                        {credito.pagos_realizados === 1 ? "pago hecho" : "pagos hechos"}
                      </span>
                      <span className="cifra">
                        Restan {formatearMoneda(credito.saldo_pendiente_centavos)}
                      </span>
                    </div>
                    <BarraProgreso
                      porcentaje={porcentajeDeAvance(
                        credito.total_pagado_centavos,
                        credito.total_a_pagar_centavos,
                      )}
                      color="var(--color-acento)"
                      etiqueta={`Pagos hechos de ${credito.descripcion}`}
                    />
                  </div>

                  {credito.proximo_pago_fecha !== null &&
                    credito.proximo_pago_centavos !== null && (
                      <p className="cifra mt-3 text-xs text-suave">
                        {`Próximo pago: ${formatearMoneda(credito.proximo_pago_centavos)} el ${formatearFecha(credito.proximo_pago_fecha)}`}
                      </p>
                    )}

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {credito.pagos_vencidos > 0 && (
                      <Insignia tono="atencion">
                        {plural(credito.pagos_vencidos, "pago")} sin registrar
                      </Insignia>
                    )}
                    {credito.descuenta_de_nomina && (
                      <Insignia tono="neutro">Descuento de nómina</Insignia>
                    )}
                    {credito.etiqueta && (
                      <Insignia color={credito.etiqueta.color}>
                        {credito.etiqueta.nombre}
                      </Insignia>
                    )}
                    <span className="ml-auto text-xs text-suave">
                      Liquida el {formatearFecha(credito.fecha_liquidacion)}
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

      {liquidados.length > 0 && (
        <Panel titulo={`Créditos liquidados (${liquidados.length})`} className="mt-5">
          <Boton variante="discreto" onClick={() => setVerLiquidados((v) => !v)}>
            {verLiquidados ? "Ocultar liquidados" : `Mostrar ${liquidados.length} liquidados`}
          </Boton>
          {verLiquidados && (
          <ul className="mt-2 divide-y divide-borde">
            {liquidados.map((credito) => (
              <li key={credito.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{credito.descripcion}</p>
                  <p className="text-xs text-suave">
                    {textoTipo(credito.tipo)} · {credito.num_pagos} pagos
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="cifra text-sm">
                    {formatearMoneda(credito.monto_original_centavos)}
                  </span>
                  <Insignia tono="positivo">Liquidado</Insignia>
                  <Boton variante="discreto" onClick={() => abrirDetalle(credito)}>
                    Ver
                  </Boton>
                </div>
              </li>
            ))}
          </ul>
          )}
        </Panel>
      )}

      {/* ------------------------------------------------------- alta de crédito */}
      <Modal
        abierto={formularioAbierto}
        titulo="Nuevo crédito"
        onCerrar={() => setFormularioAbierto(false)}
        ancho="max-w-2xl"
      >
        <div className="grid gap-4">
          {crear.isError && <MensajeError error={crear.error} />}

          {/* Una columna: los cuatro tipos piden unos 340 px y media columna del
              modal da 308, así que el segmentado va a lo ancho. */}
          <div className="grid gap-4">
            <Campo etiqueta="Tipo de crédito" requerido agrupa>
              <ControlSegmentado<TipoCredito>
                etiqueta="Tipo de crédito"
                extendido
                valor={formulario.tipo}
                onCambio={(tipo) =>
                  setFormulario({
                    ...formulario,
                    tipo,
                    // Un crédito de nómina casi siempre se descuenta del sueldo.
                    formaPago: tipo === "nomina" ? "descuento_nomina" : "debito",
                    periodicidad: tipo === "nomina" ? "quincenal" : "mensual",
                  })
                }
                opciones={TIPOS}
              />
            </Campo>
            <Campo etiqueta="Institución" ayuda="Banco o financiera que te lo otorgó">
              <input
                type="text"
                maxLength={120}
                placeholder="Ej. Banco Ficticio"
                className={CLASES_ENTRADA}
                value={formulario.institucion}
                onChange={(evento) =>
                  setFormulario({ ...formulario, institucion: evento.target.value })
                }
              />
            </Campo>
          </div>

          <Campo etiqueta="Descripción" requerido error={avisoTexto(formulario.descripcion, "una descripción")}>
            <input
              type="text"
              maxLength={200}
              placeholder="Ej. crédito del automóvil"
              className={CLASES_ENTRADA}
              value={formulario.descripcion}
              onChange={(evento) =>
                setFormulario({ ...formulario, descripcion: evento.target.value })
              }
            />
          </Campo>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Campo etiqueta="Monto del crédito" requerido error={avisoMonto(formulario.montoCentavos)}>
              <CampoMonto
                valorCentavos={formulario.montoCentavos}
                onCambio={(centavos) =>
                  setFormulario({ ...formulario, montoCentavos: centavos })
                }
              />
            </Campo>
            <Campo etiqueta="Número de pagos" requerido ayuda="Entre 2 y 360" error={formulario.numPagos >= 2 && formulario.numPagos <= 360 ? null : "Elige entre 2 y 360 pagos."}>
              <input
                type="number"
                min={2}
                max={360}
                className={CLASES_ENTRADA}
                value={formulario.numPagos}
                onChange={(evento) =>
                  setFormulario({ ...formulario, numPagos: Number(evento.target.value) })
                }
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PLAZOS_SUGERIDOS.map((plazo) => (
                  <button
                    key={plazo}
                    type="button"
                    onClick={() => setFormulario({ ...formulario, numPagos: plazo })}
                    className={`pulsable rounded-full border px-2.5 py-1 text-xs ${
                      formulario.numPagos === plazo
                        ? "border-acento bg-acento-suave text-acento"
                        : "border-borde text-suave hover:bg-control"
                    }`}
                  >
                    {plazo}
                  </button>
                ))}
              </div>
            </Campo>
            <Campo
              etiqueta="Tasa anual"
              ayuda="Opcional. Con ella se calcula la tabla de amortización."
            >
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="13.5"
                  aria-invalid={tasaInvalida || undefined}
                  className={`${CLASES_ENTRADA} cifra pr-7 text-right ${
                    tasaInvalida ? "border-negativo" : ""
                  }`}
                  value={formulario.tasa}
                  onChange={(evento) =>
                    setFormulario({ ...formulario, tasa: evento.target.value })
                  }
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-suave"
                >
                  %
                </span>
              </div>
              {tasaInvalida && (
                <p className="mt-1 text-xs text-negativo">
                  Escribe un porcentaje entre 0 y 200, por ejemplo 13.5.
                </p>
              )}
            </Campo>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Monto de cada pago" requerido error={avisoMonto(formulario.pagoCentavos)}>
              <CampoMonto
                valorCentavos={formulario.pagoCentavos}
                onCambio={(centavos) =>
                  setFormulario({ ...formulario, pagoCentavos: centavos })
                }
              />
              {consultaSimulacion.data && (
                <p className="mt-1.5 text-xs text-suave">
                  Con esa tasa y plazo, el pago sería{" "}
                  <button
                    type="button"
                    className="pulsable-texto font-medium text-acento underline underline-offset-2"
                    onClick={() =>
                      setFormulario({
                        ...formulario,
                        pagoCentavos:
                          consultaSimulacion.data.pago_sugerido_centavos,
                      })
                    }
                  >
                    {formatearMoneda(consultaSimulacion.data.pago_sugerido_centavos)}
                  </button>
                  . Usa el que te cobran de verdad.
                </p>
              )}
            </Campo>
            <Campo
              etiqueta="Periodicidad"
              requerido
              agrupa
              ayuda={
                formulario.periodicidad === "quincenal"
                  ? "24 pagos al año."
                  : "12 pagos al año."
              }
            >
              <ControlSegmentado<PeriodicidadCredito>
                etiqueta="Periodicidad"
                extendido
                valor={formulario.periodicidad}
                onCambio={(periodicidad) => setFormulario({ ...formulario, periodicidad })}
                opciones={[
                  { valor: "quincenal", texto: "Quincenal" },
                  { valor: "mensual", texto: "Mensual" },
                ]}
              />
            </Campo>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Campo
              error={formulario.fechaPrimerPago === "" ? AVISOS.fecha : null}
              etiqueta="Fecha del primer pago"
              requerido
              ayuda="La original del crédito, no la del próximo pago."
            >
              <input
                type="date"
                className={CLASES_ENTRADA}
                value={formulario.fechaPrimerPago}
                onChange={(evento) =>
                  setFormulario({ ...formulario, fechaPrimerPago: evento.target.value })
                }
              />
            </Campo>
            <Campo
              error={avisoDia(formulario.diaPago1)}
              etiqueta={
                formulario.periodicidad === "quincenal"
                  ? "Primer día de pago"
                  : "Día de pago"
              }
              requerido
              ayuda="Si eliges 31, en meses más cortos se ajusta al último día."
            >
              <input
                type="number"
                min={1}
                max={31}
                className={CLASES_ENTRADA}
                value={formulario.diaPago1}
                onChange={(evento) =>
                  setFormulario({ ...formulario, diaPago1: Number(evento.target.value) })
                }
              />
            </Campo>
            {formulario.periodicidad === "quincenal" && (
              <Campo etiqueta="Segundo día de pago" requerido error={avisoDia(formulario.diaPago2) ?? (formulario.diaPago2 === formulario.diaPago1 ? AVISOS.diaRepetido : null)}>
                <input
                  type="number"
                  min={1}
                  max={31}
                  className={CLASES_ENTRADA}
                  value={formulario.diaPago2}
                  onChange={(evento) =>
                    setFormulario({
                      ...formulario,
                      diaPago2: Number(evento.target.value),
                    })
                  }
                />
              </Campo>
            )}
          </div>

          <Campo etiqueta="Forma de pago" requerido>
            <select
              className={CLASES_ENTRADA}
              value={formulario.formaPago}
              onChange={(evento) =>
                setFormulario({
                  ...formulario,
                  formaPago: evento.target.value as FormaPagoCredito,
                })
              }
            >
              {FORMAS_PAGO.map((forma) => (
                <option key={forma.valor} value={forma.valor}>
                  {forma.texto}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-suave">
              {FORMAS_PAGO.find((f) => f.valor === formulario.formaPago)?.ayuda}
            </p>
          </Campo>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo
              error={formulario.pagosRealizados >= 0 && formulario.pagosRealizados < formulario.numPagos ? null : "Tienen que ser menos que el número de pagos."}
              etiqueta="Pagos ya realizados"
              ayuda="Para créditos que ya venías pagando. Déjalo en 0 si es nuevo."
            >
              <input
                type="number"
                min={0}
                max={Math.max(0, formulario.numPagos - 1)}
                className={CLASES_ENTRADA}
                value={formulario.pagosRealizados}
                onChange={(evento) =>
                  setFormulario({
                    ...formulario,
                    pagosRealizados: Number(evento.target.value),
                  })
                }
              />
            </Campo>
            <Campo
              etiqueta="Etiqueta"
              ayuda="Solo se usa si el pago cuenta como gasto del mes."
            >
              <select
                className={CLASES_ENTRADA}
                value={formulario.etiquetaId ?? ""}
                onChange={(evento) =>
                  setFormulario({
                    ...formulario,
                    etiquetaId: evento.target.value
                      ? Number(evento.target.value)
                      : null,
                  })
                }
              >
                <option value="">Sin etiqueta</option>
                {etiquetas.map((etiqueta) => (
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
          </div>

          <CampoCuenta
            etiqueta="Cuenta de pago habitual"
            valor={formulario.cuentaPagoId}
            onCambio={(cuentaId) => setFormulario({ ...formulario, cuentaPagoId: cuentaId })}
            cuentas={cuentas}
          />

          {formulario.pagoCentavos !== null && formulario.montoCentavos !== null && (
            <div className="rounded-lg bg-control px-4 py-3 text-sm">
              <p>
                Pagarás en total{" "}
                <span className="cifra font-semibold">
                  {formatearMoneda(formulario.pagoCentavos * formulario.numPagos)}
                </span>{" "}
                por un crédito de{" "}
                <span className="cifra font-semibold">
                  {formatearMoneda(formulario.montoCentavos)}
                </span>
                .
              </p>
              {formulario.pagoCentavos * formulario.numPagos >
                formulario.montoCentavos && (
                <p className="mt-1 text-suave">
                  Son{" "}
                  <span className="cifra">
                    {formatearMoneda(
                      formulario.pagoCentavos * formulario.numPagos -
                        formulario.montoCentavos,
                    )}
                  </span>{" "}
                  de intereses.
                </p>
              )}
              {formulario.pagosRealizados > 0 && (
                <p className="mt-1 text-suave">
                  Quedarían {formulario.numPagos - formulario.pagosRealizados} pagos
                  pendientes.
                </p>
              )}
            </div>
          )}

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={!valido || crear.isPending}
              onClick={() => crear.mutate()}
            >
              {crear.isPending ? "Guardando…" : "Registrar crédito"}
            </Boton>
          </div>
        </div>
      </Modal>

      {/* ------------------------------------------- detalle y amortización */}
      <Modal
        abierto={detalle !== null}
        titulo={detalle?.descripcion ?? "Crédito"}
        onCerrar={() => setDetalle(null)}
        ancho="max-w-4xl"
      >
        {detalle && (
          <div className="grid gap-4">
            {alternarPago.isError && <MensajeError error={alternarPago.error} />}
            {marcarAtrasados.isError && <MensajeError error={marcarAtrasados.error} />}

            <dl className="grid grid-cols-2 gap-4 rounded-lg bg-control p-4 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-suave">Monto del crédito</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.monto_original_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">
                  Pago {detalle.periodicidad === "quincenal" ? "quincenal" : "mensual"}
                </dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.pago_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Saldo pendiente</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.saldo_pendiente_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Liquidación</dt>
                <dd className="text-sm font-semibold">
                  {formatearFecha(detalle.fecha_liquidacion)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Tasa</dt>
                <dd className="text-sm font-semibold">
                  {formatearTasa(detalle.tasa_anual_bps)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Intereses del crédito</dt>
                <dd className="cifra text-sm font-semibold">
                  {formatearMoneda(detalle.interes_total_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Capital que debes</dt>
                <dd className="cifra text-sm font-semibold">
                  {detalle.capital_pendiente_centavos === null
                    ? "—"
                    : formatearMoneda(detalle.capital_pendiente_centavos)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-suave">Cuenta como gasto</dt>
                <dd className="text-sm font-semibold">
                  {detalle.descuenta_de_nomina
                    ? "No, se descuenta de tu nómina"
                    : "Sí"}
                </dd>
                {detalle.descuenta_de_nomina && (
                  <dd className="mt-1 text-xs font-normal text-suave">
                    Tu sueldo ya llega neto, así que contarlo otra vez inflaría tus
                    gastos del mes.
                  </dd>
                )}
              </div>
            </dl>

            {detalle.tasa_anual_bps === null && (
              <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
                No capturaste la tasa de este crédito. Sin ella no se puede repartir
                el pago entre capital e interés, así que esas columnas y el saldo
                aparecen como «—».
              </p>
            )}

            {detalle.abonos.length > 0 && (
              <section aria-labelledby="titulo-abonos">
                <h3 id="titulo-abonos" className="mb-1.5 text-sm font-semibold">
                  Abonos a capital
                </h3>
                <ul className="divide-y divide-borde border-y border-borde">
                  {detalle.abonos.map((abono, indice) => (
                    <li
                      key={abono.id}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
                    >
                      <span>{formatearFecha(abono.fecha)}</span>
                      <span className="text-suave">
                        {abono.modo === "reducir_plazo"
                          ? "Reducir plazo"
                          : "Reducir mensualidad"}
                      </span>
                      <span className="cifra ml-auto font-medium">
                        {formatearMoneda(abono.monto_centavos)}
                      </span>
                      {/* Solo el último y con el crédito activo: borrar uno de en
                          medio dejaría un calendario que ya no corresponde a los
                          siguientes. */}
                      {detalle.estado === "activo" && indice === detalle.abonos.length - 1 && (
                        <Boton
                          variante="discreto"
                          deshabilitado={borrarUltimoAbono.isPending}
                          onClick={() => setAbonoABorrar(abono)}
                        >
                          Eliminar abono
                        </Boton>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {pagosAtrasados.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-atencion-suave px-4 py-2.5 text-sm">
                <p className="text-atencion">
                  {pagosAtrasados.length === 1
                    ? "Tienes 1 pago cuya fecha ya pasó y sigue sin marcarse. Márcalo abajo para que el saldo quede al día."
                    : `Tienes ${pagosAtrasados.length} pagos cuya fecha ya pasó y siguen sin marcarse. Márcalos abajo para que el saldo quede al día.`}
                </p>
                <Boton
                  variante="secundario"
                  className="px-2.5 py-1 text-xs"
                  deshabilitado={marcarAtrasados.isPending}
                  onClick={() => setConfirmarAtrasados(true)}
                >
                  Marcar pagados los atrasados
                </Boton>
              </div>
            )}

            <Tabla
              desplazable
              columnas={[
                { titulo: "#" },
                { titulo: "Fecha" },
                { titulo: "Pago", numerica: true },
                { titulo: "Capital", numerica: true },
                { titulo: "Interés", numerica: true },
                { titulo: "Saldo", numerica: true },
                { titulo: "Estado" },
                { titulo: "Acciones", soloLectores: true },
              ]}
            >
              {detalle.pagos.map((pago) => (
                    <tr key={pago.id} className="border-b border-borde last:border-0">
                      <td className="px-3 py-2 text-suave">{pago.numero}</td>
                      <td className="px-3 py-2">
                        {formatearFecha(pago.fecha_programada)}
                      </td>
                      <td className="cifra px-3 py-2 text-right font-medium">
                        {formatearMoneda(pago.monto_centavos)}
                      </td>
                      <td className="cifra px-3 py-2 text-right text-suave">
                        {pago.capital_centavos === null
                          ? "—"
                          : formatearMoneda(pago.capital_centavos)}
                      </td>
                      <td className="cifra px-3 py-2 text-right text-suave">
                        {pago.interes_centavos === null
                          ? "—"
                          : formatearMoneda(pago.interes_centavos)}
                      </td>
                      <td className="cifra px-3 py-2 text-right text-suave">
                        {pago.saldo_despues_centavos === null
                          ? "—"
                          : formatearMoneda(pago.saldo_despues_centavos)}
                      </td>
                      <td className="px-3 py-2">
                        <Insignia tono={pago.pagado ? "positivo" : "neutro"}>
                          {pago.pagado ? "Pagado" : "Pendiente"}
                        </Insignia>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Boton
                          variante="discreto"
                          deshabilitado={alternarPago.isPending}
                          onClick={() =>
                            pago.pagado
                              ? alternarPago.mutate({ id: pago.id, fecha: null })
                              : abrirPago(pago)
                          }
                        >
                          {pago.pagado ? "Deshacer" : "Marcar pagado"}
                        </Boton>
                      </td>
                </tr>
              ))}
            </Tabla>

            {detalle.estado === "activo" && detalle.tasa_anual_bps === null && (
              <p className="text-xs text-suave">
                Sin tasa no se puede recalcular el calendario
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              {/* Lo destructivo va a la izquierda y aparte, como en las hojas de
                  macOS: la mano no llega a él por inercia buscando la principal. */}
              <Boton
                variante="peligro"
                className="mr-auto"
                onClick={() => setAEliminar(detalle)}
              >
                Eliminar crédito
              </Boton>
              <Boton onClick={() => abrirEdicion(detalle)}>Editar datos</Boton>
              {detalle.estado === "activo" && detalle.tasa_anual_bps !== null && (
                <Boton onClick={() => setAAbonar(detalle)}>Abonar a capital</Boton>
              )}
              {detalle.estado === "activo" && (
                <Boton variante="principal" onClick={() => setALiquidar(detalle)}>
                  Liquidar por anticipado
                </Boton>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ------------------------------------------------- edición de datos */}
      <Modal
        abierto={aEditar !== null}
        titulo={aEditar ? `Editar «${aEditar.descripcion}»` : "Editar el crédito"}
        onCerrar={() => setAEditar(null)}
      >
        {aEditar && (
          <div className="grid gap-4">
            {editar.isError && <MensajeError error={editar.error} />}

            <p className="text-sm text-suave">
              Solo se corrigen los datos descriptivos. El monto, el plazo, las fechas,
              la tasa, el tipo y la forma de pago no se pueden cambiar porque el
              calendario ya tiene pagos marcados y rehacerlo los borraría. Si alguno de esos quedó mal
              capturado, elimina el crédito y regístralo de nuevo.
            </p>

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

            <Campo etiqueta="Institución" ayuda="Déjala vacía si no quieres registrarla.">
              <input
                type="text"
                maxLength={120}
                placeholder="Ej. Banco Ficticio"
                className={CLASES_ENTRADA}
                value={edicion.institucion}
                onChange={(evento) =>
                  setEdicion({ ...edicion, institucion: evento.target.value })
                }
              />
            </Campo>

            <Campo
              etiqueta="Etiqueta"
              ayuda="Solo se usa si el pago cuenta como gasto del mes."
            >
              <select
                className={CLASES_ENTRADA}
                value={edicion.etiquetaId ?? ""}
                onChange={(evento) =>
                  setEdicion({
                    ...edicion,
                    etiquetaId: evento.target.value
                      ? Number(evento.target.value)
                      : null,
                  })
                }
              >
                <option value="">Sin etiqueta</option>
                {etiquetas.map((etiqueta) => (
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

            <CampoCuenta
              etiqueta="Cuenta de pago habitual"
              valor={edicion.cuentaPagoId}
              onCambio={(cuentaId) => setEdicion({ ...edicion, cuentaPagoId: cuentaId })}
              cuentas={cuentas}
            />

            <div className="mt-2 flex justify-end gap-2">
              <Boton deshabilitado={editar.isPending} onClick={() => setAEditar(null)}>
                Cancelar
              </Boton>
              <Boton
                variante="principal"
                deshabilitado={edicion.descripcion.trim() === "" || editar.isPending}
                onClick={() => editar.mutate(aEditar)}
              >
                {editar.isPending ? "Guardando…" : "Guardar cambios"}
              </Boton>
            </div>
          </div>
        )}
      </Modal>

      <DialogoAbonoCapital
        credito={aAbonar}
        alAbonar={(credito) => {
          invalidar();
          setAAbonar(null);
          setDetalle(credito);
        }}
        alCancelar={() => setAAbonar(null)}
      />

      <DialogoConfirmacion
        abierto={abonoABorrar !== null && detalle !== null}
        titulo="Eliminar el abono"
        mensaje={
          abonoABorrar
            ? `¿Eliminar el abono de ${formatearMoneda(abonoABorrar.monto_centavos)} del ${formatearFecha(
                abonoABorrar.fecha,
              )}? El calendario vuelve a como estaba antes.`
            : ""
        }
        detalle={
          borrarUltimoAbono.isError ? (
            <MensajeError error={borrarUltimoAbono.error} />
          ) : undefined
        }
        textoConfirmar="Eliminar"
        procesando={borrarUltimoAbono.isPending}
        onCancelar={() => {
          borrarUltimoAbono.reset();
          setAbonoABorrar(null);
        }}
        onConfirmar={() => detalle && borrarUltimoAbono.mutate(detalle)}
      />

      <DialogoFechaDePago
        abierto={aPagar !== null}
        fechaProgramada={aPagar?.fecha_programada ?? ""}
        alConfirmar={(fecha) =>
          aPagar &&
          alternarPago.mutate({
            id: aPagar.id,
            fecha,
            // Sin cuentas activas el campo no se pinta: se omite y el servidor decide.
            ...(pagoConCuenta && hayCuentas ? { cuenta: cuentaDelPago } : {}),
          })
        }
        alCancelar={() => setAPagar(null)}
        pendiente={alternarPago.isPending}
        campoExtra={
          pagoConCuenta && (
            <CampoCuenta
              etiqueta="Cuenta de la que salió el pago"
              valor={cuentaDelPago}
              onCambio={(cuentaId) => {
                setCuentaDelPagoElegida(cuentaId);
                setCuentaDelPagoTocada(true);
              }}
              cuentas={cuentas}
            />
          )
        }
      />

      <DialogoConfirmacion
        abierto={confirmarAtrasados && detalle !== null}
        titulo="Marcar pagados los atrasados"
        peligroso={false}
        textoConfirmar="Marcar pagados"
        mensaje={`Se marcarán como hechos ${plural(pagosAtrasados.length, "pago")} por ${formatearMoneda(
          totalAtrasados,
        )}, cada uno en su fecha programada. Si alguno no se pagó, puedes deshacerlo después en la tabla.`}
        detalle={
          <ul className="max-h-48 overflow-y-auto">
            {pagosAtrasados.map((pago) => (
              <li key={pago.id} className="flex justify-between gap-4 py-0.5">
                <span>{formatearFecha(pago.fecha_programada)}</span>
                <span className="cifra font-medium">
                  {formatearMoneda(pago.monto_centavos)}
                </span>
              </li>
            ))}
          </ul>
        }
        procesando={marcarAtrasados.isPending}
        onCancelar={() => setConfirmarAtrasados(false)}
        onConfirmar={() => detalle && marcarAtrasados.mutate(detalle)}
      />

      <DialogoConfirmacion
        abierto={aLiquidar !== null}
        titulo="Liquidar el crédito por anticipado"
        peligroso={false}
        textoConfirmar="Liquidar"
        mensaje="Todos los pagos pendientes quedarán marcados como hechos y el crédito dejará de aparecer en tus compromisos futuros."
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
        titulo="Eliminar el crédito"
        mensaje="Se eliminará el crédito junto con toda su tabla de pagos. Esta acción no se puede deshacer."
        detalle={
          aEliminar && (
            <div className="flex justify-between gap-4">
              <span>{aEliminar.descripcion}</span>
              <span className="cifra font-medium">
                {formatearMoneda(aEliminar.monto_original_centavos)}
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
