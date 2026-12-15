// @vitest-environment jsdom

/**
 * Pruebas de los pendientes de Fijos y nómina.
 *
 * Una nómina capturada a mano seguía apareciendo por confirmar. Confirmarla la
 * duplicaba y dejarla pendiente hacía que el Simulador la sumara otra vez. Ahora
 * se puede dar por registrada, y la pantalla avisa cuando parece que ya lo está.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OcurrenciaPendiente, PendientesRecurrentes } from "../tipos";
import Recurrentes from "./Recurrentes";

const pendientes = vi.fn<() => Promise<PendientesRecurrentes>>();
const omitirIngreso = vi.fn();
const confirmarIngreso = vi.fn();
const confirmarGasto = vi.fn();
const crearIngreso = vi.fn();
const crearGasto = vi.fn();
const actualizarIngreso = vi.fn();
const listarIngresos = vi.fn<(incluirInactivas: boolean) => Promise<unknown[]>>(async () => []);
const listarGastos = vi.fn<() => Promise<unknown[]>>(async () => []);
const actualizarGasto = vi.fn();
const listarCuentas = vi.fn<() => Promise<unknown[]>>(async () => []);

vi.mock("../api/recursos", () => ({
  cuentasApi: { listar: () => listarCuentas() },
  recurrentesApi: {
    pendientes: () => pendientes(),
    listarIngresos: (incluirInactivas = false) => listarIngresos(incluirInactivas),
    listarGastos: () => listarGastos(),
    actualizarGasto: (id: number, datos: unknown) => actualizarGasto(id, datos),
    comprometido: async () => ({ total_centavos: 0 }),
    omitirIngreso: (id: number, fecha: string) => omitirIngreso(id, fecha),
    confirmarIngreso: (id: number, datos: unknown) => confirmarIngreso(id, datos),
    omitirGasto: vi.fn(),
    confirmarGasto: (id: number, datos: unknown) => confirmarGasto(id, datos),
    crearIngreso: (datos: unknown) => crearIngreso(datos),
    crearGasto: (datos: unknown) => crearGasto(datos),
    actualizarIngreso: (id: number, datos: unknown) => actualizarIngreso(id, datos),
  },
  etiquetasApi: { listar: async () => [] },
  tarjetasApi: { listar: async () => [] },
}));

afterEach(() => {
  cleanup();
  pendientes.mockReset();
  omitirIngreso.mockReset();
  confirmarIngreso.mockReset();
  confirmarGasto.mockReset();
  crearIngreso.mockReset();
  crearGasto.mockReset();
  actualizarIngreso.mockReset();
  listarIngresos.mockReset();
  listarIngresos.mockResolvedValue([]);
  listarGastos.mockReset();
  listarGastos.mockResolvedValue([]);
  actualizarGasto.mockReset();
  listarCuentas.mockReset();
  listarCuentas.mockResolvedValue([]);
});

function quincena(fecha: string, parecido: OcurrenciaPendiente["parecido"] = null) {
  return {
    recurrente_id: 4,
    descripcion: "Nómina Ejemplo",
    fecha,
    monto_sugerido_centavos: 1_850_000,
    dias_de_retraso: 3,
    parecido,
  };
}

function abrir(ingresos: OcurrenciaPendiente[], gastos: OcurrenciaPendiente[] = []) {
  pendientes.mockResolvedValue({
    ingresos,
    gastos,
    total_ingresos_centavos: 0,
    total_gastos_centavos: 0,
  });
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <Recurrentes />
    </QueryClientProvider>,
  );
}

describe("pendientes de Fijos y nómina", () => {
  it("avisa cuando parece que ya se capturó a mano", async () => {
    abrir([
      quincena("2026-09-15", {
        id: 9,
        fecha: "2026-09-15",
        descripcion: "Depósito de la empresa",
        monto_centavos: 1_850_000,
      }),
    ]);

    expect(await screen.findByText(/Parece que ya lo capturaste/)).toBeTruthy();
    expect(screen.getByText(/Depósito de la empresa/)).toBeTruthy();
  });

  it("«Ya lo registré» la quita de la lista sin registrar nada", async () => {
    const persona = usuario.setup();
    omitirIngreso.mockResolvedValue(undefined);
    abrir([quincena("2026-09-15")]);

    await persona.click(await screen.findByRole("button", { name: "Ya lo registré" }));
    const dialogo = screen.getByRole("dialog", { name: "Ya lo registré" });
    await persona.click(within(dialogo).getByRole("button", { name: "Dar por registrado" }));

    expect(omitirIngreso).toHaveBeenCalledWith(4, "2026-09-15");
    expect(confirmarIngreso).not.toHaveBeenCalled();
  });

  it("solo la más antigua de cada plantilla se puede atender", async () => {
    abrir([quincena("2026-08-31"), quincena("2026-09-15")]);

    expect(await screen.findByText("Primero la del 31/08/2026")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Confirmar" })).toHaveLength(1);
  });

  it("dice los días de retraso con su plural", async () => {
    abrir([{ ...quincena("2026-09-15"), dias_de_retraso: 1 }]);
    expect(await screen.findByText(/hace 1 día$/)).toBeTruthy();
  });
});

describe("el panel «Por confirmar» sin nada configurado", () => {
  it("invita a agregar nómina y gastos fijos en vez de decir «Todo al día»", async () => {
    abrir([]);

    expect(
      await screen.findByText(
        "Agrega tu nómina y tus gastos fijos para que la app te recuerde confirmarlos.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Todo al día")).toBeNull();
  });

  it("con recurrentes y sin pendientes, sí dice «Todo al día»", async () => {
    listarIngresos.mockResolvedValue([{ id: 4, descripcion: "Nómina Ejemplo", activa: true }]);
    abrir([]);

    expect(await screen.findByText("Todo al día")).toBeTruthy();
    expect(screen.queryByText(/Agrega tu nómina y tus gastos fijos/)).toBeNull();
  });

  it("con solo plantillas dadas de baja y el interruptor encendido no dice «Todo al día»", async () => {
    const persona = usuario.setup();
    listarIngresos.mockImplementation(async (incluirInactivas) =>
      incluirInactivas ? [{ id: 4, descripcion: "Nómina Ejemplo", activa: false }] : [],
    );
    abrir([]);
    await screen.findByText(/Agrega tu nómina y tus gastos fijos/);

    await persona.click(screen.getByRole("switch", { name: "Ver dados de baja" }));

    await screen.findByText("Nómina Ejemplo");
    expect(screen.queryByText("Todo al día")).toBeNull();
    expect(screen.getByText(/Agrega tu nómina y tus gastos fijos/)).toBeTruthy();
  });
});

describe("confirmar con Enter", () => {
  it("Enter en el monto del diálogo registra la ocurrencia", async () => {
    const persona = usuario.setup();
    confirmarIngreso.mockResolvedValue(undefined);
    abrir([quincena("2026-09-15")]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar movimiento" });
    const monto = within(dialogo).getByLabelText(/Monto real/);
    await persona.type(monto, "{Enter}");

    expect(confirmarIngreso).toHaveBeenCalledTimes(1);
  });

  it("registrar la ocurrencia refresca los saldos de las cuentas y el ahorro", async () => {
    const persona = usuario.setup();
    confirmarIngreso.mockResolvedValue(undefined);
    const invalidar = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    abrir([quincena("2026-09-15")]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar movimiento" });
    await persona.type(within(dialogo).getByLabelText(/Monto real/), "{Enter}");

    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["ahorro"] });
    invalidar.mockRestore();
  });
});

function servicio(id: number, fecha: string, descripcion = "Internet Ejemplo") {
  return {
    recurrente_id: id,
    descripcion,
    fecha,
    monto_sugerido_centavos: 50_000,
    dias_de_retraso: 2,
    parecido: null,
  };
}

describe("confirmar todos", () => {
  it("con una sola pendiente no aparece el botón", async () => {
    abrir([quincena("2026-09-15")]);
    await screen.findByText("Nómina Ejemplo");
    expect(screen.queryByRole("button", { name: "Confirmar todos" })).toBeNull();
  });

  it("con dos o más aparece y el diálogo marca todas salvo la que trae parecido, con el total", async () => {
    const persona = usuario.setup();
    abrir(
      [
        quincena("2026-09-15", {
          id: 9,
          fecha: "2026-09-15",
          descripcion: "Depósito de la empresa",
          monto_centavos: 1_850_000,
        }),
      ],
      [servicio(7, "2026-09-10")],
    );

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    const casillas = within(dialogo).getAllByRole("checkbox") as HTMLInputElement[];
    expect(casillas).toHaveLength(2);
    expect(casillas[0].checked).toBe(false);
    expect(casillas[1].checked).toBe(true);
    expect(within(dialogo).getByText("Total").parentElement?.textContent).toContain("$500.00");
  });

  it("confirma con el monto sugerido, de la más antigua a la más reciente, ingresos y gastos", async () => {
    const persona = usuario.setup();
    confirmarIngreso.mockResolvedValue(undefined);
    confirmarGasto.mockResolvedValue(undefined);
    abrir(
      [quincena("2026-09-15"), quincena("2026-08-31")],
      [servicio(4, "2026-09-10")],
    );

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    await persona.click(within(dialogo).getByRole("button", { name: "Confirmar seleccionados" }));

    await within(dialogo).findByText(/Se registraron/);
    expect(confirmarIngreso.mock.calls).toEqual([
      [4, { fecha: "2026-08-31", monto_centavos: 1_850_000 }],
      [4, { fecha: "2026-09-15", monto_centavos: 1_850_000 }],
    ]);
    expect(confirmarGasto.mock.calls).toEqual([
      [4, { fecha: "2026-09-10", monto_centavos: 50_000 }],
    ]);
  });

  it("el resumen nombra lo registrado y lo que no, y un fallo no detiene a otras plantillas", async () => {
    const persona = usuario.setup();
    confirmarIngreso.mockRejectedValue(new Error("falla"));
    confirmarGasto.mockResolvedValue(undefined);
    abrir(
      [quincena("2026-08-31"), quincena("2026-09-15")],
      [servicio(4, "2026-09-10", "Internet Ejemplo")],
    );

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    await persona.click(within(dialogo).getByRole("button", { name: "Confirmar seleccionados" }));

    const registradas = await within(dialogo).findByRole("list", { name: "Se registraron" });
    expect(within(registradas).getByText(/Internet Ejemplo/)).toBeTruthy();
    const omitidas = within(dialogo).getByRole("list", { name: "No se registraron" });
    expect(within(omitidas).getAllByText(/Nómina Ejemplo/)).toHaveLength(2);
    expect(confirmarIngreso).toHaveBeenCalledTimes(1);
  });

  it("mientras registra no se cierra con Escape ni con la ✕", async () => {
    const persona = usuario.setup();
    let terminar: () => void = () => {};
    confirmarIngreso.mockReturnValue(new Promise<void>((resolver) => (terminar = resolver)));
    confirmarGasto.mockResolvedValue(undefined);
    abrir([quincena("2026-09-15")], [servicio(4, "2026-09-10")]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    await persona.click(within(dialogo).getByRole("button", { name: "Confirmar seleccionados" }));
    await within(dialogo).findByRole("button", { name: "Registrando…" });

    await persona.keyboard("{Escape}");
    await persona.click(within(dialogo).getByRole("button", { name: "Cerrar" }));
    expect(screen.getByRole("dialog", { name: "Confirmar todos" })).toBeTruthy();

    terminar();
    await within(dialogo).findByText(/Se registraron/);
    await persona.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirmar todos" })).toBeNull());
  });

  it("al desmarcar una se desmarcan y deshabilitan las posteriores de su plantilla", async () => {
    const persona = usuario.setup();
    abrir(
      [quincena("2026-08-15"), quincena("2026-08-31"), quincena("2026-09-15")],
      [servicio(4, "2026-09-10")],
    );

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    const casillas = () => within(dialogo).getAllByRole("checkbox") as HTMLInputElement[];
    // Orden en pantalla: ingresos por fecha, luego el gasto.
    await persona.click(casillas()[1]);

    expect(casillas()[0].checked).toBe(true);
    expect(casillas()[1].checked).toBe(false);
    expect(casillas()[2].checked).toBe(false);
    expect(casillas()[2].disabled).toBe(true);
    // El gasto con el mismo id 4 es otra plantilla y no se toca.
    expect(casillas()[3].checked).toBe(true);
    expect(casillas()[3].disabled).toBe(false);

    await persona.click(casillas()[1]);
    expect(casillas()[2].disabled).toBe(false);
  });

  it("con parecido y posteriores, explica por qué las siguientes quedan sin marcar", async () => {
    const persona = usuario.setup();
    abrir([
      quincena("2026-08-31", {
        id: 9,
        fecha: "2026-08-31",
        descripcion: "Depósito de la empresa",
        monto_centavos: 1_850_000,
      }),
      quincena("2026-09-15"),
    ]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });

    expect(
      within(dialogo).getAllByText(
        "Las siguientes de este movimiento quedan sin marcar porque se confirman en orden.",
      ),
    ).toHaveLength(1);
  });

  it("con parecido en la última no hay nada que explicar", async () => {
    const persona = usuario.setup();
    abrir([
      quincena("2026-08-31"),
      quincena("2026-09-15", {
        id: 9,
        fecha: "2026-09-15",
        descripcion: "Depósito de la empresa",
        monto_centavos: 1_850_000,
      }),
    ]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });

    expect(within(dialogo).queryByText(/quedan sin marcar porque se confirman en orden/)).toBeNull();
  });

  it("el resumen da el motivo de cada no registrada", async () => {
    const persona = usuario.setup();
    confirmarIngreso.mockRejectedValue(new Error("La fecha ya está confirmada."));
    abrir([quincena("2026-08-31"), quincena("2026-09-15")]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    await persona.click(within(dialogo).getByRole("button", { name: "Confirmar seleccionados" }));

    const omitidas = await within(dialogo).findByRole("list", { name: "No se registraron" });
    expect(within(omitidas).getByText("La fecha ya está confirmada.")).toBeTruthy();
    expect(
      within(omitidas).getByText("No se intentó porque falló una anterior del mismo movimiento."),
    ).toBeTruthy();
  });
});

const PLANTILLA_NOMINA = {
  id: 4,
  descripcion: "Nómina Ejemplo",
  tipo: "nomina",
  monto_centavos: 1_850_000,
  monto_centavos_2: null,
  periodicidad: "quincenal",
  dia_pago_1: 15,
  dia_pago_2: 31,
  fecha_inicio: "2026-01-01",
  ultima_confirmacion: null,
  activa: true,
  proxima_ocurrencia: "2026-09-15",
};

type Persona = ReturnType<typeof usuario.setup>;

// Cada formulario de la pantalla, abierto como lo abre el usuario. Hay una
// ocurrencia pendiente para que «Nueva nómina» y «Nuevo gasto fijo» salgan una
// sola vez: sin pendientes, el estado vacío repite los dos botones.
const FORMULARIOS: Record<string, (persona: Persona) => Promise<HTMLElement>> = {
  "Confirmar movimiento": async (persona) => {
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Confirmar" }));
    return screen.findByRole("dialog", { name: "Confirmar movimiento" });
  },
  "Nueva nómina": async (persona) => {
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Nueva nómina" }));
    return screen.findByRole("dialog", { name: "Nueva nómina" });
  },
  "Nuevo gasto fijo": async (persona) => {
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Nuevo gasto fijo" }));
    return screen.findByRole("dialog", { name: "Nuevo gasto fijo" });
  },
  "Editar la plantilla": async (persona) => {
    listarIngresos.mockResolvedValue([PLANTILLA_NOMINA]);
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Editar «Nómina Ejemplo»" }));
    return screen.findByRole("dialog", { name: "Editar «Nómina Ejemplo»" });
  },
};

describe("formularios de la pantalla", () => {
  it.each(Object.keys(FORMULARIOS))("«%s» no usa la validación nativa", async (nombre) => {
    const dialogo = await FORMULARIOS[nombre](usuario.setup());

    expect(dialogo.querySelector("form")!.noValidate).toBe(true);
  });

  it("Enter en la descripción guarda la nómina nueva", async () => {
    const persona = usuario.setup();
    crearIngreso.mockResolvedValue({});
    const dialogo = await FORMULARIOS["Nueva nómina"](persona);

    await persona.type(within(dialogo).getByLabelText(/Monto por periodo/), "18500");
    await persona.type(within(dialogo).getByLabelText(/Descripción/), " Ejemplo{Enter}");

    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({
      descripcion: "Nómina Ejemplo",
      monto_centavos: 1_850_000,
    });
  });

  it("Enter en la descripción guarda el gasto fijo nuevo", async () => {
    const persona = usuario.setup();
    crearGasto.mockResolvedValue({});
    const dialogo = await FORMULARIOS["Nuevo gasto fijo"](persona);

    await persona.type(within(dialogo).getByLabelText(/Monto estimado/), "500");
    await persona.type(within(dialogo).getByLabelText(/Descripción/), "Internet Ejemplo{Enter}");

    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toMatchObject({
      descripcion: "Internet Ejemplo",
      monto_centavos: 50_000,
    });
  });

  it("Enter en la descripción guarda la plantilla editada", async () => {
    const persona = usuario.setup();
    actualizarIngreso.mockResolvedValue({});
    const dialogo = await FORMULARIOS["Editar la plantilla"](persona);

    await persona.type(within(dialogo).getByLabelText(/Descripción/), " Ficticia{Enter}");

    await waitFor(() => expect(actualizarIngreso).toHaveBeenCalledTimes(1));
    expect(actualizarIngreso).toHaveBeenCalledWith(4, {
      descripcion: "Nómina Ejemplo Ficticia",
      monto_centavos: 1_850_000,
      monto_centavos_2: null,
    });
  });
});

describe("Cuenta de las plantillas de fijos", () => {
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

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("combobox", { name: /^Cuenta/ }) as HTMLSelectElement | null;

  const PLANTILLA_GASTO = {
    id: 8,
    descripcion: "Internet Ejemplo",
    monto_centavos: 50_000,
    periodicidad: "mensual",
    dia_cobro: 10,
    mes_ancla: null,
    metodo_pago: "debito",
    tarjeta_id: null,
    etiqueta_id: null,
    etiqueta_nombre: null,
    etiqueta_color: null,
    fecha_inicio: "2026-01-01",
    ultima_confirmacion: null,
    activa: true,
    cuenta_id: 2,
    proxima_ocurrencia: "2026-09-10",
  };

  it("la nómina nueva propone la cuenta principal y la manda", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    crearIngreso.mockResolvedValue({});
    const dialogo = await FORMULARIOS["Nueva nómina"](persona);
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("1"));

    await persona.selectOptions(campoCuenta(dialogo)!, "2");
    await persona.type(within(dialogo).getByLabelText(/Monto por periodo/), "18500");
    await persona.click(within(dialogo).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({ cuenta_id: 2 });
  });

  it("el gasto fijo nuevo manda la cuenta elegida", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    crearGasto.mockResolvedValue({});
    const dialogo = await FORMULARIOS["Nuevo gasto fijo"](persona);
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("1"));

    await persona.selectOptions(campoCuenta(dialogo)!, "2");
    await persona.type(within(dialogo).getByLabelText(/Monto estimado/), "500");
    await persona.type(within(dialogo).getByLabelText(/Descripción/), "Internet Ejemplo");
    await persona.click(within(dialogo).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(crearGasto).toHaveBeenCalledTimes(1));
    expect(crearGasto.mock.calls[0][0]).toMatchObject({ cuenta_id: 2 });
  });

  it("un gasto fijo a crédito no lleva cuenta: la compra no sale de ninguna", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    const dialogo = await FORMULARIOS["Nuevo gasto fijo"](persona);
    await waitFor(() => expect(campoCuenta(dialogo)).not.toBeNull());

    await persona.click(within(dialogo).getByRole("radio", { name: "Crédito" }));

    expect(campoCuenta(dialogo)).toBeNull();
  });

  it("al editar una plantilla muestra su cuenta y cambiarla la manda", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    listarGastos.mockResolvedValue([PLANTILLA_GASTO]);
    actualizarGasto.mockResolvedValue({});
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Editar «Internet Ejemplo»" }));
    const dialogo = await screen.findByRole("dialog", { name: "Editar «Internet Ejemplo»" });
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

    await persona.selectOptions(campoCuenta(dialogo)!, "1");
    await persona.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(actualizarGasto).toHaveBeenCalledTimes(1));
    expect(actualizarGasto.mock.calls[0][1]).toMatchObject({ cuenta_id: 1 });
  });

  it("si no toca la cuenta al editar, no la manda", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    listarGastos.mockResolvedValue([PLANTILLA_GASTO]);
    actualizarGasto.mockResolvedValue({});
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Editar «Internet Ejemplo»" }));
    const dialogo = await screen.findByRole("dialog", { name: "Editar «Internet Ejemplo»" });
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("2"));

    await persona.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => expect(actualizarGasto).toHaveBeenCalledTimes(1));
    expect(actualizarGasto.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
  });

  it("al editar un gasto fijo a crédito no hay campo de cuenta", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    listarGastos.mockResolvedValue([
      { ...PLANTILLA_GASTO, metodo_pago: "credito", tarjeta_id: 3, cuenta_id: null },
    ]);
    abrir([quincena("2026-09-15")]);
    await persona.click(await screen.findByRole("button", { name: "Editar «Internet Ejemplo»" }));
    const dialogo = await screen.findByRole("dialog", { name: "Editar «Internet Ejemplo»" });
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());

    expect(campoCuenta(dialogo)).toBeNull();
  });

  it("confirmar todos no pregunta la cuenta: cada fijo hereda la de su plantilla", async () => {
    const persona = usuario.setup();
    listarCuentas.mockResolvedValue([NOMINA, AHORRO]);
    confirmarIngreso.mockResolvedValue(undefined);
    confirmarGasto.mockResolvedValue(undefined);
    abrir([quincena("2026-09-15")], [servicio(7, "2026-09-10")]);

    await persona.click(await screen.findByRole("button", { name: "Confirmar todos" }));
    const dialogo = await screen.findByRole("dialog", { name: "Confirmar todos" });
    expect(campoCuenta(dialogo)).toBeNull();
    await persona.click(within(dialogo).getByRole("button", { name: "Confirmar seleccionados" }));

    await within(dialogo).findByText(/Se registraron/);
    expect(confirmarIngreso.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
    expect(confirmarGasto.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
  });
});
