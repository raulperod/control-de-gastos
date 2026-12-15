// @vitest-environment jsdom

/**
 * Pruebas de «Pagos sin registrar» en el Panel.
 *
 * Que pasara la fecha de pago no quiere decir que se deba: casi siempre ya se pagó
 * en el banco y falta registrarlo. El Panel lo dice así, en un renglón por tarjeta
 * o crédito y con tope, para que 23 cortes de una tarjeta no llenen la pantalla.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Dashboard, PagoCreditoProximo, PagoProximo, ResumenTarjeta } from "../tipos";
import { formatearMoneda } from "../utilidades/moneda";
import Panel from "./Panel";

const dashboard = vi.fn();

vi.mock("../api/recursos", () => ({
  CLAVE_RESPALDO: ["respaldo"],
  sistemaApi: { dashboard: () => dashboard() },
  respaldoApi: { posponer: async () => ({}) },
}));

// Las gráficas y los desgloses no son lo que se prueba aquí, y las gráficas
// necesitan medir el DOM, cosa que jsdom no hace.
vi.mock("../componentes/graficas/GraficaReparto", () => ({ GraficaReparto: () => null }));
vi.mock("../componentes/graficas/GraficaEvolucion", () => ({
  GraficaEvolucion: () => null,
}));
vi.mock("../componentes/graficas/GraficaCompromisos", () => ({
  GraficaCompromisos: () => null,
}));
vi.mock("../componentes/comunes/DesgloseDelGasto", () => ({ DesgloseDelGasto: () => null }));
vi.mock("../componentes/comunes/DesgloseDelIngreso", () => ({
  DesgloseDelIngreso: () => null,
}));

afterEach(() => {
  cleanup();
  dashboard.mockReset();
});

const HOY = "2026-11-09";

function corte(
  tarjetaId: number,
  alias: string,
  fechaCorte: string,
  montoCentavos: number,
): PagoProximo {
  return {
    tarjeta_id: tarjetaId,
    tarjeta_alias: alias,
    color: "#336699",
    fecha_limite_pago: fechaCorte.replace(/-05$/, "-25"),
    dias_restantes: -15,
    monto_centavos: montoCentavos,
    es_saldo_anterior: true,
    fecha_corte: fechaCorte,
    vencido: true,
  };
}

function pagoCredito(
  creditoId: number,
  descripcion: string,
  numero: number,
  fecha: string,
  { porNomina = false, diasRestantes = -10 } = {},
): PagoCreditoProximo {
  return {
    credito_id: creditoId,
    descripcion,
    institucion: "Banco Ficticio",
    numero,
    num_pagos: 24,
    fecha_programada: fecha,
    dias_restantes: diasRestantes,
    monto_centavos: 150_000,
    descuenta_de_nomina: porNomina,
  };
}

/** 23 cortes de «Tarjeta Dos», de diciembre de 2024 a octubre de 2026. */
const CORTES_TARJETA_DOS = Array.from({ length: 23 }, (_, indice) => {
  const mes = 11 + indice;
  const anio = 2024 + Math.floor(mes / 12);
  const mesDelAnio = (mes % 12) + 1;
  return corte(2, "Tarjeta Dos", `${anio}-${String(mesDelAnio).padStart(2, "0")}-05`, 10_000);
});

function panelCon(
  pagosTarjetas: PagoProximo[],
  pagosCreditos: PagoCreditoProximo[] = [],
): Dashboard {
  return {
    hoy: HOY,
    cuentas: [],
    dinero_disponible_centavos: 0,
    resumen: {
      anio: 2026,
      mes: 11,
      etiqueta_periodo: "noviembre 2026",
      ingresos_centavos: 3_000_000,
      gastos_centavos: 1_000_000,
      gastos_directos_centavos: 1_000_000,
      mensualidades_msi_centavos: 0,
      pagos_credito_centavos: 0,
      abonos_credito_centavos: 0,
      balance_centavos: 2_000_000,
      ingresos_mes_anterior_centavos: 3_000_000,
      gastos_mes_anterior_centavos: 1_000_000,
      variacion_gastos_porcentaje: 0,
      variacion_ingresos_porcentaje: 0,
    },
    gastos_por_etiqueta: [],
    evolucion: [],
    tarjetas: [],
    pagos_proximos: pagosTarjetas,
    pagos_creditos_proximos: pagosCreditos,
    compromisos_msi: [],
    compromisos_creditos: [],
    aviso_respaldo: {
      ultimo_respaldo: HOY,
      dias_desde_el_ultimo: 0,
      aviso_activo: true,
      pospuesto_hasta: null,
      toca_recordar: false,
    },
    creditos: [],
    ingresos_pendientes: [],
    gastos_pendientes: [],
    presupuestos_criticos: [],
    metas: [],
  };
}

/** Siete grupos: «Tarjeta Dos» con 23 cortes, cinco tarjetas más y un crédito. */
const SIETE_GRUPOS = panelCon(
  [
    ...CORTES_TARJETA_DOS,
    corte(11, "Tarjeta Once", "2026-01-05", 20_000),
    corte(12, "Tarjeta Doce", "2026-02-05", 20_000),
    corte(13, "Tarjeta Trece", "2026-03-05", 20_000),
    corte(14, "Tarjeta Catorce", "2026-04-05", 20_000),
    corte(15, "Tarjeta Quince", "2026-05-05", 20_000),
  ],
  [pagoCredito(4, "Crédito Ejemplo", 3, "2026-10-15")],
);

async function mostrarPanel(datos: Dashboard) {
  dashboard.mockResolvedValue(datos);
  const clienteConsultas = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter>
        <Panel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.findByRole("region", { name: "Pagos sin registrar" });
}

describe("Pagos sin registrar en el Panel", () => {
  it("con siete grupos muestra cinco y despliega los dos restantes", async () => {
    const bloque = await mostrarPanel(SIETE_GRUPOS);

    expect(within(bloque).getAllByRole("listitem")).toHaveLength(5);

    await usuario.click(within(bloque).getByRole("button", { name: "Ver los 2 restantes" }));

    expect(within(bloque).getAllByRole("listitem")).toHaveLength(7);
    expect(within(bloque).queryByRole("button", { name: /restantes/ })).toBeNull();
  });

  it("la columna que lo contiene puede encogerse para que el nombre largo se trunque", async () => {
    // Una cuadrícula sin plantilla de columnas usa `auto`, cuyo mínimo es el
    // contenido: un nombre largo ensanchaba la tarjeta más allá de la pantalla.
    const bloque = await mostrarPanel(SIETE_GRUPOS);
    const cuadricula = bloque.closest(".grid");
    expect(cuadricula?.className).toContain("grid-cols-1");
    const interna = screen.getByRole("heading", { name: "Este mes" }).closest(".grid");
    expect(interna?.className).toContain("grid-cols-1");
  });

  it("con exactamente cinco grupos no ofrece ver más", async () => {
    const bloque = await mostrarPanel(
      panelCon([
        corte(11, "Tarjeta Once", "2026-01-05", 20_000),
        corte(12, "Tarjeta Doce", "2026-02-05", 20_000),
        corte(13, "Tarjeta Trece", "2026-03-05", 20_000),
        corte(14, "Tarjeta Catorce", "2026-04-05", 20_000),
        corte(15, "Tarjeta Quince", "2026-05-05", 20_000),
      ]),
    );

    expect(within(bloque).getAllByRole("listitem")).toHaveLength(5);
    expect(within(bloque).queryByRole("button")).toBeNull();
  });

  it("dice cuántos cortes tiene sin registrar cada tarjeta y lleva a su detalle", async () => {
    const bloque = await mostrarPanel(SIETE_GRUPOS);

    const renglon = within(bloque).getByRole("link", {
      name: /Tarjeta Dos · 23 cortes sin registrar/,
    });
    expect(renglon.getAttribute("href")).toBe("/tarjetas/2");
    expect(renglon.textContent).toContain(formatearMoneda(23 * 10_000));
    expect(renglon.textContent).toContain("Pasó la fecha de pago el 25/12/2024");
  });

  it("deja fuera los créditos que se descuentan de nómina", async () => {
    await mostrarPanel(
      panelCon(
        [corte(11, "Tarjeta Once", "2026-01-05", 20_000)],
        [pagoCredito(8, "Crédito de Nómina Ejemplo", 2, "2026-10-30", { porNomina: true })],
      ),
    );

    const bloque = screen.getByRole("region", { name: "Pagos sin registrar" });
    expect(within(bloque).queryByText(/Crédito de Nómina Ejemplo/)).toBeNull();
  });

  it("el resumen del mes habla de pagos sin registrar, no de vencidos", async () => {
    await mostrarPanel(SIETE_GRUPOS);

    const total = 23 * 10_000 + 5 * 20_000 + 150_000;
    const frase = screen.getByText(/Vas ahorrando este mes/);
    expect(frase.textContent).toContain(
      `Además hay ${formatearMoneda(total)} en pagos sin registrar.`,
    );
    expect(frase.textContent).not.toMatch(/vencid/i);
    expect(document.body.textContent).not.toMatch(/vencid/i);
  });
});

describe("Presupuestos vacíos en el Panel", () => {
  it("el enlace se llama como el botón de la página: «Editar presupuestos»", async () => {
    dashboard.mockResolvedValue(panelCon([]));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Panel />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("link", { name: "Editar presupuestos" })).toBeTruthy();
    expect(screen.queryByText("Definir presupuestos")).toBeNull();
  });
});

describe("Vencimiento próximo en el renglón de tarjeta", () => {
  function tarjetaQueVenceEn(dias: number): ResumenTarjeta {
    return {
      tarjeta: { id: 7, alias: "Tarjeta Siete", banco: "Banco Ficticio", color: "#336699" },
      saldo_vencido_centavos: 0,
      saldo_anterior_vencido: false,
      proximo_pago_centavos: 80_000,
      proximo_pago_fecha: "2026-11-12",
      proximo_pago_dias: dias,
      nivel_alerta: "normal",
      porcentaje_utilizacion: 10,
    } as unknown as ResumenTarjeta;
  }

  async function mostrar(dias: number) {
    dashboard.mockResolvedValue({ ...panelCon([]), tarjetas: [tarjetaQueVenceEn(dias)] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Panel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Tarjeta Siete");
  }

  it("muestra «Vence en 3 días» junto a la tarjeta", async () => {
    await mostrar(3);
    expect(screen.getByText("Vence en 3 días")).toBeTruthy();
  });

  it("no lo muestra con 6 días", async () => {
    await mostrar(6);
    expect(screen.queryByText(/^Vence/)).toBeNull();
  });
});

describe("Dinero disponible en el Panel", () => {
  function montarPanel(datos: Dashboard) {
    dashboard.mockResolvedValue(datos);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Panel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("muestra el total y el saldo de cada cuenta, y lleva a Cuentas", async () => {
    montarPanel({
      ...panelCon([]),
      dinero_disponible_centavos: 1_280_000,
      cuentas: [
        { id: 1, nombre: "Nómina Ficticia", tipo: "debito", color: "#007aff", saldo_centavos: 1_250_000 },
        { id: 2, nombre: "Efectivo", tipo: "efectivo", color: "#5856d6", saldo_centavos: 30_000 },
      ],
    });

    const tarjeta = await screen.findByRole("region", { name: "Dinero disponible" });
    expect(within(tarjeta).getByText("$12,800.00")).toBeTruthy();
    expect(within(tarjeta).getByText("Nómina Ficticia")).toBeTruthy();
    expect(within(tarjeta).getByText("$12,500.00")).toBeTruthy();
    expect(within(tarjeta).getByText("$300.00")).toBeTruthy();
    expect(within(tarjeta).getByRole("link", { name: /cuentas/i }).getAttribute("href")).toBe(
      "/cuentas",
    );
  });

  it("sin cuentas no aparece", async () => {
    montarPanel(panelCon([]));

    await screen.findByRole("link", { name: "Editar presupuestos" });
    expect(screen.queryByRole("region", { name: "Dinero disponible" })).toBeNull();
    expect(screen.queryByText("Dinero disponible")).toBeNull();
  });
});

describe("Aviso de respaldo en el Panel", () => {
  it("aparece arriba cuando toca respaldar", async () => {
    const panel = panelCon([]);
    void mostrarPanel({
      ...panel,
      aviso_respaldo: { ...panel.aviso_respaldo, dias_desde_el_ultimo: 9, toca_recordar: true },
    });
    expect(await screen.findByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeTruthy();
  });

  it("no aparece si no toca", async () => {
    void mostrarPanel(panelCon([]));
    await screen.findByRole("heading", { name: "Resumen del mes" });
    expect(screen.queryByRole("heading", { name: "Haz un respaldo de tus datos" })).toBeNull();
  });
});
