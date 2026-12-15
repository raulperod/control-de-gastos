/**
 * Proyección de dinero disponible mes a mes.
 *
 * Lo que hace útil a esta pantalla no es la cifra, es poder ver de qué está hecha.
 * Por eso cada mes separa lo **registrado** de lo **proyectado**: una mensualidad
 * que ya está en el calendario y una nómina que se supone que llegará no merecen la
 * misma confianza, aunque sumen igual.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { simuladorApi } from "../api/recursos";
import {
  Chevron,
  Cifra,
  EncabezadoPagina,
  EstadoConsulta,
  Insignia,
  Panel,
} from "../componentes/comunes/Basicos";
import { ControlSegmentado } from "../componentes/comunes/Controles";
import { Tabla } from "../componentes/comunes/Tabla";
import type { MesSimulado } from "../tipos";
import { nombrePeriodo } from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";

const HORIZONTES = [3, 6, 12];

export default function Proyeccion() {
  const [meses, setMeses] = useState(6);

  const consulta = useQuery({
    queryKey: ["simulador", meses],
    queryFn: () => simuladorApi.simular(meses),
  });

  return (
    <>
      <EncabezadoPagina
        titulo="Proyección"
        descripcion="Con cuánto te quedas cada mes después de restar lo que sale a lo que entra."
        acciones={
          // Tres botones sueltos, uno de ellos azul, se leían como tres acciones
          // distintas. Son una sola elección entre tres valores: eso es un
          // control segmentado.
          <ControlSegmentado<number>
            etiqueta="Meses a simular"
            valor={meses}
            onCambio={setMeses}
            opciones={HORIZONTES.map((opcion) => ({ valor: opcion, texto: `${opcion} meses` }))}
          />
        }
      />

      <EstadoConsulta consulta={consulta} textoCarga="Proyectando tus meses…">
        {(simulacion) => {
          const primero = simulacion.meses[0];
          const ultimo = simulacion.meses[simulacion.meses.length - 1];
          return (
            <>
              <div className="mb-5 grid grid-cols-1 gap-5 sm:grid-cols-3">
                <Panel>
                  <p className="text-xs text-suave">Este mes te queda</p>
                  <p className="mt-1">
                    <Cifra monto={primero.disponible_centavos} colorearSigno />
                  </p>
                  <p className="mt-1.5 text-xs text-suave">
                    {nombrePeriodo(primero.anio, primero.mes)}
                  </p>
                </Panel>
                <Panel>
                  <p className="text-xs text-suave">
                    Acumulado en {simulacion.meses.length} meses
                  </p>
                  <p className="mt-1">
                    <Cifra monto={ultimo.acumulado_centavos} colorearSigno />
                  </p>
                  <p className="mt-1.5 text-xs text-suave">
                    Sumando cada mes hasta {nombrePeriodo(ultimo.anio, ultimo.mes)}
                  </p>
                </Panel>
                <Panel>
                  <p className="text-xs text-suave">Registrado en cuentas de ahorro</p>
                  <p className="cifra mt-1 text-3xl font-semibold">
                    {formatearMoneda(simulacion.saldo_en_ahorro_centavos)}
                  </p>
                  <p className="mt-1.5 text-xs text-suave">
                    Sin lo ganado desde el último registro. No entra en las cuentas
                    de arriba porque no es dinero que te llegue cada mes.
                  </p>
                </Panel>
              </div>

              {!simulacion.tiene_ingresos_recurrentes && (
                <div
                  role="status"
                  className="mb-5 rounded-lg bg-atencion-suave px-4 py-3 text-sm text-atencion"
                >
                  <strong>
                    No tienes nómina ni ingresos fijos, así que la proyección no incluye
                    ingresos futuros.
                  </strong>{" "}
                  <Link to="/recurrentes" className="pulsable-texto underline underline-offset-2">
                    Configurar en Fijos y nómina
                  </Link>
                </div>
              )}

              {simulacion.meses_en_negativo > 0 && (
                <div
                  role="alert"
                  className="mb-5 rounded-lg bg-atencion-suave px-4 py-3 text-sm text-atencion"
                >
                  <strong>
                    {simulacion.meses_en_negativo === 1
                      ? "Un mes cierra en negativo"
                      : `${simulacion.meses_en_negativo} meses cierran en negativo`}
                  </strong>
                  . El más apretado es {simulacion.peor_mes}, cuando sale más dinero
                  del que entra y tendrás que cubrirlo con lo ahorrado o con el
                  sobrante de meses anteriores
                  {simulacion.tiene_ingresos_recurrentes
                    ? "."
                    : ", si no entra ningún ingreso."}
                </div>
              )}

              <Panel titulo="Mes a mes" className="mb-5">
                <Tabla
                  columnas={[
                    { titulo: "Mes" },
                    { titulo: "Entra", numerica: true },
                    { titulo: "Sale", numerica: true },
                    { titulo: "Queda", numerica: true },
                    { titulo: "Acumulado", numerica: true },
                  ]}
                >
                  {simulacion.meses.map((mes) => (
                    <FilaDelMes key={`${mes.anio}-${mes.mes}`} mes={mes} />
                  ))}
                </Tabla>
              </Panel>

              <Panel titulo="De dónde sale cada cifra">
                <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <p className="mb-1 font-medium">Lo que entra</p>
                    <ul className="space-y-1 text-suave">
                      <li>
                        <Link to="/ingresos" className="pulsable-texto underline underline-offset-2">
                          Ingresos ya registrados
                        </Link>{" "}
                        del mes: nómina, bonos y trabajos extra que ya capturaste.
                      </li>
                      <li>
                        <Link to="/recurrentes" className="pulsable-texto underline underline-offset-2">
                          Nómina proyectada
                        </Link>{" "}
                        de tu nómina configurada, con las quincenas que todavía no confirmas.
                      </li>
                      <li>
                        <Link to="/cuentas" className="pulsable-texto underline underline-offset-2">
                          Rendimiento de tus cuentas de ahorro
                        </Link>
                        , neto del ISR de{" "}
                        {(simulacion.tasa_isr_bps / 100).toFixed(2)} % anual sobre el
                        capital.
                      </li>
                    </ul>
                  </div>
                  <div>
                    <p className="mb-1 font-medium">Lo que sale</p>
                    <ul className="space-y-1 text-suave">
                      <li>
                        Todo lo que{" "}
                        <Link to="/gastos" className="pulsable-texto underline underline-offset-2">
                          se paga
                        </Link>{" "}
                        ese mes: efectivo y débito el día de su fecha, y lo de tarjeta
                        en el mes de la fecha límite de su corte.
                      </li>
                      <li>
                        Mensualidades de{" "}
                        <Link to="/msi" className="pulsable-texto underline underline-offset-2">
                          meses sin intereses
                        </Link>{" "}
                        y pagos de{" "}
                        <Link to="/creditos" className="pulsable-texto underline underline-offset-2">
                          créditos
                        </Link>
                        .
                      </li>
                      <li>
                        Gastos fijos que todavía no confirmas, contados en el mes
                        en que se pagan.
                      </li>
                    </ul>
                  </div>
                </div>
                <p className="mt-4 border-t border-borde pt-3 text-xs text-suave">
                  Los pagos a tarjeta <strong>no</strong> se suman, porque liquidan
                  compras que ya están contadas arriba. Mover dinero entre tus cuentas
                  tampoco cuenta, porque el dinero sigue siendo tuyo.
                </p>
              </Panel>
            </>
          );
        }}
      </EstadoConsulta>
    </>
  );
}

function FilaDelMes({ mes }: { mes: MesSimulado }) {
  const [abierto, setAbierto] = useState(false);
  const hayProyectado =
    mes.ingresos_proyectados_centavos > 0 ||
    mes.salidas_proyectadas_centavos > 0 ||
    mes.rendimientos_centavos !== 0;

  return (
    <>
      <tr className="border-b border-borde last:border-0">
        <td className="py-2.5 pr-3">
          {/* Un renglón que se despliega lleva el chevron de revelación de
              Apple: apunta a la derecha cerrado y gira hacia abajo al abrirse.
              Dice «aquí hay más» sin el subrayado de un enlace, que prometía
              llevar a otra página. */}
          <button
            type="button"
            onClick={() => setAbierto(!abierto)}
            aria-expanded={abierto}
            className="pulsable inline-flex min-h-6 items-center gap-1 text-left text-sm font-medium text-texto"
          >
            <Chevron
              className={`text-suave transition-transform duration-200 ease-entrada ${
                abierto ? "rotate-90" : ""
              }`}
            />
            {nombrePeriodo(mes.anio, mes.mes)}
          </button>
          {hayProyectado && (
            <span className="ml-2">
              <Insignia tono="neutro">Con proyección</Insignia>
            </span>
          )}
        </td>
        {/* «Entra» y «Sale» van en el color del texto. Siempre son una
            entrada y una salida, así que el verde y el rojo repetían lo que ya
            dice el encabezado, y le quitaban fuerza al color donde sí informa:
            en «Queda» y «Acumulado», que cambian de signo. */}
        <td className="cifra py-2.5 pr-3 text-right whitespace-nowrap">
          {formatearMoneda(mes.total_entra_centavos)}
        </td>
        <td className="cifra py-2.5 pr-3 text-right whitespace-nowrap">
          {formatearMoneda(mes.total_sale_centavos)}
        </td>
        <td className="cifra py-2.5 pr-3 text-right font-semibold whitespace-nowrap">
          <span
            className={
              mes.disponible_centavos < 0 ? "text-negativo" : "text-positivo"
            }
          >
            {formatearMoneda(mes.disponible_centavos)}
          </span>
        </td>
        <td className="cifra py-2.5 text-right whitespace-nowrap">
          <span
            className={mes.acumulado_centavos < 0 ? "text-negativo" : undefined}
          >
            {formatearMoneda(mes.acumulado_centavos)}
          </span>
        </td>
      </tr>
      {abierto && (
        <tr className="border-b border-borde bg-control last:border-0">
          <td colSpan={5} className="px-3 py-3">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <dl className="space-y-1 text-xs">
                <p className="mb-1 font-medium text-positivo">Entra</p>
                <Renglon
                  texto="Ingresos ya registrados"
                  monto={mes.ingresos_registrados_centavos}
                />
                <Renglon
                  texto="Nómina proyectada"
                  monto={mes.ingresos_proyectados_centavos}
                />
                <Renglon
                  texto="Rendimiento del ahorro"
                  monto={mes.rendimientos_centavos}
                />
              </dl>
              <dl className="space-y-1 text-xs">
                <p className="mb-1 font-medium text-negativo">Sale</p>
                <Renglon
                  texto="Ya registrado"
                  monto={mes.salidas_registradas_centavos}
                />
                <Renglon
                  texto="Gastos fijos proyectados"
                  monto={mes.salidas_proyectadas_centavos}
                />
              </dl>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Renglon({ texto, monto }: { texto: string; monto: number }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-suave">{texto}</dt>
      <dd className="cifra">{formatearMoneda(monto)}</dd>
    </div>
  );
}
