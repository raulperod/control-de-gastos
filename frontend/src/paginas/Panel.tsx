/**
 * Panel principal.
 *
 * Responde, en este orden, a lo que se viene a preguntar: cómo va el mes, qué hay
 * que pagar y qué falta confirmar, cómo están las tarjetas. Lo que se analiza con
 * calma —en qué se va el dinero, cómo evoluciona, presupuestos y metas— va
 * después. Cada sección que resume algo lleva a la pantalla donde se atiende: el
 * Panel informa y manda a actuar, no duplica esas pantallas.
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { sistemaApi } from "../api/recursos";
import { AvisoDeRespaldo } from "../componentes/AvisoDeRespaldo";
import {
  AvisoGuardado,
  BarraProgreso,
  Chevron,
  Cifra,
  CLASES_ENLACE_ACCION,
  clasesBoton,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  Panel as Tarjeta,
} from "../componentes/comunes/Basicos";
import { SelectorDeMes, type Periodo } from "../componentes/comunes/Controles";
import { DesgloseDelGasto } from "../componentes/comunes/DesgloseDelGasto";
import { DesgloseDelIngreso } from "../componentes/comunes/DesgloseDelIngreso";
import { RitmoQuincenal } from "../componentes/comunes/RitmoQuincenal";
import { GraficaCompromisos } from "../componentes/graficas/GraficaCompromisos";
import { GraficaEvolucion } from "../componentes/graficas/GraficaEvolucion";
import { GraficaReparto } from "../componentes/graficas/GraficaReparto";
import { leerAvisoDeActivacion } from "../sesion/avisoDeActivacion";
import type {
  CompromisoCredito,
  CompromisoMensual,
  Dashboard,
  NivelAlerta,
  NivelPresupuesto,
  OcurrenciaPendiente,
  PagoCreditoProximo,
  PagoProximo,
  PuntoEvolucion,
  ResumenTarjeta,
  SaldoDeCuenta,
} from "../tipos";
import { COLOR_SECCION } from "../utilidades/colores";
import {
  formatearFecha,
  formatearFechaLarga,
  nombrePeriodo,
  textoDiasRestantes,
  vencimientoProximoDeTarjeta,
} from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";
import {
  agruparSinRegistrar,
  esSinRegistrar,
  textoDelGrupo,
  type GrupoDePago,
  type GrupoSinRegistrar,
  type PagoPorVenir,
} from "../utilidades/sinRegistrar";

const COLOR_PRESUPUESTO: Record<NivelPresupuesto, string> = {
  normal: "var(--color-positivo)",
  alerta: "var(--color-atencion)",
  excedido: "var(--color-negativo)",
};

const TONO_PRESUPUESTO: Record<NivelPresupuesto, "positivo" | "atencion" | "negativo"> = {
  normal: "positivo",
  alerta: "atencion",
  excedido: "negativo",
};

/** Cuántos pendientes se listan antes de mandar a Fijos y nómina por el resto. */
const PENDIENTES_A_MOSTRAR = 5;

/** Cuántas tarjetas o créditos sin registrar se listan antes de «Ver los N restantes». */
const GRUPOS_SIN_REGISTRAR_A_MOSTRAR = 5;

export default function PanelPrincipal() {
  // `null` es el mes en curso. Guardarlo así, y no como la fecha de hoy, deja que
  // el Panel siga al mes nuevo si la ventana queda abierta de un mes a otro.
  const [periodo, setPeriodo] = useState<Periodo | null>(null);
  const consulta = useQuery({
    queryKey: ["dashboard", periodo],
    queryFn: () => sistemaApi.dashboard(periodo ?? undefined),
    // Al cambiar de mes se queda el anterior en pantalla hasta que llega el
    // nuevo: vaciar la página entera para recargar tres cifras sería un salto.
    placeholderData: keepPreviousData,
  });

  // Se lee en un efecto y no al crear el estado: el modo estricto crea el estado
  // dos veces y la segunda lectura ya encontraría la bandera borrada.
  const [recienActivada, setRecienActivada] = useState(false);
  useEffect(() => {
    if (leerAvisoDeActivacion()) setRecienActivada(true);
  }, []);

  return (
    <>
      {recienActivada && (
        <AvisoGuardado
          className="mb-5"
          mensaje="Verificación en dos pasos activada. Agrega un dispositivo de respaldo en Ajustes."
        />
      )}
      <EstadoConsulta consulta={consulta} textoCarga="Preparando tu panel…">
        {(panel) => <ContenidoDelPanel panel={panel} onPeriodo={setPeriodo} />}
      </EstadoConsulta>
    </>
  );
}

function ContenidoDelPanel({
  panel,
  onPeriodo,
}: {
  panel: Dashboard;
  onPeriodo: (periodo: Periodo) => void;
}) {
  const { resumen } = panel;
  const viendoEsteMes =
    `${resumen.anio}-${String(resumen.mes).padStart(2, "0")}` === panel.hoy.slice(0, 7);

  const pendientes: { ocurrencia: OcurrenciaPendiente; esIngreso: boolean }[] = [
    ...panel.ingresos_pendientes.map((ocurrencia) => ({ ocurrencia, esIngreso: true })),
    ...panel.gastos_pendientes.map((ocurrencia) => ({ ocurrencia, esIngreso: false })),
  ].sort((a, b) => a.ocurrencia.fecha.localeCompare(b.ocurrencia.fecha));

  const pagos = unirPagos(panel.pagos_proximos, panel.pagos_creditos_proximos);
  const sinRegistrar = agruparSinRegistrar(pagos);
  const totalSinRegistrar = sinRegistrar.reduce(
    (suma, grupo) => suma + grupo.total_centavos,
    0,
  );
  // Solo en el mes en curso: de otro mes ya no queda nada por confirmar que
  // cambie sus cifras. Lo que parece ya capturado no se cuenta dos veces.
  const ingresosPorConfirmar = viendoEsteMes
    ? panel.ingresos_pendientes
        .filter((ocurrencia) => ocurrencia.parecido === null)
        .reduce((suma, ocurrencia) => suma + ocurrencia.monto_sugerido_centavos, 0)
    : 0;

  return (
    <>
      <EncabezadoPagina
        titulo="Panel"
        descripcion={`Hoy es ${formatearFechaLarga(panel.hoy)}.`}
        acciones={
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-full min-w-56 sm:w-64">
              <RitmoQuincenal hoy={panel.hoy} />
            </div>
            {/* La acción más frecuente de toda la aplicación, a un clic desde donde
                se abre. Lleva al formulario de Gastos ya abierto. */}
            <Link
              to="/gastos?nuevo"
              className={clasesBoton("principal")}
              aria-keyshortcuts="n"
              title="Nuevo gasto (tecla N)"
            >
              Nuevo gasto
            </Link>
          </div>
        }
      />

      <AvisoDeRespaldo estado={panel.aviso_respaldo} className="mb-5" />

      {/* ------------------------------------------------- resumen del mes */}
      <section aria-labelledby="titulo-resumen" className="mb-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="titulo-resumen" className="text-base font-semibold">
            Resumen del mes
          </h2>
          <SelectorDeMes
            valor={{ anio: resumen.anio, mes: resumen.mes }}
            onCambio={onPeriodo}
          />
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <Tarjeta>
            <h3 className="text-xs font-normal text-suave">Ingresos</h3>
            <p className="mt-1">
              <Cifra monto={resumen.ingresos_centavos} />
            </p>
            {ingresosPorConfirmar > 0 ? (
              // Mientras falte confirmar una quincena, comparar con el mes
              // anterior marcaba en rojo una caída que no existe.
              <p className="mt-1.5 text-xs text-suave">
                Más{" "}
                <span className="cifra font-medium text-texto">
                  {formatearMoneda(ingresosPorConfirmar)}
                </span>{" "}
                por confirmar
              </p>
            ) : (
              <ComparativaMesAnterior
                variacion={resumen.variacion_ingresos_porcentaje}
                anterior={resumen.ingresos_mes_anterior_centavos}
                masEsMejor
              />
            )}
            <DesgloseDelIngreso resumen={resumen} />
          </Tarjeta>

          <Tarjeta>
            <h3 className="text-xs font-normal text-suave">Gastos</h3>
            <p className="mt-1">
              <Cifra monto={resumen.gastos_centavos} />
            </p>
            <ComparativaMesAnterior
              variacion={resumen.variacion_gastos_porcentaje}
              anterior={resumen.gastos_mes_anterior_centavos}
              masEsMejor={false}
            />
            <DesgloseDelGasto resumen={resumen} />
          </Tarjeta>

          <Tarjeta>
            <h3 className="text-xs font-normal text-suave">Balance</h3>
            <p className="mt-1">
              <Cifra monto={resumen.balance_centavos} colorearSigno />
            </p>
            <p className="mt-1.5 text-xs text-suave">
              {resumen.balance_centavos >= 0
                ? viendoEsteMes
                  ? "Vas ahorrando este mes"
                  : "Ese mes ahorraste"
                : viendoEsteMes
                  ? "Llevas más gastos que ingresos"
                  : "Ese mes gastaste más de lo que entró"}
              .
              {/* Un balance verde con pagos sin registrar se leía como «todo
                  bien». No se afirma una deuda: casi siempre ya se pagó en el
                  banco y falta registrarlo. */}
              {viendoEsteMes && totalSinRegistrar > 0 && (
                <>
                  {" "}Además hay{" "}
                  <span className="cifra font-medium text-atencion">
                    {formatearMoneda(totalSinRegistrar)}
                  </span>{" "}
                  en pagos sin registrar.
                </>
              )}
            </p>
          </Tarjeta>
        </div>
      </section>

      {/* ------------------------------------------------ dinero disponible */}
      {panel.cuentas.length > 0 && (
        <DineroDisponible total={panel.dinero_disponible_centavos} cuentas={panel.cuentas} />
      )}

      {/* ------------------------------------------ qué pagar, qué confirmar */}
      <div
        className={`mb-5 grid grid-cols-1 gap-5 ${
          pendientes.length > 0 ? "xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""
        }`}
      >
        {pagos.length > 0 ? (
          <PagosPorVenir pagos={pagos} sinRegistrar={sinRegistrar} hoy={panel.hoy} />
        ) : (
          // El mes perfecto también se dice. Antes la sección desaparecía y no
          // se distinguía «estás al día» de «falta cargar algo».
          <Tarjeta>
            <div className="flex items-center gap-3">
              <CircleCheck
                aria-hidden="true"
                className="h-6 w-6 shrink-0 text-positivo"
                strokeWidth={2}
              />
              <div>
                <p className="text-sm font-semibold">Estás al día</p>
                <p className="text-xs text-suave">
                  No hay pagos de tarjeta ni de créditos este mes ni el que viene.
                </p>
              </div>
            </div>
          </Tarjeta>
        )}

        {pendientes.length > 0 && <PorConfirmar pendientes={pendientes} />}
      </div>

      {/* -------------------------------------------------------- tarjetas */}
      {panel.tarjetas.length > 0 && (
        <Tarjeta
          titulo="Tarjetas de crédito"
          className="mb-5"
          accion={
            <Link to="/tarjetas" className={`${CLASES_ENLACE_ACCION} text-sm`}>
              Administrar
              <span className="sr-only"> las tarjetas</span>
              <Chevron />
            </Link>
          }
        >
          {/* Un renglón por tarjeta y no la ficha completa: la ficha vive en
              Tarjetas. Aquí basta saber cuál pide atención y cuánto se paga. */}
          <ul className="-mx-2 divide-y divide-borde">
            {panel.tarjetas.map((tarjeta) => (
              <RenglonDeTarjeta key={tarjeta.tarjeta.id} resumen={tarjeta} />
            ))}
          </ul>
        </Tarjeta>
      )}

      {/* --------------------------------------------------------- gráficas */}
      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Tarjeta
          titulo={`En qué se fue el dinero de ${nombrePeriodo(resumen.anio, resumen.mes)}`}
        >
          <GraficaReparto datos={panel.gastos_por_etiqueta} />
        </Tarjeta>

        <Tarjeta titulo="Compromisos de los próximos meses">
          <p className="-mt-1 mb-2 text-xs text-suave">
            Mensualidades sin intereses y pagos de créditos.
          </p>
          <GraficaCompromisos
            datos={unirCompromisos(panel.compromisos_msi, panel.compromisos_creditos)}
            textoVacio="No tienes mensualidades ni pagos de crédito en los próximos meses."
          />
        </Tarjeta>
      </div>

      <Tarjeta titulo="Ingresos y gastos, mes a mes" className="mb-5">
        <GraficaEvolucion datos={desdeElPrimerMovimiento(panel.evolucion)} />
      </Tarjeta>

      {/* ------------------------------------------- presupuestos y metas */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Tarjeta
          titulo="Presupuestos más apretados"
          accion={
            <Link to="/presupuestos" className={`${CLASES_ENLACE_ACCION} text-sm`}>
              Ver todos
              <span className="sr-only"> los presupuestos</span>
              <Chevron />
            </Link>
          }
        >
          {panel.presupuestos_criticos.length === 0 ? (
            <EstadoVacio
              titulo="Sin presupuestos definidos este mes"
              seccion="/presupuestos"
              descripcion="Define cuánto quieres gastar por etiqueta para recibir alertas."
              accion={
                <Link to="/presupuestos" className={`${CLASES_ENLACE_ACCION} text-sm`}>
                  Editar presupuestos
                  <Chevron />
                </Link>
              }
            />
          ) : (
            <ul className="space-y-4">
              {panel.presupuestos_criticos.map((presupuesto) => (
                <li key={presupuesto.etiqueta_id}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Insignia color={presupuesto.etiqueta_color}>
                        {presupuesto.etiqueta_nombre}
                      </Insignia>
                      {presupuesto.nivel_alerta !== "normal" && (
                        <Insignia tono={TONO_PRESUPUESTO[presupuesto.nivel_alerta]}>
                          {presupuesto.nivel_alerta === "excedido"
                            ? "Excedido"
                            : "Cerca del límite"}
                        </Insignia>
                      )}
                    </div>
                    {/* La resta ya hecha: «te pasaste» o «te quedan», que es lo
                        que se viene a saber, y no dos cifras para restar a ojo. */}
                    <span className="cifra shrink-0 text-sm">
                      {presupuesto.disponible_centavos < 0 ? (
                        <span className="font-medium text-negativo">
                          Te pasaste {formatearMoneda(-presupuesto.disponible_centavos)}
                        </span>
                      ) : (
                        <span className="text-suave">
                          Te quedan {formatearMoneda(presupuesto.disponible_centavos)}
                        </span>
                      )}
                    </span>
                  </div>
                  <BarraProgreso
                    porcentaje={presupuesto.porcentaje}
                    color={COLOR_PRESUPUESTO[presupuesto.nivel_alerta]}
                    etiqueta={`Presupuesto de ${presupuesto.etiqueta_nombre}: ${formatearMoneda(
                      presupuesto.gastado_centavos,
                    )} de ${formatearMoneda(presupuesto.monto_centavos)}`}
                  />
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>

        <Tarjeta
          titulo="Metas de ahorro"
          accion={
            <Link to="/metas" className={`${CLASES_ENLACE_ACCION} text-sm`}>
              Ver todas
              <span className="sr-only"> las metas</span>
              <Chevron />
            </Link>
          }
        >
          {panel.metas.length === 0 ? (
            <EstadoVacio
              titulo="Sin metas activas"
              seccion="/metas"
              descripcion="Agrega una meta de ahorro para seguir tu avance."
              accion={
                <Link to="/metas" className={`${CLASES_ENLACE_ACCION} text-sm`}>
                  Agregar una meta
                  <Chevron />
                </Link>
              }
            />
          ) : (
            <ul className="space-y-4">
              {panel.metas.slice(0, 4).map((meta) => (
                <li key={meta.id}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium" title={meta.nombre}>
                      {meta.nombre}
                    </span>
                    <span className="cifra shrink-0 text-sm text-suave">
                      {meta.estado === "completada"
                        ? "Completada"
                        : `Faltan ${formatearMoneda(meta.restante_centavos)}`}
                    </span>
                  </div>
                  <BarraProgreso
                    porcentaje={meta.porcentaje}
                    color={
                      meta.estado === "completada"
                        ? "var(--color-positivo)"
                        : "var(--color-acento)"
                    }
                    etiqueta={`Meta ${meta.nombre}: ${formatearMoneda(
                      meta.total_aportado_centavos,
                    )} de ${formatearMoneda(meta.monto_objetivo_centavos)}`}
                  />
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
      </div>
    </>
  );
}

// ------------------------------------------------------------ pagos por venir

const GRUPOS_DE_PAGO: { grupo: GrupoDePago; titulo: string }[] = [
  { grupo: "tarjeta", titulo: "Tarjetas de crédito" },
  { grupo: "credito", titulo: "Créditos" },
];

const sumar = (pagos: PagoPorVenir[]) =>
  pagos.reduce((suma, pago) => suma + pago.montoCentavos, 0);

function unirPagos(tarjetas: PagoProximo[], creditos: PagoCreditoProximo[]): PagoPorVenir[] {
  return [
    ...tarjetas.map((pago) => ({
      clave: `t-${pago.tarjeta_id}-${pago.fecha_corte ?? "en-curso"}-${pago.fecha_limite_pago}`,
      nombre: pago.tarjeta_alias,
      // Cada corte cerrado es su propio renglón, con su fecha: sumados con la del
      // último, dos cortes vencidos se escondían en «el mes que viene».
      detalle: pago.fecha_corte
        ? `Corte del ${formatearFecha(pago.fecha_corte)}`
        : "Corte en curso",
      color: pago.color,
      fecha: pago.fecha_limite_pago,
      diasRestantes: pago.dias_restantes,
      montoCentavos: pago.monto_centavos,
      grupo: "tarjeta" as const,
      porNomina: false,
      destino: `/tarjetas/${pago.tarjeta_id}`,
      origenId: pago.tarjeta_id,
    })),
    ...creditos.map((pago) => ({
      clave: `c-${pago.credito_id}-${pago.numero}`,
      nombre: pago.descripcion,
      detalle: `${pago.descuenta_de_nomina ? "Nómina · pago" : "Pago"} ${pago.numero} de ${
        pago.num_pagos
      }`,
      color: COLOR_SECCION.creditos,
      fecha: pago.fecha_programada,
      diasRestantes: pago.dias_restantes,
      montoCentavos: pago.monto_centavos,
      grupo: "credito" as const,
      porNomina: pago.descuenta_de_nomina,
      destino: "/creditos",
      origenId: pago.credito_id,
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.nombre.localeCompare(b.nombre));
}

/**
 * Cuánto hay hoy en las cuentas, aunque se esté viendo otro mes: es una foto del
 * presente, no del mes. Viaja en la misma respuesta del Panel (regla 8).
 */
function DineroDisponible({ total, cuentas }: { total: number; cuentas: SaldoDeCuenta[] }) {
  return (
    <section aria-labelledby="titulo-dinero-disponible" className="mb-5">
      <Tarjeta>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="titulo-dinero-disponible" className="text-base font-semibold">
              Dinero disponible
            </h2>
            <p className="mt-1">
              <Cifra monto={total} />
            </p>
            <p className="mt-0.5 text-xs text-suave">Hoy, en tus cuentas</p>
          </div>
          <Link to="/cuentas" className={`${CLASES_ENLACE_ACCION} text-sm`}>
            Ver cuentas
            <Chevron />
          </Link>
        </div>
        <ul className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {cuentas.map((cuenta) => (
            <li key={cuenta.id} className="flex min-w-0 items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: cuenta.color }}
                />
                <span className="truncate" title={cuenta.nombre}>
                  {cuenta.nombre}
                </span>
              </span>
              <span
                className={`cifra shrink-0 font-medium ${
                  cuenta.saldo_centavos < 0 ? "text-negativo" : ""
                }`}
              >
                {formatearMoneda(cuenta.saldo_centavos)}
              </span>
            </li>
          ))}
        </ul>
      </Tarjeta>
    </section>
  );
}

/**
 * Lo que hay que pagar: primero lo sin registrar, aparte, y después por el mes en
 * que vence. Tarjetas y créditos juntos, porque de los dos sale dinero y lo que se
 * decide aquí es cuánto apartar.
 *
 * Lo que pasó su fecha no está «por venir», pero tampoco es deuda segura: casi
 * siempre ya se pagó en el banco y falta registrarlo. Va aparte, un renglón por
 * tarjeta o crédito, y con tope para que no empuje lo que sí está por venir.
 */
function PagosPorVenir({
  pagos,
  sinRegistrar,
  hoy,
}: {
  pagos: PagoPorVenir[];
  sinRegistrar: GrupoSinRegistrar[];
  hoy: string;
}) {
  const mesActual = hoy.slice(0, 7);
  const porVenir = pagos.filter((p) => !esSinRegistrar(p));
  const esteMes = porVenir.filter((p) => p.fecha.slice(0, 7) <= mesActual);
  const despues = porVenir.filter((p) => p.fecha.slice(0, 7) > mesActual);

  return (
    <Tarjeta titulo="Qué pagar">
      {sinRegistrar.length > 0 && <PagosSinRegistrar grupos={sinRegistrar} />}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <TablaDePagos titulo="Este mes" pagos={esteMes} vacio="Nada por pagar este mes." />
        {/* La segunda columna se pinta siempre, aunque esté vacía: así el mes que
            viene ocupa su sitio y no parece que no exista. */}
        <div className="md:border-l md:border-borde md:pl-5">
          <TablaDePagos
            titulo="El mes que viene"
            pagos={despues}
            vacio="Todavía no vence nada el mes que viene."
          />
        </div>
      </div>
    </Tarjeta>
  );
}

/**
 * Una columna de «Pagos por venir»: el total del mes arriba y, debajo, una
 * sección por tipo de pago con su propia suma.
 */
function TablaDePagos({
  titulo,
  pagos,
  vacio,
}: {
  titulo: string;
  pagos: PagoPorVenir[];
  vacio: string;
}) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{titulo}</h3>
        <p className="text-sm">
          <span className="text-xs text-suave">Total del mes </span>
          <span className="cifra font-semibold">{formatearMoneda(sumar(pagos))}</span>
        </p>
      </div>
      {pagos.length === 0 ? (
        <p className="border-t border-borde py-2 text-xs text-suave">{vacio}</p>
      ) : (
        GRUPOS_DE_PAGO.map(({ grupo, titulo: tituloGrupo }) => {
          const delGrupo = pagos.filter((pago) => pago.grupo === grupo);
          if (delGrupo.length === 0) return null;
          return (
            <div key={grupo} className="mt-3 first:mt-0">
              <div className="flex items-baseline justify-between gap-3 border-t border-borde pt-2">
                <h4 className="text-xs font-medium text-suave">{tituloGrupo}</h4>
                <span className="cifra text-xs font-medium text-suave">
                  {formatearMoneda(sumar(delGrupo))}
                </span>
              </div>
              <ul className="-mx-2">
                {delGrupo.map((pago) => (
                  <RenglonDePago key={pago.clave} pago={pago} />
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}

/**
 * Lo que pasó su fecha sin pago registrado, un renglón por tarjeta o crédito.
 * Muestra los más antiguos primero y, si son más del tope, los demás se
 * despliegan en el mismo lugar.
 */
function PagosSinRegistrar({ grupos }: { grupos: GrupoSinRegistrar[] }) {
  const [verTodos, setVerTodos] = useState(false);
  const visibles = verTodos ? grupos : grupos.slice(0, GRUPOS_SIN_REGISTRAR_A_MOSTRAR);
  const restantes = grupos.length - visibles.length;
  const total = grupos.reduce((suma, grupo) => suma + grupo.total_centavos, 0);
  return (
    <section
      aria-labelledby="titulo-sin-registrar"
      className="mb-5 rounded-lg bg-atencion-suave px-4 py-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="titulo-sin-registrar" className="text-sm font-semibold text-atencion">
          Pagos sin registrar
        </h3>
        <span className="cifra text-sm font-semibold text-atencion">
          {formatearMoneda(total)}
        </span>
      </div>
      <ul className="-mx-2 mt-1">
        {visibles.map((grupo) => (
          <li key={grupo.clave}>
            <Link
              to={grupo.ruta}
              className="pulsable-suave flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-control"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={grupo.nombre}>
                  {grupo.nombre} · {textoDelGrupo(grupo)}
                </p>
                <p className="text-xs text-atencion">
                  Pasó la fecha de pago el {formatearFecha(grupo.mas_antiguo)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="cifra text-sm font-semibold">
                  {formatearMoneda(grupo.total_centavos)}
                </span>
                <Chevron className="text-atencion" />
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {restantes > 0 && (
        <button
          type="button"
          className={`${CLASES_ENLACE_ACCION} mt-1 text-sm`}
          onClick={() => setVerTodos(true)}
        >
          {restantes === 1 ? "Ver el restante" : `Ver los ${restantes} restantes`}
        </button>
      )}
    </section>
  );
}

function RenglonDePago({ pago }: { pago: PagoPorVenir }) {
  return (
    <li>
      {/* El renglón entero lleva adonde se registra ese pago: una alerta que no
          lleva a ningún lado obliga a buscar a mano dónde se atiende. */}
      <Link
        to={pago.destino}
        className="pulsable-suave flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-control"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="h-8 w-1 shrink-0 rounded-full"
            style={{ backgroundColor: pago.color }}
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium" title={pago.nombre}>
              {pago.nombre}
            </p>
            {/* Aquí solo llega lo que no ha pasado su fecha, salvo un descuento de
                nómina atrasado: de ese basta la fecha, porque se descuenta solo. */}
            <p className="text-xs text-suave">
              {pago.detalle} · {pago.porNomina ? "Se descuenta el" : "Vence el"}{" "}
              {formatearFecha(pago.fecha)}
              {pago.diasRestantes >= 0 && ` · ${textoDiasRestantes(pago.diasRestantes)}`}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="cifra text-sm font-semibold">
            {formatearMoneda(pago.montoCentavos)}
          </span>
          {/* Un descuento de nómina no se paga a mano: marcarlo urgente pediría
              una acción que no le toca al usuario. */}
          {!pago.porNomina && pago.diasRestantes <= 3 && (
            <Insignia tono="atencion">Urgente</Insignia>
          )}
          <Chevron className="text-suave" />
        </div>
      </Link>
    </li>
  );
}

// -------------------------------------------------------------- por confirmar

function PorConfirmar({
  pendientes,
}: {
  pendientes: { ocurrencia: OcurrenciaPendiente; esIngreso: boolean }[];
}) {
  const visibles = pendientes.slice(0, PENDIENTES_A_MOSTRAR);
  const restantes = pendientes.length - visibles.length;
  return (
    <Tarjeta
      titulo={`Por confirmar (${pendientes.length})`}
      accion={
        // El mismo nombre que en el menú: «Revisar» mandaba a una sección que
        // ahí se llama de otra manera.
        <Link to="/recurrentes" className={`${CLASES_ENLACE_ACCION} text-sm`}>
          Fijos y nómina
          <Chevron />
        </Link>
      }
    >
      <ul className="divide-y divide-borde">
        {visibles.map(({ ocurrencia, esIngreso }) => (
          <li
            key={`${esIngreso ? "i" : "g"}-${ocurrencia.recurrente_id}-${ocurrencia.fecha}`}
            className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" title={ocurrencia.descripcion}>
                {ocurrencia.descripcion}
              </p>
              <p className="text-xs text-suave">
                {esIngreso ? "Ingreso" : "Gasto fijo"} · {formatearFecha(ocurrencia.fecha)}
              </p>
              {ocurrencia.parecido && (
                <p className="text-xs text-atencion">Parece que ya lo capturaste</p>
              )}
            </div>
            <span className="cifra shrink-0 text-sm">
              {formatearMoneda(ocurrencia.monto_sugerido_centavos)}
            </span>
          </li>
        ))}
      </ul>
      {restantes > 0 && (
        <p className="mt-2.5 text-xs text-suave">
          Y {restantes} más en Fijos y nómina.
        </p>
      )}
    </Tarjeta>
  );
}

// --------------------------------------------------------------- tarjetas

const NIVEL_TARJETA: Record<
  NivelAlerta,
  { texto: string; tono: "positivo" | "atencion" | "negativo" }
> = {
  normal: { texto: "Uso bajo", tono: "positivo" },
  medio: { texto: "Uso medio", tono: "atencion" },
  alto: { texto: "Uso alto", tono: "negativo" },
};

function RenglonDeTarjeta({ resumen }: { resumen: ResumenTarjeta }) {
  const { tarjeta } = resumen;
  const nivel = NIVEL_TARJETA[resumen.nivel_alerta];
  const vencimientoProximo = vencimientoProximoDeTarjeta(resumen);
  return (
    // Como la ficha de Tarjetas: el nombre es el encabezado y el enlace, y su área
    // se estira al renglón. Un renglón entero dentro de un `<a>` se leía de
    // corrido como nombre del enlace.
    <li className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg px-2 py-3 hover:bg-control has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-acento has-[a:focus-visible]:outline-solid">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className="h-8 w-1 shrink-0 rounded-full"
          style={{ backgroundColor: tarjeta.color }}
        />
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium" title={tarjeta.alias}>
            <Link
              to={`/tarjetas/${tarjeta.id}`}
              className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none"
            >
              {tarjeta.alias}
            </Link>
          </h3>
          {/* Lo que se paga y para cuándo: el pago más cercano, no el del
              ciclo siguiente. Lo sin registrar se dice antes. */}
          <p className="text-xs text-suave">
            {resumen.saldo_vencido_centavos > 0 && (
              <>
                <span className="cifra font-medium text-atencion">
                  {formatearMoneda(resumen.saldo_vencido_centavos)} sin registrar
                </span>
                {resumen.proximo_pago_centavos !== null && " · "}
              </>
            )}
            {resumen.proximo_pago_centavos !== null && resumen.proximo_pago_fecha ? (
              <>
                Paga{" "}
                <span className="cifra font-medium text-texto">
                  {formatearMoneda(resumen.proximo_pago_centavos)}
                </span>{" "}
                antes del {formatearFecha(resumen.proximo_pago_fecha)}
              </>
            ) : (
              resumen.saldo_vencido_centavos === 0 && "Nada por pagar"
            )}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="cifra text-xs text-suave">
          {resumen.porcentaje_utilizacion.toFixed(0)} % de la línea
        </span>
        {vencimientoProximo && <Insignia tono="atencion">{vencimientoProximo}</Insignia>}
        {/* Con algo sin registrar, eso es lo que se dice: «uso bajo» en verde
            junto a un pago sin registrar se leía como que todo iba bien. */}
        {resumen.saldo_anterior_vencido ? (
          <Insignia tono="atencion">Sin registrar</Insignia>
        ) : (
          <Insignia tono={nivel.tono}>{nivel.texto}</Insignia>
        )}
        <Chevron className="text-suave" />
      </div>
    </li>
  );
}

// ------------------------------------------------------------- auxiliares

/** Mensualidades MSI y pagos de crédito sumados por mes, para una sola gráfica. */
function unirCompromisos(
  msi: CompromisoMensual[],
  creditos: CompromisoCredito[],
): CompromisoMensual[] {
  const porMes = new Map<string, CompromisoMensual>();
  for (const mes of [...msi, ...creditos]) {
    const clave = `${mes.anio}-${mes.mes}`;
    const previo = porMes.get(clave);
    porMes.set(clave, {
      anio: mes.anio,
      mes: mes.mes,
      etiqueta_periodo: mes.etiqueta_periodo,
      total_centavos: (previo?.total_centavos ?? 0) + mes.total_centavos,
      cantidad_mensualidades: 0,
    });
  }
  return [...porMes.values()].sort((a, b) => a.anio - b.anio || a.mes - b.mes);
}

/**
 * La evolución desde el primer mes con movimientos. Ocho meses en cero al
 * principio no dicen nada y encogen los que sí tienen datos.
 */
function desdeElPrimerMovimiento(puntos: PuntoEvolucion[]): PuntoEvolucion[] {
  const primero = puntos.findIndex(
    (punto) => punto.ingresos_centavos !== 0 || punto.gastos_centavos !== 0,
  );
  if (primero === -1) return puntos;
  // Al menos dos meses, para que haya una línea y no un punto suelto.
  return puntos.slice(Math.min(primero, Math.max(0, puntos.length - 2)));
}

function ComparativaMesAnterior({
  variacion,
  anterior,
  masEsMejor,
}: {
  variacion: number | null;
  anterior: number;
  masEsMejor: boolean;
}) {
  if (variacion === null) {
    return (
      <p className="mt-1.5 text-xs text-suave">
        {anterior === 0 ? "Sin comparativa del mes anterior" : ""}
      </p>
    );
  }

  const subio = variacion > 0;
  const esBueno = masEsMejor ? subio : !subio;
  const color = variacion === 0 ? "text-suave" : esBueno ? "text-positivo" : "text-negativo";
  const Flecha = subio ? ArrowUp : ArrowDown;

  return (
    <p className={`mt-1.5 flex items-center gap-1 text-xs ${color}`}>
      {variacion !== 0 && (
        <Flecha aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
      )}
      <span>
        {/* La flecha no se lee en voz alta; la palabra sí. */}
        <span className="sr-only">
          {variacion === 0 ? "" : subio ? "Subió " : "Bajó "}
        </span>
        {variacion === 0 ? "Igual que" : `${Math.abs(variacion).toFixed(1)} % contra`}{" "}
        <span className="cifra">{formatearMoneda(anterior)}</span> del mes anterior
      </span>
    </p>
  );
}
