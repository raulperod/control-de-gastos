// @vitest-environment jsdom

/**
 * Pruebas de la pantalla donde la persona acepta o rechaza que una app se conecte.
 *
 * La API y la sesión se sustituyen por falsos: lo que se prueba es lo que la
 * pantalla muestra, manda y en qué orden, no el Worker ni Supabase.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorApi } from "../api/cliente";
import type { SolicitudConexion } from "../tipos";

const verificarCodigo = vi.fn<(codigo: string) => Promise<string | null>>();
const solicitud = vi.fn<(id: string) => Promise<SolicitudConexion>>();
const aceptar = vi.fn<(id: string, permisos: string[]) => Promise<{ redireccion: string }>>();
const rechazar = vi.fn<(id: string) => Promise<{ redireccion: string }>>();

vi.mock("../sesion/contextoSesion", () => ({
  useSesion: () => ({
    estado: "con_sesion",
    correo: "ana@ejemplo.test",
    verificarCodigo: (codigo: string) => verificarCodigo(codigo),
  }),
}));

vi.mock("../api/conexiones", () => ({
  conexionesApi: {
    solicitud: (id: string) => solicitud(id),
    aceptar: (id: string, permisos: string[]) => aceptar(id, permisos),
    rechazar: (id: string) => rechazar(id),
  },
}));

import Conectar from "./Conectar";

const REDIRECCION = "https://cliente.ejemplo.test/volver?code=abc&state=xyz";
const SOLICITUD: SolicitudConexion = {
  id: "sol1",
  cliente: { nombre: "Asistente Ejemplo", redirect_uri: "https://cliente.ejemplo.test/oauth/volver" },
  permisos: ["gastos:leer", "gastos:escribir", "gastos:borrar"],
  vence_en: "2026-12-15T18:40:00Z",
};

const navegarFuera = vi.fn<(url: string) => void>();

function montar(ruta = "/conectar?solicitud=sol1") {
  const clienteConsultas = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter initialEntries={[ruta]}>
        <Conectar navegarFuera={navegarFuera} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const casilla = (nombre: RegExp) => screen.getByRole("checkbox", { name: nombre }) as HTMLInputElement;
const campoCodigo = () => screen.getByLabelText("Código de 6 dígitos") as HTMLInputElement;

beforeEach(() => {
  solicitud.mockResolvedValue(SOLICITUD);
  verificarCodigo.mockResolvedValue(null);
  aceptar.mockResolvedValue({ redireccion: REDIRECCION });
  rechazar.mockResolvedValue({ redireccion: "https://cliente.ejemplo.test/volver?error=access_denied" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Conectar una app", () => {
  it("muestra el nombre de la app, a dónde vuelve y el aviso en texto", async () => {
    montar();

    expect(await screen.findByText("Asistente Ejemplo")).toBeTruthy();
    expect(solicitud).toHaveBeenCalledWith("sol1");
    expect(screen.getByText("https://cliente.ejemplo.test/oauth/volver")).toBeTruthy();
    expect(screen.getByText("cliente.ejemplo.test")).toBeTruthy();
    expect(screen.getByText(/Revisa que sea la app que crees estar autorizando/)).toBeTruthy();
  });

  it("leer va marcado y fijo; escribir marcado y borrar desmarcado, los dos editables", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    expect(casilla(/Consultar/).checked).toBe(true);
    expect(casilla(/Consultar/).disabled).toBe(true);
    expect(casilla(/Capturar/).checked).toBe(true);
    expect(casilla(/Capturar/).disabled).toBe(false);
    expect(casilla(/Borrar/).checked).toBe(false);
    expect(casilla(/Borrar/).disabled).toBe(false);
  });

  it("solo muestra los permisos que la app pidió", async () => {
    solicitud.mockResolvedValue({ ...SOLICITUD, permisos: ["gastos:leer"] });
    montar();
    await screen.findByText("Asistente Ejemplo");

    expect(casilla(/Consultar/).checked).toBe(true);
    expect(screen.queryByRole("checkbox", { name: /Capturar/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /Borrar/ })).toBeNull();
  });

  it("«Aceptar» pide el código, lo verifica y después acepta con lo marcado y vuelve a la app", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");
    expect(screen.queryByLabelText("Código de 6 dígitos")).toBeNull();

    await usuario.click(casilla(/Capturar/));
    await usuario.click(casilla(/Borrar/));
    await usuario.click(screen.getByRole("button", { name: "Aceptar" }));
    expect(aceptar).not.toHaveBeenCalled();

    await usuario.type(campoCodigo(), "123456");

    await waitFor(() => expect(navegarFuera).toHaveBeenCalledWith(REDIRECCION));
    expect(verificarCodigo).toHaveBeenCalledWith("123456");
    expect(aceptar).toHaveBeenCalledWith("sol1", ["gastos:leer", "gastos:borrar"]);
    expect(verificarCodigo.mock.invocationCallOrder[0]).toBeLessThan(aceptar.mock.invocationCallOrder[0]);
  });

  it("un código erróneo muestra el error y no acepta", async () => {
    verificarCodigo.mockResolvedValue("El código no coincide.");
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Aceptar" }));
    await usuario.type(campoCodigo(), "123456");

    expect((await screen.findByRole("alert")).textContent).toBe("El código no coincide.");
    expect(aceptar).not.toHaveBeenCalled();
    expect(navegarFuera).not.toHaveBeenCalled();
    expect(campoCodigo().value).toBe("");
  });

  it("si el Worker rechaza la aceptación, lo dice y no vuelve a la app", async () => {
    aceptar.mockRejectedValue(new ErrorApi("Vuelve a escribir tu código.", 403));
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Aceptar" }));
    await usuario.type(campoCodigo(), "123456");

    expect((await screen.findByRole("alert")).textContent).toBe("Vuelve a escribir tu código.");
    expect(navegarFuera).not.toHaveBeenCalled();
  });

  it("«Rechazar» rechaza sin pedir código y vuelve a la app", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Rechazar" }));

    await waitFor(() =>
      expect(navegarFuera).toHaveBeenCalledWith("https://cliente.ejemplo.test/volver?error=access_denied"),
    );
    expect(rechazar).toHaveBeenCalledWith("sol1");
    expect(verificarCodigo).not.toHaveBeenCalled();
    expect(aceptar).not.toHaveBeenCalled();
  });

  it("una solicitud vencida lo dice y no ofrece aceptar", async () => {
    solicitud.mockRejectedValue(new ErrorApi("La solicitud venció o no existe.", 404));
    montar();

    expect(await screen.findByText("La solicitud venció. Vuelve a conectar desde tu app.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aceptar" })).toBeNull();
  });

  it("sin solicitud en la dirección no consulta nada", async () => {
    montar("/conectar");

    expect(await screen.findByText("La solicitud venció. Vuelve a conectar desde tu app.")).toBeTruthy();
    expect(solicitud).not.toHaveBeenCalled();
  });

  it("otro error al consultar se muestra tal cual", async () => {
    solicitud.mockRejectedValue(new ErrorApi("No se pudo completar; intenta de nuevo en un momento.", 503));
    montar();

    // La pantalla reintenta una vez antes de mostrar el error.
    expect((await screen.findByRole("alert", {}, { timeout: 3000 })).textContent).toBe(
      "No se pudo completar; intenta de nuevo en un momento.",
    );
  });
});
