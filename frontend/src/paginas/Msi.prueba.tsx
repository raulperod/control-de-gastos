// @vitest-environment jsdom

/** Pruebas de las compras a meses sin intereses. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const crear = vi.fn();
const pagarMensualidad = vi.fn();
const despagarMensualidad = vi.fn();
const comprasExtra = vi.hoisted(() => ({ lista: [] as unknown[] }));
const retrasoTarjetas = vi.hoisted(() => ({ promesa: null as Promise<void> | null }));

vi.mock("../api/recursos", () => ({
  msiApi: {
    listar: async () => [
      {
        id: 1,
        tarjeta_id: 1,
        tarjeta_alias: "Tarjeta Uno",
        descripcion: "Refrigerador Ejemplo",
        monto_total_centavos: 1_200_000,
        num_meses: 12,
        fecha_compra: "2020-01-10",
        estado: "activa",
        etiquetas: [],
        mensualidad_centavos: 100_000,
        mensualidades_pagadas: 0,
        saldo_pendiente_centavos: 1_200_000,
        total_pagado_centavos: 0,
        fecha_liquidacion: null,
        mensualidades: [
          {
            id: 11,
            numero: 1,
            monto_centavos: 100_000,
            fecha_corte: "2020-02-05",
            pagada: true,
            fecha_pago: "2020-02-05",
            pago_tarjeta_id: null,
          },
          {
            id: 12,
            numero: 2,
            monto_centavos: 100_000,
            fecha_corte: "2020-03-05",
            pagada: false,
            fecha_pago: null,
            pago_tarjeta_id: null,
          },
        ],
      },
      {
        id: 2,
        tarjeta_id: 2,
        tarjeta_alias: "Tarjeta Dos",
        descripcion: "Lavadora Ejemplo",
        monto_total_centavos: 600_000,
        num_meses: 6,
        fecha_compra: "2020-01-10",
        estado: "activa",
        etiquetas: [],
        mensualidad_centavos: 100_000,
        mensualidades_pagadas: 0,
        saldo_pendiente_centavos: 600_000,
        total_pagado_centavos: 0,
        fecha_liquidacion: "2020-07-05",
        mensualidades: [],
      },
      ...comprasExtra.lista,
    ],
    proyeccion: async () => ({ meses: [], total_centavos: 0 }),
    simular: async () => ({
      primera_mensualidad_centavos: 10_000,
      demas_mensualidades_centavos: 10_000,
    }),
    crear: (datos: unknown) => crear(datos),
    pagarMensualidad: (id: number, fecha: string) => pagarMensualidad(id, fecha),
    despagarMensualidad: (id: number) => despagarMensualidad(id),
  },
  tarjetasApi: {
    listar: async () => {
      if (retrasoTarjetas.promesa) await retrasoTarjetas.promesa;
      return [
        { id: 1, alias: "Tarjeta Uno", dia_corte: 5 },
        { id: 2, alias: "Tarjeta Dos", dia_corte: 10 },
      ];
    },
  },
  etiquetasApi: { listar: async () => [] },
}));

vi.mock("../componentes/graficas/GraficaCompromisos", () => ({ GraficaCompromisos: () => null }));

import Msi from "./Msi";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  crear.mockReset();
  pagarMensualidad.mockReset();
  despagarMensualidad.mockReset();
  comprasExtra.lista = [];
  retrasoTarjetas.promesa = null;
});

function mostrar(ruta = "/msi") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[ruta]}>
        <Msi />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const tarjetaDelFormulario = async () =>
  (await screen.findByLabelText(/^Tarjeta/)) as HTMLSelectElement;

describe("Avance de una compra a MSI", () => {
  it("dice mensualidades cobradas y registradas como pagadas", async () => {
    mostrar();

    // Cobradas son las de corte ya pasado: el refrigerador tiene dos y la lavadora
    // ninguna en la lista.
    expect(
      await screen.findByText("2 de 12 mensualidades cobradas · 0 registradas como pagadas"),
    ).toBeTruthy();
    expect(
      screen.getByText("0 de 6 mensualidades cobradas · 0 registradas como pagadas"),
    ).toBeTruthy();
  });
});

describe("Tarjeta propuesta en una compra nueva", () => {
  it("con ?nueva=2 abre el formulario con esa tarjeta", async () => {
    mostrar("/msi?nueva=2");

    await screen.findByRole("dialog", { name: "Nueva compra a meses sin intereses" });
    await waitFor(async () => expect((await tarjetaDelFormulario()).value).toBe("2"));
  });

  it("sin parámetro propone la primera tarjeta", async () => {
    mostrar();
    await usuario.click(await screen.findByRole("button", { name: "Nueva compra a MSI" }));

    await waitFor(async () => expect((await tarjetaDelFormulario()).value).toBe("1"));
  });

  it("propone la última tarjeta usada si sigue existiendo", async () => {
    localStorage.setItem("gastos:ultima-tarjeta-msi", "2");
    mostrar();
    await usuario.click(await screen.findByRole("button", { name: "Nueva compra a MSI" }));

    await waitFor(async () => expect((await tarjetaDelFormulario()).value).toBe("2"));
  });

  it("si la tarjeta recordada ya no existe, propone la primera", async () => {
    localStorage.setItem("gastos:ultima-tarjeta-msi", "99");
    mostrar();
    await usuario.click(await screen.findByRole("button", { name: "Nueva compra a MSI" }));

    await waitFor(async () => expect((await tarjetaDelFormulario()).value).toBe("1"));
  });

  it("al guardar con éxito recuerda la tarjeta", async () => {
    crear.mockResolvedValue({});
    mostrar("/msi?nueva=2");
    const dialogo = await screen.findByRole("dialog", { name: "Nueva compra a meses sin intereses" });

    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Compra Ejemplo");
    await usuario.type(within(dialogo).getByLabelText(/Monto total de la compra/), "1200");
    await usuario.click(within(dialogo).getByRole("button", { name: "Registrar compra" }));

    await waitFor(() => expect(crear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(localStorage.getItem("gastos:ultima-tarjeta-msi")).toBe("2"));
  });
});

describe("Elegir la fecha al marcar una mensualidad", () => {
  async function abrirDetalle() {
    mostrar();
    await usuario.click(await screen.findByText("Refrigerador Ejemplo"));
  }

  it("«Marcar pagada» abre el diálogo sin llamar todavía a la API", async () => {
    await abrirDetalle();

    await usuario.click(screen.getByRole("button", { name: "Marcar pagada" }));

    expect(screen.getByRole("dialog", { name: "Marcar como pagado" })).toBeTruthy();
    expect(pagarMensualidad).not.toHaveBeenCalled();
  });

  it("«En su fecha programada» y confirmar paga con esa fecha", async () => {
    pagarMensualidad.mockResolvedValue({ mensualidades: [] });
    await abrirDetalle();
    await usuario.click(screen.getByRole("button", { name: "Marcar pagada" }));

    const dialogo = screen.getByRole("dialog", { name: "Marcar como pagado" });
    await usuario.click(within(dialogo).getByRole("button", { name: "En su fecha programada" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Marcar pagado" }));

    await waitFor(() => expect(pagarMensualidad).toHaveBeenCalledWith(12, "2020-03-05"));
  });

  it("«Deshacer» sigue deshaciendo sin diálogo", async () => {
    despagarMensualidad.mockResolvedValue({ mensualidades: [] });
    await abrirDetalle();

    await usuario.click(screen.getByRole("button", { name: "Deshacer" }));

    await waitFor(() => expect(despagarMensualidad).toHaveBeenCalledWith(11));
    expect(screen.queryByRole("dialog", { name: "Marcar como pagado" })).toBeNull();
  });
});

describe("Filtro y orden de la lista", () => {
  const selector = async () => (await screen.findByLabelText("Filtrar por tarjeta")) as HTMLSelectElement;

  it("el selector filtra por tarjeta y «Todas» las muestra de nuevo", async () => {
    mostrar();
    await screen.findByText("Refrigerador Ejemplo");

    await usuario.selectOptions(await selector(), "2");
    expect(screen.queryByText("Refrigerador Ejemplo")).toBeNull();
    expect(screen.getByText("Lavadora Ejemplo")).toBeTruthy();

    await usuario.selectOptions(await selector(), "");
    expect(screen.getByText("Refrigerador Ejemplo")).toBeTruthy();
  });

  it("/msi?tarjeta=2 arranca filtrado", async () => {
    mostrar("/msi?tarjeta=2");

    await screen.findByText("Lavadora Ejemplo");
    expect(screen.queryByText("Refrigerador Ejemplo")).toBeNull();
    await waitFor(async () => expect((await selector()).value).toBe("2"));
  });

  it("con ?nueva=2&tarjeta=1 abre el alta y conserva el filtro", async () => {
    mostrar("/msi?nueva=2&tarjeta=1");

    await screen.findByRole("dialog", { name: "Nueva compra a meses sin intereses" });
    await waitFor(async () => expect((await selector()).value).toBe("1"));
    expect(screen.queryByText("Lavadora Ejemplo")).toBeNull();
    expect(screen.getByText("Refrigerador Ejemplo")).toBeTruthy();
  });

  it("sin alias en la compra, la opción lleva el nombre de la tarjeta", async () => {
    comprasExtra.lista = [
      {
        id: 3,
        tarjeta_id: 2,
        tarjeta_alias: null,
        descripcion: "Bocina Ejemplo",
        monto_total_centavos: 300_000,
        num_meses: 3,
        fecha_compra: "2020-01-10",
        estado: "activa",
        etiquetas: [],
        mensualidad_centavos: 100_000,
        mensualidades_pagadas: 0,
        saldo_pendiente_centavos: 300_000,
        total_pagado_centavos: 0,
        fecha_liquidacion: null,
        mensualidades: [],
      },
    ];
    mostrar();
    await screen.findByText("Bocina Ejemplo");

    const opcion = await within(await selector()).findByRole("option", { name: "Tarjeta Dos" });
    expect((opcion as HTMLOptionElement).value).toBe("2");
    expect(within(await selector()).queryByRole("option", { name: "—" })).toBeNull();
  });

  it("el filtro de la URL se aplica aunque las tarjetas aún no carguen", async () => {
    retrasoTarjetas.promesa = new Promise<void>(() => {});
    mostrar("/msi?tarjeta=2");

    await screen.findByText("Lavadora Ejemplo");
    expect(screen.queryByText("Refrigerador Ejemplo")).toBeNull();
    expect((await selector()).value).toBe("2");
  });

  it("el título cuenta las compras que se muestran con el filtro", async () => {
    mostrar("/msi?tarjeta=2");

    expect(await screen.findByText("Compras en curso (1)")).toBeTruthy();
  });

  it("el orden elegido sobrevive a desmontar y volver a montar", async () => {
    mostrar();
    await usuario.click(await screen.findByRole("radio", { name: "Mayor saldo" }));
    cleanup();

    mostrar();
    const radio = await screen.findByRole("radio", { name: "Mayor saldo" });
    expect(radio.getAttribute("aria-checked")).toBe("true");
  });

  it("«Mayor saldo» pone primero la compra con más saldo", async () => {
    mostrar();
    await usuario.click(await screen.findByRole("radio", { name: "Mayor saldo" }));

    const titulos = screen
      .getAllByText(/^(Refrigerador|Lavadora) Ejemplo$/)
      .map((e) => e.textContent);
    expect(titulos).toEqual(["Refrigerador Ejemplo", "Lavadora Ejemplo"]);
  });
});

describe("Compras liquidadas", () => {
  it("el botón habla de compras, en femenino", async () => {
    comprasExtra.lista = [
      {
        id: 3,
        tarjeta_id: 1,
        tarjeta_alias: "Tarjeta Uno",
        descripcion: "Pantalla Ejemplo",
        monto_total_centavos: 300_000,
        num_meses: 3,
        fecha_compra: "2019-01-10",
        estado: "liquidada",
        etiquetas: [],
        mensualidad_centavos: 100_000,
        mensualidades_pagadas: 3,
        saldo_pendiente_centavos: 0,
        total_pagado_centavos: 300_000,
        fecha_liquidacion: "2019-04-05",
        mensualidades: [],
      },
    ];
    mostrar();
    await usuario.click(await screen.findByRole("button", { name: "Mostrar 1 liquidadas" }));
    expect(screen.getByRole("button", { name: "Ocultar liquidadas" })).toBeTruthy();
  });
});
