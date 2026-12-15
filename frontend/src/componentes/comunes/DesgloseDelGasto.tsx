/**
 * De qué se compone el gasto del mes.
 *
 * El total incluye las mensualidades MSI del mes y los pagos de crédito que salen
 * de tu bolsillo, y ninguno de los dos aparece en la pantalla de gastos. Sin este
 * desglose el número no cuadra con nada de lo que el usuario puede ver.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { sistemaApi } from "../../api/recursos";
import type { OrigenDelGasto, ResumenDelMes } from "../../tipos";
import { formatearFecha, nombrePeriodo } from "../../utilidades/fechas";
import { formatearMoneda } from "../../utilidades/moneda";
import {
  Chevron,
  CLASES_ENLACE_ACCION,
  EstadoConsulta,
  EstadoVacio,
} from "./Basicos";
import { Modal } from "./Modal";

const GRUPOS_DEL_GASTO: {
  origen: OrigenDelGasto;
  titulo: string;
  a: string;
  monto: (resumen: ResumenDelMes) => number;
}[] = [
  {
    origen: "gasto",
    titulo: "Gastos capturados",
    a: "/gastos",
    monto: (r) => r.gastos_directos_centavos,
  },
  {
    origen: "msi",
    titulo: "Mensualidades MSI",
    a: "/msi",
    monto: (r) => r.mensualidades_msi_centavos,
  },
  {
    origen: "credito",
    titulo: "Pagos de crédito",
    a: "/creditos",
    monto: (r) => r.pagos_credito_centavos,
  },
  {
    origen: "abono_credito",
    titulo: "Abonos a capital",
    a: "/creditos",
    monto: (r) => r.abonos_credito_centavos,
  },
];

export function DesgloseDelGasto({ resumen }: { resumen: ResumenDelMes }) {
  const [abierto, setAbierto] = useState(false);
  const partes = GRUPOS_DEL_GASTO.filter((grupo) => grupo.monto(resumen) > 0);

  if (partes.length === 0) return null;

  return (
    <>
      <ul className="mt-1">
        {partes.map((parte) => (
          <li key={parte.origen} className="flex items-center justify-between gap-3 text-xs">
            <Link
              to={parte.a}
              className="pulsable inline-flex min-h-6 items-center gap-0.5 text-suave hover:text-texto"
            >
              {parte.titulo}
              <Chevron />
            </Link>
            <span className="cifra">{formatearMoneda(parte.monto(resumen))}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={`${CLASES_ENLACE_ACCION} mt-1 min-h-6 text-xs`}
      >
        Ver movimiento por movimiento
        <Chevron />
      </button>
      <DetalleDelGasto
        abierto={abierto}
        resumen={resumen}
        onCerrar={() => setAbierto(false)}
      />
    </>
  );
}

/**
 * Todos los movimientos del mes, agrupados por origen.
 *
 * Se piden solo al abrirse: es una lista larga y el panel ya carga bastante de
 * entrada.
 */
function DetalleDelGasto({
  abierto,
  resumen,
  onCerrar,
}: {
  abierto: boolean;
  resumen: ResumenDelMes;
  onCerrar: () => void;
}) {
  const consulta = useQuery({
    queryKey: ["dashboard", "gasto-del-mes", resumen.anio, resumen.mes],
    queryFn: () => sistemaApi.detalleGastoDelMes(resumen.anio, resumen.mes),
    enabled: abierto,
  });

  return (
    <Modal
      abierto={abierto}
      titulo={`Gastos de ${nombrePeriodo(resumen.anio, resumen.mes)}`}
      onCerrar={onCerrar}
      ancho="max-w-2xl"
    >
      <EstadoConsulta
        consulta={consulta}
        textoCarga="Reuniendo los movimientos…"
        estaVacio={(datos) => datos.movimientos.length === 0}
        vacio={
          <EstadoVacio
            titulo="Todavía no hay nada que sumar"
            seccion="/gastos"
            descripcion="Cuando captures un gasto o venza una mensualidad, aparecerá aquí."
          />
        }
      >
        {(detalle) => (
          <>
            {/* El total queda fuera del área que se desplaza: es la cifra que el
                usuario vino a comprobar y no debe perderse al bajar la lista. */}
            <div className="max-h-[60vh] overflow-y-auto pr-1">
              {GRUPOS_DEL_GASTO.map((grupo) => {
                const renglones = detalle.movimientos.filter(
                  (m) => m.origen === grupo.origen,
                );
                if (renglones.length === 0) return null;
                return (
                  <section key={grupo.origen} className="mb-5 last:mb-0">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                      <h3 className="text-sm font-semibold">
                        <Link
                          to={grupo.a}
                          className="pulsable inline-flex items-center gap-0.5 hover:text-acento"
                        >
                          {grupo.titulo}
                          <Chevron className="text-suave" />
                        </Link>{" "}
                        <span className="font-normal text-suave">
                          ({renglones.length})
                        </span>
                      </h3>
                      <span className="cifra text-sm font-semibold">
                        {formatearMoneda(
                          renglones.reduce((suma, m) => suma + m.monto_centavos, 0),
                        )}
                      </span>
                    </div>
                    <ul className="divide-y divide-borde border-t border-borde">
                      {renglones.map((movimiento, indice) => (
                        <li
                          key={`${movimiento.origen}-${indice}`}
                          className="flex items-baseline justify-between gap-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm">{movimiento.descripcion}</p>
                            <p className="text-xs text-suave">
                              {formatearFecha(movimiento.fecha)}
                              {/* Solo se dice cuándo se paga si no es el mismo día:
                                  en efectivo repetir la fecha sería ruido, y en
                                  crédito es justo lo que explica el mes. */}
                              {movimiento.fecha_pago !== movimiento.fecha &&
                                ` → se paga el ${formatearFecha(movimiento.fecha_pago)}`}
                              {movimiento.detalle && ` · ${movimiento.detalle}`}
                            </p>
                          </div>
                          <span className="cifra shrink-0 text-sm">
                            {formatearMoneda(movimiento.monto_centavos)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t-2 border-borde pt-3">
              <span className="text-sm font-semibold">Total del mes</span>
              <span className="cifra text-sm font-semibold">
                {formatearMoneda(detalle.total_centavos)}
              </span>
            </div>
          </>
        )}
      </EstadoConsulta>
    </Modal>
  );
}
