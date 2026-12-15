// @vitest-environment jsdom

/**
 * Pruebas de la lista de gastos: abre en el mes de hoy.
 *
 * Sin acotar, la lista traía todo el historial y quien registra gastos a diario
 * tenía que filtrar las fechas a mano cada vez.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Gastos, { filtrosDelMes } from "./Gastos";

const listarGastos = vi.fn();
const crearGasto = vi.fn();
const actualizarGasto = vi.fn();
const eliminarGasto = vi.fn();
const listarTarjetas = vi.fn();
const listarEtiquetas = vi.fn();
const descripcionesRecientes = vi.fn();
const listarCuentas = vi.fn();
const crearCompraMsi = vi.fn();
const simularMsi = vi.fn();

vi.mock("../api/recursos", () => ({
  gastosApi: {
    listar: (filtros: unknown) => listarGastos(filtros),
    crear: (datos: unknown) => crearGasto(datos),
    actualizar: (id: number, datos: unknown) => actualizarGasto(id, datos),
    eliminar: (id: number) => eliminarGasto(id),
    descripcionesRecientes: () => descripcionesRecientes(),
  },
  etiquetasApi: { listar: () => listarEtiquetas() },
  tarjetasApi: { listar: () => listarTarjetas() },
  cuentasApi: { listar: () => listarCuentas() },
  msiApi: {
    crear: (datos: unknown) => crearCompraMsi(datos),
    simular: (monto: number, meses: number) => simularMsi(monto, meses),
  },
}));

function fijarHoy(anio: number, mes: number, dia: number) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(anio, mes - 1, dia, 12, 0, 0));
}

beforeEach(() => {
  listarTarjetas.mockResolvedValue([]);
  listarEtiquetas.mockResolvedValue([]);
  listarCuentas.mockResolvedValue([]);
  descripcionesRecientes.mockResolvedValue([]);
  listarGastos.mockResolvedValue({
    elementos: [],
    total: 0,
    total_centavos: 0,
    pagina: 1,
    por_pagina: 50,
  });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  listarGastos.mockReset();
  crearGasto.mockReset();
  actualizarGasto.mockReset();
  eliminarGasto.mockReset();
  listarTarjetas.mockReset();
  listarEtiquetas.mockReset();
  descripcionesRecientes.mockReset();
  listarCuentas.mockReset();
  crearCompraMsi.mockReset();
  simularMsi.mockReset();
  localStorage.clear();
});

function pintar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Gastos />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// El encabezado y el botón flotante se llaman igual; el del encabezado es el que
// anuncia la tecla N.
function botonNuevoGasto(): HTMLElement {
  const boton = screen
    .getAllByRole("button", { name: "Nuevo gasto" })
    .find((b) => b.getAttribute("aria-keyshortcuts") === "n");
  if (!boton) throw new Error("No está el botón «Nuevo gasto» del encabezado.");
  return boton;
}

function ultimaPeticion(): Record<string, unknown> {
  return listarGastos.mock.calls.at(-1)![0] as Record<string, unknown>;
}

describe("filtrosDelMes", () => {
  it("cubre del primer al último día del mes de hoy", () => {
    const filtros = filtrosDelMes("2026-11-09");
    expect(filtros.desde).toBe("2026-11-01");
    expect(filtros.hasta).toBe("2026-11-30");
  });

  it("en febrero bisiesto llega al 29", () => {
    expect(filtrosDelMes("2028-02-10").hasta).toBe("2028-02-29");
  });
});

describe("Gastos abre en el mes actual", () => {
  it("la primera petición lleva el mes de hoy", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(listarGastos.mock.calls[0][0]).toMatchObject({
      desde: "2026-11-01",
      hasta: "2026-11-30",
    });
    expect(await screen.findByText("noviembre de 2026")).toBeTruthy();
  });

  it("la flecha anterior pide octubre", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({
        desde: "2026-10-01",
        hasta: "2026-10-31",
      }),
    );
  });

  it("«Todo el historial» quita las fechas y una flecha vuelve a un mes", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Todo el historial" }));
    await waitFor(() => {
      expect(ultimaPeticion().desde).toBeUndefined();
      expect(ultimaPeticion().hasta).toBeUndefined();
    });
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({
        desde: "2026-10-01",
        hasta: "2026-10-31",
      }),
    );
  });

  it("con fechas manuales, «Limpiar filtros» vuelve al mes actual", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const desde = screen.getByLabelText("Desde") as HTMLInputElement;
    await usuario.clear(desde);
    await usuario.type(desde, "2026-03-05");
    await waitFor(() => expect(ultimaPeticion().desde).toBe("2026-03-05"));
    await usuario.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({
        desde: "2026-11-01",
        hasta: "2026-11-30",
      }),
    );
  });

  it("en el mes de hoy no ofrece «Limpiar filtros»", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Limpiar filtros" })).toBeNull();
  });

  it("un rango escrito a mano no afirma un mes", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const textoDelSelector = () =>
      document.querySelector('[aria-live="polite"]')?.textContent ?? "";
    expect(textoDelSelector()).toBe("noviembre de 2026");
    const desde = screen.getByLabelText("Desde") as HTMLInputElement;
    await usuario.clear(desde);
    await usuario.type(desde, "2026-03-05");
    await waitFor(() => expect(textoDelSelector()).toBe("Rango personalizado"));
    expect(screen.queryByText(/noviembre/i)).toBeNull();
  });

  it("sin fechas el selector dice «Todo el historial» y no nombra un mes", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Todo el historial" }));
    await waitFor(() =>
      expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
        "Todo el historial",
      ),
    );
    expect(screen.queryByText(/noviembre/i)).toBeNull();
  });

  it("escribir una fecha después de «Todo el historial» lo suelta", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const boton = screen.getByRole("button", { name: "Todo el historial" });
    await usuario.click(boton);
    expect(boton.getAttribute("aria-pressed")).toBe("true");
    const desde = screen.getByLabelText("Desde") as HTMLInputElement;
    await usuario.type(desde, "2026-03-05");
    await waitFor(() => expect(boton.getAttribute("aria-pressed")).toBe("false"));
  });

  it("borrar a mano las dos fechas deja presionado «Todo el historial»", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.clear(screen.getByLabelText("Desde"));
    await usuario.clear(screen.getByLabelText("Hasta"));
    const boton = screen.getByRole("button", { name: "Todo el historial" });
    await waitFor(() => expect(boton.getAttribute("aria-pressed")).toBe("true"));
  });

  it("cambiar de mes desde la página 2 pide la página 1", async () => {
    fijarHoy(2026, 11, 9);
    listarGastos.mockResolvedValue({
      elementos: [],
      total: 120,
      total_centavos: 0,
      pagina: 1,
      por_pagina: 50,
    });
    pintar();
    await usuario.click(await screen.findByRole("button", { name: "Siguientes" }));
    await waitFor(() => expect(ultimaPeticion().pagina).toBe(2));
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({ pagina: 1, desde: "2026-10-01" }),
    );
  });
});

describe("captura rápida de un gasto nuevo", () => {
  async function abrirNuevo() {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    return screen.findByRole("dialog");
  }

  it("el cursor empieza en Monto", async () => {
    const dialogo = await abrirNuevo();
    const monto = within(dialogo).getByLabelText(/Monto/);
    expect(document.activeElement).toBe(monto);
  });

  it("Enter en Descripción guarda una sola vez", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.keyboard("150");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo{Enter}");
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toMatchObject({
      monto_centavos: 15000,
      descripcion: "Supermercado Ejemplo",
    });
  });

  it("al guardar refresca los saldos de las cuentas y el ahorro", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const invalidar = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const dialogo = await abrirNuevo();
    await usuario.keyboard("150");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo{Enter}");
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["ahorro"] });
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
    invalidar.mockRestore();
  });

  it("un segundo Enter con la mutación pendiente no vuelve a guardar", async () => {
    crearGasto.mockReturnValue(new Promise(() => {}));
    const dialogo = await abrirNuevo();
    await usuario.keyboard("150");
    const descripcion = within(dialogo).getByLabelText(/Descripción/);
    await usuario.type(descripcion, "Supermercado Ejemplo{Enter}");
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    await usuario.type(descripcion, "{Enter}{Enter}");
    expect(crearGasto).toHaveBeenCalledTimes(1);
  });

  it("la fecha ofrece «Hoy» y «Ayer»", async () => {
    const dialogo = await abrirNuevo();
    const hoy = within(dialogo).getByRole("button", { name: "Hoy" });
    expect(hoy.getAttribute("aria-pressed")).toBe("true");
    await usuario.click(within(dialogo).getByRole("button", { name: "Ayer" }));
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-08");
  });
});

const TARJETA_2 = {
  id: 2,
  alias: "Tarjeta Ejemplo",
  banco: "Banco Ficticio",
  dia_corte: 10,
  dia_limite_pago: 28,
  limite_credito_centavos: 5000000,
  color: "#0a84ff",
  activa: true,
};

const ETIQUETAS = [
  { id: 1, nombre: "Despensa", color: "#34c759", activa: true },
  { id: 3, nombre: "Hogar", color: "#ff9f0a", activa: true },
];

const GASTO_EJEMPLO = {
  id: 9,
  fecha: "2026-10-20",
  descripcion: "Supermercado Ejemplo",
  monto_centavos: 12345,
  metodo_pago: "credito",
  tarjeta_id: 2,
  tarjeta_alias: "Tarjeta Ejemplo",
  gasto_recurrente_id: 7,
  etiquetas: [ETIQUETAS[0]],
};

function pagina(elementos: unknown[]) {
  return {
    elementos,
    total: elementos.length,
    total_centavos: elementos.length * 12345,
    pagina: 1,
    por_pagina: 50,
  };
}

describe("guardar y agregar otro", () => {
  async function abrirConDatos() {
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    return dialogo;
  }

  async function capturarCredito(dialogo: HTMLElement) {
    await usuario.keyboard("123.45");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await usuario.click(within(dialogo).getByRole("radio", { name: "Crédito" }));
    await within(dialogo).findByRole("option", { name: /Tarjeta Ejemplo/ });
    await usuario.selectOptions(within(dialogo).getByLabelText(/Tarjeta/), "2");
    await usuario.click(within(dialogo).getByRole("button", { name: "Despensa" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Hogar" }));
  }

  it("deja el modal abierto, conserva lo común, vacía lo demás y avisa", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirConDatos();
    await capturarCredito(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Ayer" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar y agregar otro" }));

    await within(dialogo).findByText("Gasto guardado: Supermercado Ejemplo · $123.45");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-08");
    expect((within(dialogo).getByLabelText(/Tarjeta/) as HTMLSelectElement).value).toBe("2");
    expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true");
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe("");
    const monto = within(dialogo).getByLabelText(/Monto/) as HTMLInputElement;
    expect(monto.value).toBe("");
    expect(document.activeElement).toBe(monto);
  });

  it("con error no vacía los campos y muestra el error", async () => {
    crearGasto.mockRejectedValue(new Error("No se pudo guardar el gasto."));
    const dialogo = await abrirConDatos();
    await usuario.keyboard("50");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar y agregar otro" }));

    expect(await within(dialogo).findByText("No se pudo guardar el gasto.")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe(
      "Supermercado Ejemplo",
    );
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("50.00");
    expect(within(dialogo).queryByText(/Gasto guardado/)).toBeNull();
  });

  it("Ctrl+Enter dispara «Guardar y agregar otro»", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirConDatos();
    await usuario.keyboard("50");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await usuario.keyboard("{Control>}{Enter}{/Control}");

    await within(dialogo).findByText("Gasto guardado: Supermercado Ejemplo · $50.00");
    expect(crearGasto).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("al editar no aparece el botón y Ctrl+Enter no crea otro gasto", async () => {
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    actualizarGasto.mockResolvedValue(GASTO_EJEMPLO);
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Editar/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).queryByRole("button", { name: "Guardar y agregar otro" })).toBeNull();

    // El formulario es válido: sin la guarda, el atajo guardaría la edición.
    await usuario.click(within(dialogo).getByLabelText(/Descripción/));
    await usuario.keyboard("{Control>}{Enter}{/Control}");
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(actualizarGasto).not.toHaveBeenCalled();
    expect(crearGasto).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("lo último usado", () => {
  it("el siguiente gasto nuevo arranca con método, tarjeta y etiquetas, y la fecha de hoy", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const primero = await screen.findByRole("dialog");
    await within(primero).findByRole("button", { name: "Despensa" });
    await usuario.keyboard("10");
    await usuario.type(within(primero).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await usuario.click(within(primero).getByRole("radio", { name: "Crédito" }));
    await within(primero).findByRole("option", { name: /Tarjeta Ejemplo/ });
    await usuario.selectOptions(within(primero).getByLabelText(/Tarjeta/), "2");
    await usuario.click(within(primero).getByRole("button", { name: "Despensa" }));
    await usuario.click(within(primero).getByRole("button", { name: "Hogar" }));
    await usuario.click(within(primero).getByRole("button", { name: "Ayer" }));
    await usuario.click(within(primero).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await usuario.click(botonNuevoGasto());
    const segundo = await screen.findByRole("dialog");
    expect(within(segundo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
    expect((within(segundo).getByLabelText(/Tarjeta/) as HTMLSelectElement).value).toBe("2");
    expect(within(segundo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(segundo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true");
    expect((within(segundo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-09");
  });

  it("omite la tarjeta que ya no viene y la etiqueta inactiva", async () => {
    localStorage.setItem(
      "gastos:ultimo-gasto",
      JSON.stringify({ metodo_pago: "credito", tarjeta_id: 2, etiquetas: [1, 3] }),
    );
    listarTarjetas.mockResolvedValue([]);
    listarEtiquetas.mockResolvedValue([ETIQUETAS[0], { ...ETIQUETAS[1], activa: false }]);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarEtiquetas).toHaveBeenCalled());
    await waitFor(() => expect(listarTarjetas).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).queryByRole("button", { name: /Hogar/ })).toBeNull();
  });
});

describe("lo último usado, casos de carga y tarjeta perdida", () => {
  const RECORDADO = JSON.stringify({ metodo_pago: "credito", tarjeta_id: 2, etiquetas: [1, 3] });

  it("si el alta se abre antes de que carguen las consultas, aplica lo recordado al llegar", async () => {
    localStorage.setItem("gastos:ultimo-gasto", RECORDADO);
    let resolverTarjetas: (v: unknown) => void = () => {};
    let resolverEtiquetas: (v: unknown) => void = () => {};
    listarTarjetas.mockReturnValue(new Promise((r) => (resolverTarjetas = r)));
    listarEtiquetas.mockReturnValue(new Promise((r) => (resolverEtiquetas = r)));
    fijarHoy(2026, 11, 9);
    const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={cliente}>
        <MemoryRouter initialEntries={["/gastos?nuevo"]}>
          <Gastos />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const dialogo = await screen.findByRole("dialog");
    resolverTarjetas([TARJETA_2]);
    resolverEtiquetas(ETIQUETAS);
    await within(dialogo).findByRole("button", { name: "Despensa" });
    await waitFor(() =>
      expect((within(dialogo).getByLabelText(/Tarjeta/) as HTMLSelectElement).value).toBe("2"),
    );
    expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true");
  });

  function abrirNuevoConConsultasPendientes() {
    localStorage.setItem("gastos:ultimo-gasto", RECORDADO);
    let resolverTarjetas: (v: unknown) => void = () => {};
    let resolverEtiquetas: (v: unknown) => void = () => {};
    listarTarjetas.mockReturnValue(new Promise((r) => (resolverTarjetas = r)));
    listarEtiquetas.mockReturnValue(new Promise((r) => (resolverEtiquetas = r)));
    fijarHoy(2026, 11, 9);
    const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={cliente}>
        <MemoryRouter initialEntries={["/gastos?nuevo"]}>
          <Gastos />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return {
      dialogo: screen.findByRole("dialog"),
      llegaTarjetas: () => resolverTarjetas([TARJETA_2]),
      llegaEtiquetas: () => resolverEtiquetas(ETIQUETAS),
    };
  }

  it("lo recordado no pisa el método que el usuario ya tocó", async () => {
    const { dialogo: promesa, llegaTarjetas, llegaEtiquetas } = abrirNuevoConConsultasPendientes();
    const dialogo = await promesa;
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    llegaTarjetas();
    llegaEtiquetas();
    await within(dialogo).findByRole("button", { name: "Hogar" });
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("radio", { name: "Débito" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).queryByLabelText(/Tarjeta/)).toBeNull();
  });

  it("lo recordado no pisa las etiquetas que el usuario ya tocó", async () => {
    const { dialogo: promesa, llegaTarjetas, llegaEtiquetas } = abrirNuevoConConsultasPendientes();
    const dialogo = await promesa;
    llegaEtiquetas();
    await usuario.click(await within(dialogo).findByRole("button", { name: "Despensa" }));
    llegaTarjetas();
    await waitFor(() =>
      expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true"),
    );
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("Repetir antes de que carguen las tarjetas cae a efectivo si la tarjeta no está", async () => {
    let resolverTarjetas: (v: unknown) => void = () => {};
    listarTarjetas.mockReturnValue(new Promise((r) => (resolverTarjetas = r)));
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
    resolverTarjetas([]);
    await waitFor(() =>
      expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true"),
    );
  });

  it("Repetir antes de que carguen las tarjetas respeta el método que el usuario cambió", async () => {
    let resolverTarjetas: (v: unknown) => void = () => {};
    listarTarjetas.mockReturnValue(new Promise((r) => (resolverTarjetas = r)));
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    resolverTarjetas([]);
    await waitFor(() => expect(listarTarjetas).toHaveBeenCalled());
    await within(dialogo).findByRole("radio", { name: "Débito" });
    expect(within(dialogo).getByRole("radio", { name: "Débito" }).getAttribute("aria-checked")).toBe("true");
  });

  it("crédito recordado sin tarjeta vigente cae a efectivo", async () => {
    localStorage.setItem("gastos:ultimo-gasto", RECORDADO);
    // Hay tarjetas, pero no la recordada: con la lista vacía no se distingue de
    // «todavía no llegan».
    listarTarjetas.mockResolvedValue([{ ...TARJETA_2, id: 5, alias: "Tarjeta Nueva Ejemplo" }]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    fijarHoy(2026, 11, 9);
    pintar();
    // El filtro de tarjeta lista lo que llegó: así se sabe que las tarjetas ya están.
    await usuario.click(screen.getByRole("button", { name: /Más filtros/ }));
    await screen.findByRole("option", { name: "Tarjeta Nueva Ejemplo" });
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).queryByLabelText(/Tarjeta/)).toBeNull();
  });

  it("Repetir un crédito con tarjeta que ya no existe abre en efectivo", async () => {
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true"),
    );
  });
});

describe("Repetir", () => {
  it("abre un alta con los datos y la fecha de hoy, sin vínculo con el fijo", async () => {
    crearGasto.mockResolvedValue({ id: 2 });
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");

    expect(within(dialogo).getByText("Nuevo gasto")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-09");
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("123.45");
    expect(document.activeElement).toBe(within(dialogo).getByLabelText(/Monto/));
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe(
      "Supermercado Ejemplo",
    );
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    // Exacto: un campo de más, como `gasto_recurrente_id`, rompe la prueba.
    expect(crearGasto.mock.calls[0][0]).toEqual({
      fecha: "2026-11-09",
      descripcion: "Supermercado Ejemplo",
      monto_centavos: 12345,
      metodo_pago: "credito",
      tarjeta_id: 2,
      etiquetas: [1],
    });
  });
});

describe("botón flotante dentro de Gastos", () => {
  it("abre el formulario sin navegar", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const botones = screen.getAllByRole("button", { name: "Nuevo gasto" });
    expect(botones).toHaveLength(2);
    const flotante = botones.find((boton) => boton !== botonNuevoGasto())!;
    expect(flotante.className).toContain("md:hidden");

    await usuario.click(flotante);

    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("deshacer tras eliminar", () => {
  async function abrirConfirmacion(
    gasto: unknown,
    { tarjetas = [TARJETA_2], etiquetas = ETIQUETAS }: { tarjetas?: unknown[]; etiquetas?: unknown[] } = {},
  ) {
    eliminarGasto.mockResolvedValue(undefined);
    listarTarjetas.mockResolvedValue(tarjetas);
    listarEtiquetas.mockResolvedValue(etiquetas);
    listarGastos.mockResolvedValue(pagina([gasto]));
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarTarjetas).toHaveBeenCalled());
    await waitFor(() => expect(listarEtiquetas).toHaveBeenCalled());
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    return screen.findByRole("dialog");
  }

  async function eliminarEjemplo(gasto: unknown, referencias?: Parameters<typeof abrirConfirmacion>[1]) {
    const confirmacion = await abrirConfirmacion(gasto, referencias);
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
  }

  const SUELTO = { ...GASTO_EJEMPLO, gasto_recurrente_id: null };

  it("con una etiqueta ya desactivada avisa pero no ofrece Deshacer", async () => {
    const etiquetas = [{ ...ETIQUETAS[0], activa: false }, ETIQUETAS[1]];
    const confirmacion = await abrirConfirmacion(SUELTO, { etiquetas });
    expect(confirmacion.textContent).toContain("Esta acción no se puede deshacer.");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("con la tarjeta desactivada avisa pero no ofrece Deshacer", async () => {
    // La lista de tarjetas activas ya no la trae.
    const confirmacion = await abrirConfirmacion(SUELTO, { tarjetas: [] });
    expect(confirmacion.textContent).toContain("Esta acción no se puede deshacer.");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("un gasto en efectivo con etiquetas activas sí ofrece Deshacer sin tarjetas", async () => {
    const efectivo = { ...SUELTO, metodo_pago: "efectivo", tarjeta_id: null, tarjeta_alias: null };
    await eliminarEjemplo(efectivo, { tarjetas: [] });
    expect(await screen.findByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("la confirmación dice que se podrá deshacer cuando así será", async () => {
    const confirmacion = await abrirConfirmacion(SUELTO);
    expect(confirmacion.textContent).toContain("Podrás deshacerlo durante unos segundos.");
    expect(confirmacion.textContent).not.toContain("no se puede deshacer");
  });

  it("la confirmación de un gasto nacido de un fijo conserva que no se puede deshacer", async () => {
    const confirmacion = await abrirConfirmacion(GASTO_EJEMPLO);
    expect(confirmacion.textContent).toContain("Esta acción no se puede deshacer.");
  });

  it("la confirmación previa sigue apareciendo y avisa al eliminar", async () => {
    await eliminarEjemplo({ ...GASTO_EJEMPLO, gasto_recurrente_id: null });
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
    expect(eliminarGasto).toHaveBeenCalledWith(9);
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("Deshacer vuelve a crear el gasto con sus datos, una sola vez", async () => {
    crearGasto.mockReturnValue(new Promise(() => {}));
    await eliminarEjemplo({ ...GASTO_EJEMPLO, gasto_recurrente_id: null });
    const boton = await screen.findByRole("button", { name: "Deshacer" });
    await usuario.click(boton);
    await usuario.click(boton);
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toEqual({
      fecha: "2026-10-20",
      descripcion: "Supermercado Ejemplo",
      monto_centavos: 12345,
      metodo_pago: "credito",
      tarjeta_id: 2,
      etiquetas: [1],
    });
    expect((boton as HTMLButtonElement).disabled).toBe(true);
  });

  it("al deshacer con éxito el aviso se quita", async () => {
    crearGasto.mockResolvedValue({ id: 10 });
    await eliminarEjemplo({ ...GASTO_EJEMPLO, gasto_recurrente_id: null });
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(screen.queryByText("Gasto eliminado")).toBeNull());
  });

  it("si deshacer falla muestra el error y deja el botón", async () => {
    crearGasto.mockRejectedValue(new Error("No se pudo guardar el gasto."));
    await eliminarEjemplo({ ...GASTO_EJEMPLO, gasto_recurrente_id: null });
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No se pudo guardar el gasto.");
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("a los 10 segundos el aviso desaparece", async () => {
    await eliminarEjemplo({ ...GASTO_EJEMPLO, gasto_recurrente_id: null });
    await screen.findByText("Gasto eliminado");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(screen.queryByText("Gasto eliminado")).toBeNull();
  });

  it("un gasto nacido de un fijo avisa pero no ofrece Deshacer", async () => {
    await eliminarEjemplo(GASTO_EJEMPLO);
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("el éxito de un Deshacer anterior no quita el aviso de otro gasto eliminado", async () => {
    const A = { ...GASTO_EJEMPLO, id: 9, descripcion: "Gasto A", gasto_recurrente_id: null };
    const B = { ...GASTO_EJEMPLO, id: 10, descripcion: "Gasto B", gasto_recurrente_id: null };
    let resolverCrear: (v: unknown) => void = () => {};
    crearGasto.mockReturnValue(new Promise((r) => (resolverCrear = r)));
    eliminarGasto.mockResolvedValue(undefined);
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarGastos.mockResolvedValue(pagina([A, B]));
    fijarHoy(2026, 11, 9);
    pintar();
    async function eliminar(nombre: string) {
      await usuario.click(await screen.findByRole("button", { name: new RegExp(`^Eliminar «${nombre}»`) }));
      const confirmacion = await screen.findByRole("dialog");
      await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    }
    await eliminar("Gasto A");
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    await eliminar("Gasto B");
    await act(async () => {
      resolverCrear({ id: 11 });
    });
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("si falla el Deshacer de A mientras se elimina B, su error se ve", async () => {
    const A = { ...GASTO_EJEMPLO, id: 9, descripcion: "Gasto A", gasto_recurrente_id: null };
    const B = { ...GASTO_EJEMPLO, id: 10, descripcion: "Gasto B", gasto_recurrente_id: null };
    let rechazarCrear: (e: unknown) => void = () => {};
    crearGasto.mockReturnValue(new Promise((_, r) => (rechazarCrear = r)));
    eliminarGasto.mockResolvedValue(undefined);
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarGastos.mockResolvedValue(pagina([A, B]));
    fijarHoy(2026, 11, 9);
    pintar();
    async function eliminar(nombre: string) {
      await usuario.click(await screen.findByRole("button", { name: new RegExp(`^Eliminar «${nombre}»`) }));
      const confirmacion = await screen.findByRole("dialog");
      await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    }
    await eliminar("Gasto A");
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    await eliminar("Gasto B");
    await waitFor(() => expect(eliminarGasto).toHaveBeenCalledTimes(2));
    await act(async () => {
      rechazarCrear(new Error("No se pudo guardar el gasto."));
    });

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("«Gasto A»");
    expect(alerta.textContent).toContain("No se pudo guardar el gasto.");
    expect(screen.getByText("Gasto eliminado")).toBeTruthy();
  });
});

describe("filtros en la URL", () => {
  // Lo último que vio el enrutador: la búsqueda de la URL y cómo se llegó a ella.
  const enUrl = { busqueda: "", tipo: "", navegar: (_ruta: string) => {} };
  function Espia() {
    const ubicacion = useLocation();
    const tipo = useNavigationType();
    enUrl.busqueda = ubicacion.search;
    enUrl.tipo = tipo;
    enUrl.navegar = useNavigate();
    return null;
  }

  function pintarEn(entrada: string) {
    const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={cliente}>
        <MemoryRouter initialEntries={[entrada]}>
          <Gastos />
          <Espia />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("con texto y rango en la URL arranca filtrado", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?texto=gasolina&desde=2026-03-01&hasta=2026-03-31");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(listarGastos.mock.calls[0][0]).toMatchObject({
      texto: "gasolina",
      desde: "2026-03-01",
      hasta: "2026-03-31",
    });
    expect(
      (screen.getByLabelText("Buscar en la descripción") as HTMLInputElement).value,
    ).toBe("gasolina");
    expect(await screen.findByText("marzo de 2026")).toBeTruthy();
  });

  it("sin parámetros abre en el mes actual y no escribe nada en la URL", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(listarGastos.mock.calls[0][0]).toMatchObject({
      desde: "2026-11-01",
      hasta: "2026-11-30",
    });
    expect(enUrl.busqueda).toBe("");
  });

  it("cambiar un filtro reemplaza la URL en vez de apilar historial", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() => expect(enUrl.busqueda).toContain("desde=2026-10-01"));
    expect(enUrl.busqueda).toContain("hasta=2026-10-31");
    expect(enUrl.tipo).toBe("REPLACE");
  });

  it("el texto llega a la URL tras el retardo, reemplazando la entrada", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.type(screen.getByLabelText("Buscar en la descripción"), "gasolina");
    await waitFor(() => expect(enUrl.busqueda).toBe("?texto=gasolina"));
    expect(enUrl.tipo).toBe("REPLACE");
    expect(ultimaPeticion()).toMatchObject({ texto: "gasolina", desde: "2026-11-01" });
  });

  it("«Todo el historial» se guarda como todo=1 y sobrevive a volver a montar", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Todo el historial" }));
    await waitFor(() => expect(enUrl.busqueda).toBe("?todo=1"));
    cleanup();
    listarGastos.mockClear();
    pintarEn("/gastos?todo=1");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(listarGastos.mock.calls[0][0].desde).toBeUndefined();
    expect(listarGastos.mock.calls[0][0].hasta).toBeUndefined();
  });

  it("elegir un mes después de «Todo el historial» quita todo=1", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Todo el historial" }));
    await waitFor(() => expect(enUrl.busqueda).toBe("?todo=1"));
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() => expect(enUrl.busqueda).toContain("desde=2026-10-01"));
    expect(enUrl.busqueda).not.toContain("todo");
  });

  it("teclear durante el retardo no pierde teclas", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const caja = screen.getByLabelText("Buscar en la descripción") as HTMLInputElement;
    // Cada tecla llega antes de que venza el retardo: no sale ninguna búsqueda a medias.
    await usuario.type(caja, "Super ", { delay: 100 });
    expect(caja.value).toBe("Super ");
    expect(listarGastos.mock.calls.some(([f]) => f.texto !== undefined)).toBe(false);
    // Vence el retardo: el filtro lleva el texto sin el espacio final. Ese eco no
    // debe pisar la caja, o la siguiente tecla quedaría pegada.
    await waitFor(() => expect(enUrl.busqueda).toBe("?texto=Super"));
    await usuario.type(caja, "mercado");
    expect(caja.value).toBe("Super mercado");
    await waitFor(() => expect(ultimaPeticion().texto).toBe("Super mercado"));
  });

  it("«Limpiar filtros» deja la URL sin parámetros de filtro y conserva el orden", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?desde=2026-03-05&metodo=credito&orden=monto");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    await waitFor(() => expect(enUrl.busqueda).toBe("?orden=monto"));
    expect(ultimaPeticion()).toMatchObject({ desde: "2026-11-01", hasta: "2026-11-30" });
  });

  it("una URL editada a mano con valores inválidos no rompe la pantalla", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?desde=abc&pagina=-3");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    expect(listarGastos.mock.calls[0][0]).toMatchObject({
      desde: "2026-11-01",
      hasta: "2026-11-30",
      pagina: 1,
    });
    expect(await screen.findByText("noviembre de 2026")).toBeTruthy();
  });

  it("si la URL cambia con la pantalla montada, la caja y la lista la siguen", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?texto=gasolina&desde=2026-03-01&hasta=2026-03-31");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    const caja = screen.getByLabelText("Buscar en la descripción") as HTMLInputElement;
    expect(caja.value).toBe("gasolina");
    // Como pulsar «Gastos» en el menú: misma ruta, sin remontar.
    act(() => enUrl.navegar("/gastos"));
    await waitFor(() => expect(caja.value).toBe(""));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({ desde: "2026-11-01", hasta: "2026-11-30" }),
    );
    expect(ultimaPeticion().texto).toBeUndefined();
    // Pasado el retardo, el texto viejo no vuelve a la URL.
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(enUrl.busqueda).toBe("");
  });

  it("las flechas siguen desde el último mes que puso la URL, aunque no lo pusiera la pantalla", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?desde=2026-03-01&hasta=2026-03-31");
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    act(() => enUrl.navegar("/gastos?desde=2026-05-01&hasta=2026-05-31"));
    expect(await screen.findByText("mayo de 2026")).toBeTruthy();
    act(() => enUrl.navegar("/gastos?desde=2026-05-03"));
    await waitFor(() => expect(ultimaPeticion().desde).toBe("2026-05-03"));
    await usuario.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() =>
      expect(ultimaPeticion()).toMatchObject({ desde: "2026-04-01", hasta: "2026-04-30" }),
    );
  });

  it("quitar `nuevo` deja los demás parámetros", async () => {
    fijarHoy(2026, 11, 9);
    pintarEn("/gastos?nuevo&texto=gasolina&metodo=debito");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await waitFor(() => expect(enUrl.busqueda).not.toContain("nuevo"));
    expect(enUrl.busqueda).toContain("texto=gasolina");
    expect(enUrl.busqueda).toContain("metodo=debito");
    expect(ultimaPeticion()).toMatchObject({ texto: "gasolina", metodo_pago: "debito" });
  });
});

describe("autocompletar la descripción", () => {
  const SUGERENCIA = {
    descripcion: "Supermercado Ejemplo",
    metodo_pago: "credito",
    tarjeta_id: 2,
    etiquetas: [1, 3],
    monto_centavos: 12345,
  };

  async function abrirAlta() {
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    descripcionesRecientes.mockResolvedValue([SUGERENCIA]);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    await waitFor(() => expect(descripcionesRecientes).toHaveBeenCalled());
    return dialogo;
  }

  it("el campo ofrece las descripciones en un datalist", async () => {
    const dialogo = await abrirAlta();
    const campo = within(dialogo).getByLabelText(/Descripción/);
    const lista = document.getElementById(campo.getAttribute("list") ?? "");
    expect(lista?.tagName).toBe("DATALIST");
    await waitFor(() =>
      expect(Array.from(lista!.querySelectorAll("option")).map((o) => o.value)).toEqual([
        "Supermercado Ejemplo",
      ]),
    );
  });

  it("rellena método, tarjeta y etiquetas, nunca el monto", async () => {
    const dialogo = await abrirAlta();
    await waitFor(() => expect(descripcionesRecientes).toHaveBeenCalled());
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "  supermercado ejemplo ");
    await waitFor(() =>
      expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true"),
    );
    expect((within(dialogo).getByLabelText(/Tarjeta/) as HTMLSelectElement).value).toBe("2");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true");
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("");
  });

  it("escribir a medias no rellena nada", async () => {
    const dialogo = await abrirAlta();
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado");
    expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("no pisa el método que el usuario ya cambió, pero sí las etiquetas intactas", async () => {
    const dialogo = await abrirAlta();
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await waitFor(() =>
      expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("true"),
    );
    expect(within(dialogo).getByRole("radio", { name: "Débito" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).queryByLabelText(/Tarjeta/)).toBeNull();
  });

  it("no pisa las etiquetas que el usuario ya cambió", async () => {
    const dialogo = await abrirAlta();
    await usuario.click(within(dialogo).getByRole("button", { name: "Despensa" }));
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await waitFor(() =>
      expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true"),
    );
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Hogar" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("una tarjeta que ya no existe cae a efectivo y las etiquetas inactivas se omiten", async () => {
    listarTarjetas.mockResolvedValue([]);
    listarEtiquetas.mockResolvedValue([ETIQUETAS[0], { ...ETIQUETAS[1], activa: false }]);
    descripcionesRecientes.mockResolvedValue([SUGERENCIA]);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
    await waitFor(() =>
      expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("true"),
    );
    expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).queryByRole("button", { name: /Hogar/ })).toBeNull();
  });

  it("al editar un gasto, elegir una descripción no rellena nada", async () => {
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarGastos.mockResolvedValue(
      pagina([{ ...GASTO_EJEMPLO, descripcion: "Otro Ejemplo", metodo_pago: "efectivo", tarjeta_id: null, etiquetas: [] }]),
    );
    descripcionesRecientes.mockResolvedValue([SUGERENCIA]);
    fijarHoy(2026, 11, 9);
    pintar();
    // Un alta antes deja las sugerencias en la caché: sin ellas la edición no
    // tendría con qué rellenar y la prueba pasaría por nada.
    await screen.findAllByText("Otro Ejemplo");
    await usuario.click(botonNuevoGasto());
    await waitFor(() =>
      expect(document.querySelectorAll("#descripciones-recientes option").length).toBe(1),
    );
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await usuario.click(screen.getAllByRole("button", { name: /^Editar/ })[0]);
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    const campo = within(dialogo).getByLabelText(/Descripción/);
    await usuario.clear(campo);
    await usuario.type(campo, "Supermercado Ejemplo");
    expect(within(dialogo).getByRole("radio", { name: "Efectivo" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialogo).getByRole("button", { name: "Despensa" }).getAttribute("aria-pressed")).toBe("false");
    expect(descripcionesRecientes).toHaveBeenCalledTimes(1);
  });

  it("no se pide con el formulario cerrado", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await screen.findByText("noviembre de 2026");
    expect(descripcionesRecientes).not.toHaveBeenCalled();
  });
});

describe("renglones en el celular", () => {
  const OTRO_GASTO = {
    ...GASTO_EJEMPLO,
    id: 10,
    descripcion: "Gasolina Ejemplo",
    monto_centavos: 50000,
    metodo_pago: "efectivo",
    tarjeta_id: null,
    tarjeta_alias: null,
    etiquetas: [],
  };

  async function pintarConGastos() {
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO, OTRO_GASTO]));
    fijarHoy(2026, 11, 9);
    pintar();
    const lista = await screen.findByRole("list", { name: "Gastos" });
    return { lista, tabla: screen.getByRole("table") };
  }

  it("la lista móvil es sm:hidden y la tabla va en hidden sm:block", async () => {
    const { lista, tabla } = await pintarConGastos();
    expect(lista.className).toContain("sm:hidden");
    const envoltorio = tabla.closest("div.hidden");
    expect(envoltorio?.className).toContain("sm:block");
  });

  it("las dos vistas se alimentan de los mismos gastos", async () => {
    const { lista, tabla } = await pintarConGastos();
    const filasMoviles = within(lista).getAllByRole("listitem");
    const filasTabla = within(tabla).getAllByRole("row").slice(1);
    expect(filasMoviles).toHaveLength(2);
    expect(filasTabla).toHaveLength(2);
    expect(within(filasMoviles[0]).getByText("Supermercado Ejemplo")).toBeTruthy();
    expect(within(filasMoviles[0]).getByText("$123.45")).toBeTruthy();
    expect(within(filasMoviles[0]).getByText("20/10/2026")).toBeTruthy();
    expect(within(filasMoviles[0]).getByText(/Crédito · Tarjeta Ejemplo/)).toBeTruthy();
    expect(within(filasMoviles[0]).getByText("Despensa")).toBeTruthy();
    expect(within(filasMoviles[1]).getByText("Gasolina Ejemplo")).toBeTruthy();
    expect(within(filasMoviles[1]).getByText("$500.00")).toBeTruthy();
  });

  it("tocar el renglón abre la edición", async () => {
    const { lista } = await pintarConGastos();
    await usuario.click(within(lista).getByRole("button", { name: /^Supermercado Ejemplo/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Editar gasto")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe(
      "Supermercado Ejemplo",
    );
  });

  it("«Repetir» del menú abre un alta con los datos del gasto", async () => {
    const { lista } = await pintarConGastos();
    const [primero] = within(lista).getAllByRole("listitem");
    await usuario.click(within(primero).getByRole("button", { name: /^Más acciones/ }));
    await usuario.click(within(primero).getByRole("menuitem", { name: "Repetir" }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Nuevo gasto")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("123.45");
  });

  it("«Eliminar» del menú pide confirmación y luego avisa con Deshacer", async () => {
    eliminarGasto.mockResolvedValue(undefined);
    const { lista } = await pintarConGastos();
    const [primero] = within(lista).getAllByRole("listitem");
    await usuario.click(within(primero).getByRole("button", { name: /^Más acciones/ }));
    await usuario.click(within(primero).getByRole("menuitem", { name: "Eliminar" }));
    const confirmacion = await screen.findByRole("dialog");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(eliminarGasto).toHaveBeenCalledWith(9));
    expect(await screen.findByText("Gasto eliminado")).toBeTruthy();
  });
});

describe("ajustes menores del formulario y la lista (gastos)", () => {
  it("el formulario no usa la validación nativa y anuncia el atajo", async () => {
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");

    expect(dialogo.querySelector("form")!.noValidate).toBe(true);
    const boton = within(dialogo).getByRole("button", { name: "Guardar y agregar otro" });
    expect(boton.getAttribute("aria-keyshortcuts")).toBe("Control+Enter");
    expect(boton.getAttribute("title")).toBe("Ctrl+Enter");
  });

  it("al cambiar de página atenúa la lista anterior", async () => {
    fijarHoy(2026, 11, 9);
    listarGastos.mockResolvedValueOnce({
      elementos: [GASTO_EJEMPLO],
      total: 120,
      total_centavos: 12345,
      pagina: 1,
      por_pagina: 50,
    });
    pintar();
    await screen.findAllByText("Supermercado Ejemplo");
    expect(
      screen.getAllByText("Supermercado Ejemplo")[0].closest("[aria-busy]")?.getAttribute("aria-busy"),
    ).toBe("false");

    listarGastos.mockReturnValue(new Promise(() => {}));
    await usuario.click(screen.getByRole("button", { name: "Siguientes" }));

    await waitFor(() => {
      const contenedor = screen.getAllByText("Supermercado Ejemplo")[0].closest("[aria-busy]")!;
      expect(contenedor.getAttribute("aria-busy")).toBe("true");
      expect(contenedor.className).toContain("opacity-60");
    });
  });

  it("al editar, las sugerencias de descripción van vacías", async () => {
    fijarHoy(2026, 11, 9);
    descripcionesRecientes.mockResolvedValue([
      { descripcion: "Café Ejemplo", metodo_pago: "efectivo", tarjeta_id: null, etiquetas: [] },
    ]);
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    pintar();
    await screen.findAllByText("Supermercado Ejemplo");

    await usuario.click(botonNuevoGasto());
    await waitFor(() =>
      expect(document.querySelectorAll("#descripciones-recientes option").length).toBe(1),
    );
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await usuario.click(screen.getAllByRole("button", { name: /^Editar/ })[0]);
    await screen.findByRole("dialog");

    expect(document.querySelectorAll("#descripciones-recientes option").length).toBe(0);
  });
});

describe("campo Cuenta del gasto", () => {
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
  const CARTERA = { ...CUENTA_BASE, id: 2, nombre: "Cartera Ejemplo", tipo: "efectivo", principal: false };
  const OTRA = { ...CUENTA_BASE, id: 3, nombre: "Otra Ejemplo", tipo: "debito", principal: false };

  async function abrirNuevo(cuentas: unknown[] = [NOMINA, CARTERA]) {
    listarCuentas.mockResolvedValue(cuentas);
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    return screen.findByRole("dialog");
  }

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("combobox", { name: /^Cuenta/ }) as HTMLSelectElement | null;

  async function capturar(dialogo: HTMLElement) {
    await usuario.type(within(dialogo).getByLabelText(/Monto/), "50");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Supermercado Ejemplo");
  }

  async function editar(gasto: Record<string, unknown>) {
    listarGastos.mockResolvedValue(pagina([{ ...GASTO_EJEMPLO, gasto_recurrente_id: null, ...gasto }]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Editar/ }));
    return screen.findByRole("dialog");
  }

  it("con débito propone la cuenta principal y la manda al guardar", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("1"));
    await capturar(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toMatchObject({ metodo_pago: "debito", cuenta_id: 1 });
  });

  it("en efectivo propone la cuenta de efectivo, y al pasar a débito se recalcula", async () => {
    const dialogo = await abrirNuevo();
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    expect(campoCuenta(dialogo)?.value).toBe("1");
  });

  it("una cuenta elegida a mano no se recalcula al cambiar de método", async () => {
    const dialogo = await abrirNuevo([NOMINA, CARTERA, OTRA]);
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    await usuario.selectOptions(campoCuenta(dialogo)!, "3");
    await usuario.click(within(dialogo).getByRole("radio", { name: "Efectivo" }));
    expect(campoCuenta(dialogo)?.value).toBe("3");
  });

  it("«Sin cuenta» es una elección y no se manda cuenta", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.selectOptions(campoCuenta(dialogo)!, "");
    await capturar(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0].cuenta_id ?? null).toBeNull();
  });

  it("con crédito el campo desaparece y no se manda cuenta", async () => {
    crearGasto.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    expect(campoCuenta(dialogo)).not.toBeNull();
    await usuario.click(within(dialogo).getByRole("radio", { name: "Crédito" }));
    expect(campoCuenta(dialogo)).toBeNull();
    await within(dialogo).findByRole("option", { name: /Tarjeta Ejemplo/ });
    await usuario.selectOptions(within(dialogo).getByLabelText(/Tarjeta/), "2");
    await capturar(dialogo);
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).not.toHaveProperty("cuenta_id");
  });

  it("sin cuentas activas el campo no aparece", async () => {
    const dialogo = await abrirNuevo([{ ...NOMINA, activa: false }]);
    expect(campoCuenta(dialogo)).toBeNull();
  });

  it("al editar sin tocar la cuenta no la manda", async () => {
    actualizarGasto.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, CARTERA]);
    const dialogo = await editar({ id: 5, metodo_pago: "debito", tarjeta_id: null, cuenta_id: 1 });
    expect(campoCuenta(dialogo)?.value).toBe("1");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarGasto).toHaveBeenCalledTimes(1));
    expect(actualizarGasto.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
  });

  it("al editar con «Sin cuenta» manda null para quitarla", async () => {
    actualizarGasto.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, CARTERA]);
    const dialogo = await editar({ id: 5, metodo_pago: "debito", tarjeta_id: null, cuenta_id: 1 });
    await usuario.selectOptions(campoCuenta(dialogo)!, "");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarGasto).toHaveBeenCalledTimes(1));
    expect(actualizarGasto.mock.calls[0][1].cuenta_id).toBeNull();
  });

  it("al editar y pasar a otro método propone la cuenta de ese método y la manda", async () => {
    actualizarGasto.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, CARTERA]);
    const dialogo = await editar({ id: 5, metodo_pago: "debito", tarjeta_id: null, cuenta_id: 1 });
    await usuario.click(within(dialogo).getByRole("radio", { name: "Efectivo" }));
    expect(campoCuenta(dialogo)?.value).toBe("2");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarGasto).toHaveBeenCalledTimes(1));
    expect(actualizarGasto.mock.calls[0][1].cuenta_id).toBe(2);
  });

  it("Repetir copia la cuenta del gasto", async () => {
    crearGasto.mockResolvedValue({ id: 6 });
    listarCuentas.mockResolvedValue([NOMINA, CARTERA, OTRA]);
    listarGastos.mockResolvedValue(
      pagina([{ ...GASTO_EJEMPLO, metodo_pago: "debito", tarjeta_id: null, cuenta_id: 3, gasto_recurrente_id: null }]),
    );
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(campoCuenta(dialogo)?.value).toBe("3");
  });

  it("Deshacer vuelve a crear el gasto con su cuenta", async () => {
    crearGasto.mockResolvedValue({ id: 6 });
    eliminarGasto.mockResolvedValue(undefined);
    listarCuentas.mockResolvedValue([NOMINA]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    listarGastos.mockResolvedValue(
      pagina([{ ...GASTO_EJEMPLO, metodo_pago: "debito", tarjeta_id: null, cuenta_id: 1, gasto_recurrente_id: null }]),
    );
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toMatchObject({ cuenta_id: 1, metodo_pago: "debito" });
  });
});

describe("compra a meses sin intereses desde el alta de gasto", () => {
  async function abrirConCredito() {
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarEtiquetas.mockResolvedValue(ETIQUETAS);
    simularMsi.mockResolvedValue({
      primera_mensualidad_centavos: 20576,
      demas_mensualidades_centavos: 20576,
      num_meses: 6,
    });
    fijarHoy(2026, 11, 9);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await within(dialogo).findByRole("button", { name: "Despensa" });
    await usuario.keyboard("1234.56");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Pantalla Ejemplo");
    await usuario.click(within(dialogo).getByRole("radio", { name: "Crédito" }));
    await within(dialogo).findByRole("option", { name: /Tarjeta Ejemplo/ });
    await usuario.selectOptions(within(dialogo).getByLabelText(/Tarjeta/), "2");
    await usuario.click(within(dialogo).getByRole("button", { name: "Despensa" }));
    return dialogo;
  }

  const interruptorMsi = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("switch", { name: "A meses sin intereses" });

  it("con efectivo o débito no se ofrece; con crédito sí", async () => {
    fijarHoy(2026, 11, 9);
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    pintar();
    await waitFor(() => expect(listarGastos).toHaveBeenCalled());
    await usuario.click(botonNuevoGasto());
    const dialogo = await screen.findByRole("dialog");
    await usuario.click(within(dialogo).getByRole("radio", { name: "Efectivo" }));
    expect(interruptorMsi(dialogo)).toBeNull();
    await usuario.click(within(dialogo).getByRole("radio", { name: "Débito" }));
    expect(interruptorMsi(dialogo)).toBeNull();
    await usuario.click(within(dialogo).getByRole("radio", { name: "Crédito" }));
    expect(interruptorMsi(dialogo)).not.toBeNull();
  });

  it("al marcarla pide el plazo y muestra la mensualidad", async () => {
    const dialogo = await abrirConCredito();
    expect(within(dialogo).queryByLabelText(/Plazo en meses/)).toBeNull();
    await usuario.click(interruptorMsi(dialogo)!);
    await usuario.click(within(dialogo).getByRole("button", { name: "6" }));
    expect(await within(dialogo).findByText("$205.76")).toBeTruthy();
    expect(simularMsi).toHaveBeenLastCalledWith(123456, 6);
  });

  it("guarda una compra a MSI y no un gasto, y avisa dónde quedó", async () => {
    crearCompraMsi.mockResolvedValue({ id: 30, descripcion: "Pantalla Ejemplo" });
    const dialogo = await abrirConCredito();
    await usuario.click(interruptorMsi(dialogo)!);
    await usuario.click(within(dialogo).getByRole("button", { name: "6" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(crearCompraMsi).toHaveBeenCalledTimes(1));
    expect(crearCompraMsi.mock.calls[0][0]).toEqual({
      tarjeta_id: 2,
      descripcion: "Pantalla Ejemplo",
      monto_total_centavos: 123456,
      num_meses: 6,
      fecha_compra: "2026-11-09",
      meses_pagados: 0,
      etiquetas: [1],
    });
    expect(crearGasto).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const enlace = await screen.findByRole("link", { name: "Meses sin intereses" });
    expect(enlace.getAttribute("href")).toBe("/msi");
    expect(screen.getByText(/Pantalla Ejemplo/)).toBeTruthy();

    // El enlace es la única forma de llegar a la compra: no se va solo.
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(screen.getByRole("link", { name: "Meses sin intereses" })).toBeTruthy();
    await usuario.click(botonNuevoGasto());
    expect(screen.queryByRole("link", { name: "Meses sin intereses" })).toBeNull();
  });

  it("«Guardar y agregar otro» avisa en el modal y el siguiente arranca sin MSI", async () => {
    crearCompraMsi.mockResolvedValue({ id: 30, descripcion: "Pantalla Ejemplo" });
    const dialogo = await abrirConCredito();
    await usuario.click(interruptorMsi(dialogo)!);
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar y agregar otro" }));

    await within(dialogo).findByText(
      "Compra a 12 meses guardada en Meses sin intereses: Pantalla Ejemplo · $1,234.56",
    );
    expect(crearGasto).not.toHaveBeenCalled();
    expect(interruptorMsi(dialogo)!.getAttribute("aria-checked")).toBe("false");
    expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
  });

  it("al editar un gasto a crédito no se ofrece", async () => {
    listarTarjetas.mockResolvedValue([TARJETA_2]);
    listarGastos.mockResolvedValue(pagina([GASTO_EJEMPLO]));
    fijarHoy(2026, 11, 9);
    pintar();
    await usuario.click(await screen.findByRole("button", { name: /^Editar/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByRole("radio", { name: "Crédito" }).getAttribute("aria-checked")).toBe("true");
    expect(interruptorMsi(dialogo)).toBeNull();
  });
});
