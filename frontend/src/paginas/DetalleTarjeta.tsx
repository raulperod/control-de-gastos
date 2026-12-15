/** Detalle de una tarjeta: movimientos del corte y registro de pagos. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import { cuentasApi, tarjetasApi } from "../api/recursos";
import {
  avisoMonto,
  Boton,
  clasesBoton,
  Campo,
  CLASES_ENLACE_ACCION,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
} from "../componentes/comunes/Basicos";
import { BotonCopiar } from "../componentes/comunes/BotonCopiar";
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { GraficaReparto } from "../componentes/graficas/GraficaReparto";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { ResumenTarjetaCredito } from "../componentes/comunes/ResumenTarjetaCredito";
import { Tabla } from "../componentes/comunes/Tabla";
import type {
  CorteConSaldo,
  DetallePeriodo,
  MovimientoDelPeriodo,
  PagoTarjeta,
} from "../tipos";
import { cuentaPorOmision } from "../utilidades/cuentas";
import { formatearFecha, hoyISO } from "../utilidades/fechas";
import { formatearMoneda, montoParaCopiar } from "../utilidades/moneda";
import { plural } from "../utilidades/texto";

const NOMBRES_TIPO: Record<MovimientoDelPeriodo["tipo"], string> = {
  gasto: "Gasto",
  mensualidad_msi: "Mensualidad MSI",
  pago: "Pago",
};

/** Cuántos cortes por pagar se listan antes de «Ver los N anteriores». */
const CORTES_A_MOSTRAR = 6;

/** Gastos y mensualidades del corte, entremezclados y ordenados por fecha. */
function movimientosDelPeriodo(periodo: DetallePeriodo): MovimientoDelPeriodo[] {
  return [...periodo.gastos, ...periodo.mensualidades].sort((a, b) =>
    a.fecha.localeCompare(b.fecha),
  );
}

/**
 * Lo que compone un corte, renglón por renglón.
 *
 * Cierra con el total, que es exactamente lo que ese corte demanda: gastos
 * sueltos, gastos fijos ya confirmados y mensualidades MSI cargadas a él.
 */
function TablaDelPeriodo({
  datos,
  etiquetaTotal,
  total,
}: {
  datos: DetallePeriodo;
  etiquetaTotal: string;
  /** El pie. Se pasa desde fuera porque «lo que facturó el corte» y «lo que hay
      que pagar» son cifras distintas y solo el resumen conoce la segunda. */
  total: number;
}) {
  return (
    <Tabla
      columnas={[
        { titulo: "Fecha" },
        { titulo: "Descripción" },
        { titulo: "Tipo" },
        { titulo: "Monto", numerica: true },
      ]}
      pie={
        <tr className="border-t border-borde">
          <td colSpan={3} className="pt-3 text-sm font-medium">
            {etiquetaTotal}
          </td>
          <td className="cifra pt-3 text-right text-base font-semibold">
            {formatearMoneda(total)}
          </td>
        </tr>
      }
    >
      {movimientosDelPeriodo(datos).map((movimiento) => (
        <tr
          key={`${movimiento.tipo}-${movimiento.referencia_id}`}
          className="border-b border-borde last:border-0"
        >
          <td className="py-2.5 pr-3 whitespace-nowrap text-suave">
            {formatearFecha(movimiento.fecha)}
          </td>
          <td className="py-2.5 pr-3">{movimiento.descripcion}</td>
          <td className="py-2.5 pr-3">
            <Insignia
              tono={movimiento.tipo === "mensualidad_msi" ? "acento" : "neutro"}
            >
              {movimiento.es_recurrente
                ? "Gasto fijo"
                : NOMBRES_TIPO[movimiento.tipo]}
            </Insignia>
          </td>
          <td className="cifra py-2.5 text-right font-medium whitespace-nowrap">
            {formatearMoneda(movimiento.monto_centavos)}
          </td>
        </tr>
      ))}
    </Tabla>
  );
}

/** Los cortes cuya fecha de pago ya pasó sin un pago registrado, del más antiguo al más reciente. */
function cortesSinRegistrar(cortes: CorteConSaldo[]): CorteConSaldo[] {
  return cortes
    .filter((corte) => corte.vencido)
    .sort((a, b) => a.fecha_corte.localeCompare(b.fecha_corte));
}

/**
 * Los cortes cerrados que deben algo, cada uno con su «Pagar».
 *
 * Con muchos cortes sin registrar la lista empujaba todo lo demás fuera de la
 * pantalla: se muestran los más recientes y los anteriores se despliegan aquí.
 * Quien lo usa le pone `key` con la tarjeta, para que al pasar a otra vuelva a
 * plegarse.
 */
function CortesPorPagar({
  cortes,
  onPagar,
  onPagarAtrasados,
}: {
  cortes: CorteConSaldo[];
  onPagar: (corte: CorteConSaldo) => void;
  onPagarAtrasados: () => void;
}) {
  const [verAnteriores, setVerAnteriores] = useState(false);
  const ordenados = [...cortes].sort((a, b) => a.fecha_corte.localeCompare(b.fecha_corte));
  const visibles = verAnteriores ? ordenados : ordenados.slice(-CORTES_A_MOSTRAR);
  const anteriores = ordenados.length - visibles.length;
  const sinRegistrar = cortesSinRegistrar(cortes).length;
  return (
    <>
      {sinRegistrar > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-atencion-suave px-4 py-2.5 text-sm">
          <span className="text-atencion">
            {sinRegistrar === 1
              ? "1 corte pasó su fecha de pago sin registrarse."
              : `${sinRegistrar} cortes pasaron su fecha de pago sin registrarse.`}{" "}
            Si ya pagaste en el banco, regístralo en un solo pago.
          </span>
          <Boton
            variante="secundario"
            className="px-2.5 py-1 text-xs"
            onClick={onPagarAtrasados}
          >
            Registrar pagos atrasados
          </Boton>
        </div>
      )}
      {anteriores > 0 && (
        <button
          type="button"
          className={`${CLASES_ENLACE_ACCION} mb-1 text-sm`}
          onClick={() => setVerAnteriores(true)}
        >
          {anteriores === 1 ? "Ver el anterior" : `Ver los ${anteriores} anteriores`}
        </button>
      )}
      <ul className="-mb-2">
        {visibles.map((corte) => (
          <li
            key={corte.fecha_corte}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-borde-suave py-2 last:border-0"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span>
                Corte del {formatearFecha(corte.fecha_corte)} ·{" "}
                {corte.vencido ? "pasó la fecha de pago el" : "se paga antes del"}{" "}
                {formatearFecha(corte.fecha_limite_pago)}
              </span>
              {/* No se afirma una deuda: casi siempre ya se pagó en el banco y
                  falta registrarlo. */}
              {corte.vencido && <Insignia tono="atencion">Sin registrar</Insignia>}
            </span>
            <span className="flex items-center gap-3">
              <span className="cifra font-medium text-texto">
                {formatearMoneda(corte.saldo_centavos)}
              </span>
              <BotonCopiar
                texto={montoParaCopiar(corte.saldo_centavos)}
                etiqueta={`Copiar el monto del corte del ${formatearFecha(corte.fecha_corte)}`}
              />
              <Boton
                variante="secundario"
                className="px-2.5 py-1 text-xs"
                aria-label={`Pagar el corte del ${formatearFecha(corte.fecha_corte)}`}
                onClick={() => onPagar(corte)}
              >
                Pagar
              </Boton>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function DetalleTarjeta() {
  const { id } = useParams();
  const tarjetaId = Number(id);
  const clienteConsultas = useQueryClient();

  const [pagoAbierto, setPagoAbierto] = useState(false);
  const [fechaPago, setFechaPago] = useState(hoyISO());
  const [montoPago, setMontoPago] = useState<number | null>(null);
  const [notaPago, setNotaPago] = useState("");
  const [marcarMensualidades, setMarcarMensualidades] = useState(true);
  const [pagoAEliminar, setPagoAEliminar] = useState<PagoTarjeta | null>(null);
  // Corte concreto que se está saldando, si el pago salió del desglose.
  const [corteAPagar, setCorteAPagar] = useState<CorteConSaldo | null>(null);
  // Cortes sin registrar que se saldan juntos, si el pago salió de «Registrar
  // pagos atrasados». Se fija al abrir: editar el monto o la fecha no lo mueve.
  const [atrasados, setAtrasados] = useState<CorteConSaldo[] | null>(null);
  // Lo que la persona eligió en «Cuenta»; solo vale si `cuentaTocada`. Mientras
  // no toque el campo, la cuenta sigue a la habitual de la tarjeta.
  const [cuentaElegida, setCuentaElegida] = useState<number | null>(null);
  const [cuentaTocada, setCuentaTocada] = useState(false);

  const consultaResumen = useQuery({
    queryKey: ["tarjetas", "resumen", tarjetaId],
    queryFn: () => tarjetasApi.resumen(tarjetaId),
    enabled: Number.isFinite(tarjetaId),
  });

  const fechaCorte = consultaResumen.data?.fecha_corte_actual;

  const consultaPeriodo = useQuery({
    queryKey: ["tarjetas", tarjetaId, "periodo", fechaCorte],
    queryFn: () => tarjetasApi.detallePeriodo(tarjetaId, fechaCorte as string),
    enabled: Boolean(fechaCorte),
  });

  // El corte anterior se consulta con la misma ruta: así se ve qué se facturó en
  // el estado de cuenta que ya cerró, que es de donde sale el saldo pendiente.
  const corteAnterior = consultaResumen.data?.fecha_corte_anterior;

  const consultaPeriodoAnterior = useQuery({
    queryKey: ["tarjetas", tarjetaId, "periodo", corteAnterior],
    queryFn: () => tarjetasApi.detallePeriodo(tarjetaId, corteAnterior as string),
    enabled: Boolean(corteAnterior),
  });

  const consultaPagos = useQuery({
    queryKey: ["tarjetas", tarjetaId, "pagos"],
    queryFn: () => tarjetasApi.listarPagos(tarjetaId),
    enabled: Number.isFinite(tarjetaId),
  });

  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];
  const hayCuentas = cuentas.some((cuenta) => cuenta.activa);
  const cuentaDelPago = cuentaTocada
    ? cuentaElegida
    : cuentaPorOmision("pago_tarjeta", cuentas, consultaResumen.data?.tarjeta.cuenta_pago_id);

  const porEtiqueta = consultaPeriodo.data?.por_etiqueta ?? [];

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["msi"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // El gasto de cada etiqueta en Presupuestos cuelga de los cortes y las MSI.
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
    // Lo que sale o entra de una cuenta mueve su saldo y, en una de ahorro, su
    // rendimiento: sin esto, Cuentas seguiría con la cifra anterior 30 s.
    clienteConsultas.invalidateQueries({ queryKey: ["cuentas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
  };

  const registrarPago = useMutation({
    mutationFn: () =>
      tarjetasApi.registrarPago(tarjetaId, {
        fecha: fechaPago,
        monto_centavos: montoPago ?? 0,
        nota: notaPago.trim(),
        // Sin cuentas activas el campo no se pinta: se omite y el servidor decide.
        ...(hayCuentas ? { cuenta_id: cuentaDelPago } : {}),
        ...(atrasados
          ? // El servidor rechaza combinar la fecha límite con un corte concreto.
            {
              marcar_mensualidades_hasta: marcarMensualidades
                ? atrasados[atrasados.length - 1].fecha_corte
                : null,
            }
          : {
              marcar_mensualidades_del_corte: marcarMensualidades,
              // Al pagar un corte concreto se dice cuál: si no, el servidor lo
              // deduce de la fecha del pago y marcaría las del corte equivocado.
              fecha_corte: corteAPagar?.fecha_corte ?? null,
            }),
      }),
    onSuccess: () => {
      invalidar();
      setPagoAbierto(false);
      setMontoPago(null);
      setNotaPago("");
    },
  });

  const eliminarPago = useMutation({
    mutationFn: (pagoId: number) => tarjetasApi.eliminarPago(pagoId),
    onSuccess: () => {
      invalidar();
      setPagoAEliminar(null);
    },
  });

  /**
   * Abre el registro de pago. Con un corte, lo deja listo para saldar ese;
   * sin él, para el corte en curso.
   */
  function abrirPago(corte: CorteConSaldo | null = null) {
    setCorteAPagar(corte);
    setAtrasados(null);
    setCuentaTocada(false);
    setFechaPago(hoyISO());
    setMontoPago(
      corte
        ? corte.saldo_centavos
        : (consultaResumen.data?.pago_para_no_generar_intereses_centavos ?? null),
    );
    setNotaPago(
      corte ? `Pago del corte del ${formatearFecha(corte.fecha_corte)}` : "",
    );
    setMarcarMensualidades(true);
    registrarPago.reset();
    setPagoAbierto(true);
  }

  /**
   * Abre el registro de un solo pago por todos los cortes sin registrar. Basta
   * uno: el servidor reparte los pagos primero al corte más antiguo.
   */
  function abrirPagoAtrasado() {
    const cortes = cortesSinRegistrar(consultaResumen.data?.cortes_pendientes ?? []);
    if (cortes.length === 0) return;
    const ultimo = cortes[cortes.length - 1];
    setCorteAPagar(null);
    setAtrasados(cortes);
    setCuentaTocada(false);
    setFechaPago(hoyISO());
    setMontoPago(cortes.reduce((suma, corte) => suma + corte.saldo_centavos, 0));
    setNotaPago(`Pagos atrasados hasta el corte del ${formatearFecha(ultimo.fecha_corte)}`);
    setMarcarMensualidades(true);
    registrarPago.reset();
    setPagoAbierto(true);
  }

  // «Registrar pago» en la lista de tarjetas llega aquí con `?pagar`: el diálogo
  // se abre solo, con el mismo monto que mostraba la ficha (el primer corte
  // cerrado que aún no vence), y el parámetro se quita para que recargar o volver
  // atrás no lo reabra. Los demás parámetros se conservan.
  const [parametros, setParametros] = useSearchParams();
  const resumenCargado = consultaResumen.data;
  // La última versión de `abrirPago`: como dependencia, la función nueva de cada
  // render volvería a correr el efecto.
  const abrirPagoVigente = useRef(abrirPago);
  abrirPagoVigente.current = abrirPago;
  // React Router quita `pagar` como transición: hasta que llega, `parametros` lo
  // sigue trayendo y un resumen recargado volvería a abrir el pago.
  const pagoAtendido = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (!parametros.has("pagar") || !resumenCargado || pagoAtendido.current === parametros) return;
    pagoAtendido.current = parametros;
    const aTiempo = [...resumenCargado.cortes_pendientes]
      .filter((corte) => !corte.vencido)
      .sort((a, b) => a.fecha_corte.localeCompare(b.fecha_corte))[0];
    abrirPagoVigente.current(aTiempo ?? null);
    setParametros(
      (actuales) => {
        const nuevos = new URLSearchParams(actuales);
        nuevos.delete("pagar");
        return nuevos;
      },
      { replace: true },
    );
  }, [parametros, setParametros, resumenCargado]);

  const hoy = hoyISO();

  if (!Number.isFinite(tarjetaId)) {
    return <MensajeError error={new Error("No encontramos esta tarjeta. Vuelve a Tarjetas y elígela de la lista.")} />;
  }

  return (
    <>
      <EncabezadoPagina
        titulo={consultaResumen.data?.tarjeta.alias ?? "Tarjeta"}
        descripcion="Movimientos del periodo en curso y pagos registrados."
        acciones={
          <>
            <Link to="/tarjetas" className={clasesBoton()}>
              Volver a tarjetas
            </Link>
            <Link to={`/msi?nueva=${tarjetaId}`} className={clasesBoton()}>
              Nueva compra a MSI
            </Link>
            <Boton
              variante="principal"
              onClick={() => abrirPago()}
              deshabilitado={!consultaResumen.data}
            >
              Registrar pago
            </Boton>
          </>
        }
      />

      <EstadoConsulta consulta={consultaResumen}>
        {(resumen) => (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="lg:col-span-1">
            <ResumenTarjetaCredito resumen={resumen} conEnlace={false} />
          </div>

          <div className="grid gap-5 lg:col-span-2">
            {/* Lo que hay que pagar va primero: estaba al final, debajo del corte
                en curso, que vence después. Cada corte con su «Pagar». */}
            {resumen.cortes_pendientes.length > 0 && (
              <Panel
                titulo="Cortes por pagar"
                accion={
                  <span className="cifra text-sm font-semibold">
                    {formatearMoneda(resumen.saldo_corte_anterior_centavos)}
                  </span>
                }
              >
                <CortesPorPagar
                  key={tarjetaId}
                  cortes={resumen.cortes_pendientes}
                  onPagar={abrirPago}
                  onPagarAtrasados={abrirPagoAtrasado}
                />
              </Panel>
            )}

            <Panel
              titulo={`Corte en curso · cierra el ${formatearFecha(
                resumen.fecha_corte_actual,
              )}`}
              accion={
                <span className="text-xs text-suave">
                  Desde el {formatearFecha(resumen.inicio_periodo)}
                </span>
              }
            >
              <EstadoConsulta
                consulta={consultaPeriodo}
                estaVacio={(datos) => movimientosDelPeriodo(datos).length === 0}
                vacio={
                  <EstadoVacio
                    titulo="Sin movimientos en este periodo"
                    descripcion="Los gastos que registres con esta tarjeta aparecerán aquí, junto con las mensualidades de tus compras a meses sin intereses y los gastos fijos que confirmes."
                  />
                }
              >
                {(datos) => (
                  <TablaDelPeriodo
                    datos={datos}
                    etiquetaTotal="Pago para no generar intereses"
                    // Del resumen, no del periodo: descuenta lo pagado de más solo
                    // si ya no queda deuda de cortes cerrados.
                    total={resumen.pago_para_no_generar_intereses_centavos}
                  />
                )}
              </EstadoConsulta>
            </Panel>

            {/* Solo aparece cuando hay algo que repartir: el panel ya avisa arriba
                si el corte no tuvo movimientos, y repetirlo con una gráfica vacía no
                añadiría nada. */}
            {porEtiqueta.length > 0 && (
              <Panel
                titulo={`En qué se fue el corte que cierra el ${formatearFecha(
                  resumen.fecha_corte_actual,
                )}`}
              >
                <GraficaReparto datos={porEtiqueta} />
              </Panel>
            )}

            <Panel
              titulo={`Corte anterior · cerró el ${formatearFecha(
                resumen.fecha_corte_anterior,
              )}`}
              accion={
                <span className="text-xs text-suave">
                  Se pagaba antes del{" "}
                  {formatearFecha(resumen.fecha_limite_pago_anterior)}
                </span>
              }
            >
              <EstadoConsulta
                consulta={consultaPeriodoAnterior}
                estaVacio={(datos) => movimientosDelPeriodo(datos).length === 0}
                vacio={
                  <EstadoVacio
                    titulo="Ese corte no tuvo movimientos"
                    descripcion="No se cargó nada a esta tarjeta en el periodo anterior."
                  />
                }
              >
                {(datos) => (
                  <>
                    <TablaDelPeriodo
                      datos={datos}
                      etiquetaTotal="Se facturó en ese corte"
                      total={datos.total_cargado_centavos}
                    />
                    {/* El total de arriba es lo que ese corte demandó. Lo que aún se
                        debe es otra cosa: descuenta los pagos hechos después, que
                        caen ya en el periodo siguiente. */}
                    <p className="mt-3 text-sm text-suave">
                      {resumen.saldo_corte_anterior_centavos > 0
                        ? "Lo que sigue debiéndose de los cortes cerrados está arriba, en «Cortes por pagar»."
                        : "Los cortes ya cerrados están saldados."}
                    </p>
                  </>
                )}
              </EstadoConsulta>
            </Panel>

            <Panel titulo="Pagos registrados">
              <EstadoConsulta
                consulta={consultaPagos}
                estaVacio={(pagos) => pagos.length === 0}
                vacio={
                  <EstadoVacio
                    titulo="Todavía no registras pagos"
                    descripcion="Cuando pagues tu tarjeta, regístralo aquí y se descuenta de su corte."
                  />
                }
              >
                {(pagos) => (
                <ul className="divide-y divide-borde">
                  {pagos.map((pago) => (
                    <li
                      key={pago.id}
                      className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {formatearFecha(pago.fecha)} · {formatearMoneda(pago.monto_centavos)}
                        </p>
                        <p className="text-xs text-suave">
                          {pago.nota || "Sin nota"}
                          {pago.mensualidades_cubiertas > 0 &&
                            ` · cubrió ${plural(pago.mensualidades_cubiertas, "mensualidad")} MSI`}
                        </p>
                      </div>
                      <Boton
                        variante="borrar"
                        aria-label={`Eliminar el pago del ${formatearFecha(pago.fecha)} por ${formatearMoneda(pago.monto_centavos)}`}
                        onClick={() => setPagoAEliminar(pago)}
                      >
                        Eliminar
                      </Boton>
                    </li>
                  ))}
                </ul>
                )}
              </EstadoConsulta>
            </Panel>
          </div>
        </div>
        )}
      </EstadoConsulta>

      <Modal
        abierto={pagoAbierto}
        titulo="Registrar pago a la tarjeta"
        onCerrar={() => setPagoAbierto(false)}
      >
        <div className="grid gap-4">
          {registrarPago.isError && <MensajeError error={registrarPago.error} />}

          {atrasados ? (
            <p className="rounded-lg bg-control px-4 py-2.5 text-sm">
              Registras de una vez{" "}
              {atrasados.length === 1
                ? "el corte sin registrar"
                : `los ${atrasados.length} cortes sin registrar`}
              , hasta el del{" "}
              <strong>{formatearFecha(atrasados[atrasados.length - 1].fecha_corte)}</strong>
              , por un total de{" "}
              <span className="cifra font-semibold">
                {formatearMoneda(
                  atrasados.reduce((suma, corte) => suma + corte.saldo_centavos, 0),
                )}
              </span>
              . El pago se aplica primero al corte más antiguo.
            </p>
          ) : corteAPagar ? (
            <p className="rounded-lg bg-control px-4 py-2.5 text-sm">
              Estás saldando el corte del{" "}
              <strong>{formatearFecha(corteAPagar.fecha_corte)}</strong>, que debe{" "}
              <span className="cifra font-semibold">
                {formatearMoneda(corteAPagar.saldo_centavos)}
              </span>
              . Puedes abonar menos y el resto queda pendiente.
            </p>
          ) : (
            consultaResumen.data && (
              <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
                El monto viene precargado con el pago para no generar intereses del
                corte en curso.
                {consultaResumen.data.saldo_corte_anterior_centavos > 0 && (
                  <>
                    {" "}
                    Además arrastras{" "}
                    <span className="cifra font-semibold text-texto">
                      {formatearMoneda(
                        consultaResumen.data.saldo_corte_anterior_centavos,
                      )}
                    </span>{" "}
                    de cortes ya cerrados, que se paga aparte en «Cortes por
                    pagar».
                  </>
                )}
              </p>
            )
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Fecha del pago" requerido>
              {/* Los atrasados ya vencieron: una fecha futura no tiene sentido. */}
              <input
                type="date"
                max={atrasados ? hoy : undefined}
                className={CLASES_ENTRADA}
                value={fechaPago}
                onChange={(evento) => setFechaPago(evento.target.value)}
              />
            </Campo>
            <Campo etiqueta="Monto pagado" requerido error={avisoMonto(montoPago)}>
              <CampoMonto valorCentavos={montoPago} onCambio={setMontoPago} />
            </Campo>
          </div>

          <CampoCuenta
            etiqueta="Cuenta de la que sale el pago"
            valor={cuentaDelPago}
            onCambio={(cuentaId) => {
              setCuentaElegida(cuentaId);
              setCuentaTocada(true);
            }}
            cuentas={cuentas}
          />

          <Campo etiqueta="Nota">
            <input
              type="text"
              maxLength={200}
              placeholder="Ej. pago del corte de junio"
              className={CLASES_ENTRADA}
              value={notaPago}
              onChange={(evento) => setNotaPago(evento.target.value)}
            />
          </Campo>

          <label className="flex items-start gap-2.5 rounded-lg bg-control p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={marcarMensualidades}
              onChange={(evento) => setMarcarMensualidades(evento.target.checked)}
            />
            <span>
              {atrasados
                ? "Marcar como pagadas las mensualidades MSI de esos cortes"
                : "Marcar como pagadas las mensualidades MSI de este corte"}
              <span className="mt-0.5 block text-xs text-suave">
                {atrasados
                  ? `Se marcarán las cargadas a los cortes hasta el del ${formatearFecha(
                      atrasados[atrasados.length - 1].fecha_corte,
                    )}.`
                  : corteAPagar
                    ? `Se marcarán las cargadas al corte del ${formatearFecha(
                        corteAPagar.fecha_corte,
                      )}.`
                    : "Se marcarán las cargadas al último corte anterior a la fecha del pago."}{" "}
                {atrasados
                  ? "Si el monto no alcanza a cubrir lo pendiente de esos cortes, el pago se rechaza y verás cuánto suman."
                  : "Si el monto no alcanza a cubrirlas, el pago se rechaza y verás cuánto suman."}
              </span>
            </span>
          </label>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setPagoAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={
                montoPago === null ||
                montoPago <= 0 ||
                (atrasados !== null && fechaPago > hoy) ||
                registrarPago.isPending
              }
              onClick={() => registrarPago.mutate()}
            >
              {registrarPago.isPending ? "Guardando…" : "Registrar pago"}
            </Boton>
          </div>
        </div>
      </Modal>

      <DialogoConfirmacion
        abierto={pagoAEliminar !== null}
        titulo="Eliminar pago"
        mensaje="Se eliminará el pago y las mensualidades MSI que hubiera marcado volverán a quedar pendientes."
        detalle={
          pagoAEliminar && (
            <div className="flex justify-between gap-4">
              <span>{formatearFecha(pagoAEliminar.fecha)}</span>
              <span className="cifra font-medium">
                {formatearMoneda(pagoAEliminar.monto_centavos)}
              </span>
            </div>
          )
        }
        procesando={eliminarPago.isPending}
        onCancelar={() => setPagoAEliminar(null)}
        onConfirmar={() => pagoAEliminar && eliminarPago.mutate(pagoAEliminar.id)}
      />
    </>
  );
}
