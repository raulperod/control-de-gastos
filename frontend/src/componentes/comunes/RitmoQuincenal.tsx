/**
 * El mes en dos tiempos, que es como de verdad llega el dinero.
 *
 * Un panel normal dibujaría una barra mensual, pero el sueldo no cae una vez al
 * mes: cae el 15 y el último día. Partir el mes en dos quincenas hace visible la
 * pregunta que uno se hace de verdad —«¿cuánto falta para la próxima?»— en vez de
 * un porcentaje del mes que no significa nada para nadie.
 *
 * Las fechas se manejan como texto ISO: `new Date("2026-08-14")` se interpretaría
 * como UTC y adelantaría el día.
 */

import { diasDelMes } from "../../utilidades/fechas";

const FIN_PRIMERA_QUINCENA = 15;

export function RitmoQuincenal({ hoy }: { hoy: string }) {
  const [anioTexto, mesTexto, diaTexto] = hoy.split("-");
  const anio = Number(anioTexto);
  const mes = Number(mesTexto);
  const dia = Number(diaTexto);
  if (!anio || !mes || !dia) return null;

  const ultimoDia = diasDelMes(anio, mes);
  const enPrimera = dia <= FIN_PRIMERA_QUINCENA;

  const avancePrimera = enPrimera ? (dia / FIN_PRIMERA_QUINCENA) * 100 : 100;
  const diasSegunda = ultimoDia - FIN_PRIMERA_QUINCENA;
  const avanceSegunda = enPrimera
    ? 0
    : ((dia - FIN_PRIMERA_QUINCENA) / diasSegunda) * 100;

  const faltan = enPrimera ? FIN_PRIMERA_QUINCENA - dia : ultimoDia - dia;
  const texto =
    faltan === 0
      ? "Hoy cierra la quincena"
      : faltan === 1
        ? "Falta 1 día para que cierre"
        : `Faltan ${faltan} días para que cierre`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-semibold text-suave">
          {enPrimera ? "Primera quincena" : "Segunda quincena"}
        </span>
        <span className="text-xs text-tenue">{texto}</span>
      </div>
      <div
        className="flex gap-1.5"
        role="img"
        aria-label={`${enPrimera ? "Primera" : "Segunda"} quincena del mes. ${texto}.`}
      >
        <Tiempo avance={avancePrimera} />
        <Tiempo avance={avanceSegunda} />
      </div>
    </div>
  );
}

function Tiempo({ avance }: { avance: number }) {
  return (
    <span
      aria-hidden="true"
      className="h-1.5 flex-1 overflow-hidden rounded-full bg-borde"
    >
      {/* Desplazada y no con `width`, como `BarraProgreso`: sin recalcular la
          disposición y sin aplastar el extremo redondeado. */}
      <span
        className="block h-full w-full rounded-full bg-acento transition-transform duration-500 ease-entrada"
        style={{ transform: `translateX(${Math.min(100, Math.max(0, avance)) - 100}%)` }}
      />
    </span>
  );
}
