// @vitest-environment jsdom

/** El panel «Apps conectadas» de Ajustes: quién tiene acceso, qué hizo y cómo quitárselo. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorApi } from "../api/cliente";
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

import { AppsConectadas } from "./AppsConectadas";

const DIRECCION_MCP = "https://mcp-gastos.ejemplo.com/mcp";

const CLAUDE: Conexion = {
  grant_id: "grant-1",
  cliente: "Claude Ejemplo",
  permisos: ["gastos:leer", "gastos:escribir"],
  creada_en: "2026-12-10T18:00:00+00:00",
  ultimo_uso: "2026-12-15T05:30:00+00:00",
};
const FILA: ActividadMcp = {
  id: 1,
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
  return { invalidar, cliente };
}

beforeEach(() => {
  // La fija scripts/desplegar.py al compilar para producción.
  vi.stubEnv("VITE_URL_MCP", DIRECCION_MCP);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("Apps conectadas", () => {
  it("lista cada app con sus permisos y su último uso", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    abrir();

    const elemento = (await screen.findByText("Claude Ejemplo", { selector: "li *" })).closest("li") as HTMLElement;
    // El mismo vocabulario que «Conectar una app».
    expect(within(elemento).getByText("Consultar")).toBeTruthy();
    expect(within(elemento).getByText("Capturar y editar")).toBeTruthy();
    expect(within(elemento).queryByText("Escribir")).toBeNull();
    expect(within(elemento).queryByText(/Borrar/)).toBeNull();
    expect(within(elemento).getByText(/14\/12\/2026 23:30/)).toBeTruthy();
    expect(within(elemento).getByText(/10\/12\/2026 12:00/)).toBeTruthy();
  });

  it("las insignias dicen que son permisos y borrar se marca irreversible con texto", async () => {
    lista.mockResolvedValue([{ ...CLAUDE, permisos: ["gastos:leer", "gastos:borrar"] }]);
    actividad.mockResolvedValue([]);
    abrir();

    const elemento = (await screen.findByText("Claude Ejemplo", { selector: "li *" })).closest("li") as HTMLElement;
    expect(within(elemento).getAllByText("Permiso:")).toHaveLength(2);
    expect(within(elemento).getByText("Borrar (irreversible)")).toBeTruthy();
  });

  it("el último uso se presenta como aproximado", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    abrir();

    const elemento = (await screen.findByText("Claude Ejemplo", { selector: "li *" })).closest("li") as HTMLElement;
    expect(within(elemento).getByText(/Último uso aprox\. el 14\/12\/2026 23:30/)).toBeTruthy();
    expect(screen.getByText(/se actualiza como mucho cada hora/)).toBeTruthy();
  });

  it("habla de «apps», no de «una IA», y avisa que los menús de Claude pueden cambiar", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([]);
    abrir();

    await screen.findByText(/Ninguna app tiene acceso/);
    expect(screen.queryByText(/\bIA\b/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Conectar una app" })).toBeTruthy();
    expect(screen.getByText(/Los nombres de los menús de Claude pueden variar/)).toBeTruthy();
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
    expect(within(dialogo).getByRole("heading", { name: "¿Revocar el acceso de «Claude Ejemplo»?" })).toBeTruthy();
    expect(revocar).not.toHaveBeenCalled();

    await usuario.click(within(dialogo).getByRole("button", { name: "Revocar acceso" }));
    await waitFor(() => expect(revocar).toHaveBeenCalledWith("grant-1"));
    await waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["conexiones"] })),
    );
    // El botón que tenía el foco desaparece con la conexión: el foco va al encabezado de la sección.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps conectadas" })),
    );
    // El aviso llega por una región `role="status"`, que el lector de pantalla anuncia.
    expect(screen.getByText("Se quitó el acceso de «Claude Ejemplo».").closest('[role="status"]')).toBeTruthy();
  });

  it("si revocar falla, el error se muestra dentro del diálogo y no se cierra", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    revocar.mockRejectedValue(new ErrorApi("No se pudo completar; intenta de nuevo en un momento.", 503));
    abrir();

    await usuario.click(await screen.findByRole("button", { name: "Revocar el acceso de «Claude Ejemplo»" }));
    const dialogo = await screen.findByRole("dialog");
    await usuario.click(within(dialogo).getByRole("button", { name: "Revocar acceso" }));

    expect((await within(dialogo).findByRole("alert")).textContent).toBe(
      "No se pudo completar; intenta de nuevo en un momento.",
    );
    expect(screen.getByRole("dialog")).toBe(dialogo);
  });

  it("si la conexión ya no existía (404), cierra el diálogo, lo dice y recarga la lista", async () => {
    lista.mockResolvedValue([CLAUDE]);
    actividad.mockResolvedValue([]);
    revocar.mockRejectedValue(new ErrorApi("La conexión no existe.", 404));
    const { invalidar } = abrir();

    await usuario.click(await screen.findByRole("button", { name: "Revocar el acceso de «Claude Ejemplo»" }));
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revocar acceso" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(invalidar).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["conexiones"] }));
    expect(screen.getByText("«Claude Ejemplo» ya no tenía acceso.").closest('[role="status"]')).toBeTruthy();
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
    expect(escribirTexto).toHaveBeenCalledWith(DIRECCION_MCP);
    expect(await screen.findByText("Dirección copiada")).toBeTruthy();
  });

  it("sin VITE_URL_MCP (desarrollo local) no muestra una dirección inventada ni el botón de copiar", async () => {
    vi.stubEnv("VITE_URL_MCP", "");
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([]);
    abrir();

    expect(await screen.findByText(/La dirección del servidor MCP se fija al publicar/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copiar dirección" })).toBeNull();
    expect(screen.queryByText(/https:\/\//)).toBeNull();
  });

  it("la actividad dice en español qué hizo cada app, en la tabla común con su título", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([
      FILA,
      { ...FILA, id: 2, herramienta: "abonar_a_credito", tipo: "credito", metodo: "POST", registro_id: 7 },
      { ...FILA, id: 3, herramienta: "eliminar", tipo: "meta", metodo: "DELETE", registro_id: null },
    ]);
    abrir();

    const tabla = await screen.findByRole("table", { name: "Actividad de las apps conectadas" });
    expect(within(tabla).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Fecha", "App", "Qué hizo"]);
    const filas = within(tabla).getAllByRole("row", { name: /Claude Ejemplo/ });
    expect(filas).toHaveLength(3);
    expect(filas[0].textContent).toContain("Registró un gasto");
    expect(within(filas[0]).getByText("15/12/2026 12:05")).toBeTruthy();
    expect(filas[1].textContent).toContain("Abonó a un crédito");
    expect(filas[2].textContent).toContain("Borró una meta");
    // «Borró» va en una insignia con texto, no solo en color.
    expect(within(filas[2]).getByText("Borró").className).toContain("bg-atencion-suave");
    // Sin nombres técnicos de herramientas ni tipos.
    expect(screen.queryByText("registrar_gasto")).toBeNull();
    expect(screen.queryByText(/registro creado/i)).toBeNull();
    expect(within(filas[0]).getByText("Ref. 42")).toBeTruthy();
  });

  it("el contenedor de la tabla de actividad se puede recorrer con el teclado si se desborda", async () => {
    // jsdom no hace diseño: se simula una tabla más ancha que la ventana.
    const ancho = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
    const visible = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([FILA]);
    abrir();

    const region = await screen.findByRole("region", { name: "Actividad de las apps conectadas" });
    expect(region.getAttribute("tabindex")).toBe("0");
    ancho.mockRestore();
    visible.mockRestore();
  });

  it("una fila de actividad conserva su nodo cuando llega otra más reciente arriba (clave por id)", async () => {
    lista.mockResolvedValue([]);
    actividad.mockResolvedValue([FILA]);
    const { cliente } = abrir();
    const tabla = await screen.findByRole("table", { name: "Actividad de las apps conectadas" });
    const antes = within(tabla).getByRole("row", { name: /Registró un gasto/ });

    const nueva: ActividadMcp = {
      ...FILA,
      id: 2,
      creada_en: "2026-12-15T18:06:00+00:00",
      herramienta: "eliminar",
      tipo: "meta",
      metodo: "DELETE",
      registro_id: null,
    };
    actividad.mockResolvedValue([nueva, FILA]);
    await cliente.refetchQueries();
    await waitFor(() => expect(within(tabla).getAllByRole("row", { name: /Claude Ejemplo/ })).toHaveLength(2));
    expect(within(tabla).getByRole("row", { name: /Registró un gasto/ })).toBe(antes);
  });

  it("si falla la consulta de la lista ofrece reintentar", async () => {
    lista.mockRejectedValue(new Error("No se pudo cargar"));
    actividad.mockResolvedValue([]);
    abrir();
    expect(await screen.findByRole("button", { name: "Intentar de nuevo" })).toBeTruthy();
  });
});
