/** Ficha resumida de una tarjeta de crédito: saldo, utilización y vencimientos. */

import { Link } from "react-router-dom";

import type { NivelAlerta, ResumenTarjeta } from "../../tipos";
import {
  formatearFecha,
  textoDiasRestantes,
  vencimientoProximoDeTarjeta,
} from "../../utilidades/fechas";
import { formatearMoneda, montoParaCopiar } from "../../utilidades/moneda";
import { plural } from "../../utilidades/texto";
import { BarraProgreso, clasesBoton, Dato, Insignia } from "./Basicos";
import { BotonCopiar } from "./BotonCopiar";

// El nivel se distingue por color **y** por texto: nadie debe depender solo del color.
const PRESENTACION_NIVEL: Record<
  NivelAlerta,
  { texto: string; color: string; tono: "positivo" | "atencion" | "negativo" }
> = {
  normal: {
    texto: "Uso bajo",
    color: "var(--color-positivo)",
    tono: "positivo",
  },
  medio: {
    texto: "Uso medio",
    color: "var(--color-atencion)",
    tono: "atencion",
  },
  alto: {
    texto: "Uso alto",
    color: "var(--color-negativo)",
    tono: "negativo",
  },
};

export function ResumenTarjetaCredito({
  resumen,
  conEnlace = true,
}: {
  resumen: ResumenTarjeta;
  conEnlace?: boolean;
}) {
  const { tarjeta } = resumen;
  const nivel = PRESENTACION_NIVEL[resumen.nivel_alerta];
  const Titulo = conEnlace ? "h2" : "p";
  // Pasó la fecha sin pago registrado. No se afirma una deuda: casi siempre ya
  // se pagó en el banco y falta registrarlo.
  const limiteSinRegistrar = resumen.dias_para_limite_pago < 0;
  const cortesSinRegistrar = resumen.cortes_pendientes.filter((corte) => corte.vencido);
  const vencimientoProximo = vencimientoProximoDeTarjeta(resumen);

  return (
    // Tarjeta agrupada como cualquier otro panel: sin contorno, separada por el
    // tono. El borde transparente está para que, cuando la tarjeta es un enlace,
    // el del acento aparezca al pasar el ratón sin mover nada de lugar.
    //
    // El enlace es solo el nombre, y su área se estira a toda la ficha. Antes la
    // ficha entera era un `<a>`: el lector de pantalla leía unos 500 caracteres
    // como nombre del enlace, y no había encabezado para saltar de una a otra.
    // Con el foco dentro, el anillo se dibuja alrededor de la ficha completa.
    <article
      className={`relative h-full rounded-xl border border-transparent bg-superficie shadow-tarjeta transition-colors ${
        conEnlace
          ? "hover:border-acento has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-acento has-[a:focus-visible]:outline-solid"
          : ""
      }`}
    >
      {/* La franja de arriba es el color de la tarjeta: identidad, como en
          Cartera. Sin raya bajo el encabezado; lo separa el espacio. */}
      <header
        className="flex items-center justify-between gap-3 rounded-t-xl border-t-[3px] px-5 pb-1 pt-4"
        style={{ borderTopColor: tarjeta.color }}
      >
        <div className="min-w-0">
          {/* Encabezado solo en la lista: en el detalle, el nombre ya es el h1
              de la pantalla y repetirlo como h2 lo anunciaba dos veces. */}
          <Titulo className="truncate text-sm font-semibold" title={tarjeta.alias}>
            {conEnlace ? (
              <Link
                to={`/tarjetas/${tarjeta.id}`}
                className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
              >
                {tarjeta.alias}
              </Link>
            ) : (
              tarjeta.alias
            )}
          </Titulo>
          <p className="text-xs text-suave">{tarjeta.banco}</p>
        </div>
        {/* Con algo sin registrar, eso es lo que se dice: «uso bajo» en verde
            junto a un pago sin registrar se leía como que todo iba bien. */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {vencimientoProximo && <Insignia tono="atencion">{vencimientoProximo}</Insignia>}
          {resumen.saldo_anterior_vencido ? (
            <Insignia tono="atencion">Sin registrar</Insignia>
          ) : (
            <Insignia tono={nivel.tono}>{nivel.texto}</Insignia>
          )}
        </div>
      </header>

      <div className="space-y-4 p-5">
        {/* Una sola línea: el detalle corte por corte vive en «Cortes por pagar»
            del detalle de la tarjeta, que es donde se registra. Ahí no se repite. */}
        {conEnlace && resumen.saldo_vencido_centavos > 0 && (
          <p className="rounded-lg bg-atencion-suave px-4 py-2.5 text-xs font-semibold text-atencion">
            {`${plural(cortesSinRegistrar.length, "corte")} sin registrar · ${formatearMoneda(
              resumen.saldo_vencido_centavos,
            )}`}
          </p>
        )}

        {/* Lo que hay que pagar y para cuándo: el pago pendiente más cercano. Si
            un corte cerrado sigue al corriente, es ese, no el del corte en curso,
            que vence después. */}
        <div>
          <p className="text-xs text-suave">
            {resumen.proximo_pago_centavos === null
              ? "Nada por pagar"
              : "Próximo pago para no generar intereses"}
          </p>
          {resumen.proximo_pago_centavos !== null && resumen.proximo_pago_fecha && (
            <>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="cifra text-2xl font-semibold">
                  {formatearMoneda(resumen.proximo_pago_centavos)}
                </p>
                {/* Por encima del enlace que cubre la ficha, para que se pueda pulsar. */}
                <span className="relative">
                  <BotonCopiar texto={montoParaCopiar(resumen.proximo_pago_centavos)} />
                </span>
                {conEnlace && (
                  <span className="relative">
                    <Link
                      to={`/tarjetas/${tarjeta.id}?pagar`}
                      className={clasesBoton("secundario")}
                      aria-label={`Registrar pago de ${tarjeta.alias}`}
                    >
                      Registrar pago
                    </Link>
                  </span>
                )}
              </div>
              <p className="text-xs text-suave">
                Antes del {formatearFecha(resumen.proximo_pago_fecha)}
                {/* Con días negativos diría «Venció hace N días»: lo sin registrar
                    ya se dice arriba, sin afirmar una deuda. */}
                {resumen.proximo_pago_dias !== null &&
                  resumen.proximo_pago_dias >= 0 &&
                  ` · ${textoDiasRestantes(resumen.proximo_pago_dias)}`}
                {resumen.proximo_pago_es_corte_en_curso ? " · corte en curso" : ""}
              </p>
            </>
          )}
          {!resumen.proximo_pago_es_corte_en_curso &&
            resumen.pago_para_no_generar_intereses_centavos > 0 && (
              <p className="mt-1.5 text-xs text-suave">
                Después:{" "}
                <span className="cifra font-medium text-texto">
                  {formatearMoneda(resumen.pago_para_no_generar_intereses_centavos)}
                </span>{" "}
                del corte en curso, antes del {formatearFecha(resumen.fecha_limite_pago)}.
              </p>
            )}
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-xs">
            <span className="text-suave">Uso de la línea</span>
            <span className="cifra font-medium" style={{ color: nivel.color }}>
              {resumen.porcentaje_utilizacion.toFixed(1)}%
            </span>
          </div>
          <BarraProgreso
            porcentaje={resumen.porcentaje_utilizacion}
            color={nivel.color}
            etiqueta={`Uso de la línea de ${tarjeta.alias}`}
          />
          <p className="cifra mt-1.5 text-xs text-suave">
            {formatearMoneda(resumen.deuda_utilizada_centavos)} de{" "}
            {formatearMoneda(tarjeta.limite_credito_centavos)} · disponible{" "}
            {formatearMoneda(resumen.credito_disponible_centavos)}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-4 border-t border-borde pt-4">
          <Dato etiqueta="Próximo corte">
            <span className="block">{formatearFecha(resumen.fecha_corte_actual)}</span>
            <span className="text-xs font-normal text-suave">
              {textoDiasRestantes(resumen.dias_para_corte)}
            </span>
          </Dato>
          <Dato etiqueta="Límite de pago">
            <span className={`block ${limiteSinRegistrar ? "text-atencion" : ""}`}>
              {formatearFecha(resumen.fecha_limite_pago)}
            </span>
            <span
              className={`text-xs font-normal ${limiteSinRegistrar ? "text-atencion" : "text-suave"}`}
            >
              {limiteSinRegistrar
                ? "Sin registrar"
                : textoDiasRestantes(resumen.dias_para_limite_pago)}
            </span>
          </Dato>
          <Dato etiqueta="Gastos del periodo">
            <span className="cifra">
              {formatearMoneda(resumen.gastos_periodo_centavos)}
            </span>
          </Dato>
          <Dato etiqueta="Mensualidades MSI">
            <span className="cifra">
              {formatearMoneda(resumen.mensualidades_periodo_centavos)}
            </span>
          </Dato>
        </dl>
      </div>
    </article>
  );
}
