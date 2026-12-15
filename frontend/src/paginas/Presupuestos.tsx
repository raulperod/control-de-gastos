/** Presupuesto mensual por etiqueta, con alertas e histórico de cumplimiento. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { etiquetasApi, presupuestosApi } from "../api/recursos";
import {
  AvisoDeApoyo,
  AvisoGuardado,
  BarraProgreso,
  Boton,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { SelectorDeMes } from "../componentes/comunes/Controles";
import { Modal } from "../componentes/comunes/Modal";
import { Tabla } from "../componentes/comunes/Tabla";
import type { NivelPresupuesto } from "../tipos";
import { moverPeriodo, nombrePeriodo, periodoActual } from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";

const PRESENTACION_NIVEL: Record<
  NivelPresupuesto,
  { texto: string; color: string; tono: "positivo" | "atencion" | "negativo" }
> = {
  normal: { texto: "En control", color: "var(--color-positivo)", tono: "positivo" },
  alerta: {
    texto: "Cerca del límite",
    color: "var(--color-atencion)",
    tono: "atencion",
  },
  excedido: { texto: "Excedido", color: "var(--color-negativo)", tono: "negativo" },
};

export default function Presupuestos() {
  const clienteConsultas = useQueryClient();
  const [periodo, setPeriodo] = useState(periodoActual);
  const [editorAbierto, setEditorAbierto] = useState(false);
  const [montos, setMontos] = useState<Record<number, number | null>>({});
  // Se recuerda qué campos tienen texto escrito para distinguir «vacío a
  // propósito» de «escrito mal»: si no, un monto inválido borraría el
  // presupuesto en silencio.
  const [conTexto, setConTexto] = useState<Record<number, boolean>>({});

  const consulta = useQuery({
    queryKey: ["presupuestos", periodo.anio, periodo.mes],
    queryFn: () => presupuestosApi.obtenerMes(periodo.anio, periodo.mes),
  });
  const consultaHistorico = useQuery({
    queryKey: ["presupuestos", "historico", periodo.anio, periodo.mes],
    queryFn: () => presupuestosApi.historico(periodo.anio, periodo.mes, 12),
  });
  const consultaEtiquetas = useQuery({
    queryKey: ["etiquetas"],
    queryFn: () => etiquetasApi.listar(),
  });

  // Lo que se gastó el mes pasado, del mismo cálculo que el Panel: es dinero que
  // salió ese mes, no lo que se compró en él. Solo se pide al abrir el editor, y
  // solo el desglose por etiqueta, no el Panel entero.
  const mesPasado = moverPeriodo(periodo.anio, periodo.mes, -1);
  const consultaMesPasado = useQuery({
    queryKey: ["presupuestos", "gasto_por_etiqueta", mesPasado],
    queryFn: () => presupuestosApi.gastoPorEtiqueta(mesPasado.anio, mesPasado.mes),
    enabled: editorAbierto,
  });
  const gastadoMesPasado = new Map(
    (consultaMesPasado.data ?? []).map((gasto) => [
      gasto.etiqueta_id,
      gasto.total_centavos,
    ]),
  );

  // Lo que lleva el mes mostrado: sirve al editor («Este mes llevas») y al renglón
  // «Sin presupuesto» del avance. Es una sola consulta, sin repetirse.
  const consultaEsteMes = useQuery({
    queryKey: ["presupuestos", "gasto_por_etiqueta", periodo],
    queryFn: () => presupuestosApi.gastoPorEtiqueta(periodo.anio, periodo.mes),
  });
  const gastadoEsteMes = new Map(
    (consultaEsteMes.data ?? []).map((gasto) => [gasto.etiqueta_id, gasto.total_centavos]),
  );

  // Los presupuestos del mes anterior, para «Completar con el mes anterior».
  const consultaAnterior = useQuery({
    queryKey: ["presupuestos", mesPasado.anio, mesPasado.mes],
    queryFn: () => presupuestosApi.obtenerMes(mesPasado.anio, mesPasado.mes),
    enabled: editorAbierto,
  });
  const presupuestosAnteriores = consultaAnterior.data?.presupuestos ?? [];

  const [aviso, setAviso] = useTemporal<string>(4000);

  const guardar = useMutation({
    mutationFn: () =>
      presupuestosApi.guardarMes(
        periodo.anio,
        periodo.mes,
        Object.entries(montos).flatMap(([etiquetaId, centavos]) =>
          centavos !== null && centavos > 0
            ? [{ etiqueta_id: Number(etiquetaId), monto_centavos: centavos }]
            : [],
        ),
      ),
    onSuccess: () => {
      clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
      setAviso(`Presupuestos de ${nombrePeriodo(periodo.anio, periodo.mes)} guardados`);
      setEditorAbierto(false);
    },
  });

  const copiar = useMutation({
    mutationFn: () => presupuestosApi.copiarMesAnterior(periodo.anio, periodo.mes),
    onSuccess: () => {
      clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  function abrirEditor() {
    const valores: Record<number, number | null> = {};
    const escritos: Record<number, boolean> = {};
    for (const renglon of consulta.data?.presupuestos ?? []) {
      valores[renglon.etiqueta_id] = renglon.monto_centavos;
      escritos[renglon.etiqueta_id] = true;
    }
    setMontos(valores);
    setConTexto(escritos);
    guardar.reset();
    setEditorAbierto(true);
  }

  // Solo toca las etiquetas vacías; no guarda hasta «Guardar presupuestos».
  function completarConMesAnterior() {
    const valores = { ...montos };
    const escritos = { ...conTexto };
    for (const anterior of presupuestosAnteriores) {
      const vacio = (valores[anterior.etiqueta_id] ?? null) === null && !escritos[anterior.etiqueta_id];
      if (vacio) {
        valores[anterior.etiqueta_id] = anterior.monto_centavos;
        escritos[anterior.etiqueta_id] = true;
      }
    }
    setMontos(valores);
    setConTexto(escritos);
  }

  // Un campo con texto escrito que no se interpreta como monto es un error, no un
  // presupuesto vacío.
  const etiquetasConMontoInvalido = Object.keys(conTexto)
    .map(Number)
    .filter((id) => conTexto[id] && (montos[id] === null || (montos[id] ?? 0) <= 0));

  const resumen = consulta.data;
  const conPresupuesto = new Set((resumen?.presupuestos ?? []).map((p) => p.etiqueta_id));
  const sinPresupuesto = (consultaEsteMes.data ?? []).filter(
    (gasto) =>
      gasto.total_centavos > 0 &&
      (gasto.etiqueta_id === null || !conPresupuesto.has(gasto.etiqueta_id)),
  );
  const totalSinPresupuesto = sinPresupuesto.reduce((t, g) => t + g.total_centavos, 0);
  const etiquetas = (consultaEtiquetas.data ?? []).filter((etiqueta) => etiqueta.activa);

  // También va en el estado vacío: un mes sin presupuestos con gasto es justo
  // donde más falta hace ver cuánto salió sin plan.
  const renglonSinPresupuesto =
    sinPresupuesto.length > 0 ? (
      <div className="mt-5 border-t border-borde pt-4">
        <p className="cifra text-sm font-medium">
          {`Sin presupuesto: ${formatearMoneda(totalSinPresupuesto)}`}
        </p>
        <p className="mt-1 text-xs text-suave">
          {sinPresupuesto.map((gasto) => gasto.nombre).join(", ")}
        </p>
      </div>
    ) : null;

  return (
    <>
      <EncabezadoPagina
        titulo="Presupuestos"
        descripcion="Cuánto piensas gastar por etiqueta y cómo vas con ese plan."
        acciones={
          <Boton variante="principal" onClick={abrirEditor} deshabilitado={!resumen}>
            Editar presupuestos
          </Boton>
        }
      />

      <AvisoGuardado mensaje={aviso} className="mb-4" />

      <Panel
        titulo="Avance del mes"
        className="mb-5"
        accion={<SelectorDeMes valor={periodo} onCambio={setPeriodo} />}
      >
        {copiar.isError && <MensajeError error={copiar.error} />}

        <EstadoConsulta
          consulta={consulta}
          estaVacio={(datos) => datos.presupuestos.length === 0}
          vacio={
            <>
              <EstadoVacio
                titulo="Este mes no tiene presupuestos"
                descripcion="Define cuánto quieres gastar en cada etiqueta para recibir alertas al acercarte al límite."
                // Solo lo que la cabecera no ofrece: definir desde cero ya es
                // «Editar presupuestos», arriba. Copiar el mes anterior es el atajo
                // propio de este estado, porque los presupuestos no pasan solos.
                accion={
                  resumen?.hay_mes_anterior ? (
                    <Boton
                      onClick={() => copiar.mutate()}
                      deshabilitado={copiar.isPending}
                    >
                      {copiar.isPending ? "Copiando…" : "Copiar los del mes anterior"}
                    </Boton>
                  ) : undefined
                }
              />
              {renglonSinPresupuesto}
            </>
          }
        >
          {(datos) => (
            <>
            <div className="mb-5 rounded-lg bg-control p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">Total del mes</span>
                  {/* El total se distingue por color y por texto, igual que cada
                      etiqueta: una barra que solo cambia de tono no dice nada a
                      quien no la ve. El nivel viene del servidor con los umbrales
                      que configuraste, no con unos fijos. */}
                  <Insignia tono={PRESENTACION_NIVEL[datos.nivel_alerta].tono}>
                    {PRESENTACION_NIVEL[datos.nivel_alerta].texto}
                  </Insignia>
                </div>
                <span className="cifra text-sm">
                  {formatearMoneda(datos.total_gastado_centavos)} de{" "}
                  {formatearMoneda(datos.total_presupuestado_centavos)} ·{" "}
                  {datos.porcentaje_total.toFixed(1)}%
                </span>
              </div>
              <BarraProgreso
                porcentaje={datos.porcentaje_total}
                color={PRESENTACION_NIVEL[datos.nivel_alerta].color}
                altura="h-2.5"
                etiqueta="Avance del presupuesto total del mes"
              />
            </div>

            <ul className="space-y-4">
              {datos.presupuestos.map((renglon) => {
                const nivel = PRESENTACION_NIVEL[renglon.nivel_alerta];
                return (
                  <li key={renglon.etiqueta_id}>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Insignia color={renglon.etiqueta_color}>
                          {renglon.etiqueta_nombre}
                        </Insignia>
                        <Insignia tono={nivel.tono}>{nivel.texto}</Insignia>
                      </div>
                      <span className="cifra text-sm">
                        <span className="font-medium">
                          {formatearMoneda(renglon.gastado_centavos)}
                        </span>
                        <span className="text-suave">
                          {" "}
                          de {formatearMoneda(renglon.monto_centavos)} ·{" "}
                          {renglon.porcentaje.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <BarraProgreso
                      porcentaje={renglon.porcentaje}
                      color={nivel.color}
                      etiqueta={`Presupuesto de ${renglon.etiqueta_nombre}`}
                    />
                    <p className="cifra mt-1 text-xs text-suave">
                      {renglon.disponible_centavos > 0
                        ? `Te quedan ${formatearMoneda(renglon.disponible_centavos)}`
                        : `Te pasaste por ${formatearMoneda(
                            renglon.gastado_centavos - renglon.monto_centavos,
                          )}`}
                    </p>
                  </li>
                );
              })}
            </ul>

            {renglonSinPresupuesto}
            </>
          )}
        </EstadoConsulta>
        <AvisoDeApoyo
          consultas={[consultaEsteMes]}
          queNoSeCargo="lo gastado este mes"
          singular
        />
      </Panel>

      <Panel titulo="Cumplimiento de los últimos meses">
        <EstadoConsulta
          consulta={consultaHistorico}
          estaVacio={(meses) => meses.length === 0}
          vacio={
            <EstadoVacio
              titulo="Todavía no hay histórico"
              descripcion="Aparecerá conforme registres presupuestos en más meses."
            />
          }
        >
          {(meses) => (
            <Tabla
              columnas={[
                { titulo: "Mes" },
                { titulo: "Presupuestado", numerica: true },
                { titulo: "Gastado", numerica: true },
                { titulo: "Resultado" },
              ]}
            >
              {meses.map((mes) => (
                <tr
                  key={`${mes.anio}-${mes.mes}`}
                  className="border-b border-borde last:border-0"
                >
                  <td className="py-2.5 pr-3">{mes.etiqueta_periodo}</td>
                  <td className="cifra py-2.5 pr-3 text-right">
                    {formatearMoneda(mes.presupuestado_centavos)}
                  </td>
                  <td className="cifra py-2.5 pr-3 text-right font-medium">
                    {formatearMoneda(mes.gastado_centavos)}
                  </td>
                  <td className="py-2.5">
                    <Insignia tono={mes.cumplido ? "positivo" : "negativo"}>
                      {mes.cumplido ? "Dentro del presupuesto" : "Excedido"}
                    </Insignia>
                  </td>
                </tr>
              ))}
            </Tabla>
          )}
        </EstadoConsulta>
      </Panel>

      <Modal
        abierto={editorAbierto}
        titulo={`Presupuestos de ${nombrePeriodo(periodo.anio, periodo.mes)}`}
        onCerrar={() => setEditorAbierto(false)}
      >
        <div className="grid gap-4">
          {guardar.isError && <MensajeError error={guardar.error} />}
          <p className="text-sm text-suave">
            Deja en blanco las etiquetas que no quieras presupuestar este mes.
          </p>

          <AvisoDeApoyo consultas={[consultaEtiquetas]} queNoSeCargo="las etiquetas" />
          <AvisoDeApoyo
            consultas={[consultaEsteMes]}
            queNoSeCargo="lo gastado este mes"
            singular
          />
          <AvisoDeApoyo
            consultas={[consultaMesPasado]}
            queNoSeCargo="lo gastado el mes pasado"
            singular
          />

          {presupuestosAnteriores.length > 0 && (
            <div>
              <Boton onClick={completarConMesAnterior}>Completar con el mes anterior</Boton>
            </div>
          )}

          <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
            {etiquetas.map((etiqueta) => {
              const invalido = etiquetasConMontoInvalido.includes(etiqueta.id);
              const identificador = `presupuesto-${etiqueta.id}`;
              return (
                <div key={etiqueta.id} className="flex items-center gap-3">
                  <label htmlFor={identificador} className="w-40 shrink-0">
                    <Insignia color={etiqueta.color}>{etiqueta.nombre}</Insignia>
                  </label>
                  <div className="flex-1">
                    <CampoMonto
                      id={identificador}
                      valorCentavos={montos[etiqueta.id] ?? null}
                      invalido={invalido}
                      onCambio={(centavos, texto) => {
                        setMontos({ ...montos, [etiqueta.id]: centavos });
                        setConTexto({
                          ...conTexto,
                          [etiqueta.id]: texto.trim() !== "",
                        });
                      }}
                    />
                    {invalido && (
                      <p className="mt-1 text-xs text-negativo">
                        Escribe un monto mayor que cero o deja el campo vacío.
                      </p>
                    )}
                    {(consultaEsteMes.data || consultaMesPasado.data) && (
                      <p className="cifra mt-1 flex flex-wrap gap-x-3 text-xs text-suave">
                        {consultaEsteMes.data && (
                          <span>
                            {`Este mes llevas ${formatearMoneda(
                              gastadoEsteMes.get(etiqueta.id) ?? 0,
                            )}`}
                          </span>
                        )}
                        {consultaMesPasado.data && (
                          <span>
                            {`El mes pasado: ${formatearMoneda(
                              gastadoMesPasado.get(etiqueta.id) ?? 0,
                            )}`}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setEditorAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={guardar.isPending || etiquetasConMontoInvalido.length > 0}
              onClick={() => guardar.mutate()}
            >
              {guardar.isPending ? "Guardando…" : "Guardar presupuestos"}
            </Boton>
          </div>
        </div>
      </Modal>
    </>
  );
}
