// @vitest-environment jsdom

/**
 * Pruebas de «Cortes por pagar» en el detalle de tarjeta.
 *
 * Los cortes con la fecha de pago pasada se listaban dos veces: en la ficha de
 * arriba y en «Cortes por pagar». Ahora viven solo en «Cortes por pagar», con tope,
 * y se dicen «sin registrar», no «vencidos»: casi siempre ya se pagaron en el banco.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ResumenTarjetaCredito } from "../componentes/comunes/ResumenTarjetaCredito";
import type { CorteConSaldo, DetallePeriodo, ResumenTarjeta } from "../tipos";
import { formatearMoneda } from "../utilidades/moneda";
import DetalleTarjeta from "./DetalleTarjeta";

const resumen = vi.fn();
const registrarPago = vi.fn();
const listarCuentas = vi.fn();

vi.mock("../api/recursos", () => ({
  cuentasApi: { listar: () => listarCuentas() },
  tarjetasApi: {
    resumen: (id: number) => resumen(id),
    detallePeriodo: (_id: number, fechaCorte: string): Promise<DetallePeriodo> =>
      Promise.resolve({
        tarjeta_id: 2,
        fecha_corte: fechaCorte,
        inicio_periodo: fechaCorte,
        fecha_limite_pago: fechaCorte,
        gastos: [],
        mensualidades: [],
        pagos: [],
        total_gastos_centavos: 0,
        total_mensualidades_centavos: 0,
        total_pagos_centavos: 0,
        total_cargado_centavos: 0,
        por_etiqueta: [],
      }),
    listarPagos: () => Promise.resolve([]),
    registrarPago: (id: number, datos: unknown) => registrarPago(id, datos),
    eliminarPago: vi.fn(),
  },
}));

vi.mock("../componentes/graficas/GraficaReparto", () => ({ GraficaReparto: () => null }));

/**
 * El reloj se congela: el diálogo propone `hoyISO()` como fecha del pago.
 * `shouldAdvanceTime` deja correr los temporizadores que user-event y el modal
 * necesitan.
 */
beforeEach(() => {
  listarCuentas.mockResolvedValue([]);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 9, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resumen.mockReset();
  registrarPago.mockReset();
  listarCuentas.mockReset();
});

/** Cortes de enero a septiembre de 2026, todos con la fecha de pago pasada. */
function cortesSinRegistrar(cantidad: number): CorteConSaldo[] {
  return Array.from({ length: cantidad }, (_, indice) => {
    const mes = String(indice + 1).padStart(2, "0");
    return {
      fecha_corte: `2026-${mes}-05`,
      fecha_limite_pago: `2026-${mes}-25`,
      saldo_centavos: 10_000,
      vencido: true,
    };
  });
}

function resumenCon(cortes: CorteConSaldo[]): ResumenTarjeta {
  const saldo = cortes.reduce((suma, corte) => suma + corte.saldo_centavos, 0);
  return {
    tarjeta: {
      id: 2,
      alias: "Tarjeta Dos",
      banco: "Banco Ficticio",
      dia_corte: 5,
      dia_limite_pago: 25,
      limite_credito_centavos: 5_000_000,
      color: "#336699",
      activa: true,
      cuenta_pago_id: null,
    },
    fecha_corte_actual: "2026-12-05",
    fecha_corte_anterior: "2026-11-05",
    inicio_periodo: "2026-11-06",
    fecha_limite_pago: "2026-12-25",
    dias_para_corte: 26,
    dias_para_limite_pago: 46,
    gastos_periodo_centavos: 0,
    mensualidades_periodo_centavos: 0,
    pagos_periodo_centavos: 0,
    pago_para_no_generar_intereses_centavos: 0,
    saldo_msi_pendiente_centavos: 0,
    saldo_corte_anterior_centavos: saldo,
    fecha_limite_pago_anterior: "2026-11-25",
    saldo_anterior_vencido: cortes.some((corte) => corte.vencido),
    cortes_pendientes: cortes,
    saldo_vencido_centavos: cortes
      .filter((corte) => corte.vencido)
      .reduce((suma, corte) => suma + corte.saldo_centavos, 0),
    proximo_pago_centavos: null,
    proximo_pago_fecha: null,
    proximo_pago_dias: null,
    proximo_pago_es_corte_en_curso: false,
    deuda_utilizada_centavos: saldo,
    credito_disponible_centavos: 5_000_000 - saldo,
    porcentaje_utilizacion: 1.8,
    nivel_alerta: "normal",
  };
}

function UbicacionActual() {
  const ubicacion = useLocation();
  return <output data-testid="ubicacion">{ubicacion.pathname + ubicacion.search}</output>;
}

async function mostrarDetalle(datos: ResumenTarjeta, ruta = "/tarjetas/2") {
  resumen.mockResolvedValue(datos);
  const clienteConsultas = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter initialEntries={[ruta]}>
        <UbicacionActual />
        {/* Para pasar a otra tarjeta sin desmontar la página. */}
        <Link to="/tarjetas/3">Ir a la tarjeta tres</Link>
        <Routes>
          <Route path="/tarjetas/:id" element={<DetalleTarjeta />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("Cortes por pagar");
  return clienteConsultas;
}

/** Corte cerrado que todavía está a tiempo de pagarse. */
const CORTE_A_TIEMPO: CorteConSaldo = {
  fecha_corte: "2026-10-05",
  fecha_limite_pago: "2026-11-25",
  saldo_centavos: 70_000,
  vencido: false,
};

const botonesPagar = () => screen.getAllByRole("button", { name: /^Pagar el corte del/ });

describe("Cortes por pagar en el detalle de tarjeta", () => {
  it("lista cada corte una sola vez", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));

    expect(screen.getAllByText(/Corte del 05\/02\/2026/)).toHaveLength(1);
  });

  it("con nueve cortes muestra los seis más recientes y despliega los tres anteriores", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(9)));

    expect(botonesPagar()).toHaveLength(6);
    expect(screen.queryByText(/Corte del 05\/03\/2026/)).toBeNull();
    expect(screen.getByText(/Corte del 05\/09\/2026/)).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Ver los 3 anteriores" }));

    expect(botonesPagar()).toHaveLength(9);
    expect(screen.queryByRole("button", { name: /anteriores/ })).toBeNull();
  });

  it("con seis cortes no ofrece ver anteriores", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(6)));

    expect(botonesPagar()).toHaveLength(6);
    expect(screen.queryByRole("button", { name: /anteriores/ })).toBeNull();
  });

  it("marca los cortes como sin registrar, no como vencidos", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(2)));

    expect(screen.getAllByText("Sin registrar").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/pasó la fecha de pago el 25\/01\/2026/)).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/vencid|venció|se te pasó/i);
  });
});

describe("Cortes por pagar al cambiar de tarjeta", () => {
  it("vuelve a mostrar solo los seis más recientes en la tarjeta nueva", async () => {
    const datos = resumenCon(cortesSinRegistrar(9));
    const clienteConsultas = await mostrarDetalle(datos);
    // La otra tarjeta ya se visitó y su resumen sigue en la caché: el bloque no se
    // desmonta al cambiar, que es justo cuando el despliegue se quedaba abierto.
    const tres = { ...datos, tarjeta: { ...datos.tarjeta, id: 3, alias: "Tarjeta Tres" } };
    resumen.mockImplementation((id: number) => Promise.resolve(id === 3 ? tres : datos));
    clienteConsultas.setQueryData(["tarjetas", "resumen", 3], tres);
    await usuario.click(screen.getByRole("button", { name: "Ver los 3 anteriores" }));
    expect(botonesPagar()).toHaveLength(9);

    await usuario.click(screen.getByRole("link", { name: "Ir a la tarjeta tres" }));

    expect(await screen.findByRole("heading", { name: "Tarjeta Tres" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver los 3 anteriores" })).toBeTruthy();
    expect(botonesPagar()).toHaveLength(6);
  });
});

describe("Registrar pagos atrasados", () => {
  const botonAtrasados = () =>
    screen.queryByRole("button", { name: "Registrar pagos atrasados" });

  it("con cortes sin registrar abre el pago con la suma, la fecha de hoy y la nota", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));

    await usuario.click(botonAtrasados() as HTMLElement);

    expect((screen.getByLabelText(/Monto pagado/) as HTMLInputElement).value).toBe(
      formatearMoneda(30_000, false),
    );
    expect((screen.getByLabelText(/Fecha del pago/) as HTMLInputElement).value).toBe(
      "2026-11-09",
    );
    expect((screen.getByLabelText(/Nota/) as HTMLInputElement).value).toBe(
      "Pagos atrasados hasta el corte del 05/03/2026",
    );
  });

  it("al guardar marca las mensualidades hasta el último corte sin registrar", async () => {
    registrarPago.mockResolvedValue({});
    const cliente = await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));
    const invalidar = vi.spyOn(cliente, "invalidateQueries");

    await usuario.click(botonAtrasados() as HTMLElement);
    await usuario.click(
      within(screen.getByRole("dialog", { name: "Registrar pago a la tarjeta" })).getByRole(
        "button",
        { name: "Registrar pago" },
      ),
    );

    await waitFor(() => expect(registrarPago).toHaveBeenCalledTimes(1));
    const [id, datos] = registrarPago.mock.calls[0];
    expect(id).toBe(2);
    expect(datos).toMatchObject({
      fecha: "2026-11-09",
      monto_centavos: 30_000,
      marcar_mensualidades_hasta: "2026-03-05",
    });
    // El backend rechaza combinar la fecha límite con un corte concreto.
    expect(datos.fecha_corte ?? null).toBeNull();
    expect(datos.marcar_mensualidades_del_corte ?? false).toBe(false);
    // El pago sale de una cuenta: su saldo tiene que refrescarse.
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["ahorro"] });
  });

  it("solo suma los cortes sin registrar, no el que aún está a tiempo", async () => {
    registrarPago.mockResolvedValue({});
    await mostrarDetalle(resumenCon([...cortesSinRegistrar(2), CORTE_A_TIEMPO]));

    await usuario.click(botonAtrasados() as HTMLElement);

    expect((screen.getByLabelText(/Monto pagado/) as HTMLInputElement).value).toBe(
      formatearMoneda(20_000, false),
    );
    expect((screen.getByLabelText(/Nota/) as HTMLInputElement).value).toBe(
      "Pagos atrasados hasta el corte del 05/02/2026",
    );

    await usuario.click(
      within(screen.getByRole("dialog", { name: "Registrar pago a la tarjeta" })).getByRole(
        "button",
        { name: "Registrar pago" },
      ),
    );
    await waitFor(() => expect(registrarPago).toHaveBeenCalledTimes(1));
    expect(registrarPago.mock.calls[0][1]).toMatchObject({
      marcar_mensualidades_hasta: "2026-02-05",
    });
  });

  it("no deja elegir una fecha de pago futura", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));

    await usuario.click(botonAtrasados() as HTMLElement);

    expect((screen.getByLabelText(/Fecha del pago/) as HTMLInputElement).max).toBe(
      "2026-11-09",
    );
  });

  it("con una fecha futura deshabilita el botón de registrar", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));

    await usuario.click(botonAtrasados() as HTMLElement);
    fireEvent.change(screen.getByLabelText(/Fecha del pago/), { target: { value: "2026-12-01" } });

    const dialogo = screen.getByRole("dialog", { name: "Registrar pago a la tarjeta" });
    expect(
      (within(dialogo).getByRole("button", { name: "Registrar pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("sin cortes sin registrar no ofrece el botón", async () => {
    await mostrarDetalle(resumenCon([CORTE_A_TIEMPO]));

    expect(botonAtrasados()).toBeNull();
  });

  it("el pago por corte acepta una fecha futura", async () => {
    await mostrarDetalle(resumenCon(cortesSinRegistrar(3)));

    await usuario.click(botonesPagar()[0]);
    const campo = screen.getByLabelText(/Fecha del pago/) as HTMLInputElement;
    expect(campo.max).toBe("");
    fireEvent.change(campo, { target: { value: "2026-12-01" } });

    const dialogo = screen.getByRole("dialog", { name: "Registrar pago a la tarjeta" });
    expect(
      (within(dialogo).getByRole("button", { name: "Registrar pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});

describe("ResumenTarjetaCredito en la lista de tarjetas", () => {
  it("resume lo sin registrar en una línea, sin listar los cortes", () => {
    render(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={resumenCon(cortesSinRegistrar(4))} />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(`4 cortes sin registrar · ${formatearMoneda(40_000)}`),
    ).toBeTruthy();
    expect(screen.queryByText(/Corte del/)).toBeNull();
    expect(screen.getByText("Sin registrar")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/vencid|venció|se te pasó/i);
  });

  it("con días negativos para el próximo pago no dice que venció", () => {
    render(
      <MemoryRouter>
        <ResumenTarjetaCredito
          resumen={{
            ...resumenCon([]),
            proximo_pago_centavos: 50_000,
            proximo_pago_fecha: "2026-11-06",
            proximo_pago_dias: -3,
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Antes del 06\/11\/2026/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/venció/i);
  });
});

describe("Copiar el monto y aviso de vencimiento", () => {
  const conProximoPago = (dias: number): ResumenTarjeta => ({
    ...resumenCon([CORTE_A_TIEMPO]),
    proximo_pago_centavos: 70_000,
    proximo_pago_fecha: "2026-11-12",
    proximo_pago_dias: dias,
  });

  it("la ficha avisa «Vence en 3 días» cuando faltan 3 y nada está sin registrar", () => {
    render(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={conProximoPago(3)} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Vence en 3 días")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copiar el monto" })).toBeTruthy();
  });

  it("la ficha no avisa con 6 días ni con un pago que ya pasó", () => {
    const { rerender } = render(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={conProximoPago(6)} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/^Vence/)).toBeNull();

    rerender(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={conProximoPago(-2)} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/^Vence/)).toBeNull();
  });

  it("el detalle muestra la insignia y un botón de copiar por cada corte con saldo", async () => {
    await mostrarDetalle(conProximoPago(3));

    expect(screen.getAllByText("Vence en 3 días").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Copiar el monto del corte del 05/10/2026" }),
    ).toBeTruthy();
  });
});

describe("Pagar desde la lista de tarjetas", () => {
  const conProximoPago: ResumenTarjeta = {
    ...resumenCon([CORTE_A_TIEMPO]),
    proximo_pago_centavos: 70_000,
    proximo_pago_fecha: "2026-11-25",
    proximo_pago_dias: 16,
    pago_para_no_generar_intereses_centavos: 15_000,
  };

  it("la ficha con algo por pagar ofrece «Registrar pago» hacia ?pagar", () => {
    render(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={conProximoPago} />
      </MemoryRouter>,
    );

    const enlace = screen.getByRole("link", { name: "Registrar pago de Tarjeta Dos" });
    expect(enlace.getAttribute("href")).toBe("/tarjetas/2?pagar");
  });

  it("la ficha sin nada por pagar no lo ofrece", () => {
    render(
      <MemoryRouter>
        <ResumenTarjetaCredito resumen={resumenCon([])} />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("link", { name: /^Registrar pago/ })).toBeNull();
  });

  it("el detalle no repite el enlace en su propia ficha", async () => {
    await mostrarDetalle(conProximoPago);

    expect(screen.queryByRole("link", { name: /^Registrar pago/ })).toBeNull();
  });

  it("con ?pagar abre el diálogo con el próximo pago, no con el corte en curso", async () => {
    const datos: ResumenTarjeta = {
      ...conProximoPago,
      cortes_pendientes: [...cortesSinRegistrar(1), CORTE_A_TIEMPO],
    };
    await mostrarDetalle(datos, "/tarjetas/2?pagar&otro=1");

    const dialogo = await screen.findByRole("dialog", { name: "Registrar pago a la tarjeta" });
    expect((within(dialogo).getByLabelText(/Monto pagado/) as HTMLInputElement).value).toBe(
      formatearMoneda(70_000, false),
    );
    expect(screen.getByTestId("ubicacion").textContent).toBe("/tarjetas/2?otro=1");
  });

  it("con ?pagar y dos cortes a tiempo elige el más antiguo", async () => {
    // El más reciente llega primero: el orden de la lista no decide.
    const corteMasReciente: CorteConSaldo = {
      fecha_corte: "2026-11-05",
      fecha_limite_pago: "2026-11-30",
      saldo_centavos: 50_000,
      vencido: false,
    };
    await mostrarDetalle(
      { ...conProximoPago, cortes_pendientes: [corteMasReciente, CORTE_A_TIEMPO] },
      "/tarjetas/2?pagar",
    );

    const dialogo = await screen.findByRole("dialog", { name: "Registrar pago a la tarjeta" });
    expect((within(dialogo).getByLabelText(/Monto pagado/) as HTMLInputElement).value).toBe(
      formatearMoneda(70_000, false),
    );
    expect(within(dialogo).getByDisplayValue("Pago del corte del 05/10/2026")).toBeTruthy();
  });

  it("con ?pagar y sin cortes a tiempo usa el pago del corte en curso", async () => {
    await mostrarDetalle(
      { ...resumenCon(cortesSinRegistrar(1)), pago_para_no_generar_intereses_centavos: 15_000 },
      "/tarjetas/2?pagar",
    );

    const dialogo = await screen.findByRole("dialog", { name: "Registrar pago a la tarjeta" });
    expect((within(dialogo).getByLabelText(/Monto pagado/) as HTMLInputElement).value).toBe(
      formatearMoneda(15_000, false),
    );
  });

  it("sin ?pagar el diálogo no se abre", async () => {
    await mostrarDetalle(conProximoPago);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ofrece «Nueva compra a MSI» hacia la tarjeta", async () => {
    await mostrarDetalle(conProximoPago);

    const enlace = screen.getByRole("link", { name: "Nueva compra a MSI" });
    expect(enlace.getAttribute("href")).toBe("/msi?nueva=2");
  });
});

describe("Cuenta del pago a la tarjeta", () => {
  const CUENTA_BASE = {
    banco: "Banco Ficticio",
    color: "#007aff",
    activa: true,
    saldo_inicial_centavos: 0,
    fecha_saldo_inicial: null,
    saldo_centavos: 0,
    tasa_anual_bps: null,
    periodicidad_abono: null,
    dia_rendimiento: null,
  };
  const NOMINA = { ...CUENTA_BASE, id: 1, nombre: "Nómina Ejemplo", tipo: "debito", principal: true };
  const AHORRO = { ...CUENTA_BASE, id: 2, nombre: "Ahorro Ejemplo", tipo: "ahorro", principal: false };

  function conHabitual(cuentaPagoId: number | null): ResumenTarjeta {
    const datos = resumenCon([CORTE_A_TIEMPO]);
    datos.tarjeta.cuenta_pago_id = cuentaPagoId;
    return datos;
  }

  async function abrirPagoDelCorte() {
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(botonesPagar()[0]);
    return screen.getByRole("dialog", { name: "Registrar pago a la tarjeta" });
  }

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("combobox", { name: /^Cuenta/ }) as HTMLSelectElement | null;

  async function registrar(dialogo: HTMLElement) {
    await usuario.click(within(dialogo).getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(registrarPago).toHaveBeenCalledTimes(1));
    return registrarPago.mock.calls[0][1];
  }

  it("propone la cuenta de pago habitual de la tarjeta y la manda al registrar", async () => {
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    registrarPago.mockResolvedValue({});
    await mostrarDetalle(conHabitual(2));
    const dialogo = await abrirPagoDelCorte();

    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));
    expect(await registrar(dialogo)).toMatchObject({ cuenta_id: 2 });
  });

  it("sin habitual propone la cuenta principal", async () => {
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    registrarPago.mockResolvedValue({});
    await mostrarDetalle(conHabitual(null));
    const dialogo = await abrirPagoDelCorte();

    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("1"));
  });

  it("«Sin cuenta» manda la cuenta nula, no la omite", async () => {
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    registrarPago.mockResolvedValue({});
    await mostrarDetalle(conHabitual(2));
    const dialogo = await abrirPagoDelCorte();
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

    await usuario.selectOptions(campoCuenta(dialogo)!, "");

    expect((await registrar(dialogo)).cuenta_id).toBeNull();
  });

  it("cada apertura vuelve a proponer la habitual, sin heredar lo elegido", async () => {
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    await mostrarDetalle(conHabitual(2));
    let dialogo = await abrirPagoDelCorte();
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));
    await usuario.selectOptions(campoCuenta(dialogo)!, "1");
    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));

    dialogo = await abrirPagoDelCorte();

    expect(campoCuenta(dialogo)?.value).toBe("2");
  });

  it("sin cuentas activas no hay campo y no se manda cuenta", async () => {
    registrarPago.mockResolvedValue({});
    await mostrarDetalle(conHabitual(null));
    const dialogo = await abrirPagoDelCorte();

    expect(campoCuenta(dialogo)).toBeNull();
    expect(await registrar(dialogo)).not.toHaveProperty("cuenta_id");
  });
});
