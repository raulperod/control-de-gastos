// @vitest-environment jsdom

/**
 * Pruebas de cómo Créditos nombra los pagos cuya fecha ya pasó.
 *
 * Que la fecha pasara no quiere decir que se deba: casi siempre ya se pagó en el
 * banco y falta marcarlo. La pantalla dice «sin registrar», no «vencidos».
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Credito, PagoCredito, ProyeccionCreditos } from "../tipos";
import { formatearMoneda } from "../utilidades/moneda";
import Creditos from "./Creditos";

const listar = vi.fn();
const obtener = vi.fn();
const marcarAtrasados = vi.fn();
const pagar = vi.fn();
const despagar = vi.fn();
const simularAbono = vi.fn();
const abonar = vi.fn();
const borrarUltimoAbono = vi.fn();
const crear = vi.fn();
const actualizar = vi.fn();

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
const listarCuentas = vi.fn();

vi.mock("../api/recursos", () => ({
  cuentasApi: { listar: () => listarCuentas() },
  creditosApi: {
    crear: (datos: unknown) => crear(datos),
    actualizar: (id: number, datos: unknown) => actualizar(id, datos),
    listar: () => listar(),
    obtener: (id: number) => obtener(id),
    marcarAtrasados: (id: number, fecha?: string) => marcarAtrasados(id, fecha),
    pagar: (...argumentos: unknown[]) => pagar(...argumentos),
    despagar: (id: number) => despagar(id),
    simularAbono: (id: number, monto: number, modo: string, fecha: string) =>
      simularAbono(id, monto, modo, fecha),
    abonar: (id: number, datos: unknown) => abonar(id, datos),
    borrarUltimoAbono: (id: number) => borrarUltimoAbono(id),
    proyeccion: (): Promise<ProyeccionCreditos> =>
      Promise.resolve({
        meses: [],
        total_comprometido_centavos: 0,
        saldo_pendiente_total_centavos: 3_000_000,
        capital_pendiente_total_centavos: 0,
      }),
    simular: vi.fn(),
  },
  etiquetasApi: { listar: () => Promise.resolve([]) },
}));

vi.mock("../componentes/graficas/GraficaCompromisos", () => ({
  GraficaCompromisos: () => null,
}));

/** El reloj se congela: lo atrasado se cuenta contra `hoyISO()`. */
beforeEach(() => {
  listarCuentas.mockResolvedValue([]);
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 9, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  listar.mockReset();
  obtener.mockReset();
  marcarAtrasados.mockReset();
  pagar.mockReset();
  despagar.mockReset();
  simularAbono.mockReset();
  abonar.mockReset();
  borrarUltimoAbono.mockReset();
  crear.mockReset();
  actualizar.mockReset();
  listarCuentas.mockReset();
});

function pago(numero: number, fecha: string, pagado: boolean): PagoCredito {
  return {
    id: 100 + numero,
    numero,
    monto_centavos: 150_000,
    capital_centavos: null,
    interes_centavos: null,
    saldo_despues_centavos: null,
    fecha_programada: fecha,
    pagado,
    fecha_pago: pagado ? fecha : null,
    cuenta_id: null,
  };
}

function mostrarCreditos(clienteConsultas = nuevoCliente()) {
  render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter>
        <Creditos />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return clienteConsultas;
}

function nuevoCliente() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const CREDITO_ATRASADO: Credito = {
  id: 4,
  descripcion: "Crédito Ejemplo",
  tipo: "personal",
  institucion: "Banco Ficticio",
  monto_original_centavos: 3_600_000,
  num_pagos: 24,
  pago_centavos: 150_000,
  tasa_anual_bps: null,
  periodicidad: "mensual",
  fecha_primer_pago: "2026-01-15",
  dia_pago_1: 15,
  dia_pago_2: null,
  forma_pago: "debito",
  cuenta_pago_id: null,
  estado: "activo",
  etiqueta: null,
  pagos_realizados: 8,
  saldo_pendiente_centavos: 2_400_000,
  total_pagado_centavos: 1_200_000,
  total_a_pagar_centavos: 3_600_000,
  interes_total_centavos: 0,
  capital_pendiente_centavos: null,
  porcentaje_avance: 33.3,
  fecha_liquidacion: "2027-12-15",
  proximo_pago_fecha: "2026-09-15",
  proximo_pago_centavos: 150_000,
  pagos_vencidos: 2,
  descuenta_de_nomina: false,
  pagos: [],
  abonos: [],
};

describe("Créditos con pagos cuya fecha ya pasó", () => {
  it("los llama «sin registrar» en el resumen y en la insignia", async () => {
    listar.mockResolvedValue([CREDITO_ATRASADO]);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <Creditos />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("2 pagos sin registrar")).toBeTruthy();
    expect(await screen.findByText("1 con pagos sin registrar")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/vencid/i);
  });
});

describe("Marcar pagados los atrasados", () => {
  // Dos pagos atrasados (el más reciente, de ayer), uno ya pagado, uno programado
  // hoy, que todavía no está atrasado, y uno futuro.
  const CON_ATRASADOS: Credito = {
    ...CREDITO_ATRASADO,
    pagos: [
      pago(1, "2026-10-09", true),
      pago(2, "2026-10-15", false),
      pago(3, "2026-11-08", false),
      pago(4, "2026-11-09", false),
      pago(5, "2026-12-15", false),
    ],
  };

  const botonAtrasados = () =>
    screen.queryByRole("button", { name: "Marcar pagados los atrasados" });

  async function abrirDetalle(credito: Credito) {
    listar.mockResolvedValue([credito]);
    const cliente = mostrarCreditos();
    await usuario.click(await screen.findByText(credito.descripcion));
    return cliente;
  }

  it("confirma cuántos pagos, el total y sus fechas antes de marcar", async () => {
    await abrirDetalle(CON_ATRASADOS);

    await usuario.click(botonAtrasados() as HTMLElement);

    const dialogo = screen.getByRole("dialog", { name: "Marcar pagados los atrasados" });
    expect(dialogo.textContent).toContain("2 pagos");
    expect(dialogo.textContent).toContain(formatearMoneda(300_000));
    expect(within(dialogo).getByText("15/10/2026")).toBeTruthy();
    expect(within(dialogo).getByText("08/11/2026")).toBeTruthy();
    expect(within(dialogo).queryByText("09/11/2026")).toBeNull();
    expect(within(dialogo).queryByText("15/12/2026")).toBeNull();
    expect(marcarAtrasados).not.toHaveBeenCalled();
  });

  it("al confirmar los marca y refresca créditos, panel y saldos de las cuentas", async () => {
    marcarAtrasados.mockResolvedValue({ marcados: 2, total_centavos: 300_000 });
    obtener.mockResolvedValue({ ...CON_ATRASADOS, pagos_vencidos: 0 });
    const cliente = await abrirDetalle(CON_ATRASADOS);
    const invalidar = vi.spyOn(cliente, "invalidateQueries");

    await usuario.click(botonAtrasados() as HTMLElement);
    const dialogo = screen.getByRole("dialog", { name: "Marcar pagados los atrasados" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Marcar pagados" }));

    await waitFor(() => expect(marcarAtrasados).toHaveBeenCalledWith(4, "2026-11-09"));
    await waitFor(() => {
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["creditos"] });
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] });
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["ahorro"] });
    });
  });

  it("el aviso cuenta los mismos pagos que el botón, aunque el servidor diga otra cosa", async () => {
    await abrirDetalle({
      ...CREDITO_ATRASADO,
      pagos_vencidos: 0,
      pagos: [pago(1, "2026-10-15", false), pago(2, "2026-12-15", false)],
    });

    const dialogo = screen.getByRole("dialog", { name: CREDITO_ATRASADO.descripcion });
    expect(dialogo.textContent).toContain("Tienes 1 pago cuya fecha ya pasó");
    expect(dialogo.textContent).not.toContain("Tienes 0 pagos");
    expect(botonAtrasados()).not.toBeNull();
  });

  it("un pago programado hoy todavía no es atrasado", async () => {
    await abrirDetalle({
      ...CREDITO_ATRASADO,
      pagos_vencidos: 0,
      pagos: [pago(1, "2026-10-09", true), pago(2, "2026-11-09", false)],
    });

    const dialogo = screen.getByRole("dialog", { name: CREDITO_ATRASADO.descripcion });
    expect(dialogo.textContent).not.toContain("cuya fecha ya pasó");
    expect(botonAtrasados()).toBeNull();
  });

  it("sin pagos atrasados no ofrece el botón", async () => {
    await abrirDetalle({
      ...CREDITO_ATRASADO,
      pagos_vencidos: 0,
      pagos: [pago(1, "2026-10-15", true), pago(2, "2026-12-15", false)],
    });

    expect(screen.getByRole("dialog", { name: CREDITO_ATRASADO.descripcion })).toBeTruthy();
    expect(botonAtrasados()).toBeNull();
  });
});

describe("Elegir la fecha al marcar un pago", () => {
  const CON_PAGOS: Credito = {
    ...CREDITO_ATRASADO,
    pagos: [pago(1, "2026-10-09", true), pago(2, "2026-12-15", false)],
  };

  async function abrirDetalle() {
    listar.mockResolvedValue([CON_PAGOS]);
    mostrarCreditos();
    await usuario.click(await screen.findByText(CON_PAGOS.descripcion));
  }

  it("«Marcar pagado» abre el diálogo sin llamar todavía a la API", async () => {
    await abrirDetalle();

    await usuario.click(screen.getByRole("button", { name: "Marcar pagado" }));

    expect(screen.getByRole("dialog", { name: "Marcar como pagado" })).toBeTruthy();
    expect(pagar).not.toHaveBeenCalled();
  });

  it("la fecha arranca en hoy", async () => {
    pagar.mockResolvedValue(CON_PAGOS);
    await abrirDetalle();
    await usuario.click(screen.getByRole("button", { name: "Marcar pagado" }));

    const dialogo = screen.getByRole("dialog", { name: "Marcar como pagado" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Marcar pagado" }));

    await waitFor(() => expect(pagar).toHaveBeenCalledWith(102, "2026-11-09"));
  });

  it("«En su fecha programada» y confirmar paga con esa fecha", async () => {
    pagar.mockResolvedValue(CON_PAGOS);
    await abrirDetalle();
    await usuario.click(screen.getByRole("button", { name: "Marcar pagado" }));

    const dialogo = screen.getByRole("dialog", { name: "Marcar como pagado" });
    await usuario.click(within(dialogo).getByRole("button", { name: "En su fecha programada" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Marcar pagado" }));

    await waitFor(() => expect(pagar).toHaveBeenCalledWith(102, "2026-12-15"));
  });

  it("«Deshacer» sigue deshaciendo sin diálogo", async () => {
    despagar.mockResolvedValue(CON_PAGOS);
    await abrirDetalle();

    await usuario.click(screen.getByRole("button", { name: "Deshacer" }));

    await waitFor(() => expect(despagar).toHaveBeenCalledWith(101));
    expect(screen.queryByRole("dialog", { name: "Marcar como pagado" })).toBeNull();
  });
});

describe("Lista de créditos: próximo pago, orden y liquidados", () => {
  const LIQUIDADO = (id: number, nombre: string): Credito => ({
    ...CREDITO_ATRASADO,
    id,
    descripcion: nombre,
    estado: "liquidado",
    pagos_vencidos: 0,
  });

  it("el crédito activo muestra el próximo pago con monto y fecha", async () => {
    listar.mockResolvedValue([CREDITO_ATRASADO]);
    mostrarCreditos();

    expect(
      await screen.findByText(`Próximo pago: ${formatearMoneda(150_000)} el 15/09/2026`),
    ).toBeTruthy();
  });

  it("los liquidados arrancan plegados y se despliegan", async () => {
    listar.mockResolvedValue([
      CREDITO_ATRASADO,
      LIQUIDADO(5, "Préstamo Viejo"),
      LIQUIDADO(6, "Préstamo Antiguo"),
    ]);
    mostrarCreditos();

    const boton = await screen.findByRole("button", { name: "Mostrar 2 liquidados" });
    expect(screen.queryByText("Préstamo Viejo")).toBeNull();

    await usuario.click(boton);

    expect(screen.getByText("Préstamo Viejo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ocultar liquidados" })).toBeTruthy();
  });

  it("el orden elegido sobrevive a desmontar y volver a montar", async () => {
    localStorage.clear();
    listar.mockResolvedValue([CREDITO_ATRASADO]);
    mostrarCreditos();
    await usuario.click(await screen.findByRole("radio", { name: "Mayor saldo" }));
    cleanup();

    mostrarCreditos();
    const radio = await screen.findByRole("radio", { name: "Mayor saldo" });
    expect(radio.getAttribute("aria-checked")).toBe("true");
  });

  it("«Mayor mensualidad» pone primero el pago más alto", async () => {
    localStorage.clear();
    listar.mockResolvedValue([
      { ...CREDITO_ATRASADO, id: 7, descripcion: "Crédito Chico", pago_centavos: 10_000 },
      { ...CREDITO_ATRASADO, id: 8, descripcion: "Crédito Grande", pago_centavos: 900_000 },
    ]);
    mostrarCreditos();
    await usuario.click(await screen.findByRole("radio", { name: "Mayor mensualidad" }));

    const titulos = screen.getAllByText(/^Crédito (Chico|Grande)$/).map((e) => e.textContent);
    expect(titulos).toEqual(["Crédito Grande", "Crédito Chico"]);
  });
});

describe("Abonos a capital", () => {
  const CON_TASA: Credito = {
    ...CREDITO_ATRASADO,
    tasa_anual_bps: 1250,
    pagos_vencidos: 0,
    capital_pendiente_centavos: 2_000_000,
    pagos: [pago(1, "2026-10-09", true), pago(2, "2026-12-15", false)],
  };

  const SIMULACION = {
    num_pagos_restantes: 10,
    pago_centavos: 150_000,
    fecha_liquidacion: "2027-06-15",
    interes_ahorrado_centavos: 123_400,
  };

  async function abrirDetalle(credito: Credito) {
    listar.mockResolvedValue([credito]);
    const cliente = mostrarCreditos();
    await usuario.click(await screen.findByText(credito.descripcion));
    return cliente;
  }

  async function abrirDialogo() {
    await abrirDetalle(CON_TASA);
    await usuario.click(screen.getByRole("button", { name: "Abonar a capital" }));
    return screen.getByRole("dialog", { name: "Abonar a capital" });
  }

  async function esperarVistaPrevia(dialogo: HTMLElement) {
    await within(dialogo).findByText(/^Te ahorras/, {}, { timeout: 3000 });
  }

  function botonRegistrar(dialogo: HTMLElement) {
    return within(dialogo).getByRole("button", { name: "Registrar abono" }) as HTMLButtonElement;
  }

  it("«Registrar abono» espera a que la vista previa esté lista", async () => {
    simularAbono.mockReturnValue(new Promise(() => {}));
    const dialogo = await abrirDialogo();

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
    await waitFor(() => expect(simularAbono).toHaveBeenCalled(), { timeout: 3000 });

    expect(botonRegistrar(dialogo).disabled).toBe(true);
  });

  it("si la simulación falla, «Registrar abono» sigue deshabilitado", async () => {
    simularAbono.mockRejectedValue(new Error("El abono debe ser menor que el capital pendiente."));
    const dialogo = await abrirDialogo();

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
    await within(dialogo).findByText(
      "El abono debe ser menor que el capital pendiente.",
      {},
      { timeout: 3000 },
    );

    expect(botonRegistrar(dialogo).disabled).toBe(true);
  });

  it("con la vista previa lista se habilita, y al cambiar el modo espera la nueva", async () => {
    simularAbono.mockResolvedValueOnce(SIMULACION).mockReturnValue(new Promise(() => {}));
    const dialogo = await abrirDialogo();

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
    await esperarVistaPrevia(dialogo);
    expect(botonRegistrar(dialogo).disabled).toBe(false);

    await usuario.click(within(dialogo).getByRole("radio", { name: "Reducir mensualidad" }));

    expect(botonRegistrar(dialogo).disabled).toBe(true);
  });

  it("un crédito liquidado no ofrece abonar ni eliminar abonos", async () => {
    listar.mockResolvedValue([
      {
        ...CON_TASA,
        estado: "liquidado",
        abonos: [{ id: 1, fecha: "2026-09-01", monto_centavos: 100_000, modo: "reducir_plazo" }],
      },
    ]);
    mostrarCreditos();
    await usuario.click(await screen.findByRole("button", { name: "Mostrar 1 liquidados" }));
    await usuario.click(screen.getByRole("button", { name: "Ver" }));

    expect(screen.getByText("01/09/2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Abonar a capital" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Eliminar abono" })).toBeNull();
  });

  it("con tasa, el detalle ofrece «Abonar a capital»", async () => {
    await abrirDetalle(CON_TASA);

    expect(screen.getByRole("button", { name: "Abonar a capital" })).toBeTruthy();
  });

  it("con tasa de cero también lo ofrece", async () => {
    await abrirDetalle({ ...CON_TASA, tasa_anual_bps: 0 });

    expect(screen.getByRole("button", { name: "Abonar a capital" })).toBeTruthy();
  });

  it("sin tasa no hay botón y se explica por qué", async () => {
    await abrirDetalle({ ...CON_TASA, tasa_anual_bps: null });

    expect(screen.queryByRole("button", { name: "Abonar a capital" })).toBeNull();
    expect(screen.getByText("Sin tasa no se puede recalcular el calendario")).toBeTruthy();
  });

  it("el aviso de «sin tasa» va en su propia línea, fuera de la fila de botones", async () => {
    await abrirDetalle({ ...CON_TASA, tasa_anual_bps: null });

    const aviso = screen.getByText("Sin tasa no se puede recalcular el calendario");
    expect(aviso.closest(".justify-end")).toBeNull();
    expect(aviso.className).toContain("text-suave");
  });

  it("la barra de la lista mide dinero pagado, no pagos hechos", async () => {
    listar.mockResolvedValue([
      {
        ...CON_TASA,
        pagos_realizados: 12,
        num_pagos: 24,
        porcentaje_avance: 50,
        total_pagado_centavos: 900_000,
        total_a_pagar_centavos: 3_600_000,
      },
    ]);
    mostrarCreditos();

    const barra = await screen.findByRole("progressbar", { name: /^Pagos hechos de/ });
    expect(barra.getAttribute("aria-valuenow")).toBe("25");
    expect(screen.getByText(/12 de 24 pagos hechos/)).toBeTruthy();
  });

  it("el diálogo pide monto, fecha y modo, y no consulta mientras no hay monto", async () => {
    const dialogo = await abrirDialogo();

    expect(within(dialogo).getByLabelText(/Monto del abono/)).toBeTruthy();
    expect(within(dialogo).getByLabelText(/Fecha del abono/)).toBeTruthy();
    expect(within(dialogo).getByRole("radio", { name: "Reducir plazo" })).toBeTruthy();
    expect(within(dialogo).getByRole("radio", { name: "Reducir mensualidad" })).toBeTruthy();
    expect(simularAbono).not.toHaveBeenCalled();
  });

  it("reducir plazo muestra la nueva fecha y el interés ahorrado, con una sola consulta", async () => {
    simularAbono.mockResolvedValue(SIMULACION);
    const dialogo = await abrirDialogo();

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");

    expect(
      await within(dialogo).findByText(
        "Terminas de pagar el 15/06/2027 (10 pagos restantes)",
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(within(dialogo).getByText("Te ahorras $1,234.00 de interés")).toBeTruthy();
    expect(simularAbono).toHaveBeenCalledTimes(1);
    expect(simularAbono).toHaveBeenCalledWith(4, 500_000, "reducir_plazo", "2026-11-09");
  });

  it("reducir mensualidad muestra el nuevo pago", async () => {
    simularAbono.mockResolvedValue({
      ...SIMULACION,
      pago_centavos: 98_765,
      interes_ahorrado_centavos: 40_000,
    });
    const dialogo = await abrirDialogo();

    await usuario.click(within(dialogo).getByRole("radio", { name: "Reducir mensualidad" }));
    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");

    expect(
      await within(dialogo).findByText("Tu pago queda en $987.65", {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(within(dialogo).getByText("Te ahorras $400.00 de interés")).toBeTruthy();
    expect(simularAbono).toHaveBeenLastCalledWith(4, 500_000, "reducir_mensualidad", "2026-11-09");
  });

  it("confirmar llama a abonar, refresca créditos, panel y presupuestos y cierra", async () => {
    simularAbono.mockResolvedValue(SIMULACION);
    abonar.mockResolvedValue({ ...CON_TASA, abonos: [] });
    const cliente = await abrirDetalle(CON_TASA);
    const invalidar = vi.spyOn(cliente, "invalidateQueries");
    await usuario.click(screen.getByRole("button", { name: "Abonar a capital" }));
    const dialogo = screen.getByRole("dialog", { name: "Abonar a capital" });

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
    await esperarVistaPrevia(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Registrar abono" }));

    await waitFor(() =>
      expect(abonar).toHaveBeenCalledWith(4, {
        monto_centavos: 500_000,
        modo: "reducir_plazo",
        fecha: "2026-11-09",
      }),
    );
    await waitFor(() => {
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["creditos"] });
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["presupuestos"] });
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Abonar a capital" })).toBeNull(),
    );
  });

  it("si el servidor lo rechaza, muestra su mensaje y el diálogo sigue abierto", async () => {
    simularAbono.mockResolvedValue(SIMULACION);
    abonar.mockRejectedValue(new Error("Tienes pagos atrasados sin registrar."));
    const dialogo = await abrirDialogo();

    await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
    await esperarVistaPrevia(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Registrar abono" }));

    expect(await within(dialogo).findByText("Tienes pagos atrasados sin registrar.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Abonar a capital" })).toBeTruthy();
  });

  it("sin monto no se puede registrar", async () => {
    const dialogo = await abrirDialogo();

    const boton = within(dialogo).getByRole("button", { name: "Registrar abono" });
    expect((boton as HTMLButtonElement).disabled).toBe(true);
  });

  describe("lista de abonos", () => {
    const CON_ABONOS: Credito = {
      ...CON_TASA,
      abonos: [
        { id: 1, fecha: "2026-09-01", monto_centavos: 100_000, modo: "reducir_plazo", cuenta_id: null },
        { id: 2, fecha: "2026-10-20", monto_centavos: 250_000, modo: "reducir_mensualidad", cuenta_id: null },
      ],
    };

    it("lista los abonos y solo el último se puede eliminar", async () => {
      await abrirDetalle(CON_ABONOS);

      expect(screen.getByText("01/09/2026")).toBeTruthy();
      expect(screen.getByText("20/10/2026")).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "Eliminar abono" })).toHaveLength(1);
    });

    it("pide confirmación describiendo qué se elimina y luego borra el último", async () => {
      borrarUltimoAbono.mockResolvedValue({ ...CON_ABONOS, abonos: [CON_ABONOS.abonos[0]] });
      const cliente = await abrirDetalle(CON_ABONOS);
      const invalidar = vi.spyOn(cliente, "invalidateQueries");

      await usuario.click(screen.getByRole("button", { name: "Eliminar abono" }));

      const dialogo = screen.getByRole("dialog", { name: "Eliminar el abono" });
      expect(dialogo.textContent).toContain(
        `¿Eliminar el abono de ${formatearMoneda(250_000)} del 20/10/2026? El calendario vuelve a como estaba antes.`,
      );
      expect(borrarUltimoAbono).not.toHaveBeenCalled();

      await usuario.click(within(dialogo).getByRole("button", { name: "Eliminar" }));

      await waitFor(() => expect(borrarUltimoAbono).toHaveBeenCalledWith(4));
      await waitFor(() => {
        expect(invalidar).toHaveBeenCalledWith({ queryKey: ["creditos"] });
        expect(invalidar).toHaveBeenCalledWith({ queryKey: ["presupuestos"] });
      });
    });

    it("sin abonos no aparece la sección", async () => {
      await abrirDetalle(CON_TASA);

      expect(screen.queryByRole("button", { name: "Eliminar abono" })).toBeNull();
    });
  });
});

describe("Cuenta en los pagos y abonos del crédito", () => {
  const CON_HABITUAL: Credito = {
    ...CREDITO_ATRASADO,
    cuenta_pago_id: 2,
    pagos: [pago(1, "2026-10-09", true), pago(2, "2026-12-15", false)],
  };
  const DE_NOMINA: Credito = {
    ...CON_HABITUAL,
    forma_pago: "descuento_nomina",
    descuenta_de_nomina: true,
  };

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("combobox", { name: /^Cuenta/ }) as HTMLSelectElement | null;

  async function abrirDialogoDePago(credito: Credito) {
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    listar.mockResolvedValue([credito]);
    mostrarCreditos();
    await usuario.click(await screen.findByText(credito.descripcion));
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Marcar pagado" }));
    return screen.getByRole("dialog", { name: "Marcar como pagado" });
  }

  async function confirmarPago(dialogo: HTMLElement) {
    await usuario.click(within(dialogo).getByRole("button", { name: "Marcar pagado" }));
    await waitFor(() => expect(pagar).toHaveBeenCalledTimes(1));
    return pagar.mock.calls[0];
  }

  it("el pago propone la cuenta habitual del crédito y la manda", async () => {
    pagar.mockResolvedValue(CON_HABITUAL);
    const dialogo = await abrirDialogoDePago(CON_HABITUAL);

    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

    expect(await confirmarPago(dialogo)).toEqual([102, "2026-11-09", 2]);
  });

  it("«Sin cuenta» manda la cuenta nula", async () => {
    pagar.mockResolvedValue(CON_HABITUAL);
    const dialogo = await abrirDialogoDePago(CON_HABITUAL);
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

    await usuario.selectOptions(campoCuenta(dialogo)!, "");

    expect(await confirmarPago(dialogo)).toEqual([102, "2026-11-09", null]);
  });

  it("con descuento de nómina el pago no lleva cuenta: ni campo ni parámetro", async () => {
    pagar.mockResolvedValue(DE_NOMINA);
    const dialogo = await abrirDialogoDePago(DE_NOMINA);

    expect(campoCuenta(dialogo)).toBeNull();
    expect(await confirmarPago(dialogo)).toEqual([102, "2026-11-09"]);
  });

  it("sin cuentas activas no hay campo y no se manda cuenta", async () => {
    pagar.mockResolvedValue(CON_HABITUAL);
    listar.mockResolvedValue([CON_HABITUAL]);
    mostrarCreditos();
    await usuario.click(await screen.findByText(CON_HABITUAL.descripcion));
    await usuario.click(screen.getByRole("button", { name: "Marcar pagado" }));
    const dialogo = screen.getByRole("dialog", { name: "Marcar como pagado" });

    expect(campoCuenta(dialogo)).toBeNull();
    expect(await confirmarPago(dialogo)).toEqual([102, "2026-11-09"]);
  });

  describe("abono a capital", () => {
    const SIMULACION = {
      num_pagos_restantes: 10,
      pago_centavos: 150_000,
      fecha_liquidacion: "2027-06-15",
      interes_ahorrado_centavos: 123_400,
    };

    async function abrirAbono(credito: Credito) {
      listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
      simularAbono.mockResolvedValue(SIMULACION);
      abonar.mockResolvedValue(credito);
      listar.mockResolvedValue([credito]);
      mostrarCreditos();
      await usuario.click(await screen.findByText(credito.descripcion));
      await usuario.click(screen.getByRole("button", { name: "Abonar a capital" }));
      const dialogo = screen.getByRole("dialog", { name: "Abonar a capital" });
      await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
      await usuario.type(within(dialogo).getByLabelText(/Monto del abono/), "5000");
      await within(dialogo).findByText(/^Te ahorras/, {}, { timeout: 3000 });
      return dialogo;
    }

    async function registrar(dialogo: HTMLElement) {
      await usuario.click(within(dialogo).getByRole("button", { name: "Registrar abono" }));
      await waitFor(() => expect(abonar).toHaveBeenCalledTimes(1));
      return abonar.mock.calls[0][1];
    }

    it("propone la habitual del crédito y la manda", async () => {
      const dialogo = await abrirAbono({ ...CON_HABITUAL, tasa_anual_bps: 1250 });

      await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

      expect(await registrar(dialogo)).toMatchObject({ cuenta_id: 2 });
    });

    it("con descuento de nómina el abono sí lleva cuenta", async () => {
      const dialogo = await abrirAbono({ ...DE_NOMINA, tasa_anual_bps: 1250 });

      await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));
      await usuario.selectOptions(campoCuenta(dialogo)!, "1");

      expect(await registrar(dialogo)).toMatchObject({ cuenta_id: 1 });
    });

    it("«Sin cuenta» manda la cuenta nula", async () => {
      const dialogo = await abrirAbono({ ...CON_HABITUAL, tasa_anual_bps: 1250 });
      await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

      await usuario.selectOptions(campoCuenta(dialogo)!, "");

      expect((await registrar(dialogo)).cuenta_id).toBeNull();
    });
  });

  describe("cuenta de pago habitual del crédito", () => {
    async function abrirEdicion() {
      listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
      actualizar.mockResolvedValue(CON_HABITUAL);
      listar.mockResolvedValue([CON_HABITUAL]);
      mostrarCreditos();
      await usuario.click(await screen.findByText(CON_HABITUAL.descripcion));
      await usuario.click(screen.getByRole("button", { name: "Editar datos" }));
      return screen.findByRole("dialog", { name: /^Editar «/ });
    }

    const campoHabitual = (dialogo: HTMLElement) =>
      within(dialogo).getByRole("combobox", {
        name: /Cuenta de pago habitual/,
      }) as HTMLSelectElement;

    it("al editar muestra la habitual, y cambiarla la manda", async () => {
      const dialogo = await abrirEdicion();
      await waitFor(() => expect(campoHabitual(dialogo).value).toBe("2"));

      await usuario.selectOptions(campoHabitual(dialogo), "1");
      await usuario.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

      await waitFor(() => expect(actualizar).toHaveBeenCalledTimes(1));
      expect(actualizar.mock.calls[0][1]).toMatchObject({ cuenta_pago_id: 1 });
    });

    it("si no la toca al editar, no la manda", async () => {
      const dialogo = await abrirEdicion();
      await waitFor(() => expect(campoHabitual(dialogo).value).toBe("2"));

      await usuario.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

      await waitFor(() => expect(actualizar).toHaveBeenCalledTimes(1));
      expect(actualizar.mock.calls[0][1]).not.toHaveProperty("cuenta_pago_id");
    });

    it("al dar de alta un crédito se elige y se manda", async () => {
      listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
      crear.mockResolvedValue(CON_HABITUAL);
      listar.mockResolvedValue([]);
      mostrarCreditos();
      await usuario.click((await screen.findAllByRole("button", { name: "Nuevo crédito" }))[0]);
      const dialogo = await screen.findByRole("dialog", { name: "Nuevo crédito" });
      await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Crédito Nuevo");
      await usuario.type(within(dialogo).getByLabelText(/Monto del crédito/), "36000");
      await usuario.type(within(dialogo).getByLabelText(/Monto de cada pago/), "1500");
      await waitFor(() => expect(campoHabitual(dialogo)).toBeTruthy());

      await usuario.selectOptions(campoHabitual(dialogo), "2");
      await usuario.click(within(dialogo).getByRole("button", { name: "Registrar crédito" }));

      await waitFor(() => expect(crear).toHaveBeenCalledTimes(1));
      expect(crear.mock.calls[0][0]).toMatchObject({
        descripcion: "Crédito Nuevo",
        cuenta_pago_id: 2,
      });
    });
  });
});
