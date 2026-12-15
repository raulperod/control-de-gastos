/** Evolución de ingresos contra gastos en los últimos doce meses. */

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { PuntoEvolucion } from "../../tipos";
import { formatearMoneda, formatearMonedaCorta } from "../../utilidades/moneda";
import { animacionDeGrafica } from "../../utilidades/movimiento";

const NOMBRES: Record<string, string> = {
  ingresos_centavos: "Ingresos",
  gastos_centavos: "Gastos",
  balance_centavos: "Balance",
};

export function GraficaEvolucion({ datos }: { datos: PuntoEvolucion[] }) {
  const hayDatos = datos.some(
    (punto) => punto.ingresos_centavos > 0 || punto.gastos_centavos > 0,
  );

  if (!hayDatos) {
    return (
      <p className="py-10 text-center text-sm text-suave">
        Todavía no hay historial suficiente para mostrar la evolución.
      </p>
    );
  }

  const ultimo = datos[datos.length - 1];
  const mesesConSaldoNegativo = datos.filter(
    (punto) => punto.balance_centavos < 0,
  ).length;

  const animacion = animacionDeGrafica();

  return (
    <div>
      <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={datos} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-borde)" vertical={false} />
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
          formatter={(valor: number, clave: string) => [
            formatearMoneda(valor),
            NOMBRES[clave] ?? clave,
          ]}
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
        <Legend
          formatter={(clave: string) => NOMBRES[clave] ?? clave}
          wrapperStyle={{ fontSize: 12 }}
        />
        <Bar
          {...animacion}
          dataKey="ingresos_centavos"
          fill="var(--color-positivo)"
          radius={[3, 3, 0, 0]}
          maxBarSize={22}
        />
        <Bar
          {...animacion}
          dataKey="gastos_centavos"
          fill="var(--color-negativo)"
          radius={[3, 3, 0, 0]}
          maxBarSize={22}
        />
        <Line
          {...animacion}
          type="monotone"
          dataKey="balance_centavos"
          stroke="var(--color-acento)"
          strokeWidth={2}
          dot={false}
        />
      </ComposedChart>
      </ResponsiveContainer>

      {/* Tres series dibujadas no dicen nada a un lector de pantalla. El resumen
          va en el `caption` porque leer doce meses de cifras seguidas tampoco
          responde «cómo voy»: primero la conclusión, después el detalle. */}
      {/* El `sr-only` va en un div y no en la tabla: una tabla no respeta un
          ancho menor que su contenido, así que medía cientos de píxeles,
          se escapaba y ensanchaba la página en una ventana angosta. */}
      <div className="sr-only">
        <table>
          <caption>
            Ingresos y gastos de los últimos {datos.length} meses. En{" "}
            {ultimo.etiqueta_periodo}, el más reciente, entraron{" "}
            {formatearMoneda(ultimo.ingresos_centavos)} y salieron{" "}
            {formatearMoneda(ultimo.gastos_centavos)}, con un balance de{" "}
            {formatearMoneda(ultimo.balance_centavos)}.{" "}
            {mesesConSaldoNegativo === 0
              ? "Ningún mes cerró en negativo."
              : `${mesesConSaldoNegativo} de ${datos.length} meses cerraron en negativo.`}
          </caption>
          <thead>
            <tr>
              <th scope="col">Mes</th>
              <th scope="col">Ingresos</th>
              <th scope="col">Gastos</th>
              <th scope="col">Balance</th>
            </tr>
          </thead>
          <tbody>
            {datos.map((punto) => (
              <tr key={`${punto.anio}-${punto.mes}`}>
                <th scope="row">{punto.etiqueta_periodo}</th>
                <td>{formatearMoneda(punto.ingresos_centavos)}</td>
                <td>{formatearMoneda(punto.gastos_centavos)}</td>
                <td>{formatearMoneda(punto.balance_centavos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
