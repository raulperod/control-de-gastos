// @vitest-environment jsdom

/** Pruebas de la edición de tarjetas desde la lista. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const actualizar = vi.fn();
const crear = vi.fn();

const TARJETA_BASE = {
  banco: "Banco Ficticio",
  dia_corte: 15,
  dia_limite_pago: 5,
  limite_credito_centavos: 5_000_000,
  color: "#2563eb",
};

const CUENTA_BASE = {
  banco: "Banco Ficticio",
  color: "#007aff",
  activa: true,
  principal: false,
  saldo_inicial_centavos: 0,
  fecha_saldo_inicial: null,
  saldo_centavos: 0,
  tasa_anual_bps: null,
  periodicidad_abono: null,
  dia_rendimiento: null,
};
const CUENTAS = [
  { ...CUENTA_BASE, id: 1, nombre: "Nómina Ejemplo", tipo: "debito", principal: true },
  { ...CUENTA_BASE, id: 2, nombre: "Ahorro Ejemplo", tipo: "ahorro" },
];

vi.mock("../api/recursos", () => ({
  cuentasApi: { listar: async () => CUENTAS },
  tarjetasApi: {
    resumenDeTodas: async () => [
      { tarjeta: { ...TARJETA_BASE, id: 1, alias: "Tarjeta Uno", cuenta_pago_id: 2 } },
      { tarjeta: { ...TARJETA_BASE, id: 2, alias: "Tarjeta Dos" } },
    ],
    actualizar: (id: number, datos: unknown) => actualizar(id, datos),
    crear: (datos: unknown) => crear(datos),
  },
}));

vi.mock("../componentes/comunes/ResumenTarjetaCredito", () => ({
  ResumenTarjetaCredito: () => null,
}));

import Tarjetas from "./Tarjetas";

afterEach(() => {
  cleanup();
  actualizar.mockReset();
  crear.mockReset();
});

describe("Editar tarjeta", () => {
  it("cada botón nombra la tarjeta que edita", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Tarjetas />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("button", { name: "Editar la tarjeta Tarjeta Uno" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Editar la tarjeta Tarjeta Dos" })).toBeTruthy();
  });
});

describe("Cambiar el día de corte", () => {
  it("refresca también los presupuestos, cuyo gasto depende del corte", async () => {
    actualizar.mockResolvedValue({});
    const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidar = vi.spyOn(cliente, "invalidateQueries");
    render(
      <QueryClientProvider client={cliente}>
        <MemoryRouter>
          <Tarjetas />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await usuario.click(
      await screen.findByRole("button", { name: "Editar la tarjeta Tarjeta Uno" }),
    );
    const formulario = await screen.findByRole("dialog", { name: "Editar «Tarjeta Uno»" });
    const diaCorte = within(formulario).getByLabelText(/Día de corte/);
    await usuario.clear(diaCorte);
    await usuario.type(diaCorte, "20");
    await usuario.click(within(formulario).getByRole("button", { name: "Guardar tarjeta" }));
    await usuario.click(await screen.findByRole("button", { name: "Sí, reprogramar" }));

    await waitFor(() => expect(actualizar).toHaveBeenCalled());
    expect(actualizar.mock.calls[0][1]).toMatchObject({
      dia_corte: 20,
      reprogramar_mensualidades_pendientes: true,
    });
    await waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith({ queryKey: ["presupuestos"] }),
    );
  });
});

describe("Cuenta de pago habitual de la tarjeta", () => {
  function pintar() {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Tarjetas />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).getByRole("combobox", { name: /Cuenta de pago habitual/ }) as HTMLSelectElement;

  async function abrirEdicion() {
    pintar();
    await usuario.click(await screen.findByRole("button", { name: "Editar la tarjeta Tarjeta Uno" }));
    const dialogo = await screen.findByRole("dialog", { name: "Editar «Tarjeta Uno»" });
    await waitFor(() => expect(campoCuenta(dialogo).value).toBe("2"));
    return dialogo;
  }

  it("al editar muestra la habitual de la tarjeta", async () => {
    await abrirEdicion();
  });

  it("cambiarla la manda al guardar", async () => {
    actualizar.mockResolvedValue({});
    const dialogo = await abrirEdicion();

    await usuario.selectOptions(campoCuenta(dialogo), "1");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar tarjeta" }));

    await waitFor(() => expect(actualizar).toHaveBeenCalled());
    expect(actualizar.mock.calls[0][1]).toMatchObject({ cuenta_pago_id: 1 });
  });

  it("«Sin cuenta» la quita con un nulo explícito", async () => {
    actualizar.mockResolvedValue({});
    const dialogo = await abrirEdicion();

    await usuario.selectOptions(campoCuenta(dialogo), "");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar tarjeta" }));

    await waitFor(() => expect(actualizar).toHaveBeenCalled());
    expect(actualizar.mock.calls[0][1].cuenta_pago_id).toBeNull();
  });

  it("si no la tocó, no la manda", async () => {
    actualizar.mockResolvedValue({});
    const dialogo = await abrirEdicion();

    await usuario.clear(within(dialogo).getByLabelText(/Alias/));
    await usuario.type(within(dialogo).getByLabelText(/Alias/), "Tarjeta Principal");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar tarjeta" }));

    await waitFor(() => expect(actualizar).toHaveBeenCalled());
    expect(actualizar.mock.calls[0][1]).not.toHaveProperty("cuenta_pago_id");
  });

  it("al crear una tarjeta la elige y se manda", async () => {
    crear.mockResolvedValue({});
    pintar();
    await usuario.click(await screen.findByRole("button", { name: "Nueva tarjeta" }));
    const dialogo = await screen.findByRole("dialog", { name: "Nueva tarjeta de crédito" });
    await usuario.type(within(dialogo).getByLabelText(/Alias/), "Tarjeta Nueva");
    await usuario.type(within(dialogo).getByLabelText(/Banco/), "Banco Ficticio");
    await usuario.type(within(dialogo).getByLabelText(/Límite de crédito/), "50000");
    await waitFor(() => expect(campoCuenta(dialogo)).toBeTruthy());

    await usuario.selectOptions(campoCuenta(dialogo), "1");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar tarjeta" }));

    await waitFor(() => expect(crear).toHaveBeenCalled());
    expect(crear.mock.calls[0][0]).toMatchObject({ alias: "Tarjeta Nueva", cuenta_pago_id: 1 });
  });
});
