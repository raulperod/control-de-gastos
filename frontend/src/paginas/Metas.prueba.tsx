// @vitest-environment jsdom

/** Pruebas de las metas: ritmo sugerido, estimación y aviso al aportar. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Meta } from "../tipos";
import Metas from "./Metas";

const listar = vi.fn();
const aportar = vi.fn();

vi.mock("../api/recursos", () => ({
  metasApi: {
    listar: () => listar(),
    aportar: (id: number, datos: unknown) => aportar(id, datos),
    crear: vi.fn(),
    actualizar: vi.fn(),
    eliminar: vi.fn(),
    eliminarAportacion: vi.fn(),
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 9, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  listar.mockReset();
  aportar.mockReset();
});

const META: Meta = {
  id: 1,
  nombre: "Fondo Ejemplo",
  monto_objetivo_centavos: 1_000_000,
  fecha_objetivo: null,
  estado: "activa",
  total_aportado_centavos: 200_000,
  restante_centavos: 800_000,
  porcentaje: 20,
  meses_restantes: null,
  ritmo_mensual_sugerido_centavos: 50_000,
  aportaciones: [
    { id: 1, fecha: "2026-10-05", monto_centavos: 100_000, nota: "" },
    { id: 2, fecha: "2026-11-02", monto_centavos: 100_000, nota: "" },
  ],
};

function montar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Metas />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function cargar(meta: Meta) {
  listar.mockResolvedValue([meta]);
  const persona = usuario.setup();
  montar();
  await screen.findByText("Fondo Ejemplo");
  return persona;
}

describe("metas", () => {
  it("el chip «Usar sugerido» rellena el monto", async () => {
    const persona = await cargar(META);
    await persona.click(screen.getByRole("button", { name: "Registrar aportación" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.click(modal.getByRole("button", { name: "Usar sugerido $500.00" }));
    expect((modal.getByLabelText(/^Monto/) as HTMLInputElement).value).toBe("500.00");
  });

  it("estima cuándo se alcanza al ritmo actual", async () => {
    await cargar(META);
    // $2,000 en 2 meses → $1,000 al mes; faltan $8,000 → 8 meses desde noviembre.
    expect(
      screen.getByText("Al ritmo actual, de unos $1,000.00 al mes, la alcanzas en julio de 2027."),
    ).toBeTruthy();
  });

  it("sin sugerido mayor a cero no ofrece el chip", async () => {
    const persona = await cargar({ ...META, ritmo_mensual_sugerido_centavos: 0 });
    await persona.click(screen.getByRole("button", { name: "Registrar aportación" }));
    const modal = within(await screen.findByRole("dialog"));
    expect(modal.queryByRole("button", { name: /^Usar sugerido/ })).toBeNull();
  });

  it("avisa que vas atrasado", async () => {
    await cargar({ ...META, fecha_objetivo: "2027-01-31", meses_restantes: 3, ritmo_mensual_sugerido_centavos: 266_667 });
    expect(
      screen.getByText("Tu ritmo es de $1,000.00 al mes y necesitas $2,666.67 para llegar a tiempo."),
    ).toBeTruthy();
  });

  it("pide más aportaciones cuando hay menos de dos meses", async () => {
    await cargar({
      ...META,
      aportaciones: [{ id: 2, fecha: "2026-11-02", monto_centavos: 200_000, nota: "" }],
    });
    expect(screen.getByText("Todavía no hay suficientes aportaciones para estimar cuándo la alcanzas.")).toBeTruthy();
  });

  it("confirma la aportación registrada", async () => {
    aportar.mockResolvedValue(META);
    const persona = await cargar(META);
    await persona.click(screen.getByRole("button", { name: "Registrar aportación" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.click(modal.getByRole("button", { name: "Usar sugerido $500.00" }));
    await persona.click(modal.getByRole("button", { name: "Registrar aportación" }));
    await waitFor(() =>
      expect(
        screen.getByText("Aportación de $500.00 registrada en «Fondo Ejemplo»"),
      ).toBeTruthy(),
    );
    expect(aportar).toHaveBeenCalledWith(1, expect.objectContaining({ monto_centavos: 50_000 }));
  });

  it("el aviso dice el monto que se mandó, aunque el campo cambie mientras guarda", async () => {
    let resolver: (meta: Meta) => void = () => {};
    aportar.mockReturnValue(new Promise<Meta>((r) => (resolver = r)));
    const persona = await cargar(META);
    await persona.click(screen.getByRole("button", { name: "Registrar aportación" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.click(modal.getByRole("button", { name: "Usar sugerido $500.00" }));
    await persona.click(modal.getByRole("button", { name: "Registrar aportación" }));
    await waitFor(() => expect(aportar).toHaveBeenCalledTimes(1));

    const campo = modal.getByLabelText(/Monto/);
    await persona.clear(campo);
    await persona.type(campo, "600");
    resolver(META);

    expect(
      await screen.findByText("Aportación de $500.00 registrada en «Fondo Ejemplo»"),
    ).toBeTruthy();
  });
});
