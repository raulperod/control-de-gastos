// @vitest-environment jsdom

/**
 * Pruebas de la pantalla «Cuentas».
 *
 * Lo que importa: que el saldo de cada cuenta y el total se vean, que una
 * transferencia no pueda salir y entrar a la misma cuenta, que el ajuste mande el
 * saldo del banco y diga antes qué diferencia registrará, que eliminar diga si se
 * borrará o se desactivará, y que las cuentas de ahorro conserven el registro de
 * su rendimiento.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CajaAhorro,
  Cuenta,
  MovimientoHistorial,
  RendimientoPendiente,
  ResumenAhorro,
} from "../tipos";
import Cuentas from "./Cuentas";

const listar = vi.fn();
const crear = vi.fn();
const actualizar = vi.fn();
const eliminar = vi.fn();
const eliminacion = vi.fn();
const movimientos = vi.fn();
const ajustar = vi.fn();
const transferir = vi.fn();
const eliminarTransferencia = vi.fn();
const eliminarMovimiento = vi.fn();
const resumen = vi.fn();
const generadoHasta = vi.fn();
const confirmarRendimiento = vi.fn();

vi.mock("../api/recursos", () => ({
  cuentasApi: {
    listar: () => listar(),
    crear: (datos: unknown) => crear(datos),
    actualizar: (id: number, datos: unknown) => actualizar(id, datos),
    eliminar: (id: number) => eliminar(id),
    eliminacion: (id: number) => eliminacion(id),
    movimientos: (id: number) => movimientos(id),
    ajustar: (id: number, datos: unknown) => ajustar(id, datos),
    transferir: (datos: unknown) => transferir(datos),
    eliminarTransferencia: (transferencia: string) => eliminarTransferencia(transferencia),
    eliminarMovimiento: (id: number) => eliminarMovimiento(id),
  },
  ahorroApi: {
    resumen: () => resumen(),
    generadoHasta: (id: number, hasta: string) => generadoHasta(id, hasta),
    confirmarRendimiento: (id: number, datos: unknown) => confirmarRendimiento(id, datos),
  },
}));

/**
 * El reloj se congela: la pantalla propone `hoyISO()` como fecha, y sin congelarlo
 * la prueba afirma cosas sobre el día en que se escribió. `shouldAdvanceTime` deja
 * correr los temporizadores que user-event y el modal necesitan.
 */
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 7, 18, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  for (const simulada of [
    listar,
    crear,
    actualizar,
    eliminar,
    eliminacion,
    movimientos,
    ajustar,
    transferir,
    eliminarTransferencia,
    eliminarMovimiento,
    resumen,
    generadoHasta,
    confirmarRendimiento,
  ]) {
    simulada.mockReset();
  }
});

function cuenta(datos: Partial<Cuenta> & { id: number; nombre: string }): Cuenta {
  return {
    banco: "Banco Ficticio",
    tipo: "debito",
    color: "#007aff",
    activa: true,
    principal: false,
    saldo_inicial_centavos: 0,
    fecha_saldo_inicial: null,
    saldo_centavos: 0,
    tasa_anual_bps: null,
    periodicidad_abono: null,
    dia_rendimiento: null,
    ...datos,
  };
}

const NOMINA = cuenta({
  id: 1,
  nombre: "Nómina Ficticia",
  principal: true,
  saldo_centavos: 1_250_000,
});
const EFECTIVO = cuenta({
  id: 2,
  nombre: "Efectivo",
  banco: "",
  tipo: "efectivo",
  saldo_centavos: 30_000,
});
const CAJITA = cuenta({
  id: 7,
  nombre: "Cajita Ejemplo",
  tipo: "ahorro",
  saldo_centavos: 2_507_231,
  tasa_anual_bps: 1_300,
  periodicidad_abono: "diario",
  dia_rendimiento: 31,
});

const CAJA_DIARIA: CajaAhorro = {
  id: 7,
  nombre: "Cajita Ejemplo",
  banco: "Banco Ficticio",
  tasa_anual_bps: 1_300,
  periodicidad_abono: "diario",
  dia_rendimiento: 31,
  color: "#007aff",
  activa: true,
  ultimo_rendimiento: "2026-08-14",
  saldo_centavos: 2_507_231,
  total_aportado_centavos: 2_500_000,
  total_retirado_centavos: 0,
  total_rendimiento_centavos: 7_231,
  rendimiento_mensual_estimado_centavos: 21_500,
  rendimiento_en_curso_centavos: 2_577,
  rendimiento_en_curso_desde: "2026-08-15",
  saldo_estimado_centavos: 2_509_808,
  movimientos: [],
};

const RESUMEN: ResumenAhorro = {
  cajas: [CAJA_DIARIA],
  saldo_total_centavos: 2_507_231,
  rendimiento_mensual_estimado_centavos: 21_500,
  rendimiento_en_curso_total_centavos: 2_577,
  saldo_estimado_total_centavos: 2_509_808,
  pendientes: [],
  tasa_isr_bps: 90,
};

const GENERADO: RendimientoPendiente = {
  caja_ahorro_id: 7,
  caja_nombre: "Cajita Ejemplo",
  fecha: "2026-08-18",
  saldo_base_centavos: 2_507_231,
  bruto_centavos: 2_678,
  isr_centavos: 101,
  neto_centavos: 2_577,
};

function montar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidar = vi.spyOn(cliente, "invalidateQueries");
  render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter>
        <Cuentas />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { invalidar };
}

/** La tarjeta de una cuenta, ubicada por su encabezado. */
function tarjetaDe(nombre: string) {
  const encabezado = screen.getByRole("heading", { level: 2, name: nombre });
  return within(encabezado.closest("section") as HTMLElement);
}

describe("la lista de cuentas", () => {
  it("muestra el saldo de cada cuenta y el total disponible", async () => {
    listar.mockResolvedValue([NOMINA, EFECTIVO]);
    montar();

    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });
    expect(tarjetaDe("Nómina Ficticia").getByText("$12,500.00")).toBeTruthy();
    expect(tarjetaDe("Efectivo").getByText("$300.00")).toBeTruthy();
    expect(screen.getByText("$12,800.00")).toBeTruthy();
    // Se llama igual que en el Panel: es la misma cifra.
    expect(screen.getByText("Dinero disponible")).toBeTruthy();
    expect(screen.getByText("En 2 cuentas")).toBeTruthy();
    // Sin cuentas de ahorro no se pregunta por rendimientos.
    expect(resumen).not.toHaveBeenCalled();
  });

  it("sin cuentas explica qué hacer", async () => {
    listar.mockResolvedValue([]);
    montar();

    expect(await screen.findByText("Todavía no registras cuentas")).toBeTruthy();
    expect(screen.getByText(/Agrega tu cuenta de nómina/)).toBeTruthy();
  });
});

describe("transferir", () => {
  it("no deja transferir a la misma cuenta", async () => {
    listar.mockResolvedValue([NOMINA, EFECTIVO]);
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(screen.getByRole("button", { name: "Transferir" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.type(modal.getByLabelText(/Monto/), "100");
    await persona.selectOptions(modal.getByLabelText(/Desde/), "Nómina Ficticia — Banco Ficticio");
    await persona.selectOptions(modal.getByLabelText(/Hacia/), "Nómina Ficticia — Banco Ficticio");

    const boton = modal.getByRole("button", { name: "Transferir" }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(modal.getByText("Elige dos cuentas distintas.")).toBeTruthy();

    // Dos veces «Fuera de mis cuentas» tampoco mueve nada.
    await persona.selectOptions(modal.getByLabelText(/Desde/), "Fuera de mis cuentas");
    await persona.selectOptions(modal.getByLabelText(/Hacia/), "Fuera de mis cuentas");
    expect(boton.disabled).toBe(true);
    expect(transferir).not.toHaveBeenCalled();
  });

  it("manda origen, destino nulo para «Fuera de mis cuentas» y actualiza los saldos", async () => {
    listar.mockResolvedValue([NOMINA, EFECTIVO]);
    transferir.mockResolvedValue(undefined);
    const persona = usuario.setup();
    const { invalidar } = montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(screen.getByRole("button", { name: "Transferir" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.selectOptions(modal.getByLabelText(/Desde/), "Efectivo");
    await persona.selectOptions(modal.getByLabelText(/Hacia/), "Fuera de mis cuentas");
    await persona.type(modal.getByLabelText(/Monto/), "150");
    await persona.type(modal.getByLabelText(/Nota/), "Préstamo a Ejemplo");
    await persona.click(modal.getByRole("button", { name: "Transferir" }));

    await waitFor(() =>
      expect(transferir).toHaveBeenCalledWith({
        origen_id: 2,
        destino_id: null,
        fecha: "2026-08-18",
        monto_centavos: 15_000,
        nota: "Préstamo a Ejemplo",
      }),
    );
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
  });
});

describe("ajustar al saldo del banco", () => {
  it("dice la diferencia antes de confirmar y manda el saldo del banco", async () => {
    listar.mockResolvedValue([NOMINA]);
    ajustar.mockResolvedValue({ ...NOMINA, saldo_centavos: 1_200_000 });
    const persona = usuario.setup();
    const { invalidar } = montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(
      tarjetaDe("Nómina Ficticia").getByRole("button", { name: /Ajustar al saldo del banco/ }),
    );
    const modal = within(await screen.findByRole("dialog"));
    const campo = modal.getByLabelText(/Saldo que muestra tu banco/);

    await persona.type(campo, "12000");
    expect(modal.getByText(/Se registrará un ajuste en contra de/).textContent).toContain(
      "$500.00",
    );

    await persona.clear(campo);
    await persona.type(campo, "12600");
    expect(modal.getByText(/Se registrará un ajuste a favor de/).textContent).toContain(
      "$100.00",
    );

    await persona.clear(campo);
    await persona.type(campo, "12000");
    await persona.click(modal.getByRole("button", { name: "Ajustar" }));

    await waitFor(() =>
      expect(ajustar).toHaveBeenCalledWith(1, { saldo_banco_centavos: 1_200_000 }),
    );
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] });
  });

  it("el día del saldo inicial dice que corregirá el saldo inicial", async () => {
    listar.mockResolvedValue([{ ...NOMINA, fecha_saldo_inicial: "2026-08-18" }]);
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(
      tarjetaDe("Nómina Ficticia").getByRole("button", { name: /Ajustar al saldo del banco/ }),
    );
    const modal = within(await screen.findByRole("dialog"));
    await persona.type(modal.getByLabelText(/Saldo que muestra tu banco/), "12000");

    expect(modal.getByText(/Se corregirá el saldo inicial a/).textContent).toContain("$12,000.00");
    expect(modal.queryByText(/Se registrará un ajuste/)).toBe(null);
  });

  it("si ya coincide no ofrece ajustar", async () => {
    listar.mockResolvedValue([NOMINA]);
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(
      tarjetaDe("Nómina Ficticia").getByRole("button", { name: /Ajustar al saldo del banco/ }),
    );
    const modal = within(await screen.findByRole("dialog"));
    await persona.type(modal.getByLabelText(/Saldo que muestra tu banco/), "12500");

    expect(modal.getByText(/Ya coincide/)).toBeTruthy();
    expect((modal.getByRole("button", { name: "Ajustar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe("el historial de una cuenta", () => {
  it("dice de dónde viene cada movimiento", async () => {
    listar.mockResolvedValue([NOMINA, EFECTIVO]);
    const historial: MovimientoHistorial[] = [
      {
        id: 3,
        origen: "ingreso",
        fecha: "2026-08-15",
        descripcion: "Nómina",
        sentido: "entrada",
        monto_centavos: 1_500_000,
        transferencia: null,
        contraparte: "",
      },
      {
        id: 9,
        origen: "salida",
        fecha: "2026-08-16",
        descripcion: "Transferencia a Efectivo",
        sentido: "salida",
        monto_centavos: 50_000,
        transferencia: "abc-123",
        contraparte: "Efectivo",
      },
    ];
    movimientos.mockResolvedValue(historial);
    eliminarTransferencia.mockResolvedValue(undefined);
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(
      tarjetaDe("Nómina Ficticia").getByRole("button", { name: /Ver movimientos/ }),
    );
    const modal = within(await screen.findByRole("dialog"));
    expect(await modal.findByText("Transferencia a Efectivo")).toBeTruthy();
    expect(modal.getByText("Nómina")).toBeTruthy();
    expect(modal.getByText("+$15,000.00")).toBeTruthy();
    expect(modal.getByText("−$500.00")).toBeTruthy();
    expect(movimientos).toHaveBeenCalledWith(1);

    // Una transferencia se borra con sus dos patas; un ingreso, desde Ingresos.
    expect(modal.queryByRole("button", { name: /Eliminar.*Nómina/ })).toBe(null);
    await persona.click(modal.getByRole("button", { name: /Eliminar.*Transferencia a Efectivo/ }));
    const confirmacion = within(
      await screen.findByRole("dialog", { name: "Eliminar la transferencia" }),
    );
    expect(confirmacion.getByText(/las dos cuentas/)).toBeTruthy();
    await persona.click(confirmacion.getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(eliminarTransferencia).toHaveBeenCalledWith("abc-123"));
  });
});

describe("el historial frente al saldo inicial", () => {
  it("dice que lo del día del saldo inicial o anterior no cuenta", async () => {
    const conFecha = { ...NOMINA, fecha_saldo_inicial: "2026-08-16" };
    listar.mockResolvedValue([conFecha]);
    movimientos.mockResolvedValue([
      {
        id: 4,
        origen: "gasto",
        fecha: "2026-08-16",
        descripcion: "Supermercado Ejemplo",
        sentido: "salida",
        monto_centavos: 20_000,
        transferencia: null,
        contraparte: "",
      },
    ] satisfies MovimientoHistorial[]);
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });

    await persona.click(
      tarjetaDe("Nómina Ficticia").getByRole("button", { name: /Ver movimientos/ }),
    );
    const modal = within(await screen.findByRole("dialog"));
    expect(await modal.findByText("Supermercado Ejemplo")).toBeTruthy();
    expect(modal.getByText("No cuenta: el saldo inicial es del 16/08/2026")).toBeTruthy();
    expect(modal.queryByText(/Ya incluido/)).toBe(null);
  });
});

describe("eliminar una cuenta", () => {
  async function abrirEliminar(accion: "borrar" | "desactivar") {
    listar.mockResolvedValue([NOMINA]);
    eliminacion.mockResolvedValue({ accion });
    eliminar.mockResolvedValue(undefined);
    const persona = usuario.setup();
    const resultado = montar();
    await screen.findByRole("heading", { level: 2, name: "Nómina Ficticia" });
    await persona.click(screen.getByRole("button", { name: "Editar «Nómina Ficticia»" }));
    await persona.click(await screen.findByRole("button", { name: "Eliminar cuenta" }));
    return { persona, ...resultado };
  }

  it("avisa que se desactivará si la cuenta tiene movimientos", async () => {
    const { persona, invalidar } = await abrirEliminar("desactivar");

    const dialogo = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    expect(await dialogo.findByText(/se desactivará en lugar de borrarse/)).toBeTruthy();
    await persona.click(dialogo.getByRole("button", { name: "Desactivar" }));

    await waitFor(() => expect(eliminar).toHaveBeenCalledWith(1));
    await waitFor(() => expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] }));
  });

  it("al reabrirla no repite la respuesta anterior mientras pregunta de nuevo", async () => {
    const { persona } = await abrirEliminar("desactivar");
    const primero = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    await primero.findByText(/se desactivará/);
    await persona.click(primero.getByRole("button", { name: "Cancelar" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Eliminar la cuenta" })).toBeNull(),
    );

    // Mientras tanto se borró su último movimiento: ahora se borraría.
    let responder: (valor: { accion: "borrar" }) => void = () => {};
    eliminacion.mockReturnValue(new Promise((resolver) => (responder = resolver)));
    await persona.click(screen.getByRole("button", { name: "Editar «Nómina Ficticia»" }));
    await persona.click(await screen.findByRole("button", { name: "Eliminar cuenta" }));

    const dialogo = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    await waitFor(() => expect(eliminacion).toHaveBeenCalledTimes(2));
    expect(dialogo.queryByText(/se desactivará/)).toBeNull();
    expect(dialogo.getByText(/Revisando si la cuenta tiene movimientos/)).toBeTruthy();
    expect(
      (dialogo.getByRole("button", { name: "Procesando…" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    responder({ accion: "borrar" });
    expect(await dialogo.findByText(/Se borrará «Nómina Ficticia»/)).toBeTruthy();
  });

  it("si la revisión nueva falla no repite la acción anterior y no deja confirmar", async () => {
    const { persona } = await abrirEliminar("desactivar");
    const primero = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    await primero.findByText(/se desactivará/);
    await persona.click(primero.getByRole("button", { name: "Cancelar" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Eliminar la cuenta" })).toBeNull(),
    );

    eliminacion.mockRejectedValue(new Error("Sin conexión"));
    await persona.click(screen.getByRole("button", { name: "Editar «Nómina Ficticia»" }));
    await persona.click(await screen.findByRole("button", { name: "Eliminar cuenta" }));

    const dialogo = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    expect(await dialogo.findByText(/No se pudo revisar si «Nómina Ficticia»/)).toBeTruthy();
    expect(dialogo.queryByText(/se desactivará en lugar de borrarse/)).toBeNull();
    expect(
      (dialogo.getByRole("button", { name: "Eliminar" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(eliminar).not.toHaveBeenCalled();
  });

  it("avisa que se borrará si nada la usa", async () => {
    const { persona } = await abrirEliminar("borrar");

    const dialogo = within(await screen.findByRole("dialog", { name: "Eliminar la cuenta" }));
    expect(await dialogo.findByText(/Se borrará «Nómina Ficticia»/)).toBeTruthy();
    await persona.click(dialogo.getByRole("button", { name: "Eliminar" }));

    await waitFor(() => expect(eliminar).toHaveBeenCalledWith(1));
  });
});

describe("nueva cuenta", () => {
  it("manda el saldo actual con la fecha de ayer y la marca de principal", async () => {
    listar.mockResolvedValue([]);
    crear.mockResolvedValue(NOMINA);
    const persona = usuario.setup();
    montar();
    await screen.findByText("Todavía no registras cuentas");

    await persona.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    const modal = within(await screen.findByRole("dialog"));
    // Los datos del rendimiento solo aplican a las de ahorro.
    expect(modal.queryByLabelText(/Tasa anual/)).toBe(null);
    await persona.type(modal.getByLabelText(/Nombre/), "Nómina Ficticia");
    await persona.type(modal.getByLabelText(/Banco/), "Banco Ficticio");
    await persona.type(modal.getByLabelText(/Saldo actual/), "12500");
    await persona.click(modal.getByLabelText(/Es mi cuenta principal/));
    await persona.click(modal.getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(crear).toHaveBeenCalled());
    expect(crear).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: "debito",
        nombre: "Nómina Ficticia",
        banco: "Banco Ficticio",
        saldo_inicial_centavos: 1_250_000,
        // Lo que el banco muestra ahora ya incluye lo de hoy hasta este momento, pero
        // lo que se registre hoy en adelante tiene que mover el saldo.
        fecha_saldo_inicial: "2026-08-17",
        principal: true,
      }),
    );
  });

  it("explica que lo de hoy en adelante moverá el saldo", async () => {
    listar.mockResolvedValue([]);
    const persona = usuario.setup();
    montar();
    await screen.findByText("Todavía no registras cuentas");

    await persona.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    const modal = within(await screen.findByRole("dialog"));
    expect(modal.getByText(/Lo que muestra tu banco ahora/)).toBeTruthy();
    expect(modal.getByText(/no vuelvas a registrar lo que el banco ya descontó/)).toBeTruthy();
    expect(modal.queryByText(/Solo cuenta lo que registres después/)).toBe(null);
  });

  it("no acepta una fecha de saldo futura", async () => {
    listar.mockResolvedValue([]);
    const persona = usuario.setup();
    montar();
    await screen.findByText("Todavía no registras cuentas");

    await persona.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.type(modal.getByLabelText(/Nombre/), "Nómina Ficticia");
    await persona.type(modal.getByLabelText(/Saldo actual/), "100");
    const fecha = modal.getByLabelText(/Del día/) as HTMLInputElement;
    expect(fecha.max).toBe("2026-08-18");
    fireEvent.change(fecha, { target: { value: "2026-08-19" } });

    expect(modal.getByText("La fecha no puede ser futura.")).toBeTruthy();
    expect((modal.getByRole("button", { name: "Guardar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("en ahorro pide la tasa y no ofrece principal", async () => {
    listar.mockResolvedValue([]);
    crear.mockResolvedValue(CAJITA);
    const persona = usuario.setup();
    montar();
    await screen.findByText("Todavía no registras cuentas");

    await persona.click(screen.getByRole("button", { name: "Nueva cuenta" }));
    const modal = within(await screen.findByRole("dialog"));
    await persona.click(modal.getByRole("radio", { name: "Ahorro" }));
    expect(modal.queryByLabelText(/Es mi cuenta principal/)).toBe(null);
    await persona.type(modal.getByLabelText(/Nombre/), "Cajita Ejemplo");
    await persona.type(modal.getByLabelText(/Banco/), "Banco Ficticio");
    await persona.type(modal.getByLabelText(/Saldo actual/), "0");
    await persona.type(modal.getByLabelText(/Tasa anual/), "13");
    await persona.click(modal.getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(crear).toHaveBeenCalled());
    expect(crear).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: "ahorro",
        tasa_anual_bps: 1_300,
        periodicidad_abono: "diario",
        principal: false,
      }),
    );
  });
});

/** Abre el registro del rendimiento de la cajita y espera a que llegue el cálculo. */
async function abrirCotejo() {
  listar.mockResolvedValue([CAJITA]);
  resumen.mockResolvedValue(RESUMEN);
  generadoHasta.mockResolvedValue(GENERADO);
  const persona = usuario.setup();
  montar();
  await screen.findByRole("heading", { level: 2, name: "Cajita Ejemplo" });
  await persona.click(await screen.findByRole("button", { name: /registrar rendimiento/i }));
  await screen.findByText("$26.78");
  return persona;
}

describe("el rendimiento de una cuenta de ahorro", () => {
  it("la tarjeta enseña la tasa y lo ganado desde el último registro", async () => {
    listar.mockResolvedValue([CAJITA]);
    resumen.mockResolvedValue(RESUMEN);
    montar();
    await screen.findByRole("heading", { level: 2, name: "Cajita Ejemplo" });

    const tarjeta = tarjetaDe("Cajita Ejemplo");
    expect(await tarjeta.findByText(/13.00 % anual/)).toBeTruthy();
    expect(tarjeta.getByText(/\+ \$25\.77/)).toBeTruthy();
  });

  it("no ofrece cotejar cuando el corte ya está al día", async () => {
    listar.mockResolvedValue([CAJITA]);
    resumen.mockResolvedValue({
      ...RESUMEN,
      cajas: [{ ...CAJA_DIARIA, ultimo_rendimiento: "2026-08-18" }],
    });
    const persona = usuario.setup();
    montar();
    await screen.findByRole("heading", { level: 2, name: "Cajita Ejemplo" });
    await persona.click(await screen.findByRole("button", { name: /registrar rendimiento/i }));

    const modal = within(await screen.findByRole("dialog"));
    expect(modal.getByText(/a partir de mañana/i)).toBeTruthy();
    expect(modal.queryByRole("button", { name: /registrar como ingreso/i })).toBe(null);
    expect(generadoHasta).not.toHaveBeenCalled();
  });

  it("propone lo calculado y enseña el bruto y el ISR por separado", async () => {
    await abrirCotejo();

    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByText("$26.78")).toBeTruthy();
    expect(modal.getByText("−$1.01")).toBeTruthy();
    expect(modal.getByText("$25.77")).toBeTruthy();
    expect(screen.getByDisplayValue("25.77")).toBeTruthy();
  });

  it("manda lo que escribió el usuario, no lo calculado", async () => {
    const persona = await abrirCotejo();
    confirmarRendimiento.mockResolvedValue(CAJA_DIARIA);

    const campo = screen.getByDisplayValue("25.77");
    await persona.clear(campo);
    await persona.type(campo, "24.10");
    await persona.click(screen.getByRole("button", { name: /registrar como ingreso/i }));

    await waitFor(() =>
      expect(confirmarRendimiento).toHaveBeenCalledWith(7, {
        fecha: "2026-08-18",
        monto_centavos: 2_410,
      }),
    );
    expect(await screen.findByText("Rendimiento de $24.10 registrado en Cajita Ejemplo")).toBeTruthy();
  });

  it("manda lo calculado cuando el usuario no toca el campo", async () => {
    const persona = await abrirCotejo();
    confirmarRendimiento.mockResolvedValue(CAJA_DIARIA);

    await persona.click(screen.getByRole("button", { name: /registrar como ingreso/i }));

    await waitFor(() =>
      expect(confirmarRendimiento).toHaveBeenCalledWith(7, {
        fecha: "2026-08-18",
        monto_centavos: 2_577,
      }),
    );
  });

  it("recalcula y manda lo calculado de la fecha nueva", async () => {
    const persona = await abrirCotejo();
    generadoHasta.mockResolvedValue({
      ...GENERADO,
      fecha: "2026-08-16",
      bruto_centavos: 1_786,
      isr_centavos: 67,
      neto_centavos: 1_719,
    });
    confirmarRendimiento.mockResolvedValue(CAJA_DIARIA);

    const fecha = within(screen.getByRole("dialog")).getByLabelText(/Generado hasta/);
    await persona.clear(fecha);
    await persona.type(fecha, "2026-08-16");
    await waitFor(() => expect(screen.getByDisplayValue("17.19")).toBeTruthy());
    expect(generadoHasta).toHaveBeenLastCalledWith(7, "2026-08-16");

    await persona.click(screen.getByRole("button", { name: /registrar como ingreso/i }));
    await waitFor(() =>
      expect(confirmarRendimiento).toHaveBeenCalledWith(7, {
        fecha: "2026-08-16",
        monto_centavos: 1_719,
      }),
    );
  });

  it("registra un rendimiento pendiente con el monto ajustado", async () => {
    listar.mockResolvedValue([CAJITA]);
    resumen.mockResolvedValue({
      ...RESUMEN,
      pendientes: [{ ...GENERADO, fecha: "2026-07-31" }],
    });
    confirmarRendimiento.mockResolvedValue(CAJA_DIARIA);
    const persona = usuario.setup();
    const { invalidar } = montar();
    await persona.click(await screen.findByRole("button", { name: "Registrar" }));
    const modal = within(await screen.findByRole("dialog", { name: "Registrar el rendimiento" }));
    const campo = modal.getByLabelText(/Rendimiento que te abonaron/);
    await persona.clear(campo);
    await persona.type(campo, "25");
    await persona.click(modal.getByRole("button", { name: "Registrar como ingreso" }));

    await waitFor(() =>
      expect(confirmarRendimiento).toHaveBeenCalledWith(7, {
        fecha: "2026-07-31",
        monto_centavos: 2_500,
      }),
    );
    expect(await screen.findByText("Rendimiento de $25.00 registrado en Cajita Ejemplo")).toBeTruthy();
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["cuentas"] });
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
  });
});
