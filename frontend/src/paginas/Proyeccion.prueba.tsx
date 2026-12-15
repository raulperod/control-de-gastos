// @vitest-environment jsdom

/**
 * Pruebas de la Proyección con datos incompletos.
 *
 * Sin nómina ni ingresos fijos, «Nómina proyectada» vale cero por falta de datos y
 * no porque no vaya a entrar nada. La pantalla lo dice en vez de presentar el
 * faltante como una conclusión.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Simulacion } from "../tipos";
import Proyeccion from "./Proyeccion";

const simular = vi.fn<() => Promise<Simulacion>>();

vi.mock("../api/recursos", () => ({
  simuladorApi: { simular: () => simular() },
}));

afterEach(() => {
  cleanup();
  simular.mockReset();
});

function simulacion(tieneIngresos: boolean, enNegativo = 2): Simulacion {
  const mes = {
    anio: 2026,
    mes: 11,
    etiqueta_periodo: "nov 2026",
    ingresos_registrados_centavos: 0,
    ingresos_proyectados_centavos: 0,
    rendimientos_centavos: 0,
    salidas_registradas_centavos: 500_000,
    salidas_proyectadas_centavos: 0,
    total_entra_centavos: 0,
    total_sale_centavos: 500_000,
    disponible_centavos: -500_000,
    acumulado_centavos: -500_000,
  };
  return {
    hoy: "2026-11-09",
    meses: [mes],
    saldo_en_ahorro_centavos: 0,
    peor_mes: "nov 2026",
    meses_en_negativo: enNegativo,
    tasa_isr_bps: 50,
    tiene_ingresos_recurrentes: tieneIngresos,
  };
}

function abrir(datos: Simulacion) {
  simular.mockResolvedValue(datos);
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={cliente}>
        <Proyeccion />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("Proyección sin ingresos recurrentes", () => {
  it("se llama Proyección", async () => {
    abrir(simulacion(true));
    expect(await screen.findByRole("heading", { name: "Proyección" })).toBeTruthy();
  });

  it("avisa que no incluye ingresos futuros y lleva a configurarlos", async () => {
    abrir(simulacion(false));

    expect(
      await screen.findByText(
        "No tienes nómina ni ingresos fijos, así que la proyección no incluye ingresos futuros.",
      ),
    ).toBeTruthy();
    const enlace = screen.getByRole("link", { name: "Configurar en Fijos y nómina" });
    expect(enlace.getAttribute("href")).toBe("/recurrentes");
  });

  it("la alerta de negativos aclara que no entra ningún ingreso", async () => {
    abrir(simulacion(false));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(/si no entra ningún ingreso\.$/);
  });

  it("con ingresos recurrentes no aparece nada de eso", async () => {
    abrir(simulacion(true));
    await screen.findByRole("alert");

    expect(screen.queryByText(/No tienes nómina ni ingresos fijos/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Configurar en Fijos y nómina" })).toBeNull();
    expect(screen.getByRole("alert").textContent).not.toMatch(/ningún ingreso/);
  });
});
