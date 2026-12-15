/** Plazo y mensualidad de una compra a meses sin intereses nueva. */

import { useQuery } from "@tanstack/react-query";

import { msiApi } from "../../api/recursos";
import { formatearMoneda } from "../../utilidades/moneda";
import { AvisoDeApoyo, Campo, CLASES_ENTRADA } from "./Basicos";

export const PLAZOS_SUGERIDOS = [3, 6, 9, 12, 18, 24];

export function plazoValido(numMeses: number): boolean {
  return Number.isInteger(numMeses) && numMeses >= 2 && numMeses <= 60;
}

export function CampoPlazoMsi({
  numMeses,
  alCambiar,
}: {
  numMeses: number;
  alCambiar: (numMeses: number) => void;
}) {
  return (
    <Campo
      etiqueta="Plazo en meses"
      requerido
      ayuda="Entre 2 y 60 meses"
      error={plazoValido(numMeses) ? null : "Elige entre 2 y 60 meses."}
    >
      <input
        type="number"
        min={2}
        max={60}
        className={CLASES_ENTRADA}
        value={numMeses}
        onChange={(evento) => alCambiar(Number(evento.target.value))}
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {PLAZOS_SUGERIDOS.map((plazo) => (
          <button
            key={plazo}
            type="button"
            aria-pressed={numMeses === plazo}
            onClick={() => alCambiar(plazo)}
            className={`pulsable rounded-full border px-2.5 py-1 text-xs ${
              numMeses === plazo
                ? "border-acento bg-acento-suave text-acento"
                : "border-borde text-suave hover:bg-control"
            }`}
          >
            {plazo}
          </button>
        ))}
      </div>
    </Campo>
  );
}

/**
 * La mensualidad que resultaría. El reparto se pide al servidor: la regla de a
 * quién le toca el residuo vive en el dominio y duplicarla aquí la
 * desincronizaría en cuanto cambiara.
 */
export function SimulacionMensualidad({
  montoCentavos,
  numMeses,
  mesesPagados = 0,
  activa = true,
}: {
  montoCentavos: number | null;
  numMeses: number;
  mesesPagados?: number;
  activa?: boolean;
}) {
  const puedeSimular = montoCentavos !== null && montoCentavos > 0 && plazoValido(numMeses);
  const consulta = useQuery({
    queryKey: ["msi", "simular", montoCentavos, numMeses],
    queryFn: () => {
      if (montoCentavos === null) throw new Error("Captura el monto de la compra.");
      return msiApi.simular(montoCentavos, numMeses);
    },
    enabled: activa && puedeSimular,
  });
  const simulacion = puedeSimular ? (consulta.data ?? null) : null;

  return (
    <>
      {simulacion !== null && (
        <div className="rounded-lg bg-control px-4 py-3 text-sm">
          <p>
            Mensualidad:{" "}
            <span className="cifra font-semibold">
              {formatearMoneda(simulacion.demas_mensualidades_centavos)}
            </span>
          </p>
          {simulacion.primera_mensualidad_centavos !==
            simulacion.demas_mensualidades_centavos && (
            <p className="mt-1 text-suave">
              La primera será de{" "}
              <span className="cifra">
                {formatearMoneda(simulacion.primera_mensualidad_centavos)}
              </span>
              , porque el monto no se divide exacto y los centavos que sobran van en
              ella.
            </p>
          )}
          {mesesPagados > 0 && (
            <p className="mt-1 text-suave">
              Quedarían {numMeses - mesesPagados} mensualidades pendientes.
            </p>
          )}
        </div>
      )}
      {/* Si la simulación falla, el bloque de arriba desaparecía sin más y
          parecía que el monto no daba para calcular nada. */}
      <AvisoDeApoyo consultas={[consulta]} queNoSeCargo="el cálculo de la mensualidad" />
    </>
  );
}
