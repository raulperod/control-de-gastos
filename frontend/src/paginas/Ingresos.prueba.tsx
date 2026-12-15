// @vitest-environment jsdom

/** Pruebas de la captura rápida de un ingreso nuevo. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Ingresos from "./Ingresos";

const crearIngreso = vi.fn();
const listarIngresos = vi.fn();
const eliminarIngreso = vi.fn();
const actualizarIngreso = vi.fn();
const listarCuentas = vi.fn();

vi.mock("../api/recursos", () => ({
  ingresosApi: {
    listar: (filtros: unknown) => listarIngresos(filtros),
    crear: (datos: unknown) => crearIngreso(datos),
    actualizar: (id: number, datos: unknown) => actualizarIngreso(id, datos),
    eliminar: (id: number) => eliminarIngreso(id),
  },
  cuentasApi: { listar: () => listarCuentas() },
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 9, 12, 0, 0));
  listarCuentas.mockResolvedValue([]);
  listarIngresos.mockResolvedValue({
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
  crearIngreso.mockReset();
  eliminarIngreso.mockReset();
  listarIngresos.mockReset();
  actualizarIngreso.mockReset();
  listarCuentas.mockReset();
});

async function abrirNuevo() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Ingresos />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await usuario.click(await screen.findByRole("button", { name: "Nuevo ingreso" }));
  return screen.findByRole("dialog");
}

describe("captura rápida de un ingreso nuevo", () => {
  it("el cursor empieza en Monto", async () => {
    const dialogo = await abrirNuevo();
    expect(document.activeElement).toBe(within(dialogo).getByLabelText(/Monto/));
  });

  it("Enter en Descripción guarda una sola vez", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.keyboard("18500");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Primera quincena{Enter}");
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({
      monto_centavos: 1850000,
      descripcion: "Primera quincena",
    });
  });

  it("al guardar refresca los saldos de las cuentas y el ahorro", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const invalidar = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const dialogo = await abrirNuevo();
    await usuario.keyboard("18500");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Primera quincena{Enter}");
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["ahorro"] });
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
    invalidar.mockRestore();
  });

  it("un segundo Enter con la mutación pendiente no vuelve a guardar", async () => {
    crearIngreso.mockReturnValue(new Promise(() => {}));
    const dialogo = await abrirNuevo();
    await usuario.keyboard("18500");
    const descripcion = within(dialogo).getByLabelText(/Descripción/);
    await usuario.type(descripcion, "Primera quincena{Enter}");
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    await usuario.type(descripcion, "{Enter}{Enter}");
    expect(crearIngreso).toHaveBeenCalledTimes(1);
  });

  it("la fecha ofrece «Hoy» y «Ayer»", async () => {
    const dialogo = await abrirNuevo();
    await usuario.click(within(dialogo).getByRole("button", { name: "Ayer" }));
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-08");
  });
});

const INGRESO_EJEMPLO = {
  id: 5,
  fecha: "2026-10-15",
  tipo: "bono",
  monto_centavos: 250000,
  descripcion: "Bono Ejemplo",
  ingreso_recurrente_id: 3,
};

function renderizar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Ingresos />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("guardar y agregar otro (ingresos)", () => {
  it("deja el modal abierto, conserva fecha y tipo, vacía lo demás y avisa", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.keyboard("1500");
    await usuario.selectOptions(within(dialogo).getByLabelText(/Tipo de ingreso/), "bono");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Bono Ejemplo");
    await usuario.click(within(dialogo).getByRole("button", { name: "Ayer" }));
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar y agregar otro" }));

    await within(dialogo).findByText("Ingreso guardado: Bono Ejemplo · $1,500.00");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-08");
    expect((within(dialogo).getByLabelText(/Tipo de ingreso/) as HTMLSelectElement).value).toBe("bono");
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe("");
    const monto = within(dialogo).getByLabelText(/Monto/) as HTMLInputElement;
    expect(monto.value).toBe("");
    expect(document.activeElement).toBe(monto);
  });

  it("con error no vacía los campos y muestra el error", async () => {
    crearIngreso.mockRejectedValue(new Error("No se pudo guardar el ingreso."));
    const dialogo = await abrirNuevo();
    await usuario.keyboard("900");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Bono Ejemplo");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar y agregar otro" }));

    expect(await within(dialogo).findByText("No se pudo guardar el ingreso.")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Descripción/) as HTMLInputElement).value).toBe("Bono Ejemplo");
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("900.00");
  });

  it("Ctrl+Enter dispara «Guardar y agregar otro»", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevo();
    await usuario.keyboard("900");
    await usuario.type(within(dialogo).getByLabelText(/Descripción/), "Bono Ejemplo");
    await usuario.keyboard("{Control>}{Enter}{/Control}");

    await within(dialogo).findByText("Ingreso guardado: Bono Ejemplo · $900.00");
    expect(crearIngreso).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("Repetir (ingresos)", () => {
  async function abrirRepetir() {
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    return screen.findByRole("dialog");
  }

  it("abre un alta con los datos y la fecha de hoy", async () => {
    listarIngresos.mockResolvedValue({
      elementos: [INGRESO_EJEMPLO],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    crearIngreso.mockResolvedValue({ id: 6 });
    const dialogo = await abrirRepetir();
    expect(within(dialogo).getByText("Nuevo ingreso")).toBeTruthy();
    expect((within(dialogo).getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-11-09");
    expect((within(dialogo).getByLabelText(/Monto/) as HTMLInputElement).value).toBe("2,500.00");
    expect(document.activeElement).toBe(within(dialogo).getByLabelText(/Monto/));
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    const cuerpo = crearIngreso.mock.calls[0][0] as Record<string, unknown>;
    expect(cuerpo).toMatchObject({
      fecha: "2026-11-09",
      tipo: "bono",
      monto_centavos: 250000,
      descripcion: "Bono Ejemplo",
    });
    expect(cuerpo).not.toHaveProperty("ingreso_recurrente_id");
  });
});

describe("cambio de página (ingresos)", () => {
  it("conserva la tabla anterior mientras carga la siguiente", async () => {
    listarIngresos.mockResolvedValueOnce({
      elementos: [INGRESO_EJEMPLO],
      total: 60,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    listarIngresos.mockReturnValueOnce(new Promise(() => {}));
    renderizar();
    const tabla = await screen.findByRole("table");
    expect(within(tabla).getByText("Bono Ejemplo")).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Siguientes" }));

    await waitFor(() => expect(listarIngresos).toHaveBeenCalledTimes(2));
    expect(within(screen.getByRole("table")).getByText("Bono Ejemplo")).toBeTruthy();
  });
});

describe("deshacer tras eliminar (ingresos)", () => {
  async function eliminarEjemplo(ingreso: unknown) {
    eliminarIngreso.mockResolvedValue(undefined);
    listarIngresos.mockResolvedValue({
      elementos: [ingreso],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
  }

  it("la confirmación previa sigue y luego avisa con Deshacer", async () => {
    await eliminarEjemplo({ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null });
    expect(await screen.findByText("Ingreso eliminado")).toBeTruthy();
    expect(eliminarIngreso).toHaveBeenCalledWith(5);
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("Deshacer vuelve a crear el ingreso con su tipo original, una sola vez", async () => {
    crearIngreso.mockReturnValue(new Promise(() => {}));
    await eliminarEjemplo({ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null });
    const boton = await screen.findByRole("button", { name: "Deshacer" });
    await usuario.click(boton);
    await usuario.click(boton);
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toEqual({
      fecha: "2026-10-15",
      tipo: "bono",
      monto_centavos: 250000,
      descripcion: "Bono Ejemplo",
    });
  });

  it("si deshacer falla muestra el error", async () => {
    crearIngreso.mockRejectedValue(new Error("No se pudo guardar el ingreso."));
    await eliminarEjemplo({ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null });
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No se pudo guardar el ingreso.");
  });

  it("el éxito de un Deshacer anterior no quita el aviso de otro ingreso eliminado", async () => {
    const A = { ...INGRESO_EJEMPLO, id: 5, descripcion: "Ingreso A", ingreso_recurrente_id: null };
    const B = { ...INGRESO_EJEMPLO, id: 6, descripcion: "Ingreso B", ingreso_recurrente_id: null };
    let resolverCrear: (v: unknown) => void = () => {};
    crearIngreso.mockReturnValue(new Promise((r) => (resolverCrear = r)));
    eliminarIngreso.mockResolvedValue(undefined);
    listarIngresos.mockResolvedValue({
      elementos: [A, B],
      total: 2,
      total_centavos: 500000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    async function eliminar(nombre: string) {
      await usuario.click(await screen.findByRole("button", { name: new RegExp(`^Eliminar «${nombre}»`) }));
      const confirmacion = await screen.findByRole("dialog");
      await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    }
    await eliminar("Ingreso A");
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    await eliminar("Ingreso B");
    await waitFor(() => expect(eliminarIngreso).toHaveBeenCalledTimes(2));
    await act(async () => {
      resolverCrear({ ...A, id: 7 });
    });

    // El aviso que queda es el de B, y todavía se puede deshacer.
    expect(await screen.findByText("Ingreso eliminado")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeTruthy();
  });

  it("si falla el Deshacer de A mientras se elimina B, su error se ve", async () => {
    const A = { ...INGRESO_EJEMPLO, id: 5, descripcion: "Ingreso A", ingreso_recurrente_id: null };
    const B = { ...INGRESO_EJEMPLO, id: 6, descripcion: "Ingreso B", ingreso_recurrente_id: null };
    let rechazarCrear: (e: unknown) => void = () => {};
    crearIngreso.mockReturnValue(new Promise((_, r) => (rechazarCrear = r)));
    eliminarIngreso.mockResolvedValue(undefined);
    listarIngresos.mockResolvedValue({
      elementos: [A, B],
      total: 2,
      total_centavos: 500000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    async function eliminar(nombre: string) {
      await usuario.click(await screen.findByRole("button", { name: new RegExp(`^Eliminar «${nombre}»`) }));
      const confirmacion = await screen.findByRole("dialog");
      await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    }
    await eliminar("Ingreso A");
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    await eliminar("Ingreso B");
    await waitFor(() => expect(eliminarIngreso).toHaveBeenCalledTimes(2));
    await act(async () => {
      rechazarCrear(new Error("No se pudo guardar el ingreso."));
    });

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("«Ingreso A»");
    expect(alerta.textContent).toContain("No se pudo guardar el ingreso.");
    expect(screen.getByText("Ingreso eliminado")).toBeTruthy();
  });

  it("a los 10 segundos el aviso desaparece", async () => {
    await eliminarEjemplo({ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null });
    await screen.findByText("Ingreso eliminado");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(screen.queryByText("Ingreso eliminado")).toBeNull();
  });

  it("un ingreso nacido de un fijo avisa sin botón", async () => {
    await eliminarEjemplo(INGRESO_EJEMPLO);
    expect(await screen.findByText("Ingreso eliminado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  const RENDIMIENTO = {
    ...INGRESO_EJEMPLO,
    tipo: "rendimiento",
    descripcion: "Rendimiento Ejemplo",
    ingreso_recurrente_id: null,
  };

  it("un rendimiento avisa sin botón y la confirmación dice que no se puede deshacer", async () => {
    eliminarIngreso.mockResolvedValue(undefined);
    listarIngresos.mockResolvedValue({
      elementos: [RENDIMIENTO],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    expect(confirmacion.textContent).toContain("Esta acción no se puede deshacer.");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    expect(await screen.findByText("Ingreso eliminado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("la confirmación de un ingreso suelto dice que se podrá deshacer", async () => {
    listarIngresos.mockResolvedValue({
      elementos: [{ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null }],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    expect(confirmacion.textContent).toContain("Podrás deshacerlo durante unos segundos.");
  });

  it("la confirmación de un ingreso nacido de un fijo conserva que no se puede deshacer", async () => {
    listarIngresos.mockResolvedValue({
      elementos: [INGRESO_EJEMPLO],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    expect(confirmacion.textContent).toContain("Esta acción no se puede deshacer.");
  });
});

describe("un rendimiento no se repite", () => {
  it("ni con botón en la tabla ni con opción en el menú del renglón", async () => {
    listarIngresos.mockResolvedValue({
      elementos: [{ ...INGRESO_EJEMPLO, tipo: "rendimiento", descripcion: "Rendimiento Ejemplo" }],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    const lista = await screen.findByRole("list", { name: "Ingresos" });
    expect(screen.queryByRole("button", { name: /^Repetir/ })).toBeNull();
    await usuario.click(within(lista).getByRole("button", { name: /^Más acciones/ }));
    expect(within(lista).getByRole("menuitem", { name: "Eliminar" })).toBeTruthy();
    expect(within(lista).queryByRole("menuitem", { name: "Repetir" })).toBeNull();
  });
});

describe("filtros en la URL (ingresos)", () => {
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
          <Ingresos />
          <Espia />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  const primeraPeticion = () => listarIngresos.mock.calls[0][0] as Record<string, unknown>;
  const ultimaPeticion = () => listarIngresos.mock.calls.at(-1)![0] as Record<string, unknown>;

  it("con texto, rango y tipo en la URL arranca filtrado", async () => {
    pintarEn("/ingresos?texto=bono&desde=2026-03-01&hasta=2026-03-31&tipo=bono");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    expect(primeraPeticion()).toMatchObject({
      texto: "bono",
      desde: "2026-03-01",
      hasta: "2026-03-31",
      tipo: "bono",
    });
    expect(
      (screen.getByLabelText("Buscar en la descripción") as HTMLInputElement).value,
    ).toBe("bono");
    expect((screen.getByLabelText("Tipo") as HTMLSelectElement).value).toBe("bono");
  });

  it("sin parámetros abre sin filtros, como antes", async () => {
    pintarEn("/ingresos");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    expect(primeraPeticion().desde).toBeUndefined();
    expect(primeraPeticion().hasta).toBeUndefined();
    expect(primeraPeticion().pagina).toBe(1);
    expect(enUrl.busqueda).toBe("");
  });

  it("cambiar un filtro reemplaza la URL en vez de apilar historial", async () => {
    pintarEn("/ingresos");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    await usuario.selectOptions(screen.getByLabelText("Tipo"), "nomina");
    await waitFor(() => expect(enUrl.busqueda).toBe("?tipo=nomina"));
    expect(enUrl.tipo).toBe("REPLACE");
    expect(ultimaPeticion()).toMatchObject({ tipo: "nomina" });
  });

  it("el texto llega a la URL tras el retardo", async () => {
    pintarEn("/ingresos");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    await usuario.type(screen.getByLabelText("Buscar en la descripción"), "quincena");
    await waitFor(() => expect(enUrl.busqueda).toBe("?texto=quincena"));
    expect(enUrl.tipo).toBe("REPLACE");
  });

  it("una URL con valores inválidos usa los valores por omisión", async () => {
    pintarEn("/ingresos?desde=abc&pagina=-3&tipo=loteria");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    expect(primeraPeticion().desde).toBeUndefined();
    expect(primeraPeticion().tipo).toBeUndefined();
    expect(primeraPeticion().pagina).toBe(1);
  });

  it("si la URL cambia con la pantalla montada, la caja y la lista la siguen", async () => {
    pintarEn("/ingresos?texto=bono&tipo=bono");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    const caja = screen.getByLabelText("Buscar en la descripción") as HTMLInputElement;
    expect(caja.value).toBe("bono");
    act(() => enUrl.navegar("/ingresos"));
    await waitFor(() => expect(caja.value).toBe(""));
    await waitFor(() => expect(ultimaPeticion().tipo).toBeUndefined());
    expect(ultimaPeticion().texto).toBeUndefined();
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(enUrl.busqueda).toBe("");
  });

  it("«Limpiar filtros» deja la URL solo con el orden", async () => {
    pintarEn("/ingresos?tipo=bono&orden=monto&dir=asc");
    await waitFor(() => expect(listarIngresos).toHaveBeenCalled());
    await usuario.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    await waitFor(() => expect(enUrl.busqueda).toBe("?orden=monto&dir=asc"));
    expect(ultimaPeticion().tipo).toBeUndefined();
  });
});

describe("renglones en el celular (ingresos)", () => {
  async function pintarConIngreso() {
    listarIngresos.mockResolvedValue({
      elementos: [INGRESO_EJEMPLO],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    return { lista: await screen.findByRole("list", { name: "Ingresos" }), tabla: screen.getByRole("table") };
  }

  it("la lista móvil es sm:hidden, la tabla va en hidden sm:block y comparten datos", async () => {
    const { lista, tabla } = await pintarConIngreso();
    expect(lista.className).toContain("sm:hidden");
    expect(tabla.closest("div.hidden")?.className).toContain("sm:block");
    const [renglon] = within(lista).getAllByRole("listitem");
    expect(within(renglon).getByText("Bono Ejemplo")).toBeTruthy();
    expect(within(renglon).getByText("$2,500.00")).toBeTruthy();
    expect(within(renglon).getByText("15/10/2026")).toBeTruthy();
    expect(within(renglon).getByText("Bono")).toBeTruthy();
    expect(within(tabla).getAllByRole("row")).toHaveLength(2);
  });

  it("tocar el renglón abre la edición y «Eliminar» del menú pide confirmación", async () => {
    const { lista } = await pintarConIngreso();
    await usuario.click(within(lista).getByRole("button", { name: /^Bono Ejemplo/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Editar ingreso")).toBeTruthy();
    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await usuario.click(within(lista).getByRole("button", { name: /^Más acciones/ }));
    await usuario.click(within(lista).getByRole("menuitem", { name: "Eliminar" }));
    const confirmacion = await screen.findByRole("dialog");
    expect(within(confirmacion).getByText("Eliminar ingreso")).toBeTruthy();
  });
});

describe("ajustes menores del formulario y la lista (ingresos)", () => {
  it("el formulario no usa la validación nativa y anuncia el atajo", async () => {
    const dialogo = await abrirNuevo();

    expect(dialogo.querySelector("form")!.noValidate).toBe(true);
    const boton = within(dialogo).getByRole("button", { name: "Guardar y agregar otro" });
    expect(boton.getAttribute("aria-keyshortcuts")).toBe("Control+Enter");
    expect(boton.getAttribute("title")).toBe("Ctrl+Enter");
  });

  it("al cambiar de página atenúa la lista anterior", async () => {
    listarIngresos.mockResolvedValueOnce({
      elementos: [INGRESO_EJEMPLO],
      total: 120,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    });
    renderizar();
    await screen.findAllByText("Bono Ejemplo");
    expect(screen.getAllByText("Bono Ejemplo")[0].closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("false");

    listarIngresos.mockReturnValue(new Promise(() => {}));
    await usuario.click(screen.getByRole("button", { name: "Siguientes" }));

    await waitFor(() => {
      const contenedor = screen.getAllByText("Bono Ejemplo")[0].closest("[aria-busy]")!;
      expect(contenedor.getAttribute("aria-busy")).toBe("true");
      expect(contenedor.className).toContain("opacity-60");
    });
  });
});

describe("campo Cuenta del ingreso", () => {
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
  const OTRA = { ...CUENTA_BASE, id: 3, nombre: "Otra Ejemplo", tipo: "debito", principal: false };

  const campoCuenta = (dialogo: HTMLElement) =>
    within(dialogo).queryByRole("combobox", { name: /^Cuenta/ }) as HTMLSelectElement | null;

  function pagina(ingreso: Record<string, unknown>) {
    return {
      elementos: [{ ...INGRESO_EJEMPLO, ingreso_recurrente_id: null, ...ingreso }],
      total: 1,
      total_centavos: 250000,
      pagina: 1,
      por_pagina: 50,
    };
  }

  async function abrirNuevoConCuentas(cuentas: unknown[] = [NOMINA, OTRA]) {
    listarCuentas.mockResolvedValue(cuentas);
    const dialogo = await abrirNuevo();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    return dialogo;
  }

  async function editar(ingreso: Record<string, unknown>) {
    listarIngresos.mockResolvedValue(pagina(ingreso));
    renderizar();
    await usuario.click(await screen.findByRole("button", { name: /^Editar/ }));
    return screen.findByRole("dialog");
  }

  it("propone la cuenta principal y la manda al guardar", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevoConCuentas();
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("1"));
    await usuario.type(within(dialogo).getByLabelText(/Monto/), "100");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({ cuenta_id: 1 });
  });

  it("una cuenta elegida a mano es la que se manda", async () => {
    crearIngreso.mockResolvedValue({ id: 1 });
    const dialogo = await abrirNuevoConCuentas();
    await waitFor(() => expect(campoCuenta(dialogo)).not.toBeNull());
    await usuario.selectOptions(campoCuenta(dialogo)!, "3");
    await usuario.type(within(dialogo).getByLabelText(/Monto/), "100");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({ cuenta_id: 3 });
  });

  it("sin cuentas activas el campo no aparece", async () => {
    const dialogo = await abrirNuevoConCuentas([{ ...NOMINA, activa: false }]);
    expect(campoCuenta(dialogo)).toBeNull();
  });

  it("al editar sin tocar la cuenta no la manda", async () => {
    actualizarIngreso.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, OTRA]);
    const dialogo = await editar({ cuenta_id: 3 });
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("3"));
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarIngreso).toHaveBeenCalledTimes(1));
    expect(actualizarIngreso.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
  });

  it("al editar con «Sin cuenta» manda null para quitarla", async () => {
    actualizarIngreso.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, OTRA]);
    const dialogo = await editar({ cuenta_id: 3 });
    await waitFor(() => expect(campoCuenta(dialogo)).not.toBeNull());
    await usuario.selectOptions(campoCuenta(dialogo)!, "");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarIngreso).toHaveBeenCalledTimes(1));
    expect(actualizarIngreso.mock.calls[0][1].cuenta_id).toBeNull();
  });

  it("un rendimiento no muestra el campo ni manda cuenta", async () => {
    actualizarIngreso.mockResolvedValue({ id: 5 });
    listarCuentas.mockResolvedValue([NOMINA, OTRA]);
    const dialogo = await editar({ tipo: "rendimiento", descripcion: "Rendimiento Ejemplo" });
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    expect(campoCuenta(dialogo)).toBeNull();
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(actualizarIngreso).toHaveBeenCalledTimes(1));
    expect(actualizarIngreso.mock.calls[0][1]).not.toHaveProperty("cuenta_id");
  });

  it("Repetir copia la cuenta del ingreso", async () => {
    listarCuentas.mockResolvedValue([NOMINA, OTRA]);
    listarIngresos.mockResolvedValue(pagina({ cuenta_id: 3 }));
    renderizar();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(await screen.findByRole("button", { name: /^Repetir/ }));
    const dialogo = await screen.findByRole("dialog");
    await waitFor(() => expect(campoCuenta(dialogo)?.value).toBe("3"));
  });

  it("Deshacer vuelve a crear el ingreso con su cuenta", async () => {
    crearIngreso.mockResolvedValue({ id: 6 });
    eliminarIngreso.mockResolvedValue(undefined);
    listarCuentas.mockResolvedValue([NOMINA, OTRA]);
    listarIngresos.mockResolvedValue(pagina({ cuenta_id: 3 }));
    renderizar();
    await waitFor(() => expect(listarCuentas).toHaveBeenCalled());
    await usuario.click(await screen.findByRole("button", { name: /^Eliminar/ }));
    const confirmacion = await screen.findByRole("dialog");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Eliminar" }));
    await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(crearIngreso).toHaveBeenCalledTimes(1));
    expect(crearIngreso.mock.calls[0][0]).toMatchObject({ cuenta_id: 3 });
  });
});
