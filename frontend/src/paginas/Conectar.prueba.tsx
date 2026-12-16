// @vitest-environment jsdom

/**
 * Pruebas de la pantalla donde la persona acepta o rechaza que una app se conecte.
 *
 * La API y la sesión se sustituyen por falsos: lo que se prueba es lo que la
 * pantalla muestra, manda y en qué orden, no el Worker ni Supabase.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  client_id: "cliente-registrado-ficticio",
  cliente: { nombre: "Asistente Ejemplo", redirect_uri: "https://cliente.ejemplo.test/oauth/volver" },
  permisos: ["gastos:leer", "gastos:escribir", "gastos:borrar"],
  vence_en: "2026-12-15T18:40:00Z",
};

const navegarFuera = vi.fn<(url: string) => void>();

function montar(ruta = "/conectar?solicitud=sol1", esperaAvisoSalida = 20) {
  const clienteConsultas = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={clienteConsultas}>
      <MemoryRouter initialEntries={[ruta]}>
        <Conectar navegarFuera={navegarFuera} esperaAvisoSalida={esperaAvisoSalida} />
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
  it("muestra el destino como identidad principal, el nombre declarado, el client_id y el aviso", async () => {
    montar();

    expect(await screen.findByText("Asistente Ejemplo")).toBeTruthy();
    expect(solicitud).toHaveBeenCalledWith("sol1");
    // El destino (protocolo y anfitrión) es lo que identifica a quién recibe el acceso.
    expect(screen.getByRole("heading", { name: "https://cliente.ejemplo.test" })).toBeTruthy();
    expect(screen.getByText("https://cliente.ejemplo.test/oauth/volver")).toBeTruthy();
    const nombre = screen.getByText("Asistente Ejemplo");
    expect(nombre.className).toContain("break-words");
    expect(screen.getByText("Nombre que declara la app")).toBeTruthy();
    expect(screen.getByText("cliente-registrado-ficticio")).toBeTruthy();
    expect(screen.getByText(/Revisa que sea la app que crees estar autorizando/)).toBeTruthy();
    expect(screen.queryByText(/no usa conexión segura/)).toBeNull();
    expect(screen.queryByText(/abre una app instalada/)).toBeNull();
  });

  it("sin client_id en la solicitud no muestra el dato", async () => {
    solicitud.mockResolvedValue({ ...SOLICITUD, client_id: undefined });
    montar();
    await screen.findByText("Asistente Ejemplo");
    expect(screen.queryByText("Identificador de la app")).toBeNull();
  });

  it.each([
    ["http://127.0.0.1:47321/cb", /abre una app instalada en tu equipo/],
    ["cursor://anysphere.cursor-retrieval/oauth", /abre una app instalada en tu equipo/],
    ["http://cliente.ejemplo.test/volver", /no usa conexión segura/],
  ])("un destino %s lo avisa con texto", async (redirect_uri, aviso) => {
    solicitud.mockResolvedValue({ ...SOLICITUD, cliente: { ...SOLICITUD.cliente, redirect_uri } });
    montar();
    await screen.findByText("Asistente Ejemplo");
    expect(screen.getByText(aviso)).toBeTruthy();
  });

  it("borrar se marca como irreversible con texto, no solo con color", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");
    const fila = casilla(/Borrar/).closest("label") as HTMLElement;
    expect(within(fila).getByText("Irreversible")).toBeTruthy();
  });

  it("la casilla fija dice «Siempre incluido» y toda la fila es la etiqueta", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");
    const fila = casilla(/Consultar/).closest("label") as HTMLElement;
    expect(within(fila).getByText("Siempre incluido")).toBeTruthy();
    // Pulsar la descripción marca la casilla: la fila entera está dentro del <label>.
    await usuario.click(screen.getByText(/Eliminar gastos, ingresos/));
    expect(casilla(/Borrar/).checked).toBe(true);
  });

  it("la hora de vencimiento es la de Ciudad de México", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");
    expect(screen.getByText("Esta solicitud vence el 15/12/2026 12:40.")).toBeTruthy();
  });

  it("leer va marcado y fijo; escribir marcado y borrar desmarcado, los dos editables", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    expect(casilla(/Consultar/).checked).toBe(true);
    expect(casilla(/Consultar/).disabled).toBe(true);
    expect(casilla(/Capturar y editar/).checked).toBe(true);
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

  it("«Continuar» pide el código, lo verifica y después acepta con lo marcado y vuelve a la app", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");
    expect(screen.queryByLabelText("Código de 6 dígitos")).toBeNull();
    expect(screen.queryByRole("button", { name: "Aceptar" })).toBeNull();

    await usuario.click(casilla(/Capturar/));
    await usuario.click(casilla(/Borrar/));
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    expect(screen.getByRole("button", { name: "Confirmar y aceptar" })).toBeTruthy();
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

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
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

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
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

  it("una solicitud vencida lo dice como alerta con prefijo y ofrece ir al Panel", async () => {
    solicitud.mockRejectedValue(new ErrorApi("La solicitud venció o no existe.", 404));
    montar();

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe("Solicitud vencida: vuelve a conectar desde tu app.");
    expect(screen.getByRole("link", { name: "Ir al Panel" }).getAttribute("href")).toBe("/");
    expect(screen.queryByRole("button", { name: "Continuar" })).toBeNull();
  });

  it("sin solicitud en la dirección es un enlace inválido, distinto de vencida, y no consulta nada", async () => {
    montar("/conectar");

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe("Enlace inválido: abre la conexión desde tu app.");
    expect(screen.getByRole("link", { name: "Ir al Panel" })).toBeTruthy();
    expect(solicitud).not.toHaveBeenCalled();
  });

  it("un identificador que el Worker rechaza (400) también es enlace inválido", async () => {
    solicitud.mockRejectedValue(new ErrorApi("El identificador no es válido.", 400));
    montar("/conectar?solicitud=a.b");

    expect((await screen.findByRole("alert")).textContent).toBe("Enlace inválido: abre la conexión desde tu app.");
  });

  it("«Cambiar permisos» vuelve a los permisos mientras se pide el código", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    // El fieldset deshabilita las casillas: la propiedad del input no cambia, el estado sí.
    expect(casilla(/Borrar/).matches(":disabled")).toBe(true);
    await usuario.click(screen.getByRole("button", { name: "Cambiar permisos" }));
    expect(screen.queryByLabelText("Código de 6 dígitos")).toBeNull();
    expect(casilla(/Borrar/).matches(":disabled")).toBe(false);
    await usuario.click(casilla(/Borrar/));
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    await usuario.type(campoCodigo(), "123456");
    await waitFor(() => expect(aceptar).toHaveBeenCalledWith("sol1", ["gastos:leer", "gastos:escribir", "gastos:borrar"]));
  });

  it("si la redirección va a otro destino que el mostrado, no navega y lo dice", async () => {
    aceptar.mockResolvedValue({ redireccion: "https://atacante.ejemplo.test/volver?code=abc" });
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    await usuario.type(campoCodigo(), "123456");

    expect((await screen.findByRole("alert")).textContent).toMatch(/distinta/);
    expect(navegarFuera).not.toHaveBeenCalled();
  });

  it.each(["aceptar", "rechazar"] as const)(
    "tras %s hacia otro destino queda en un estado final con «Ir al Panel»: la solicitud ya se consumió",
    async (accion) => {
      const otro = { redireccion: "https://atacante.ejemplo.test/volver?code=abc" };
      aceptar.mockResolvedValue(otro);
      rechazar.mockResolvedValue(otro);
      montar();
      await screen.findByText("Asistente Ejemplo");

      if (accion === "aceptar") {
        await usuario.click(screen.getByRole("button", { name: "Continuar" }));
        await usuario.type(campoCodigo(), "123456");
      } else {
        await usuario.click(screen.getByRole("button", { name: "Rechazar" }));
      }

      const alerta = await screen.findByRole("alert");
      expect(alerta.textContent).toMatch(/dirección distinta/);
      expect(screen.getByRole("link", { name: "Ir al Panel" }).getAttribute("href")).toBe("/");
      expect(screen.queryByRole("button", { name: /Continuar|Confirmar y aceptar|Rechazar/ })).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(navegarFuera).not.toHaveBeenCalled();
    },
  );

  it("tras aceptar no se puede volver a enviar: un solo aceptar aunque el formulario se envíe de nuevo", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    await usuario.type(campoCodigo(), "123456");
    await waitFor(() => expect(navegarFuera).toHaveBeenCalledTimes(1));

    const formulario = campoCodigo().closest("form") as HTMLFormElement;
    fireEvent.submit(formulario);
    fireEvent.submit(formulario);
    await new Promise((resolver) => setTimeout(resolver, 30));
    expect(aceptar).toHaveBeenCalledTimes(1);
    expect(verificarCodigo).toHaveBeenCalledTimes(1);
    expect(navegarFuera).toHaveBeenCalledTimes(1);
  });

  it("si la app no se abrió, a los pocos segundos dice que la conexión ya quedó autorizada", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    await usuario.type(campoCodigo(), "123456");

    expect(
      await screen.findByText("La conexión ya quedó autorizada; puedes cerrar esta pestaña."),
    ).toBeTruthy();
  });

  it("tras rechazar, si la app no se abrió, dice que quedó rechazada", async () => {
    montar();
    await screen.findByText("Asistente Ejemplo");

    await usuario.click(screen.getByRole("button", { name: "Rechazar" }));

    expect(await screen.findByText("La conexión quedó rechazada; puedes cerrar esta pestaña.")).toBeTruthy();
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
