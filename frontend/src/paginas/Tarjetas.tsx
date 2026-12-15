/** Alta y panorama de las tarjetas de crédito. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { cuentasApi, tarjetasApi } from "../api/recursos";
import {
  avisoDia,
  avisoMonto,
  avisoTexto,
  Boton,
  Campo,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  MensajeError,
  Panel,
} from "../componentes/comunes/Basicos";
import { CampoCuenta } from "../componentes/comunes/CampoCuenta";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { ResumenTarjetaCredito } from "../componentes/comunes/ResumenTarjetaCredito";
import type { Tarjeta } from "../tipos";
import { COLORES_TARJETA, nombreDeColor } from "../utilidades/colores";

const COLORES_SUGERIDOS = COLORES_TARJETA;

interface FormularioTarjeta {
  alias: string;
  banco: string;
  diaCorte: number;
  diaLimitePago: number;
  limiteCentavos: number | null;
  color: string;
  cuentaPagoId: number | null;
}

function formularioVacio(): FormularioTarjeta {
  return {
    alias: "",
    banco: "",
    diaCorte: 15,
    diaLimitePago: 5,
    limiteCentavos: null,
    color: COLORES_SUGERIDOS[0],
    cuentaPagoId: null,
  };
}

export default function Tarjetas() {
  const clienteConsultas = useQueryClient();
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [formulario, setFormulario] = useState<FormularioTarjeta>(formularioVacio);
  const [enEdicion, setEnEdicion] = useState<Tarjeta | null>(null);
  const [confirmarReprogramacion, setConfirmarReprogramacion] = useState(false);

  const consulta = useQuery({
    queryKey: ["tarjetas", "resumen"],
    queryFn: () => tarjetasApi.resumenDeTodas(),
  });

  const consultaCuentas = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["msi"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // El gasto de cada etiqueta en Presupuestos cuelga de los cortes y las MSI.
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
  };

  const guardar = useMutation({
    mutationFn: (reprogramar: boolean) => {
      const datos = {
        alias: formulario.alias.trim(),
        banco: formulario.banco.trim(),
        dia_corte: formulario.diaCorte,
        dia_limite_pago: formulario.diaLimitePago,
        limite_credito_centavos: formulario.limiteCentavos ?? 0,
        color: formulario.color,
      };
      return enEdicion
        ? tarjetasApi.actualizar(enEdicion.id, {
            ...datos,
            // Solo si cambió: reenviar una cuenta ya desactivada la rechazaría.
            // Un nulo explícito la quita.
            ...(formulario.cuentaPagoId !== (enEdicion.cuenta_pago_id ?? null)
              ? { cuenta_pago_id: formulario.cuentaPagoId }
              : {}),
            reprogramar_mensualidades_pendientes: reprogramar,
          })
        : tarjetasApi.crear({
            ...datos,
            ...(formulario.cuentaPagoId !== null
              ? { cuenta_pago_id: formulario.cuentaPagoId }
              : {}),
          });
    },
    onSuccess: () => {
      invalidar();
      setFormularioAbierto(false);
      setConfirmarReprogramacion(false);
      setEnEdicion(null);
    },
  });

  function abrirNueva() {
    setEnEdicion(null);
    setFormulario(formularioVacio());
    guardar.reset();
    setFormularioAbierto(true);
  }

  function abrirEdicion(tarjeta: Tarjeta) {
    setEnEdicion(tarjeta);
    setFormulario({
      alias: tarjeta.alias,
      banco: tarjeta.banco,
      diaCorte: tarjeta.dia_corte,
      diaLimitePago: tarjeta.dia_limite_pago,
      limiteCentavos: tarjeta.limite_credito_centavos,
      color: tarjeta.color,
      cuentaPagoId: tarjeta.cuenta_pago_id ?? null,
    });
    guardar.reset();
    setFormularioAbierto(true);
  }

  // Cambiar el día de corte reprograma el calendario de las compras a MSI en
  // curso: el backend lo exige de forma explícita y el usuario debe confirmarlo.
  const cambiaElDiaDeCorte =
    enEdicion !== null && enEdicion.dia_corte !== formulario.diaCorte;

  function enviar() {
    if (cambiaElDiaDeCorte) {
      setConfirmarReprogramacion(true);
      return;
    }
    guardar.mutate(false);
  }

  const diaValido = (dia: number) => Number.isInteger(dia) && dia >= 1 && dia <= 31;
  const valido =
    formulario.alias.trim() !== "" &&
    formulario.banco.trim() !== "" &&
    formulario.limiteCentavos !== null &&
    formulario.limiteCentavos > 0 &&
    diaValido(formulario.diaCorte) &&
    diaValido(formulario.diaLimitePago);


  return (
    <>
      <EncabezadoPagina
        titulo="Tarjetas de crédito"
        descripcion="Tus tarjetas, de la más urgente de pagar a la menos."
        acciones={
          <Boton variante="principal" onClick={abrirNueva}>
            Nueva tarjeta
          </Boton>
        }
      />

      <EstadoConsulta
        consulta={consulta}
        estaVacio={(lista) => lista.length === 0}
        vacio={
          // Sin botón propio: «Nueva tarjeta», en la cabecera, hace lo mismo, y dos
          // azules para una sola acción compiten justo cuando menos se sabe qué hacer.
          <Panel>
            <EstadoVacio
              titulo="Todavía no registras tarjetas"
              descripcion="Agrega tus tarjetas con su día de corte y su día límite de pago para saber en qué corte cae cada compra."
            />
          </Panel>
        }
      >
        {(resumenes) => (
        // Mismo criterio que en el panel: las columnas las decide el ancho, con un
        // mínimo por tarjeta, no una lista de cortes que hay que mantener a mano.
        <div className="grid gap-5 grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))]">
          {resumenes.map((resumen) => (
            <div key={resumen.tarjeta.id} className="flex flex-col gap-2">
              <ResumenTarjetaCredito resumen={resumen} />
              <div className="flex justify-end">
                <Boton
                  variante="discreto"
                  aria-label={`Editar la tarjeta ${resumen.tarjeta.alias}`}
                  onClick={() => abrirEdicion(resumen.tarjeta)}
                >
                  Editar tarjeta
                </Boton>
              </div>
            </div>
          ))}
        </div>
        )}
      </EstadoConsulta>

      <Modal
        abierto={formularioAbierto}
        titulo={enEdicion ? `Editar «${enEdicion.alias}»` : "Nueva tarjeta de crédito"}
        onCerrar={() => setFormularioAbierto(false)}
      >
        <div className="grid gap-4">
          {guardar.isError && <MensajeError error={guardar.error} />}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Alias" requerido ayuda="Cómo la identificas tú" error={avisoTexto(formulario.alias, "un alias")}>
              <input
                type="text"
                maxLength={60}
                placeholder="Ej. Tarjeta principal"
                className={CLASES_ENTRADA}
                value={formulario.alias}
                onChange={(evento) =>
                  setFormulario({ ...formulario, alias: evento.target.value })
                }
              />
            </Campo>
            <Campo etiqueta="Banco" requerido error={avisoTexto(formulario.banco, "el banco")}>
              <input
                type="text"
                maxLength={60}
                className={CLASES_ENTRADA}
                value={formulario.banco}
                onChange={(evento) =>
                  setFormulario({ ...formulario, banco: evento.target.value })
                }
              />
            </Campo>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo
              error={avisoDia(formulario.diaCorte)}
              etiqueta="Día de corte"
              requerido
              ayuda="Si eliges 31, en meses más cortos se ajusta al último día."
            >
              <input
                type="number"
                min={1}
                max={31}
                className={CLASES_ENTRADA}
                value={formulario.diaCorte}
                onChange={(evento) =>
                  setFormulario({ ...formulario, diaCorte: Number(evento.target.value) })
                }
              />
            </Campo>
            <Campo etiqueta="Día límite de pago" requerido error={avisoDia(formulario.diaLimitePago)}>
              <input
                type="number"
                min={1}
                max={31}
                className={CLASES_ENTRADA}
                value={formulario.diaLimitePago}
                onChange={(evento) =>
                  setFormulario({
                    ...formulario,
                    diaLimitePago: Number(evento.target.value),
                  })
                }
              />
            </Campo>
          </div>

          <Campo etiqueta="Límite de crédito" requerido error={avisoMonto(formulario.limiteCentavos)}>
            <CampoMonto
              valorCentavos={formulario.limiteCentavos}
              onCambio={(centavos) =>
                setFormulario({ ...formulario, limiteCentavos: centavos })
              }
            />
          </Campo>

          <CampoCuenta
            etiqueta="Cuenta de pago habitual"
            valor={formulario.cuentaPagoId}
            onCambio={(cuentaId) => setFormulario({ ...formulario, cuentaPagoId: cuentaId })}
            cuentas={consultaCuentas.data ?? []}
          />

          <div>
            <p id="titulo-color-tarjeta" className="mb-2 text-xs font-medium text-suave">
              Color identificador
            </p>
            {/* Agrupados, como en el selector de etiquetas: sueltos, un lector de
                pantalla anuncia seis botones de color sin decir de qué conjunto
                son ni cuántos hay. */}
            <div
              role="group"
              aria-labelledby="titulo-color-tarjeta"
              className="flex gap-2"
            >
              {COLORES_SUGERIDOS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Usar el color ${nombreDeColor(color)}`}
                  aria-pressed={formulario.color === color}
                  onClick={() => setFormulario({ ...formulario, color })}
                  className={`pulsable h-8 w-8 rounded-full ${
                    formulario.color === color ? "ring-2 ring-acento ring-offset-2" : ""
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={!valido || guardar.isPending}
              onClick={enviar}
            >
              {guardar.isPending ? "Guardando…" : "Guardar tarjeta"}
            </Boton>
          </div>
        </div>
      </Modal>

      <DialogoConfirmacion
        abierto={confirmarReprogramacion}
        titulo="Cambiar el día de corte"
        peligroso={false}
        textoConfirmar="Sí, reprogramar"
        mensaje={
          "Al cambiar el día de corte se reprograman las mensualidades pendientes " +
          "de las compras a meses sin intereses de esta tarjeta. Las mensualidades " +
          "ya pagadas conservan su fecha original."
        }
        detalle={
          enEdicion && (
            <span>
              Día de corte: {enEdicion.dia_corte} → {formulario.diaCorte}
            </span>
          )
        }
        procesando={guardar.isPending}
        onCancelar={() => setConfirmarReprogramacion(false)}
        onConfirmar={() => guardar.mutate(true)}
      />
    </>
  );
}
