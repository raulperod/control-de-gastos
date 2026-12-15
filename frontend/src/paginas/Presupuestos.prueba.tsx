// @vitest-environment jsdom

/**
 * Pruebas del editor de presupuestos: debajo de cada etiqueta se ve lo que gastó
 * el mes pasado, para decidir cuánto presupuestar sin ir a otra pantalla.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  Etiqueta,
  GastoPorEtiqueta,
  Presupuesto,
  ResumenPresupuestos,
} from "../tipos";
import Presupuestos from "./Presupuestos";

const dashboard = vi.fn();
const gastoPorEtiqueta = vi.fn();
const obtenerMes = vi.fn();
const guardarMes = vi.fn();
const copiarMesAnterior = vi.fn();

function resumen(
  anio: number,
  mes: number,
  presupuestos: Presupuesto[] = [],
): ResumenPresupuestos {
  return {
    anio,
    mes,
    presupuestos,
    total_presupuestado_centavos: presupuestos.reduce((t, p) => t + p.monto_centavos, 0),
    total_gastado_centavos: 0,
    porcentaje_total: 0,
    nivel_alerta: "normal",
    hay_mes_anterior: false,
  };
}

function presupuesto(etiquetaId: number, nombre: string, monto: number, gastado = 0): Presupuesto {
  return {
    etiqueta_id: etiquetaId,
    etiqueta_nombre: nombre,
    etiqueta_color: "#336699",
    anio: 2027,
    mes: 1,
    monto_centavos: monto,
    gastado_centavos: gastado,
    disponible_centavos: monto - gastado,
    porcentaje: monto === 0 ? 0 : (gastado / monto) * 100,
    nivel_alerta: "normal",
  };
}

function gasto(etiquetaId: number | null, nombre: string, total: number): GastoPorEtiqueta {
  return { etiqueta_id: etiquetaId, nombre, color: "#336699", total_centavos: total, porcentaje: 0 };
}

vi.mock("../api/recursos", () => ({
  etiquetasApi: {
    listar: () =>
      Promise.resolve([
        { id: 1, nombre: "Despensa", color: "#336699", activa: true },
        { id: 2, nombre: "Pasatiempos", color: "#996633", activa: true },
      ] satisfies Etiqueta[]),
  },
  presupuestosApi: {
    obtenerMes: (anio: number, mes: number) => obtenerMes(anio, mes),
    guardarMes: (...args: unknown[]) => guardarMes(...args),
    copiarMesAnterior: (...args: unknown[]) => copiarMesAnterior(...args),
    historico: () => Promise.resolve([]),
    gastoPorEtiqueta: (anio: number, mes: number) => gastoPorEtiqueta(anio, mes),
  },
  sistemaApi: { dashboard: (periodo: unknown) => dashboard(periodo) },
}));

// Enero de 2027: el mes anterior cruza el año.
vi.mock("../utilidades/fechas", async (original) => ({
  ...(await original<typeof import("../utilidades/fechas")>()),
  periodoActual: () => ({ anio: 2027, mes: 1 }),
}));

afterEach(() => {
  cleanup();
  dashboard.mockReset();
  gastoPorEtiqueta.mockReset();
  obtenerMes.mockReset();
  guardarMes.mockReset();
  copiarMesAnterior.mockReset();
});

beforeEach(() => {
  obtenerMes.mockImplementation((anio: number, mes: number) =>
    Promise.resolve(resumen(anio, mes)),
  );
  gastoPorEtiqueta.mockResolvedValue([]);
});

function dibujar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Presupuestos />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return cliente;
}

describe("Editor de presupuestos: el mes pasado", () => {
  it("muestra bajo cada etiqueta lo que gastó el mes anterior", async () => {
    gastoPorEtiqueta.mockResolvedValue([
      {
        etiqueta_id: 1,
        nombre: "Despensa",
        color: "#336699",
        total_centavos: 123456,
        porcentaje: 100,
      },
    ] satisfies GastoPorEtiqueta[]);
    const cliente = dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(within(editor).getByText("El mes pasado: $1,234.56")).toBeTruthy();
    });
    // Una etiqueta sin gasto el mes pasado dice cero, no queda en blanco.
    expect(within(editor).getByText("El mes pasado: $0.00")).toBeTruthy();
    // Enero de 2027 pide diciembre de 2026, y solo el desglose: no el Panel entero.
    expect(gastoPorEtiqueta).toHaveBeenCalledWith(2026, 12);
    expect(dashboard).not.toHaveBeenCalled();
    expect(
      cliente.getQueryData(["presupuestos", "gasto_por_etiqueta", { anio: 2026, mes: 12 }]),
    ).toBeTruthy();
  });

  it("no pide el mes pasado mientras el editor está cerrado", async () => {
    gastoPorEtiqueta.mockResolvedValue([]);
    dibujar();
    await screen.findByRole("button", { name: "Editar presupuestos" });
    expect(gastoPorEtiqueta).not.toHaveBeenCalledWith(2026, 12);
    expect(dashboard).not.toHaveBeenCalled();
  });
});

describe("Editor de presupuestos: este mes llevas", () => {
  it("muestra bajo cada etiqueta lo que lleva el mes mostrado junto al mes pasado", async () => {
    gastoPorEtiqueta.mockImplementation((anio: number) =>
      Promise.resolve(
        anio === 2027 ? [gasto(1, "Despensa", 54321)] : [gasto(1, "Despensa", 123456)],
      ),
    );
    dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(within(editor).getByText("Este mes llevas $543.21")).toBeTruthy();
      expect(within(editor).getByText("El mes pasado: $1,234.56")).toBeTruthy();
    });
    expect(within(editor).getByText("Este mes llevas $0.00")).toBeTruthy();
    expect(gastoPorEtiqueta).toHaveBeenCalledWith(2027, 1);
  });
});

describe("Editor de presupuestos: completar con el mes anterior", () => {
  function conMesAnterior() {
    obtenerMes.mockImplementation((anio: number, mes: number) =>
      Promise.resolve(
        anio === 2026 && mes === 12
          ? resumen(2026, 12, [
              presupuesto(1, "Despensa", 80000),
              presupuesto(2, "Pasatiempos", 30000),
            ])
          : resumen(anio, mes, anio === 2027 ? [presupuesto(1, "Despensa", 50000)] : []),
      ),
    );
  }

  it("rellena solo las etiquetas vacías y no guarda nada", async () => {
    conMesAnterior();
    dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");
    await usuario.click(
      await within(editor).findByRole("button", { name: "Completar con el mes anterior" }),
    );

    const despensa = within(editor).getByLabelText("Despensa") as HTMLInputElement;
    const pasatiempos = within(editor).getByLabelText("Pasatiempos") as HTMLInputElement;
    await waitFor(() => expect(pasatiempos.value).toBe("300.00"));
    expect(despensa.value).toBe("500.00");
    expect(guardarMes).not.toHaveBeenCalled();
    expect(copiarMesAnterior).not.toHaveBeenCalled();
  });

  it("no pisa un campo con texto que no es un monto", async () => {
    conMesAnterior();
    dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");
    const pasatiempos = within(editor).getByLabelText("Pasatiempos") as HTMLInputElement;
    // Sin monto interpretable, pero con algo escrito: es un error que corregir,
    // no un campo vacío que rellenar.
    await usuario.type(pasatiempos, "abc");
    await usuario.click(
      await within(editor).findByRole("button", { name: "Completar con el mes anterior" }),
    );

    expect(pasatiempos.value).toBe("abc");
    expect(guardarMes).not.toHaveBeenCalled();
  });

  it("no aparece si el mes anterior no tuvo presupuestos", async () => {
    dibujar();
    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");
    await waitFor(() => expect(obtenerMes).toHaveBeenCalledWith(2026, 12));
    await within(editor).findAllByText("Este mes llevas $0.00");
    expect(
      within(editor).queryByRole("button", { name: "Completar con el mes anterior" }),
    ).toBeNull();
  });
});

describe("Avance: sin presupuesto", () => {
  it("suma lo gastado en etiquetas sin presupuesto y las nombra", async () => {
    obtenerMes.mockImplementation((anio: number, mes: number) =>
      Promise.resolve(resumen(anio, mes, [presupuesto(1, "Despensa", 50000, 10000)])),
    );
    gastoPorEtiqueta.mockResolvedValue([
      gasto(1, "Despensa", 10000),
      gasto(2, "Pasatiempos", 2500),
      gasto(null, "Sin etiqueta", 1000),
    ]);
    dibujar();

    expect(await screen.findByText("Sin presupuesto: $35.00")).toBeTruthy();
    expect(screen.getByText("Pasatiempos, Sin etiqueta")).toBeTruthy();
  });

  it("una etiqueta con gasto de 0 no entra", async () => {
    obtenerMes.mockImplementation((anio: number, mes: number) =>
      Promise.resolve(resumen(anio, mes, [presupuesto(1, "Despensa", 50000, 10000)])),
    );
    gastoPorEtiqueta.mockResolvedValue([
      gasto(1, "Despensa", 10000),
      gasto(2, "Pasatiempos", 2500),
      gasto(null, "Sin etiqueta", 0),
    ]);
    dibujar();

    expect(await screen.findByText("Sin presupuesto: $25.00")).toBeTruthy();
    expect(screen.getByText("Pasatiempos")).toBeTruthy();
    expect(screen.queryByText(/Sin etiqueta/)).toBeNull();
  });

  it("no aparece si todo lo gastado tiene presupuesto", async () => {
    obtenerMes.mockImplementation((anio: number, mes: number) =>
      Promise.resolve(resumen(anio, mes, [presupuesto(1, "Despensa", 50000, 10000)])),
    );
    gastoPorEtiqueta.mockResolvedValue([gasto(1, "Despensa", 10000)]);
    dibujar();

    await screen.findByText("Total del mes");
    await waitFor(() => expect(gastoPorEtiqueta).toHaveBeenCalledWith(2027, 1));
    expect(screen.queryByText(/Sin presupuesto/)).toBeNull();
  });
});

describe("Avance: mes sin presupuestos", () => {
  it("también muestra lo gastado sin presupuesto", async () => {
    gastoPorEtiqueta.mockResolvedValue([gasto(2, "Pasatiempos", 2500)]);
    dibujar();

    expect(await screen.findByText("Este mes no tiene presupuestos")).toBeTruthy();
    expect(await screen.findByText("Sin presupuesto: $25.00")).toBeTruthy();
  });
});

describe("Avisos de lo gastado que no cargó", () => {
  it("si falla el gasto de este mes, el avance lo dice", async () => {
    gastoPorEtiqueta.mockImplementation((_anio: number, mes: number) =>
      mes === 1 ? Promise.reject(new Error("Sin conexión.")) : Promise.resolve([]),
    );
    dibujar();

    expect(await screen.findByText(/No se pudo cargar lo gastado este mes\./)).toBeTruthy();
  });

  it("si falla el gasto del mes pasado, el editor lo dice", async () => {
    gastoPorEtiqueta.mockImplementation((_anio: number, mes: number) =>
      mes === 12 ? Promise.reject(new Error("Sin conexión.")) : Promise.resolve([]),
    );
    dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");

    expect(
      await within(editor).findByText(/No se pudo cargar lo gastado el mes pasado\./),
    ).toBeTruthy();
  });
});

describe("Aviso al guardar", () => {
  it("nombra el mes de los presupuestos guardados", async () => {
    guardarMes.mockResolvedValue(resumen(2027, 1));
    dibujar();

    await usuario.click(await screen.findByRole("button", { name: "Editar presupuestos" }));
    const editor = await screen.findByRole("dialog");
    await usuario.type(await within(editor).findByLabelText("Despensa"), "500");
    await usuario.click(within(editor).getByRole("button", { name: "Guardar presupuestos" }));

    await waitFor(() => expect(guardarMes).toHaveBeenCalled());
    expect(await screen.findByText("Presupuestos de enero de 2027 guardados")).toBeTruthy();
  });
});
