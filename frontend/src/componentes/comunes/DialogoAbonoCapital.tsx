/**
 * Registrar un abono a capital en un crédito con tasa.
 *
 * Antes de guardar enseña cómo queda el crédito. La cuenta la hace el servidor
 * (la amortización vive en el dominio y no debe duplicarse aquí), así que la
 * simulación es una consulta; se pide cuando el usuario deja de teclear el monto,
 * no en cada tecla, y nunca de forma periódica.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { creditosApi, cuentasApi } from "../../api/recursos";
import type { Credito, ModoAbono } from "../../tipos";
import { cuentaPorOmision } from "../../utilidades/cuentas";
import { formatearFecha, hoyISO } from "../../utilidades/fechas";
import { formatearMoneda } from "../../utilidades/moneda";
import { Boton, Campo, MensajeError } from "./Basicos";
import { CampoCuenta } from "./CampoCuenta";
import { CampoFecha } from "./CampoFecha";
import { CampoMonto } from "./CampoMonto";
import { ControlSegmentado } from "./Controles";
import { Modal } from "./Modal";

const ESPERA_DE_SIMULACION_MS = 400;

export function DialogoAbonoCapital({
  credito,
  alAbonar,
  alCancelar,
}: {
  /** El crédito al que se abona; `null` mantiene el diálogo cerrado. */
  credito: Credito | null;
  alAbonar: (credito: Credito) => void;
  alCancelar: () => void;
}) {
  return (
    <Modal
      abierto={credito !== null}
      titulo="Abonar a capital"
      onCerrar={alCancelar}
      ancho="max-w-md"
    >
      {/* El formulario solo existe con el diálogo abierto: cada apertura empieza
          limpia, sin heredar el monto ni el error de la vez anterior. */}
      {credito && (
        <FormularioAbono credito={credito} alAbonar={alAbonar} alCancelar={alCancelar} />
      )}
    </Modal>
  );
}

function FormularioAbono({
  credito,
  alAbonar,
  alCancelar,
}: {
  credito: Credito;
  alAbonar: (credito: Credito) => void;
  alCancelar: () => void;
}) {
  const [montoCentavos, setMontoCentavos] = useState<number | null>(null);
  const [fecha, setFecha] = useState(hoyISO);
  const [modo, setModo] = useState<ModoAbono>("reducir_plazo");
  // El monto que ya "se asentó": es el que viaja en la consulta.
  const [montoAsentado, setMontoAsentado] = useState<number | null>(null);
  // El abono sale de una cuenta aun con descuento de nómina: se paga aparte del
  // sueldo. Sigue a la habitual del crédito mientras no se toque el campo.
  const [cuentaElegida, setCuentaElegida] = useState<number | null>(null);
  const [cuentaTocada, setCuentaTocada] = useState(false);

  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consultaCuentas.data ?? [];
  const hayCuentas = cuentas.some((cuenta) => cuenta.activa);
  const cuentaDelAbono = cuentaTocada
    ? cuentaElegida
    : cuentaPorOmision("pago_credito", cuentas, credito.cuenta_pago_id);

  useEffect(() => {
    const espera = setTimeout(
      () => setMontoAsentado(montoCentavos),
      ESPERA_DE_SIMULACION_MS,
    );
    return () => clearTimeout(espera);
  }, [montoCentavos]);

  const montoValido = montoCentavos !== null && montoCentavos > 0;
  const completo = montoValido && fecha !== "";
  const asentado = montoAsentado === montoCentavos;

  const simulacion = useQuery({
    queryKey: [
      "creditos",
      "simular_abono",
      { id: credito.id, monto: montoAsentado, modo, fecha },
    ],
    queryFn: () =>
      creditosApi.simularAbono(credito.id, montoAsentado as number, modo, fecha),
    enabled: completo && asentado && montoAsentado !== null && montoAsentado > 0,
    retry: false,
  });

  const abonar = useMutation({
    mutationFn: () => {
      if (!completo) throw new Error("Captura el monto y la fecha del abono.");
      return creditosApi.abonar(credito.id, {
        monto_centavos: montoCentavos,
        modo,
        fecha,
        // Sin cuentas activas el campo no se pinta: se omite y el servidor decide.
        ...(hayCuentas ? { cuenta_id: cuentaDelAbono } : {}),
      });
    },
    onSuccess: (actualizado) => alAbonar(actualizado),
  });

  const vistaPrevia = completo && asentado ? simulacion.data : undefined;
  // Se registra solo lo que se vio: la consulta va por monto, modo y fecha, así
  // que una simulación exitosa y sin recargar corresponde a lo que hay en pantalla.
  const vistaVigente =
    vistaPrevia !== undefined && simulacion.isSuccess && !simulacion.isFetching;

  const enviar = () => {
    if (!completo || !vistaVigente || abonar.isPending) return;
    abonar.mutate();
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(evento) => {
        evento.preventDefault();
        enviar();
      }}
    >
      {abonar.isError && <MensajeError error={abonar.error} />}

      <p className="text-sm text-suave">
        El abono baja el capital que debes. Elige si prefieres terminar de pagar antes o
        que cada pago sea menor.
      </p>

      <Campo etiqueta="Monto del abono" requerido>
        <CampoMonto
          valorCentavos={montoCentavos}
          onCambio={(centavos) => setMontoCentavos(centavos)}
          autoFocus
        />
      </Campo>

      <CampoFecha
        etiqueta="Fecha del abono"
        valor={fecha}
        alCambiar={setFecha}
        conAtajos
      />

      <CampoCuenta
        etiqueta="Cuenta de la que sale el abono"
        valor={cuentaDelAbono}
        onCambio={(cuentaId) => {
          setCuentaElegida(cuentaId);
          setCuentaTocada(true);
        }}
        cuentas={cuentas}
      />

      <Campo etiqueta="Qué quieres reducir" agrupa>
        <ControlSegmentado<ModoAbono>
          etiqueta="Qué quieres reducir"
          extendido
          valor={modo}
          onCambio={setModo}
          opciones={[
            { valor: "reducir_plazo", texto: "Reducir plazo" },
            { valor: "reducir_mensualidad", texto: "Reducir mensualidad" },
          ]}
        />
      </Campo>

      <div aria-live="polite" className="min-h-16 rounded-lg bg-control px-4 py-3 text-sm">
        {!completo && (
          <p className="text-suave">
            Escribe el monto para ver cómo queda tu crédito.
          </p>
        )}
        {completo && (!asentado || simulacion.isFetching) && (
          <p className="text-suave">Calculando…</p>
        )}
        {completo && asentado && simulacion.isError && (
          <MensajeError error={simulacion.error} />
        )}
        {vistaPrevia && !simulacion.isFetching && (
          <div className="grid gap-1">
            <p className="font-semibold">
              {modo === "reducir_plazo"
                ? `Terminas de pagar el ${formatearFecha(vistaPrevia.fecha_liquidacion)} (${
                    vistaPrevia.num_pagos_restantes
                  } ${vistaPrevia.num_pagos_restantes === 1 ? "pago restante" : "pagos restantes"})`
                : `Tu pago queda en ${formatearMoneda(vistaPrevia.pago_centavos)}`}
            </p>
            <p className="text-positivo">
              {`Te ahorras ${formatearMoneda(vistaPrevia.interes_ahorrado_centavos)} de interés`}
            </p>
          </div>
        )}
      </div>

      <div className="mt-2 flex justify-end gap-2">
        <Boton onClick={alCancelar} deshabilitado={abonar.isPending}>
          Cancelar
        </Boton>
        <Boton
          variante="principal"
          tipo="submit"
          deshabilitado={!completo || !vistaVigente || abonar.isPending}
        >
          {abonar.isPending ? "Guardando…" : "Registrar abono"}
        </Boton>
      </div>
    </form>
  );
}
