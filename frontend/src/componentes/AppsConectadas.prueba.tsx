// @vitest-environment jsdom

/** El panel «Apps conectadas» de Ajustes: quién tiene acceso, qué hizo y cómo quitárselo. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActividadMcp, Conexion } from "../tipos";

const lista = vi.fn<() => Promise<Conexion[]>>();
const revocar = vi.fn<(grant: string) => Promise<void>>();
const actividad = vi.fn<() => Promise<ActividadMcp[]>>();

vi.mock("../api/conexiones", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../api/conexiones")>()),
  conexionesApi: {
    lista: () => lista(),
    revocar: (grant: string) => revocar(grant),
    actividad: () => actividad(),
  },
}));

import { DIRECCION_MCP } from "../api/conexiones";
import { AppsConectadas } from "./AppsConectadas";

const CLAUDE: Conexion = {
  grant_id: "grant-1",
  cliente: "Claude Ejemplo",
  permisos: ["gastos:leer", "gastos:escribir"],
  creada_en: "2026-12-10T18:00:00+00:00",
  ultimo_uso: "2026-12-15T05:30:00+00:00",
};
const FILA: ActividadMcp = {
  creada_en: "2026-12-15T18:05:00+00:00",
  cliente: "Claude Ejemplo",
  herramienta: "registrar_gasto",
  metodo: "POST",
  tipo: "gasto",
  registro_id: 42,
};

function abrir() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidar = vi.spyOn(cliente, "invalidateQueries");
  render(
    <QueryClientProvider client={cliente}>
      <AppsConectadas />
    </QueryClientProvider>,
  );
  return { invalidar };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Apps conectadas", () => {
  it("lista cada app con sus permisos y su último uso", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    abrir();

    const elemento = (await screen.findByText("Claude Ejemplo", { selector: "li *" })).closest("li") as HTMLElement;
    expect(within(elemento).getByText("Consultar")).toBeTruthy();
    expect(within(elemento).getByText("Escribir")).toBeTruthy();
    expect(within(elemento).queryByText("Borrar")).toBeNull();
    expect(within(elemento).getByText(/14\/12\/2026 23:30/)).toBeTruthy();
    expect(within(elemento).getByText(/10\/12\/2026 12:00/)).toBeTruthy();
  });

  it("sin conexiones explica cómo conectar una app", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([]);
    abrir();

    expect(await screen.findByText(/Ninguna app tiene acceso/)).toBeTruthy();
    expect(screen.getByText(DIRECCION_MCP)).toBeTruthy();
    expect(screen.getByText(/Todavía no hay actividad/)).toBeTruthy();
  });

  it("Revocar pide confirmación con el nombre de la app y, al confirmar, quita el acceso y recarga", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    revocar.mockResolvedValue(undefined);
    const { invalidar } = abrir();

    await usuario.click(await screen.findByRole("button", { name: "Revocar el acceso de «Claude Ejemplo»" }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText(/«Claude Ejemplo»/)).toBeTruthy();
    expect(revocar).not.toHaveBeenCalled();

    await usuario.click(within(dialogo).getByRole("button", { name: "Revocar acceso" }));
    await waitFor(() => expect(revocar).toHaveBeenCalledWith("grant-1"));
    await waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["conexiones"] })),
    );
  });

  it("cancelar la confirmación no revoca", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    abrir();

    await usuario.click(await screen.findByRole("button", { name: "Revocar el acceso de «Claude Ejemplo»" }));
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(revocar).not.toHaveBeenCalled();
  });

  it("Copiar dirección escribe la dirección exacta en el portapapeles", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([]);
    const escribirTexto = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: escribirTexto }, configurable: true });
    abrir();

    await usuario.click(await screen.findByRole("button", { name: "Copiar dirección" }));
    expect(escribirTexto).toHaveBeenCalledWith("https://mcp-gastos.raulperod.com/mcp");
    expect(await screen.findByText("Dirección copiada")).toBeTruthy();
  });

  it("la actividad muestra herramienta, tipo, fecha, hora y el id solo como dato secundario", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([
      FILA,
      { ...FILA, herramienta: "abonar_credito", tipo: "abono_credito", metodo: "POST", registro_id: 7 },
      { ...FILA, herramienta: "borrar_gasto", metodo: "DELETE", registro_id: null },
    ]);
    abrir();

    const filas = await screen.findAllByRole("row", { name: /Claude Ejemplo/ });
    expect(filas).toHaveLength(3);
    expect(within(filas[0]).getByText("registrar_gasto")).toBeTruthy();
    expect(within(filas[0]).getByText("gasto")).toBeTruthy();
    expect(within(filas[0]).getByText("15/12/2026 12:05")).toBeTruthy();
    expect(within(filas[0]).getByText("Registró")).toBeTruthy();
    expect(within(filas[1]).getByText("abono_credito")).toBeTruthy();
    expect(within(filas[2]).getByText("Borró")).toBeTruthy();
    // Nunca se presenta el id como «registro creado».
    expect(screen.queryByText(/registro creado/i)).toBeNull();
    expect(within(filas[0]).getByText("Ref. 42")).toBeTruthy();
  });

  it("si falla la consulta de la lista ofrece reintentar", async () => {
    lista.mockRejectedValue(new Error("No se pudo cargar"));
    actividad.mockResolvedValue([]);
    abrir();
    expect(await screen.findByRole("button", { name: "Intentar de nuevo" })).toBeTruthy();
  });
});
