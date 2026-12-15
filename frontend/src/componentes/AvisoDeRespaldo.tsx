/**
 * Aviso semanal del Panel para descargar un respaldo.
 *
 * Lo decide el servidor (`toca_recordar`) con la fecha de México y viaja dentro de
 * la respuesta del Panel: mostrarlo no cuesta ninguna petición más.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HardDriveDownload } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";

import { CLAVE_RESPALDO, respaldoApi } from "../api/recursos";
import type { EstadoRespaldo } from "../tipos";
import { textoAvisoRespaldo } from "../utilidades/respaldo";
import { Boton, clasesBoton, MensajeError } from "./comunes/Basicos";

export function AvisoDeRespaldo({
  estado,
  className = "",
}: {
  estado: EstadoRespaldo;
  className?: string;
}) {
  const clienteConsultas = useQueryClient();
  const idTitulo = useId();
  // Se esconde al pulsar «Ahora no», sin esperar al servidor; si falla, vuelve con
  // el motivo.
  const [pospuesto, setPospuesto] = useState(false);
  const posponer = useMutation({
    mutationFn: respaldoApi.posponer,
    onMutate: () => setPospuesto(true),
    onError: () => setPospuesto(false),
    onSuccess: (nuevo) => {
      clienteConsultas.setQueryData(CLAVE_RESPALDO, nuevo);
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  if (!estado.toca_recordar || pospuesto) return null;

  return (
    <section
      aria-labelledby={idTitulo}
      className={`flex flex-col gap-3 rounded-xl bg-atencion-suave px-4 py-3.5 sm:flex-row sm:items-center ${className}`}
    >
      <HardDriveDownload aria-hidden="true" className="hidden h-5 w-5 shrink-0 text-atencion sm:block" />
      <div className="min-w-0 flex-1">
        <h2 id={idTitulo} className="text-sm font-semibold text-atencion">
          Haz un respaldo de tus datos
        </h2>
        <p className="mt-0.5 text-sm">{textoAvisoRespaldo(estado)}</p>
        {/* Sobre el tinte de atención, el gris secundario se ve sucio: va en el color del texto. */}
        <p className="mt-0.5 text-xs">«Ahora no» lo vuelve a mostrar en una semana.</p>
        {posponer.isError && (
          <div className="mt-2">
            <MensajeError error={posponer.error} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Boton onClick={() => posponer.mutate()} deshabilitado={posponer.isPending}>
          Ahora no
        </Boton>
        {/* Secundario: el azul relleno del Panel es «Nuevo gasto»; el aviso ya destaca por su tinte. */}
        <Link to="/ajustes#respaldo" className={`${clasesBoton("secundario")} font-semibold`}>
          Hacer respaldo
        </Link>
      </div>
    </section>
  );
}
