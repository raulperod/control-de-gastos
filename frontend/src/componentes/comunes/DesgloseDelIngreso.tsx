/**
 * Cuáles son los ingresos del mes.
 *
 * La cifra del panel es una suma de quincenas, bonos y trabajos extra que no se ven
 * por ningún lado sin entrar a /ingresos. Con dos nóminas de importe distinto, que
 * es lo habitual, el total no se puede comprobar de cabeza.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { sistemaApi } from "../../api/recursos";
import type { ResumenDelMes } from "../../tipos";
import { formatearFecha, nombrePeriodo } from "../../utilidades/fechas";
import { formatearMoneda } from "../../utilidades/moneda";
import {
  Chevron,
  CLASES_ENLACE_ACCION,
  EstadoConsulta,
  EstadoVacio,
} from "./Basicos";
import { Modal } from "./Modal";

export function DesgloseDelIngreso({ resumen }: { resumen: ResumenDelMes }) {
  const [abierto, setAbierto] = useState(false);

  if (resumen.ingresos_centavos === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={`${CLASES_ENLACE_ACCION} mt-1 min-h-6 text-xs`}
      >
        Ver de dónde vienen
        <Chevron />
      </button>
      <DetalleDeIngresos
        abierto={abierto}
        resumen={resumen}
        onCerrar={() => setAbierto(false)}
      />
    </>
  );
}

function DetalleDeIngresos({
  abierto,
  resumen,
  onCerrar,
}: {
  abierto: boolean;
  resumen: ResumenDelMes;
  onCerrar: () => void;
}) {
  const consulta = useQuery({
    queryKey: ["dashboard", "ingresos-del-mes", resumen.anio, resumen.mes],
    queryFn: () => sistemaApi.detalleIngresosDelMes(resumen.anio, resumen.mes),
    enabled: abierto,
  });

  return (
    <Modal
      abierto={abierto}
      titulo={`Ingresos de ${nombrePeriodo(resumen.anio, resumen.mes)}`}
      onCerrar={onCerrar}
      ancho="max-w-2xl"
    >
      <EstadoConsulta
        consulta={consulta}
        textoCarga="Reuniendo los ingresos…"
        estaVacio={(datos) => datos.movimientos.length === 0}
        vacio={
          <EstadoVacio
            titulo="Todavía no hay ingresos este mes"
            seccion="/ingresos"
            descripcion="Registra tu nómina o un trabajo extra para verlos aquí."
            accion={
              <Link to="/ingresos" className={`${CLASES_ENLACE_ACCION} text-sm`}>
                Ir a ingresos
                <Chevron />
              </Link>
            }
          />
        }
      >
        {(detalle) => (
          <>
            <div className="max-h-[60vh] overflow-y-auto pr-1">
              <ul className="divide-y divide-borde border-t border-borde">
                {detalle.movimientos.map((movimiento, indice) => (
                  <li
                    key={indice}
                    className="flex items-baseline justify-between gap-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm">{movimiento.descripcion}</p>
                      <p className="text-xs text-suave">
                        {formatearFecha(movimiento.fecha)}
                        {movimiento.detalle &&
                          movimiento.detalle !== movimiento.descripcion &&
                          ` · ${movimiento.detalle}`}
                      </p>
                    </div>
                    <span className="cifra shrink-0 text-sm">
                      {formatearMoneda(movimiento.monto_centavos)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t-2 border-borde pt-3">
              <span className="text-sm font-semibold">
                Total del mes ({detalle.movimientos.length})
              </span>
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
