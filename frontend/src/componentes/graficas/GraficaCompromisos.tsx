/** Barras con los compromisos de cada mes: mensualidades MSI o pagos de crédito. */

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { formatearMoneda, formatearMonedaCorta } from "../../utilidades/moneda";
import { CLASES_ENLACE_ACCION } from "../comunes/Basicos";
import { animacionDeGrafica } from "../../utilidades/movimiento";

/** Lo mínimo que necesita la gráfica, común a compromisos de MSI y de créditos. */
interface CompromisoGraficable {
  anio: number;
  mes: number;
  etiqueta_periodo: string;
  total_centavos: number;
}

export function GraficaCompromisos({
  datos,
  textoVacio = "No tienes mensualidades comprometidas en los próximos meses.",
  onElegirMes,
  mesElegido,
}: {
  datos: CompromisoGraficable[];
  textoVacio?: string;
  /** Si se pasa, las barras se vuelven seleccionables. */
  onElegirMes?: (anio: number, mes: number) => void;
  mesElegido?: { anio: number; mes: number } | null;
}) {
  const hayCompromisos = datos.some((mes) => mes.total_centavos > 0);

  if (!hayCompromisos) {
    return <p className="py-10 text-center text-sm text-suave">{textoVacio}</p>;
  }

  const seleccionable = onElegirMes !== undefined;

  // Una serie plana —la misma mensualidad todos los meses— no necesita doce
  // barras iguales para decirse: una frase dice lo mismo en una línea y no
  // ocupa 220 px. Solo si no se eligen meses en ella: ahí la gráfica es un control.
  const montos = new Set(datos.map((mes) => mes.total_centavos));
  if (!seleccionable && montos.size === 1) {
    return (
      <p className="py-6 text-sm">
        <span className="cifra text-2xl font-semibold">
          {formatearMoneda(datos[0].total_centavos)}
        </span>{" "}
        <span className="text-suave">
          al mes, igual los próximos {datos.length} meses, hasta{" "}
          {datos[datos.length - 1].etiqueta_periodo}.
        </span>
      </p>
    );
  }
  const esElElegido = (dato: CompromisoGraficable) =>
    mesElegido?.anio === dato.anio && mesElegido?.mes === dato.mes;

  const total = datos.reduce((suma, mes) => suma + mes.total_centavos, 0);
  const conMas = datos.reduce((a, b) => (b.total_centavos > a.total_centavos ? b : a));
  // «El mes con más es septiembre» cuando diez meses empatan dice algo falso.
  const empatados = datos.filter((mes) => mes.total_centavos === conMas.total_centavos).length;
  const animacion = animacionDeGrafica();

  return (
    <div>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={datos} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--color-borde)"
            vertical={false}
          />
          <XAxis
            dataKey="etiqueta_periodo"
            tick={{ fontSize: 11, fill: "var(--color-suave)" }}
            axisLine={{ stroke: "var(--color-borde)" }}
            tickLine={false}
          />
          <YAxis
            tickFormatter={formatearMonedaCorta}
            tick={{ fontSize: 11, fill: "var(--color-suave)" }}
            axisLine={false}
            tickLine={false}
            width={70}
          />
          <Tooltip
            formatter={(valor: number) => [formatearMoneda(valor), "Comprometido"]}
            cursor={{ fill: "var(--color-control)" }}
            // Recharts pinta el globo con fondo blanco fijo y el texto hereda el
            // color de la página: en oscuro quedaba texto claro sobre blanco.
            contentStyle={{
              borderRadius: 10,
              border: "0.5px solid var(--color-borde)",
              backgroundColor: "var(--color-elevada)",
              color: "var(--color-texto)",
              fontSize: 12,
            }}
          />
          <Bar
            {...animacion}
            dataKey="total_centavos"
            radius={[4, 4, 0, 0]}
            maxBarSize={48}
            cursor={seleccionable ? "pointer" : undefined}
            onClick={(dato: unknown) => {
              const mes = dato as CompromisoGraficable;
              if (mes?.anio) onElegirMes?.(mes.anio, mes.mes);
            }}
          >
            {datos.map((dato) => (
              <Cell
                key={`${dato.anio}-${dato.mes}`}
                fill="var(--color-acento)"
                // Al haber uno elegido, los demás bajan de intensidad en vez de
                // cambiar de color: sigue siendo la misma serie.
                fillOpacity={mesElegido && !esElElegido(dato) ? 0.35 : 1}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      {/* Una gráfica de barras no dice nada a un lector de pantalla. Esta tabla
          lleva los mismos números y, si la gráfica es seleccionable, sus meses son
          botones de verdad: así también se llega al desglose con el teclado. */}
      {/* El `sr-only` va en un div y no en la tabla: una tabla no respeta un
          ancho menor que su contenido, así que medía cientos de píxeles,
          se escapaba y ensanchaba la página en una ventana angosta.

          Se destapa mientras algo de dentro tiene el foco. Oculta, sus botones
          recibían el Tab sin que se viera dónde estaba el foco: doce pulsaciones
          a ciegas en una gráfica de un año. */}
      <div className="sr-only focus-within:not-sr-only">
        <table className="mt-3 w-full text-sm">
          <caption className="mb-2 text-left text-xs text-suave">
            Compromisos por mes. Total {formatearMoneda(total)}.{" "}
            {empatados > 1
              ? `El máximo, ${formatearMoneda(conMas.total_centavos)}, se repite en ${empatados} meses.`
              : `El mes con más es ${conMas.etiqueta_periodo}, con ${formatearMoneda(conMas.total_centavos)}.`}
          </caption>
          <thead>
            <tr className="border-b border-borde text-left text-xs text-suave">
              <th scope="col" className="pb-1.5 font-medium">
                Mes
              </th>
              <th scope="col" className="pb-1.5 text-right font-medium">
                Comprometido
              </th>
            </tr>
          </thead>
          <tbody>
            {datos.map((dato) => (
              <tr key={`${dato.anio}-${dato.mes}`} className="border-b border-borde last:border-0">
                <th scope="row" className="py-1 text-left font-normal">
                  {seleccionable ? (
                    <button
                      type="button"
                      onClick={() => onElegirMes?.(dato.anio, dato.mes)}
                      aria-pressed={esElElegido(dato)}
                      className={`${CLASES_ENLACE_ACCION} min-h-6`}
                    >
                      Ver el desglose de {dato.etiqueta_periodo}
                    </button>
                  ) : (
                    dato.etiqueta_periodo
                  )}
                </th>
                <td className="cifra py-1 text-right">{formatearMoneda(dato.total_centavos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
