// @vitest-environment jsdom

/** El aviso semanal de respaldo en el Panel. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EstadoRespaldo } from "../tipos";

const posponer = vi.fn<() => Promise<EstadoRespaldo>>();

vi.mock("../api/recursos", () => ({
  CLAVE_RESPALDO: ["respaldo"],
  respaldoApi: { posponer: () => posponer() },
}));

import { AvisoDeRespaldo } from "./AvisoDeRespaldo";

afterEach(() => {
  cleanup();
  posponer.mockReset();
});

const NUEVE_DIAS: EstadoRespaldo = {
  ultimo_respaldo: "2026-12-05",
  dias_desde_el_ultimo: 9,
  aviso_activo: true,
  pospuesto_hasta: null,
  toca_recordar: true,
};

function mostrar(estado: EstadoRespaldo) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <MemoryRouter>
        <AvisoDeRespaldo estado={estado} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Aviso de respaldo en el Panel", () => {
  it("dice hace cuánto fue el último respaldo y lleva a Ajustes", () => {
    mostrar(NUEVE_DIAS);
    expect(screen.getByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeTruthy();
    expect(screen.getByText(/^Tu último respaldo fue hace 9 días\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Hacer respaldo" }).getAttribute("href")).toBe(
      "/ajustes#respaldo",
    );
  });

  it("sin respaldo previo lo dice así", () => {
    mostrar({ ...NUEVE_DIAS, ultimo_respaldo: null, dias_desde_el_ultimo: null });
    expect(screen.getByText(/^Todavía no has hecho ningún respaldo\./)).toBeTruthy();
  });

  it("no aparece si no toca", () => {
    mostrar({ ...NUEVE_DIAS, toca_recordar: false });
    expect(screen.queryByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeNull();
  });

  it("«Ahora no» lo pospone y lo esconde", async () => {
    posponer.mockResolvedValue({ ...NUEVE_DIAS, pospuesto_hasta: "2026-12-21", toca_recordar: false });
    mostrar(NUEVE_DIAS);
    await usuario.click(screen.getByRole("button", { name: "Ahora no" }));

    expect(posponer).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeNull(),
    );
  });

  it("si posponer falla, vuelve a aparecer con el motivo", async () => {
    posponer.mockRejectedValue(new Error("No hay conexión con el servidor."));
    mostrar(NUEVE_DIAS);
    await usuario.click(screen.getByRole("button", { name: "Ahora no" }));

    expect(await screen.findByText("No hay conexión con el servidor.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeTruthy();
  });
});
