/**
 * Cuentas: cuánto hay hoy en cada una (nómina o débito, ahorro, efectivo).
 *
 * El saldo no se captura: sale del saldo con que se dio de alta la cuenta más todo
 * lo que se registra con ella —gastos, ingresos, pagos, transferencias y ajustes—,
 * y lo calcula el servidor. Aquí solo se mueve dinero entre cuentas, se cuadra con
 * el banco y, en las de ahorro, se registra el rendimiento.
 *
 * El rendimiento se propone calculado, pero lo que cuenta como ingreso es el que se
 * confirma: el banco redondea, retiene y deposita en fechas que no siempre son fin
 * de mes. Es el mismo trato que la nómina en «Fijos y nómina».
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { ahorroApi, cuentasApi } from "../api/recursos";
import {
  AvisoGuardado,
  avisoMonto,
  avisoTexto,
  Boton,
  Campo,
  CLASES_ENTRADA,
  EncabezadoPagina,
  EstadoConsulta,
  EstadoVacio,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import { CampoMonto } from "../componentes/comunes/CampoMonto";
import { ControlSegmentado } from "../componentes/comunes/Controles";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { Tabla } from "../componentes/comunes/Tabla";
import type {
  CajaAhorro,
  Cuenta,
  CuentaEntrada,
  MovimientoHistorial,
  OrigenMovimiento,
  PeriodicidadAbono,
  RendimientoPendiente,
  TipoCuenta,
} from "../tipos";
import { COLORES_TARJETA, nombreDeColor } from "../utilidades/colores";
import { diaAnteriorISO, diaSiguienteISO, formatearFecha, hoyISO } from "../utilidades/fechas";
import { formatearMoneda } from "../utilidades/moneda";
import { formatearTasa, tasaABps, tasaATexto } from "../utilidades/tasas";
import { plural } from "../utilidades/texto";

const NOMBRE_DE_TIPO: Record<TipoCuenta, string> = {
  debito: "Nómina o débito",
  ahorro: "Ahorro",
  efectivo: "Efectivo",
};

const FUERA_DE_MIS_CUENTAS = "Fuera de mis cuentas";

/** Lo que el historial dice aparte cuando la descripción no basta para saber de dónde viene. */
const ORIGEN_VISIBLE: Partial<Record<OrigenMovimiento, string>> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
};

/** Movimientos propios de la cuenta: se borran aquí. Los demás, en su pantalla. */
const ORIGENES_PROPIOS: OrigenMovimiento[] = [
  "entrada",
  "salida",
  "rendimiento",
  "ajuste_a_favor",
  "ajuste_en_contra",
];

function nombreEnLista(cuenta: Cuenta): string {
  return cuenta.banco ? `${cuenta.nombre} — ${cuenta.banco}` : cuenta.nombre;
}

/**
 * Todo lo que cambia cuando se mueve dinero: los saldos, el Panel y, con un
 * rendimiento, los ingresos y la proyección. Marcar como viejas las consultas que
 * no están a la vista no las pide: se piden al volver a su pantalla.
 */
function useInvalidarSaldos() {
  const clienteConsultas = useQueryClient();
  return () => {
    for (const clave of ["cuentas", "dashboard", "ahorro", "ingresos", "simulador"]) {
      clienteConsultas.invalidateQueries({ queryKey: [clave] });
    }
  };
}

export default function Cuentas() {
  const [aviso, setAviso] = useTemporal<string>(4000);
  const [formulario, setFormulario] = useState<{ cuenta: Cuenta | null } | null>(null);
  const [aEliminar, setAEliminar] = useState<Cuenta | null>(null);
  const [transferir, setTransferir] = useState(false);
  const [aAjustar, setAAjustar] = useState<Cuenta | null>(null);
  const [historialDe, setHistorialDe] = useState<Cuenta | null>(null);
  const [aConfirmar, setAConfirmar] = useState<RendimientoPendiente | null>(null);
  const [rendimientoDe, setRendimientoDe] = useState<CajaAhorro | null>(null);
  // Cada diálogo se vuelve a montar al abrirse: así arranca limpio, sin lo que se
  // escribió la vez anterior, y al cerrarse conserva su contenido mientras se va.
  const [aperturas, setAperturas] = useState<Record<string, number>>({});
  const abrir = (dialogo: string, accion: () => void) => {
    setAperturas((previas) => ({ ...previas, [dialogo]: (previas[dialogo] ?? 0) + 1 }));
    accion();
  };
  const clave = (dialogo: string) => `${dialogo}-${aperturas[dialogo] ?? 0}`;

  const consulta = useQuery({
    queryKey: ["cuentas"],
    queryFn: () => cuentasApi.listar(),
  });
  const cuentas = consulta.data ?? [];
  const hayAhorro = cuentas.some((cuenta) => cuenta.tipo === "ahorro");

  // El rendimiento solo existe en las de ahorro: sin ninguna, no se pregunta.
  const consultaAhorro = useQuery({
    queryKey: ["ahorro"],
    queryFn: () => ahorroApi.resumen(),
    enabled: hayAhorro,
  });
  const ahorro = hayAhorro ? consultaAhorro.data : undefined;
  const cajaDe = (cuenta: Cuenta) => ahorro?.cajas.find((caja) => caja.id === cuenta.id);

  const avisarRendimiento = (montoCentavos: number, caja: string) =>
    setAviso(`Rendimiento de ${formatearMoneda(montoCentavos)} registrado en ${caja}`);

  return (
    <>
      <EncabezadoPagina
        titulo="Cuentas"
        descripcion={
          <>
            Cuánto tienes hoy en cada cuenta, con todo lo que registras en ella. Para
            ahorrar hacia algo concreto, usa tus{" "}
            <Link
              to="/metas"
              className="pulsable-texto font-medium text-acento underline underline-offset-2"
            >
              metas de ahorro
            </Link>
            .
          </>
        }
        acciones={
          <>
            {cuentas.length > 0 && (
              <Boton onClick={() => abrir("transferir", () => setTransferir(true))}>
                Transferir
              </Boton>
            )}
            <Boton
              variante="principal"
              onClick={() => abrir("formulario", () => setFormulario({ cuenta: null }))}
            >
              Nueva cuenta
            </Boton>
          </>
        }
      />

      <AvisoGuardado mensaje={aviso} className="mb-4" />

      <EstadoConsulta
        consulta={consulta}
        estaVacio={(datos) => datos.length === 0}
        vacio={
          <Panel>
            <EstadoVacio
              titulo="Todavía no registras cuentas"
              descripcion="Agrega tu cuenta de nómina, tus ahorros o tu efectivo con el saldo que tienen hoy. Desde ahí cada gasto, ingreso o pago que registres con ella lo mantiene al día."
            />
          </Panel>
        }
      >
        {(datos) => (
          <>
            <div className="mb-5 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              <Panel>
                <p className="text-xs text-suave">Dinero disponible</p>
                <p className="cifra mt-1 text-3xl font-semibold">
                  {formatearMoneda(datos.reduce((suma, c) => suma + c.saldo_centavos, 0))}
                </p>
                <p className="mt-1.5 text-xs text-suave">En {plural(datos.length, "cuenta")}</p>
              </Panel>
              {ahorro && (
                <>
                  <Panel>
                    <p className="text-xs text-suave">Rendimiento estimado al mes</p>
                    <p className="cifra mt-1 text-3xl font-semibold text-positivo">
                      {formatearMoneda(ahorro.rendimiento_mensual_estimado_centavos)}
                    </p>
                    <p className="mt-1.5 text-xs text-suave">
                      De tus cuentas de ahorro, ya descontado el ISR (
                      {formatearTasa(ahorro.tasa_isr_bps)} anual sobre el capital)
                    </p>
                  </Panel>
                  <Panel>
                    <p className="text-xs text-suave">Ganado desde el último registro</p>
                    <p className="cifra mt-1 text-3xl font-semibold text-positivo">
                      {formatearMoneda(ahorro.rendimiento_en_curso_total_centavos)}
                    </p>
                    <p className="mt-1.5 text-xs text-suave">
                      {ahorro.rendimiento_en_curso_total_centavos > 0
                        ? "Es del periodo que sigue corriendo y tu banco te lo paga día con día. Lo de periodos ya cerrados está abajo, en «Rendimientos por registrar»."
                        : "Aparecerá en cuanto tus cuentas de abono diario lleven días corriendo."}
                    </p>
                  </Panel>
                </>
              )}
            </div>

            {hayAhorro && consultaAhorro.isError && (
              <div className="mb-5">
                <MensajeError error={consultaAhorro.error} />
              </div>
            )}

            {ahorro && ahorro.pendientes.length > 0 && (
              <RendimientosPorRegistrar
                pendientes={ahorro.pendientes}
                onRegistrar={(pendiente) => abrir("confirmar", () => setAConfirmar(pendiente))}
              />
            )}

            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(380px,100%),1fr))] gap-5">
              {datos.map((cuenta) => (
                <TarjetaCuenta
                  key={cuenta.id}
                  cuenta={cuenta}
                  caja={cajaDe(cuenta)}
                  onEditar={() => abrir("formulario", () => setFormulario({ cuenta }))}
                  onHistorial={() => abrir("historial", () => setHistorialDe(cuenta))}
                  onAjustar={() => abrir("ajuste", () => setAAjustar(cuenta))}
                  onRendimiento={(caja) => abrir("rendimiento", () => setRendimientoDe(caja))}
                />
              ))}
            </div>
          </>
        )}
      </EstadoConsulta>

      <FormularioCuenta
        key={clave("formulario")}
        abierto={formulario !== null}
        cuenta={formulario?.cuenta ?? null}
        onCerrar={() => setFormulario(null)}
        onEliminar={(cuenta) => {
          setFormulario(null);
          abrir("eliminar", () => setAEliminar(cuenta));
        }}
      />

      <DialogoEliminarCuenta
        key={clave("eliminar")}
        cuenta={aEliminar}
        onCerrar={() => setAEliminar(null)}
      />

      <DialogoTransferir
        key={clave("transferir")}
        abierto={transferir}
        cuentas={cuentas}
        onCerrar={() => setTransferir(false)}
      />

      <DialogoAjuste key={clave("ajuste")} cuenta={aAjustar} onCerrar={() => setAAjustar(null)} />

      <DialogoHistorial
        key={clave("historial")}
        cuenta={historialDe}
        onCerrar={() => setHistorialDe(null)}
      />

      <DialogoConfirmarRendimiento
        key={clave("confirmar")}
        pendiente={aConfirmar}
        onCerrar={() => setAConfirmar(null)}
        onRegistrado={avisarRendimiento}
      />

      <DialogoRegistrarRendimiento
        key={clave("rendimiento")}
        caja={rendimientoDe}
        onCerrar={() => setRendimientoDe(null)}
        onRegistrado={avisarRendimiento}
      />
    </>
  );
}

// ----------------------------------------------------------------- tarjeta

/** Cómo se describe el abono de una cuenta de ahorro en una línea. */
function textoDelAbono(periodicidad: PeriodicidadAbono | null, dia: number | null): string {
  return periodicidad === "diario" ? "abona todos los días" : `abona el día ${dia ?? 1}`;
}

function TarjetaCuenta({
  cuenta,
  caja,
  onEditar,
  onHistorial,
  onAjustar,
  onRendimiento,
}: {
  cuenta: Cuenta;
  caja: CajaAhorro | undefined;
  onEditar: () => void;
  onHistorial: () => void;
  onAjustar: () => void;
  onRendimiento: (caja: CajaAhorro) => void;
}) {
  const negativo = cuenta.saldo_centavos < 0;
  const subtitulo = [NOMBRE_DE_TIPO[cuenta.tipo], cuenta.banco].filter(Boolean).join(" · ");
  return (
    <Panel>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="h-8 w-1 shrink-0 rounded-full"
            style={{ backgroundColor: cuenta.color }}
          />
          <div className="min-w-0">
            {/* Encabezado: con lector de pantalla se salta de cuenta en cuenta. */}
            <h2 className="truncate text-sm font-semibold">{cuenta.nombre}</h2>
            <p className="text-xs text-suave">{subtitulo}</p>
          </div>
        </div>
        {/* Eliminar vive dentro de «Editar», como en las hojas de macOS. */}
        <div className="flex shrink-0 items-center gap-1">
          {cuenta.principal && <Insignia tono="acento">Principal</Insignia>}
          <Boton
            variante="discreto"
            className="px-2 py-1 text-xs"
            aria-label={`Editar «${cuenta.nombre}»`}
            onClick={onEditar}
          >
            Editar
          </Boton>
        </div>
      </div>

      <p className={`cifra text-2xl font-semibold ${negativo ? "text-negativo" : ""}`}>
        {formatearMoneda(cuenta.saldo_centavos)}
      </p>
      <p className="mt-0.5 text-xs text-suave">
        {negativo ? "Saldo negativo: la cuenta está sobregirada" : "Saldo al cierre de hoy"}
      </p>

      {cuenta.tipo === "ahorro" && (
        <div className="mt-1 text-xs text-suave">
          {caja && caja.rendimiento_en_curso_desde !== null && caja.rendimiento_en_curso_centavos > 0 && (
            <p>
              <span className="cifra font-medium text-positivo">
                + {formatearMoneda(caja.rendimiento_en_curso_centavos)}
              </span>{" "}
              ganados desde el {formatearFecha(caja.rendimiento_en_curso_desde)}, sin registrar
            </p>
          )}
          <p className="mt-0.5">
            {formatearTasa(cuenta.tasa_anual_bps ?? 0)} anual ·{" "}
            {textoDelAbono(cuenta.periodicidad_abono, cuenta.dia_rendimiento)}
            {caja && (
              <>
                {" · "}
                <span className="cifra">
                  {formatearMoneda(caja.rendimiento_mensual_estimado_centavos)}
                </span>{" "}
                al mes
              </>
            )}
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-borde-suave pt-4">
        <Boton aria-label={`Ver movimientos de «${cuenta.nombre}»`} onClick={onHistorial}>
          Ver movimientos
        </Boton>
        {caja && caja.periodicidad_abono === "diario" && (
          <Boton
            aria-label={`Registrar rendimiento de «${cuenta.nombre}»`}
            onClick={() => onRendimiento(caja)}
          >
            Registrar rendimiento
          </Boton>
        )}
        <Boton
          aria-label={`Ajustar al saldo del banco «${cuenta.nombre}»`}
          onClick={onAjustar}
        >
          Ajustar al saldo del banco
        </Boton>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------ alta y edición

interface DatosFormulario {
  tipo: TipoCuenta;
  nombre: string;
  banco: string;
  saldoCentavos: number | null;
  fechaSaldo: string;
  principal: boolean;
  tasaTexto: string;
  periodicidad: PeriodicidadAbono;
  diaRendimiento: number;
  color: string;
}

function datosIniciales(cuenta: Cuenta | null): DatosFormulario {
  if (cuenta === null) {
    return {
      tipo: "debito",
      nombre: "",
      banco: "",
      saldoCentavos: null,
      // Lo que muestra el banco ahora ya descontó lo de esta mañana, pero lo que se
      // registre hoy tiene que moverlo: solo cuenta lo posterior a esta fecha.
      fechaSaldo: diaAnteriorISO(hoyISO()),
      principal: false,
      tasaTexto: "",
      // Casi todas las cuentas de ahorro digitales abonan a diario.
      periodicidad: "diario",
      diaRendimiento: 1,
      color: COLORES_TARJETA[0],
    };
  }
  return {
    tipo: cuenta.tipo,
    nombre: cuenta.nombre,
    banco: cuenta.banco,
    saldoCentavos: cuenta.saldo_inicial_centavos,
    fechaSaldo: cuenta.fecha_saldo_inicial ?? "",
    principal: cuenta.principal,
    tasaTexto: cuenta.tasa_anual_bps === null ? "" : tasaATexto(cuenta.tasa_anual_bps),
    periodicidad: cuenta.periodicidad_abono ?? "mensual",
    diaRendimiento: cuenta.dia_rendimiento ?? 1,
    color: cuenta.color,
  };
}

function FormularioCuenta({
  abierto,
  cuenta: cuentaAlAbrir,
  onCerrar,
  onEliminar,
}: {
  abierto: boolean;
  cuenta: Cuenta | null;
  onCerrar: () => void;
  onEliminar: (cuenta: Cuenta) => void;
}) {
  // La de cuando se abrió: al cerrarse llega nula, y el título cambiaría a «Nueva
  // cuenta» a media animación.
  const [cuenta] = useState(cuentaAlAbrir);
  const invalidar = useInvalidarSaldos();
  const [datos, setDatos] = useState<DatosFormulario>(() => datosIniciales(cuenta));

  const esAhorro = datos.tipo === "ahorro";
  const tasaBps = tasaABps(datos.tasaTexto);

  const guardar = useMutation({
    mutationFn: () => {
      const comunes: Omit<CuentaEntrada, "tipo"> = {
        nombre: datos.nombre.trim(),
        banco: datos.tipo === "efectivo" ? "" : datos.banco.trim(),
        color: datos.color,
        saldo_inicial_centavos: datos.saldoCentavos ?? 0,
        fecha_saldo_inicial: datos.fechaSaldo || null,
        principal: datos.tipo === "debito" && datos.principal,
        ...(esAhorro
          ? {
              tasa_anual_bps: tasaBps ?? 0,
              periodicidad_abono: datos.periodicidad,
              dia_rendimiento: datos.diaRendimiento,
            }
          : {}),
      };
      return cuenta
        ? cuentasApi.actualizar(cuenta.id, comunes)
        : cuentasApi.crear({ tipo: datos.tipo, ...comunes });
    },
    onSuccess: () => {
      invalidar();
      onCerrar();
    },
  });

  const avisoSaldo =
    datos.saldoCentavos === null
      ? "Escribe el saldo, aunque sea cero."
      : datos.tipo !== "debito" && datos.saldoCentavos < 0
        ? "En ahorro y efectivo el saldo no puede ser negativo."
        : null;
  const hoy = hoyISO();
  const fechaFutura = datos.fechaSaldo > hoy;
  const valido =
    datos.nombre.trim() !== "" &&
    avisoSaldo === null &&
    !fechaFutura &&
    (!esAhorro || tasaBps !== null);

  return (
    <Modal
      abierto={abierto}
      titulo={cuenta ? `Editar «${cuenta.nombre}»` : "Nueva cuenta"}
      onCerrar={onCerrar}
    >
      <div className="grid gap-4">
        {guardar.isError && <MensajeError error={guardar.error} />}

        {/* El tipo no se edita: cambiaría qué saldo admite la cuenta. */}
        {cuenta === null && (
          <Campo etiqueta="Tipo" requerido agrupa>
            <ControlSegmentado<TipoCuenta>
              etiqueta="Tipo de cuenta"
              extendido
              valor={datos.tipo}
              onCambio={(tipo) => setDatos({ ...datos, tipo })}
              opciones={[
                { valor: "debito", texto: NOMBRE_DE_TIPO.debito },
                { valor: "ahorro", texto: NOMBRE_DE_TIPO.ahorro },
                { valor: "efectivo", texto: NOMBRE_DE_TIPO.efectivo },
              ]}
            />
          </Campo>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Nombre" requerido error={avisoTexto(datos.nombre, "un nombre")}>
            <input
              type="text"
              maxLength={60}
              placeholder={datos.tipo === "efectivo" ? "Ej. Efectivo" : "Ej. Nómina Banco Ficticio"}
              className={CLASES_ENTRADA}
              value={datos.nombre}
              onChange={(evento) => setDatos({ ...datos, nombre: evento.target.value })}
            />
          </Campo>
          {datos.tipo !== "efectivo" && (
            <Campo etiqueta="Banco">
              <input
                type="text"
                maxLength={60}
                className={CLASES_ENTRADA}
                value={datos.banco}
                onChange={(evento) => setDatos({ ...datos, banco: evento.target.value })}
              />
            </Campo>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo
            etiqueta={cuenta ? "Saldo inicial" : "Saldo actual"}
            requerido
            error={avisoSaldo}
            ayuda={
              cuenta
                ? "Lo que tenía la cuenta al cerrar ese día."
                : "Lo que muestra tu banco ahora. Todo lo que registres con fecha de hoy en adelante lo moverá, así que no vuelvas a registrar lo que el banco ya descontó."
            }
          >
            <CampoMonto
              valorCentavos={datos.saldoCentavos}
              onCambio={(saldoCentavos) => setDatos({ ...datos, saldoCentavos })}
            />
          </Campo>
          <Campo
            etiqueta="Del día"
            ayuda="Solo cuenta lo registrado después de esa fecha. Si la dejas vacía, cuenta todo lo registrado con la cuenta."
            error={fechaFutura ? "La fecha no puede ser futura." : null}
            mostrarAviso={fechaFutura}
          >
            <input
              type="date"
              max={hoy}
              className={CLASES_ENTRADA}
              value={datos.fechaSaldo}
              onChange={(evento) => setDatos({ ...datos, fechaSaldo: evento.target.value })}
            />
          </Campo>
        </div>

        {datos.tipo === "debito" && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={datos.principal}
              onChange={(evento) => setDatos({ ...datos, principal: evento.target.checked })}
            />
            <span>
              Es mi cuenta principal
              <span className="block text-xs text-suave">
                Es la que se propone al registrar un ingreso o un gasto con débito.
              </span>
            </span>
          </label>
        )}

        {esAhorro && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo
                etiqueta="Tasa anual"
                ayuda="El porcentaje que paga el banco. Escribe 4.5 para 4.50 %."
                error={tasaBps === null ? "Escribe un porcentaje entre 0 y 100." : null}
              >
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Ej. 4.5"
                  className={CLASES_ENTRADA}
                  value={datos.tasaTexto}
                  onChange={(evento) => setDatos({ ...datos, tasaTexto: evento.target.value })}
                />
              </Campo>
              <Campo
                etiqueta="Cada cuánto abona"
                requerido
                agrupa
                ayuda="La mayoría de las cuentas digitales pagan todos los días."
              >
                <ControlSegmentado<PeriodicidadAbono>
                  etiqueta="Cada cuánto abona"
                  extendido
                  valor={datos.periodicidad}
                  onCambio={(periodicidad) => setDatos({ ...datos, periodicidad })}
                  opciones={[
                    { valor: "diario", texto: "Todos los días" },
                    { valor: "mensual", texto: "Una vez al mes" },
                  ]}
                />
              </Campo>
            </div>

            {/* El día solo existe si abona una vez al mes: con abono diario el
                cálculo lo ignora, y verlo invitaría a capturarlo. */}
            {datos.periodicidad === "mensual" ? (
              <Campo
                etiqueta="Día en que abona"
                requerido
                ayuda="Si tu banco abona el 31, en febrero se ajusta al último día."
              >
                <input
                  type="number"
                  min={1}
                  max={31}
                  className={`${CLASES_ENTRADA} sm:max-w-xs`}
                  value={datos.diaRendimiento}
                  onChange={(evento) =>
                    setDatos({ ...datos, diaRendimiento: Number(evento.target.value) })
                  }
                />
              </Campo>
            ) : (
              <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
                El interés se abona cada día y también genera interés. Se registra una
                vez al mes, el <strong>último día</strong>, igual que en tu estado de
                cuenta.
              </p>
            )}
          </>
        )}

        <div>
          <p id="titulo-color-cuenta" className="mb-2 text-xs font-medium text-suave">
            Color identificador
          </p>
          <div role="group" aria-labelledby="titulo-color-cuenta" className="flex gap-2">
            {COLORES_TARJETA.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`Usar el color ${nombreDeColor(color)}`}
                aria-pressed={datos.color === color}
                onClick={() => setDatos({ ...datos, color })}
                className={`pulsable h-8 w-8 rounded-full ${
                  datos.color === color ? "ring-2 ring-acento ring-offset-2" : ""
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>

        <div className="mt-2 flex justify-end gap-2">
          {cuenta && (
            <Boton variante="borrar" className="mr-auto" onClick={() => onEliminar(cuenta)}>
              Eliminar cuenta
            </Boton>
          )}
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton
            variante="principal"
            deshabilitado={!valido || guardar.isPending}
            onClick={() => guardar.mutate()}
          >
            {guardar.isPending ? "Guardando…" : "Guardar"}
          </Boton>
        </div>
      </div>
    </Modal>
  );
}

// ----------------------------------------------------------------- eliminar

function DialogoEliminarCuenta({
  cuenta: cuentaAbierta,
  onCerrar,
}: {
  cuenta: Cuenta | null;
  onCerrar: () => void;
}) {
  // La de cuando se abrió, para que el texto no se vacíe mientras el diálogo se va.
  const [inicial] = useState(cuentaAbierta);
  const cuenta = cuentaAbierta ?? inicial;
  const invalidar = useInvalidarSaldos();
  // La API decide: con movimientos o con algo que la use, solo la desactiva. Se le
  // pregunta antes para que la confirmación diga lo que va a pasar de verdad.
  // Fuera de la clave ["cuentas"]: al eliminar se invalida esa, y volvería a
  // preguntar por una cuenta que ya no existe. Se pregunta de nuevo en cada apertura.
  const consulta = useQuery({
    queryKey: ["eliminacion-de-cuenta", cuenta?.id],
    queryFn: () => cuentasApi.eliminacion(cuenta!.id),
    enabled: cuentaAbierta !== null,
    staleTime: 0,
  });
  const eliminar = useMutation({
    mutationFn: (id: number) => cuentasApi.eliminar(id),
    onSuccess: () => {
      invalidar();
      onCerrar();
    },
  });

  // Solo cuenta la respuesta de esta apertura: la guardada de otra vez puede ya no
  // ser cierta, y la confirmación tiene que decir exactamente qué pasará.
  const revisando = consulta.isFetching;
  const accion = revisando || consulta.isError ? undefined : consulta.data?.accion;
  const nombre = cuenta?.nombre ?? "";
  const mensaje = revisando
    ? "Revisando si la cuenta tiene movimientos…"
    : accion === "borrar"
      ? `Se borrará «${nombre}». No tiene movimientos ni nada que la use.`
      : accion === "desactivar"
        ? `«${nombre}» tiene movimientos o algo la usa, así que se desactivará en lugar de borrarse. Dejará de ofrecerse en los formularios y sus movimientos se conservan.`
        : `No se pudo revisar si «${nombre}» tiene movimientos, así que no se sabe si se borrará o se desactivará. Cierra esta ventana e intenta de nuevo.`;

  return (
    <DialogoConfirmacion
      abierto={cuentaAbierta !== null}
      titulo="Eliminar la cuenta"
      mensaje={mensaje}
      textoConfirmar={accion === "desactivar" ? "Desactivar" : "Eliminar"}
      detalle={
        cuenta && (
          <div className="grid gap-2">
            {eliminar.isError && <MensajeError error={eliminar.error} />}
            <div className="flex justify-between gap-4">
              <span>{cuenta.nombre}</span>
              <span className="cifra font-medium">{formatearMoneda(cuenta.saldo_centavos)}</span>
            </div>
          </div>
        )
      }
      procesando={revisando || eliminar.isPending}
      deshabilitado={accion === undefined}
      onCancelar={onCerrar}
      onConfirmar={() => cuenta && eliminar.mutate(cuenta.id)}
    />
  );
}

// ---------------------------------------------------------------- transferir

/** El valor de un `<select>` de cuenta: vacío es «Fuera de mis cuentas». */
function aValor(id: number | null): string {
  return id === null ? "" : String(id);
}

function deValor(valor: string): number | null {
  return valor === "" ? null : Number(valor);
}

function DialogoTransferir({
  abierto,
  cuentas,
  onCerrar,
}: {
  abierto: boolean;
  cuentas: Cuenta[];
  onCerrar: () => void;
}) {
  const invalidar = useInvalidarSaldos();
  // Se propone de la principal a otra cuenta: es el movimiento más común, como
  // pasar de la nómina al ahorro o sacar efectivo.
  const inicial = cuentas.find((c) => c.principal) ?? cuentas[0];
  const [origen, setOrigen] = useState<number | null>(inicial?.id ?? null);
  const [destino, setDestino] = useState<number | null>(
    cuentas.find((c) => c.id !== inicial?.id)?.id ?? null,
  );
  const [fecha, setFecha] = useState(hoyISO());
  const [monto, setMonto] = useState<number | null>(null);
  const [nota, setNota] = useState("");

  const transferir = useMutation({
    mutationFn: () =>
      cuentasApi.transferir({
        origen_id: origen,
        destino_id: destino,
        fecha,
        monto_centavos: monto ?? 0,
        nota: nota.trim(),
      }),
    onSuccess: () => {
      invalidar();
      onCerrar();
    },
  });

  const misma = origen === destino;
  const cuentaOrigen = cuentas.find((c) => c.id === origen);
  const opciones = (
    <>
      <option value="">{FUERA_DE_MIS_CUENTAS}</option>
      {cuentas.map((cuenta) => (
        <option key={cuenta.id} value={cuenta.id}>
          {nombreEnLista(cuenta)}
        </option>
      ))}
    </>
  );

  return (
    <Modal abierto={abierto} titulo="Transferir" onCerrar={onCerrar}>
      <div className="grid gap-4">
        {transferir.isError && <MensajeError error={transferir.error} />}

        <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
          Mover dinero entre tus cuentas{" "}
          <strong className="text-texto">no es ingreso ni gasto</strong>. Usa «
          {FUERA_DE_MIS_CUENTAS}» para el dinero que entra o sale sin ser ninguno de
          los dos, como un préstamo que te devuelven.
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Desde" requerido>
            <select
              className={CLASES_ENTRADA}
              value={aValor(origen)}
              onChange={(evento) => setOrigen(deValor(evento.target.value))}
            >
              {opciones}
            </select>
          </Campo>
          <Campo
            etiqueta="Hacia"
            requerido
            error={misma ? "Elige dos cuentas distintas." : null}
            mostrarAviso
          >
            <select
              className={CLASES_ENTRADA}
              value={aValor(destino)}
              onChange={(evento) => setDestino(deValor(evento.target.value))}
            >
              {opciones}
            </select>
          </Campo>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Fecha" requerido>
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={fecha}
              onChange={(evento) => setFecha(evento.target.value)}
            />
          </Campo>
          <Campo etiqueta="Monto" requerido error={avisoMonto(monto)}>
            <CampoMonto valorCentavos={monto} onCambio={setMonto} />
          </Campo>
        </div>

        <Campo etiqueta="Nota">
          <input
            type="text"
            maxLength={200}
            className={CLASES_ENTRADA}
            value={nota}
            onChange={(evento) => setNota(evento.target.value)}
          />
        </Campo>

        {/* El débito puede sobregirarse; el ahorro y el efectivo no. */}
        {cuentaOrigen && cuentaOrigen.tipo !== "debito" && (
          <p className="cifra text-xs text-suave">
            Disponible en «{cuentaOrigen.nombre}»: {formatearMoneda(cuentaOrigen.saldo_centavos)}
          </p>
        )}

        <div className="mt-2 flex justify-end gap-2">
          <Boton onClick={onCerrar}>Cancelar</Boton>
          <Boton
            variante="principal"
            deshabilitado={
              misma || fecha === "" || monto === null || monto <= 0 || transferir.isPending
            }
            onClick={() => transferir.mutate()}
          >
            {transferir.isPending ? "Transfiriendo…" : "Transferir"}
          </Boton>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------- ajuste

function DialogoAjuste({ cuenta, onCerrar }: { cuenta: Cuenta | null; onCerrar: () => void }) {
  const invalidar = useInvalidarSaldos();
  const [saldoBanco, setSaldoBanco] = useState<number | null>(null);
  // La cuenta con que se abrió, para que el contenido no desaparezca mientras el
  // modal se va.
  const [inicial] = useState(cuenta);

  const ajustar = useMutation({
    mutationFn: (datos: { id: number; saldo: number }) =>
      cuentasApi.ajustar(datos.id, { saldo_banco_centavos: datos.saldo }),
    onSuccess: () => {
      invalidar();
      onCerrar();
    },
  });

  const vista = cuenta ?? inicial;
  const diferencia = vista && saldoBanco !== null ? saldoBanco - vista.saldo_centavos : null;
  const negativoNoAdmitido = vista !== null && vista.tipo !== "debito" && (saldoBanco ?? 0) < 0;
  // Nada del día del saldo inicial cuenta: el servidor corrige esa cifra en lugar
  // de registrar un ajuste.
  const corrigeSaldoInicial = vista !== null && vista.fecha_saldo_inicial === hoyISO();

  return (
    <Modal
      abierto={cuenta !== null}
      titulo={`Ajustar «${vista?.nombre ?? ""}» al saldo del banco`}
      onCerrar={onCerrar}
    >
      {vista && (
        <div className="grid gap-4">
          {ajustar.isError && <MensajeError error={ajustar.error} />}

          <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
            Si algo no se registró, el saldo de la app deja de coincidir con el del
            banco. Escribe el que te muestra el banco hoy y la diferencia quedará como
            un ajuste, que no es gasto ni ingreso.
          </p>

          <dl className="grid grid-cols-1 gap-1 text-sm">
            <dt className="text-xs text-suave">Saldo en la app</dt>
            <dd className="cifra font-medium">{formatearMoneda(vista.saldo_centavos)}</dd>
          </dl>

          <Campo
            etiqueta="Saldo que muestra tu banco"
            requerido
            error={
              negativoNoAdmitido ? "En ahorro y efectivo el saldo no puede ser negativo." : null
            }
            mostrarAviso={negativoNoAdmitido}
          >
            <CampoMonto valorCentavos={saldoBanco} onCambio={setSaldoBanco} />
          </Campo>

          {diferencia !== null && !negativoNoAdmitido && (
            <p className="rounded-lg bg-control px-4 py-2.5 text-sm" aria-live="polite">
              {diferencia === 0 ? (
                "Ya coincide con el saldo de la app, así que no hay nada que ajustar."
              ) : corrigeSaldoInicial ? (
                <>
                  Se corregirá el saldo inicial a{" "}
                  <span className="cifra font-semibold">{formatearMoneda(saldoBanco ?? 0)}</span>,
                  porque la cuenta empieza hoy.
                </>
              ) : (
                <>
                  Se registrará un ajuste {diferencia > 0 ? "a favor" : "en contra"} de{" "}
                  <span className="cifra font-semibold">
                    {formatearMoneda(Math.abs(diferencia))}
                  </span>{" "}
                  con fecha de hoy, y el saldo quedará en{" "}
                  <span className="cifra font-semibold">{formatearMoneda(saldoBanco ?? 0)}</span>.
                </>
              )}
            </p>
          )}

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={onCerrar}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={
                diferencia === null || diferencia === 0 || negativoNoAdmitido || ajustar.isPending
              }
              onClick={() =>
                saldoBanco !== null && ajustar.mutate({ id: vista.id, saldo: saldoBanco })
              }
            >
              {ajustar.isPending ? "Ajustando…" : "Ajustar"}
            </Boton>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- historial

/** Lo que dice cada renglón además de su descripción, si aplica. */
function notaDelRenglon(movimiento: MovimientoHistorial, cuenta: Cuenta): string | null {
  if (cuenta.fecha_saldo_inicial !== null && movimiento.fecha <= cuenta.fecha_saldo_inicial) {
    return `No cuenta: el saldo inicial es del ${formatearFecha(cuenta.fecha_saldo_inicial)}`;
  }
  if (movimiento.fecha > hoyISO()) return "Contará a partir de su fecha";
  return ORIGEN_VISIBLE[movimiento.origen] ?? null;
}

function DialogoHistorial({ cuenta, onCerrar }: { cuenta: Cuenta | null; onCerrar: () => void }) {
  const invalidar = useInvalidarSaldos();
  const [inicial] = useState(cuenta);
  const vista = cuenta ?? inicial;
  const [aEliminar, setAEliminar] = useState<MovimientoHistorial | null>(null);

  const consulta = useQuery({
    queryKey: ["cuentas", cuenta?.id, "movimientos"],
    queryFn: () => cuentasApi.movimientos(cuenta!.id),
    enabled: cuenta !== null,
  });

  const eliminar = useMutation({
    mutationFn: (movimiento: MovimientoHistorial) =>
      movimiento.transferencia
        ? cuentasApi.eliminarTransferencia(movimiento.transferencia)
        : cuentasApi.eliminarMovimiento(movimiento.id),
    onSuccess: () => {
      invalidar();
      setAEliminar(null);
    },
  });

  function abrirEliminar(movimiento: MovimientoHistorial) {
    eliminar.reset();
    setAEliminar(movimiento);
  }

  return (
    <>
      <Modal
        abierto={cuenta !== null}
        titulo={`Movimientos de «${vista?.nombre ?? ""}»`}
        onCerrar={onCerrar}
        ancho="max-w-2xl"
      >
        {vista && (
          <div className="grid gap-3">
            <EstadoConsulta
              consulta={consulta}
              textoCarga="Cargando movimientos…"
              estaVacio={(datos) => datos.length === 0}
              vacio={
                <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
                  Todavía no hay movimientos en esta cuenta. Aquí aparecerán los gastos,
                  ingresos y pagos que registres con ella, y sus transferencias y ajustes.
                </p>
              }
            >
              {(movimientos) => (
                <Tabla
                  desplazable
                  alturaMaxima="max-h-96"
                  columnas={[
                    { titulo: "Fecha" },
                    { titulo: "Concepto" },
                    { titulo: "Monto", numerica: true },
                    { titulo: "Acciones", soloLectores: true },
                  ]}
                >
                  {[...movimientos].reverse().map((movimiento) => {
                    const nota = notaDelRenglon(movimiento, vista);
                    const signo = movimiento.sentido === "entrada" ? "+" : "−";
                    return (
                      <tr
                        key={`${movimiento.origen}-${movimiento.id}`}
                        className="border-b border-borde last:border-0"
                      >
                        <td className="px-3 py-2 whitespace-nowrap text-suave">
                          {formatearFecha(movimiento.fecha)}
                        </td>
                        <td className="px-3 py-2">
                          <span className="block">{movimiento.descripcion}</span>
                          {nota && <span className="block text-xs text-suave">{nota}</span>}
                        </td>
                        <td className="cifra px-3 py-2 text-right font-medium whitespace-nowrap">
                          {`${signo}${formatearMoneda(movimiento.monto_centavos)}`}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {ORIGENES_PROPIOS.includes(movimiento.origen) && (
                            <Boton
                              variante="borrar"
                              aria-label={`Eliminar «${movimiento.descripcion}» del ${formatearFecha(movimiento.fecha)}`}
                              onClick={() => abrirEliminar(movimiento)}
                            >
                              Eliminar
                            </Boton>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </Tabla>
              )}
            </EstadoConsulta>

            {vista.fecha_saldo_inicial !== null && (
              <p className="text-xs text-suave">
                Saldo al cierre del {formatearFecha(vista.fecha_saldo_inicial)}:{" "}
                <span className="cifra">{formatearMoneda(vista.saldo_inicial_centavos)}</span>.
                Desde ahí se suma lo registrado después.
              </p>
            )}
            <p className="text-xs text-suave">
              Los gastos, ingresos y pagos se corrigen en su pantalla.
            </p>
          </div>
        )}
      </Modal>

      <DialogoConfirmacion
        abierto={aEliminar !== null}
        titulo={aEliminar?.transferencia ? "Eliminar la transferencia" : "Eliminar el movimiento"}
        mensaje={mensajeAlEliminar(aEliminar, vista)}
        detalle={
          aEliminar && (
            <div className="grid gap-2">
              {eliminar.isError && <MensajeError error={eliminar.error} />}
              <div className="flex justify-between gap-4">
                <span>
                  {aEliminar.descripcion} · {formatearFecha(aEliminar.fecha)}
                </span>
                <span className="cifra font-medium">
                  {formatearMoneda(aEliminar.monto_centavos)}
                </span>
              </div>
            </div>
          )
        }
        procesando={eliminar.isPending}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={() => aEliminar && eliminar.mutate(aEliminar)}
      />
    </>
  );
}

function mensajeAlEliminar(movimiento: MovimientoHistorial | null, cuenta: Cuenta | null): string {
  if (movimiento === null) return "";
  const nombre = cuenta?.nombre ?? "la cuenta";
  if (movimiento.origen === "rendimiento") {
    return "Se eliminará el movimiento y también el ingreso que se registró con él, para que ningún mes siga contando un rendimiento que ya no existe. Volverá a ofrecerse como pendiente.";
  }
  if (movimiento.transferencia && movimiento.contraparte !== FUERA_DE_MIS_CUENTAS) {
    return `Se eliminará de las dos cuentas, «${nombre}» y «${movimiento.contraparte}», y se recalcularán sus saldos.`;
  }
  return `Se eliminará el movimiento y el saldo de «${nombre}» se recalculará.`;
}

// ------------------------------------------------------------- rendimientos

function RendimientosPorRegistrar({
  pendientes,
  onRegistrar,
}: {
  pendientes: RendimientoPendiente[];
  onRegistrar: (pendiente: RendimientoPendiente) => void;
}) {
  return (
    <Panel titulo="Rendimientos por registrar" className="mb-5">
      <p className="mb-3 text-sm text-suave">
        Se registran del más antiguo al más reciente. Te proponemos el calculado, pero
        ajústalo con el que diga tu estado de cuenta.
      </p>
      <ul className="divide-y divide-borde">
        {pendientes.map((pendiente, indice) => (
          <li
            key={`${pendiente.caja_ahorro_id}-${pendiente.fecha}`}
            className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{pendiente.caja_nombre}</p>
              <p className="cifra text-xs text-suave">
                {formatearFecha(pendiente.fecha)} · sobre{" "}
                {formatearMoneda(pendiente.saldo_base_centavos)} · bruto{" "}
                {formatearMoneda(pendiente.bruto_centavos)} − ISR{" "}
                {formatearMoneda(pendiente.isr_centavos)}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="cifra text-sm font-semibold">
                {formatearMoneda(pendiente.neto_centavos)}
              </span>
              {indice === 0 ? (
                <Boton onClick={() => onRegistrar(pendiente)}>Registrar</Boton>
              ) : (
                <span className="text-xs text-suave">Después del anterior</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function DialogoConfirmarRendimiento({
  pendiente,
  onCerrar,
  onRegistrado,
}: {
  pendiente: RendimientoPendiente | null;
  onCerrar: () => void;
  onRegistrado: (montoCentavos: number, caja: string) => void;
}) {
  const invalidar = useInvalidarSaldos();
  const [inicial] = useState(pendiente);
  // Se propone el neto calculado. Si salió negativo —la retención se comió el
  // interés— se propone cero: el mes tiene que poder cerrarse o la cuenta se queda
  // atascada.
  const [monto, setMonto] = useState<number | null>(
    pendiente ? Math.max(0, pendiente.neto_centavos) : null,
  );

  const confirmar = useMutation({
    mutationFn: (datos: { pendiente: RendimientoPendiente; monto: number }) =>
      ahorroApi.confirmarRendimiento(datos.pendiente.caja_ahorro_id, {
        fecha: datos.pendiente.fecha,
        monto_centavos: datos.monto,
      }),
    onSuccess: (_caja, datos) => {
      invalidar();
      onRegistrado(datos.monto, datos.pendiente.caja_nombre);
      onCerrar();
    },
  });

  const vista = pendiente ?? inicial;

  return (
    <Modal abierto={pendiente !== null} titulo="Registrar el rendimiento" onCerrar={onCerrar}>
      {vista && (
        <div className="grid gap-4">
          {confirmar.isError && <MensajeError error={confirmar.error} />}

          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-control p-4 text-sm">
            <div>
              <dt className="text-xs text-suave">Cuenta</dt>
              <dd className="font-medium">{vista.caja_nombre}</dd>
            </div>
            <div>
              <dt className="text-xs text-suave">Fecha del abono</dt>
              <dd className="cifra font-medium">{formatearFecha(vista.fecha)}</dd>
            </div>
            <div>
              <dt className="text-xs text-suave">Rendimiento bruto</dt>
              <dd className="cifra font-medium">{formatearMoneda(vista.bruto_centavos)}</dd>
            </div>
            <div>
              <dt className="text-xs text-suave">ISR retenido</dt>
              <dd className="cifra font-medium text-negativo">
                −{formatearMoneda(vista.isr_centavos)}
              </dd>
            </div>
          </dl>

          <Campo
            error={monto === null ? "Escribe lo que te abonaron, aunque sea cero." : null}
            etiqueta="Rendimiento que te abonaron"
            requerido
            ayuda="Ajústalo con el de tu estado de cuenta, porque ese es el que quedará como ingreso."
          >
            <CampoMonto valorCentavos={monto} onCambio={setMonto} />
          </Campo>

          {vista.neto_centavos <= 0 && (
            <p className="rounded-lg bg-atencion-suave px-4 py-2.5 text-sm text-atencion">
              Este mes la retención se comió el rendimiento, así que el cálculo da{" "}
              <span className="cifra">{formatearMoneda(vista.neto_centavos)}</span>. Puedes
              confirmarlo en cero para cerrar el mes, sin registrar ningún ingreso, y la
              cuenta dejará de pedirte este abono.
            </p>
          )}

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={onCerrar}>Cancelar</Boton>
            <Boton
              variante="principal"
              // Cero es válido: cierra el mes de una cuenta sin rendimiento neto.
              deshabilitado={monto === null || monto < 0 || confirmar.isPending}
              onClick={() =>
                pendiente && monto !== null && confirmar.mutate({ pendiente, monto })
              }
            >
              {confirmar.isPending ? "Registrando…" : "Registrar como ingreso"}
            </Boton>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Primera fecha que tiene sentido cotejar: el día siguiente al último registro o,
 * si nunca se ha registrado, el del primer movimiento. Antes no había saldo y el
 * cálculo daría cero.
 */
function primerDiaCotejable(caja: CajaAhorro): string | undefined {
  if (caja.ultimo_rendimiento) return diaSiguienteISO(caja.ultimo_rendimiento);
  return caja.movimientos.map((movimiento) => movimiento.fecha).sort()[0];
}

/** Cotejar lo generado por una cuenta de abono diario con lo que dice el banco. */
function DialogoRegistrarRendimiento({
  caja,
  onCerrar,
  onRegistrado,
}: {
  caja: CajaAhorro | null;
  onCerrar: () => void;
  onRegistrado: (montoCentavos: number, caja: string) => void;
}) {
  const invalidar = useInvalidarSaldos();
  const [fecha, setFecha] = useState(hoyISO());
  // Nulo es «lo que diga el cálculo»: una cifra fija se quedaría vieja en cuanto
  // la consulta trajera otra o cambiara la fecha.
  const [monto, setMonto] = useState<number | null>(null);
  const [inicial] = useState(caja);

  const registrar = useMutation({
    mutationFn: (datos: { caja: CajaAhorro; monto: number }) =>
      ahorroApi.confirmarRendimiento(datos.caja.id, { fecha, monto_centavos: datos.monto }),
    onSuccess: (_caja, datos) => {
      invalidar();
      onRegistrado(datos.monto, datos.caja.nombre);
      onCerrar();
    },
  });

  const vista = caja ?? inicial;

  // Con el registro ya al día no queda tramo que cotejar. Comparar el texto ISO basta.
  const alDia = vista?.ultimo_rendimiento != null && vista.ultimo_rendimiento >= hoyISO();

  // Se vuelve a pedir al cambiar la fecha: la cifra propuesta tiene que seguirla.
  const consultaGenerado = useQuery({
    queryKey: ["ahorro", "generado", caja?.id, fecha],
    queryFn: () => ahorroApi.generadoHasta(caja!.id, fecha),
    enabled: caja !== null && fecha !== "" && !alDia,
  });

  return (
    <Modal
      abierto={caja !== null}
      titulo={`Registrar el rendimiento de «${vista?.nombre ?? ""}»`}
      onCerrar={onCerrar}
    >
      {vista && (
        <div className="grid gap-4">
          {registrar.isError && <MensajeError error={registrar.error} />}

          {alDia ? (
            <p className="rounded-lg bg-atencion-suave px-4 py-2.5 text-sm text-atencion">
              Ya registraste lo generado hasta el {formatearFecha(vista.ultimo_rendimiento)}.
              Podrás registrar lo que sigue a partir de mañana, cuando el banco vuelva a
              abonar.
            </p>
          ) : (
            <>
              <p className="rounded-lg bg-control px-4 py-2.5 text-sm text-suave">
                Abre tu banco, mira cuánto lleva generado y captúralo aquí. El cálculo es
                una estimación con la tasa que registraste, pero lo que cuenta es tu estado de
                cuenta.
              </p>

              <Campo
                etiqueta="Generado hasta"
                requerido
                ayuda="Cubre desde el último registro hasta este día."
              >
                <input
                  type="date"
                  className={CLASES_ENTRADA}
                  min={primerDiaCotejable(vista)}
                  max={hoyISO()}
                  value={fecha}
                  onChange={(evento) => {
                    setFecha(evento.target.value);
                    setMonto(null);
                  }}
                />
              </Campo>

              <EstadoConsulta consulta={consultaGenerado} textoCarga="Calculando lo generado…">
                {(generado) => {
                  const elegido = monto ?? generado.neto_centavos;
                  return (
                    <div className="grid gap-3">
                      <dl className="grid grid-cols-3 gap-3 rounded-lg bg-control p-4 text-sm">
                        <div>
                          <dt className="text-xs text-suave">Generado</dt>
                          <dd className="cifra">{formatearMoneda(generado.bruto_centavos)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-suave">ISR retenido</dt>
                          <dd className="cifra text-negativo">
                            −{formatearMoneda(generado.isr_centavos)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-suave">Según el cálculo</dt>
                          <dd className="cifra font-semibold">
                            {formatearMoneda(generado.neto_centavos)}
                          </dd>
                        </div>
                      </dl>

                      <Campo
                        etiqueta="Lo que dice tu banco"
                        requerido
                        ayuda="Si el cálculo ya coincide, déjalo tal cual."
                      >
                        <CampoMonto valorCentavos={elegido} onCambio={setMonto} />
                      </Campo>

                      <p className="rounded-lg bg-positivo-suave px-4 py-2.5 text-sm text-positivo">
                        El saldo de la cuenta quedará en{" "}
                        <span className="cifra font-semibold">
                          {formatearMoneda(vista.saldo_centavos + elegido)}
                        </span>
                        , que es lo que deberías ver en tu banco.
                      </p>
                    </div>
                  );
                }}
              </EstadoConsulta>
            </>
          )}

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={onCerrar}>{alDia ? "Cerrar" : "Cancelar"}</Boton>
            {!alDia && (
              <Boton
                variante="principal"
                deshabilitado={consultaGenerado.data === undefined || registrar.isPending}
                onClick={() =>
                  caja &&
                  registrar.mutate({
                    caja,
                    monto: monto ?? consultaGenerado.data?.neto_centavos ?? 0,
                  })
                }
              >
                {registrar.isPending ? "Registrando…" : "Registrar como ingreso"}
              </Boton>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
