// @vitest-environment jsdom

/**
 * Pruebas del desglose de ingresos del mes.
 *
 * Con dos nóminas de importe distinto, que es el caso normal, la cifra del panel no
 * se puede comprobar de cabeza. La lista tiene que enseñar cada quincena por
 * separado y cerrar en el mismo total.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DetalleIngresosDelMes, ResumenDelMes } from "../../tipos";
import { DesgloseDelIngreso } from "./DesgloseDelIngreso";

const detalleIngresosDelMes = vi.fn();

vi.mock("../../api/recursos", () => ({
  sistemaApi: {
    detalleIngresosDelMes: (anio: number, mes: number) =>
      detalleIngresosDelMes(anio, mes),
  },
}));

afterEach(() => {
  cleanup();
  detalleIngresosDelMes.mockReset();
});

const RESUMEN: ResumenDelMes = {
  anio: 2026,
  mes: 8,
  etiqueta_periodo: "2026-08",
  ingresos_centavos: 2_950_000,
  gastos_centavos: 0,
  gastos_directos_centavos: 0,
  mensualidades_msi_centavos: 0,
  pagos_credito_centavos: 0,
  abonos_credito_centavos: 0,
  balance_centavos: 2_950_000,
  ingresos_mes_anterior_centavos: 0,
  gastos_mes_anterior_centavos: 0,
  variacion_gastos_porcentaje: null,
  variacion_ingresos_porcentaje: null,
};

const DETALLE: DetalleIngresosDelMes = {
  anio: 2026,
  mes: 8,
  etiqueta_periodo: "2026-08",
  total_centavos: 2_950_000,
  movimientos: [
    {
      fecha: "2026-08-31",
      descripcion: "Nómina",
      detalle: "Nómina",
      monto_centavos: 1_450_000,
    },
    {
      fecha: "2026-08-20",
      descripcion: "Proyecto Ejemplo",
      detalle: "Trabajo extra",
      monto_centavos: 300_000,
    },
    {
      fecha: "2026-08-15",
      descripcion: "Nómina",
      detalle: "Nómina",
      monto_centavos: 1_200_000,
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
        <DesgloseDelIngreso resumen={resumen} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("DesgloseDelIngreso", () => {
  it("no consulta el detalle mientras el modal está cerrado", () => {
    montar();

    expect(detalleIngresosDelMes).not.toHaveBeenCalled();
  });

  it("lista cada quincena por separado, con su importe", async () => {
    detalleIngresosDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver de dónde vienen"));

    // Las dos nóminas son de importe distinto: sin verlas por separado, el total
    // del panel no se puede comprobar.
    expect(await screen.findByText("$14,500.00")).toBeTruthy();
    expect(screen.getByText("$12,000.00")).toBeTruthy();
    expect(screen.getByText("Proyecto Ejemplo")).toBeTruthy();
    expect(detalleIngresosDelMes).toHaveBeenCalledWith(2026, 8);
  });

  it("cierra con el total y cuántos ingresos lo forman", async () => {
    detalleIngresosDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver de dónde vienen"));

    expect(await screen.findByText("Total del mes (3)")).toBeTruthy();
    expect(screen.getByText("$29,500.00")).toBeTruthy();
  });

  it("no repite el tipo cuando es lo único que identifica al ingreso", async () => {
    detalleIngresosDelMes.mockResolvedValue(DETALLE);
    montar();

    await usuario.click(screen.getByText("Ver de dónde vienen"));

    // «Nómina · Nómina» sobraría; el trabajo extra sí gana con su tipo al lado.
    expect(await screen.findByText(/31\/08\/2026$/)).toBeTruthy();
    expect(screen.getByText(/20\/08\/2026 · Trabajo extra/)).toBeTruthy();
  });

  it("no se ofrece cuando el mes no tuvo ingresos", () => {
    montar({ ...RESUMEN, ingresos_centavos: 0 });

    expect(screen.queryByText("Ver de dónde vienen")).toBeNull();
  });
});
