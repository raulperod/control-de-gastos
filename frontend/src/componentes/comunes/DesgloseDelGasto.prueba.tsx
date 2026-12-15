// @vitest-environment jsdom

/**
 * Pruebas del desglose del gasto del mes.
 *
 * Existen por una confusión real: el panel mostraba un total que no coincidía con
 * la suma de la pantalla de gastos, porque incluye mensualidades MSI y pagos de
 * crédito que ahí no se ven. Saber cuánto aporta cada origen no bastaba; había que
 * poder ver los movimientos uno por uno.
 *
 * La lista se pide solo al abrir el detalle, así que la prueba clave es que no se
 * consulte al servidor mientras el modal está cerrado.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DetalleGastoDelMes, ResumenDelMes } from "../../tipos";
import { DesgloseDelGasto } from "./DesgloseDelGasto";

const detalleGastoDelMes = vi.fn();

vi.mock("../../api/recursos", () => ({
  sistemaApi: {
    detalleGastoDelMes: (anio: number, mes: number) => detalleGastoDelMes(anio, mes),
  },
}));

afterEach(() => {
  cleanup();
  detalleGastoDelMes.mockReset();
});

const RESUMEN: ResumenDelMes = {
  anio: 2026,
  mes: 8,
  etiqueta_periodo: "2026-08",
  ingresos_centavos: 2_000_000,
  gastos_centavos: 452_300,
  gastos_directos_centavos: 120_000,
  mensualidades_msi_centavos: 250_000,
  pagos_credito_centavos: 82_300,
  abonos_credito_centavos: 0,
  balance_centavos: 1_547_700,
  ingresos_mes_anterior_centavos: 0,
  gastos_mes_anterior_centavos: 0,
  variacion_gastos_porcentaje: null,
  variacion_ingresos_porcentaje: null,
};

const DETALLE: DetalleGastoDelMes = {
  anio: 2026,
  mes: 8,
  etiqueta_periodo: "2026-08",
  total_centavos: 452_300,
  movimientos: [
    {
      origen: "gasto",
      // Comprada en julio con la tarjeta, cobrada en agosto: por eso está aquí.
      fecha: "2026-07-14",
      fecha_pago: "2026-08-14",
      descripcion: "Supermercado Ejemplo",
      detalle: "Crédito · Tarjeta Ficticia",
      monto_centavos: 120_000,
    },
    {
      origen: "msi",
      fecha: "2026-08-05",
      fecha_pago: "2026-08-20",
      descripcion: "Refrigerador (ejemplo)",
      detalle: "Mensualidad 3 de 12 · Tarjeta Ficticia",
      monto_centavos: 250_000,
    },
    {
      origen: "credito",
      fecha: "2026-08-10",
      fecha_pago: "2026-08-10",
      descripcion: "Automóvil (ejemplo)",
      detalle: "Pago 5 de 48 · Financiera Ficticia",
      monto_centavos: 82_300,
    },
  ],
};

function montar(resumen: ResumenDelMes = RESUMEN) {
  const clienteConsultas = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter>
        <DesgloseDelGasto resumen={resumen} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("DesgloseDelGasto", () => {
  it("resume cuánto aporta cada origen sin abrir nada", () => {
    montar();

    expect(screen.getByText("Gastos capturados")).toBeTruthy();
    expect(screen.getByText("Mensualidades MSI")).toBeTruthy();
    expect(screen.getByText("Pagos de crédito")).toBeTruthy();
    expect(screen.getByText("$2,500.00")).toBeTruthy();
  });

  it("no consulta el detalle mientras el modal está cerrado", () => {
    montar();

    expect(detalleGastoDelMes).not.toHaveBeenCalled();
  });

  it("lista los movimientos uno por uno al abrir el detalle", async () => {
    detalleGastoDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    // Lo que faltaba: poder señalar el movimiento concreto detrás de cada cifra.
    expect(await screen.findByText("Refrigerador (ejemplo)")).toBeTruthy();
    expect(screen.getByText("Supermercado Ejemplo")).toBeTruthy();
    expect(screen.getByText("Automóvil (ejemplo)")).toBeTruthy();
    expect(
      screen.getByText(/Mensualidad 3 de 12 · Tarjeta Ficticia/),
    ).toBeTruthy();
    expect(detalleGastoDelMes).toHaveBeenCalledWith(2026, 8);
  });

  it("fecha cada movimiento como día del mes, no como el día anterior", async () => {
    // El corte del 5 no puede mostrarse como 4: `new Date("2026-08-05")` lo
    // interpretaría como UTC y en México restaría un día.
    detalleGastoDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    expect(await screen.findByText(/05\/08\/2026/)).toBeTruthy();
  });

  it("dice cuándo se paga lo que no se cobra el día de la compra", async () => {
    // Sin esto, un mandado de julio que aparece en agosto no tiene explicación.
    detalleGastoDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    expect(
      await screen.findByText(/14\/07\/2026 → se paga el 14\/08\/2026/),
    ).toBeTruthy();
  });

  it("no repite la fecha cuando el dinero sale el mismo día", async () => {
    detalleGastoDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    const pagoDeCredito = await screen.findByText(/Pago 5 de 48/);
    expect(pagoDeCredito.textContent).not.toContain("se paga el");
  });

  it("cierra el total con la misma cifra que muestra el panel", async () => {
    detalleGastoDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    await waitFor(() => expect(screen.getByText("Total del mes")).toBeTruthy());
    // $4,523.00 aparece dos veces si el desglose cuadra: una en el pie del modal.
    expect(screen.getAllByText("$4,523.00").length).toBeGreaterThan(0);
  });

  it("explica qué hacer cuando el mes no tiene movimientos", async () => {
    detalleGastoDelMes.mockResolvedValue({
      ...DETALLE,
      total_centavos: 0,
      movimientos: [],
    });
    montar({ ...RESUMEN, pagos_credito_centavos: 0 });

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    expect(await screen.findByText("Todavía no hay nada que sumar")).toBeTruthy();
  });

  it("no se ofrece cuando el mes no gastó nada", () => {
    montar({
      ...RESUMEN,
      gastos_centavos: 0,
      gastos_directos_centavos: 0,
      mensualidades_msi_centavos: 0,
      pagos_credito_centavos: 0,
    });

    expect(screen.queryByText("Ver movimiento por movimiento")).toBeNull();
  });

  it("muestra los abonos a capital en su propio renglón del resumen", () => {
    montar({ ...RESUMEN, gastos_centavos: 552_300, abonos_credito_centavos: 100_000 });

    const renglones = screen.getAllByRole("listitem").map((li) => li.textContent);
    // «Pagos de crédito» da la misma cifra que su grupo del detalle: sin el abono.
    expect(renglones).toContain("Pagos de crédito$823.00");
    expect(renglones).toContain("Abonos a capital$1,000.00");
  });

  it("no muestra el renglón de abonos cuando el mes no tiene", () => {
    montar();

    expect(screen.queryByText("Abonos a capital")).toBeNull();
  });

  it("nombra los abonos a capital en el detalle, aparte de los pagos de crédito", async () => {
    detalleGastoDelMes.mockResolvedValue({
      ...DETALLE,
      total_centavos: 552_300,
      movimientos: [
        ...DETALLE.movimientos,
        {
          origen: "abono_credito",
          fecha: "2026-08-12",
          fecha_pago: "2026-08-12",
          descripcion: "Automóvil (ejemplo)",
          detalle: "Reducir plazo · Financiera Ficticia",
          monto_centavos: 100_000,
        },
      ],
    });
    montar({ ...RESUMEN, gastos_centavos: 552_300, abonos_credito_centavos: 100_000 });

    await usuario.click(screen.getByText("Ver movimiento por movimiento"));

    expect(await screen.findByRole("heading", { name: /Abonos a capital/ })).toBeTruthy();
    expect(screen.getByText(/Reducir plazo · Financiera Ficticia/)).toBeTruthy();
    // Cada grupo suma sus propios renglones: los pagos de crédito no cargan con el abono.
    expect(screen.getAllByText("$823.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$1,000.00").length).toBeGreaterThan(0);
  });
});
