// @vitest-environment jsdom

/**
 * Pruebas de las pantallas del segundo paso y de su lugar entre las rutas.
 *
 * La sesión es un `ContextoSesion.Provider` de prueba con acciones simuladas: lo
 * que se prueba aquí es lo que hacen las pantallas con ellas, no Supabase, que ya
 * cubre `ProveedorSesion.prueba.tsx`. Las pantallas de datos se sustituyen por
 * un encabezado: basta con saber a cuál se llega.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const { pantalla, AVISO_ACTIVADA } = vi.hoisted(() => ({
  AVISO_ACTIVADA:
    "Verificación en dos pasos activada. Agrega un dispositivo de respaldo en Ajustes.",
  pantalla: async (titulo: string) => {
    const { createElement } = await import("react");
    const { EncabezadoPagina } = await import("../componentes/comunes/Basicos");
    return { default: () => createElement(EncabezadoPagina, { titulo }) };
  },
}));

// El Panel simulado lee la bandera como el real: lo que se prueba es que el
// aviso del alta salga en él al activarse.
vi.mock("./Panel", async () => {
  const { createElement, Fragment, useEffect, useState } = await import("react");
  const { EncabezadoPagina } = await import("../componentes/comunes/Basicos");
  const { leerAvisoDeActivacion } = await import("../sesion/avisoDeActivacion");
  return {
    default: function PanelSimulado() {
      const [aviso, setAviso] = useState(false);
      useEffect(() => {
        if (leerAvisoDeActivacion()) setAviso(true);
      }, []);
      return createElement(
        Fragment,
        null,
        createElement(EncabezadoPagina, { titulo: "Panel" }),
        aviso && createElement("p", null, AVISO_ACTIVADA),
      );
    },
  };
});
vi.mock("./Gastos", () => pantalla("Gastos"));
vi.mock("./Ingresos", () => pantalla("Ingresos"));
vi.mock("./Tarjetas", () => pantalla("Tarjetas"));
vi.mock("./DetalleTarjeta", () => pantalla("Tarjeta Ejemplo"));
vi.mock("./Msi", () => pantalla("Meses sin intereses"));
vi.mock("./Creditos", () => pantalla("Créditos"));
vi.mock("./Cuentas", () => pantalla("Cuentas"));
vi.mock("./Recurrentes", () => pantalla("Fijos y nómina"));
vi.mock("./Proyeccion", () => pantalla("Proyección"));
vi.mock("./Presupuestos", () => pantalla("Presupuestos"));
vi.mock("./Metas", () => pantalla("Metas de ahorro"));
vi.mock("./Ajustes", () => pantalla("Ajustes"));

import App from "../App";
import { ContextoSesion, type EstadoSesion, type ValorSesion } from "../sesion/contextoSesion";
import { leerAvisoDeActivacion } from "../sesion/avisoDeActivacion";
import { MENSAJES_SESION } from "../sesion/errores";
import CodigoVerificacion from "./CodigoVerificacion";
import ConfigurarVerificacion from "./ConfigurarVerificacion";

const CORREO = "ana@ejemplo.test";
const VERIFICAR: EstadoSesion = { estado: "falta_segundo_paso", correo: CORREO, paso: "verificar" };
const INSCRIBIR: EstadoSesion = { estado: "falta_segundo_paso", correo: CORREO, paso: "inscribir" };
const ALTA = { qr: "data:image/svg+xml;utf-8,<svg></svg>", clave: "ABCDEFGHIJKL" };

Element.prototype.scrollIntoView = vi.fn();

function valorDe(estado: EstadoSesion, acciones: Partial<ValorSesion> = {}): ValorSesion {
  return {
    ...estado,
    enlace: null,
    olvidarEnlace: vi.fn(),
    iniciarSesion: vi.fn(async () => null),
    pedirEnlaceDeRecuperacion: vi.fn(async () => {}),
    definirContrasena: vi.fn(async () => null),
    cambiarContrasena: vi.fn(async () => null),
    cerrarSesion: vi.fn(async () => {}),
    verificarCodigo: vi.fn(async () => null),
    iniciarInscripcion: vi.fn(async () => ALTA),
    confirmarInscripcion: vi.fn(async () => null),
    listarDispositivos: vi.fn(async () => []),
    agregarDispositivo: vi.fn(async () => ({ id: "factor-ejemplo", ...ALTA })),
    confirmarDispositivo: vi.fn(async () => null),
    quitarDispositivo: vi.fn(async () => null),
    ...acciones,
  } as ValorSesion;
}

function montar(valor: ValorSesion, contenido: ReactNode, ruta = "/") {
  return render(
    <ContextoSesion.Provider value={valor}>
      <MemoryRouter initialEntries={[ruta]}>{contenido}</MemoryRouter>
    </ContextoSesion.Provider>,
  );
}

const campoCodigo = () => screen.getByLabelText("Código de 6 dígitos") as HTMLInputElement;
const titulo = (nombre: string) => screen.findByRole("heading", { level: 1, name: nombre });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe("Código de verificación", () => {
  it("escribir los 6 dígitos envía el código una sola vez", async () => {
    // Una verificación que no termina: lo que llegue mientras tanto no debe
    // mandar el código otra vez.
    const valor = valorDe(VERIFICAR, {
      verificarCodigo: vi.fn(() => new Promise<string | null>(() => {})),
    });
    montar(valor, <CodigoVerificacion />);

    await usuario.type(campoCodigo(), "123456");
    await waitFor(() => expect(valor.verificarCodigo).toHaveBeenCalledTimes(1));

    // El campo ya está deshabilitado y el teclado no llega a él: los eventos se
    // disparan directo, como un séptimo dígito y un Enter que se colaran.
    fireEvent.change(campoCodigo(), { target: { value: "1234567" } });
    fireEvent.submit(campoCodigo().closest("form")!);

    await act(async () => {});
    expect(valor.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(valor.verificarCodigo).toHaveBeenCalledWith("123456");
  });

  it("pegar el código con espacios envía los 6 dígitos una sola vez", async () => {
    const valor = valorDe(VERIFICAR);
    montar(valor, <CodigoVerificacion />);

    await usuario.click(campoCodigo());
    await usuario.paste("123 456");

    await waitFor(() => expect(valor.verificarCodigo).toHaveBeenCalledTimes(1));
    expect(valor.verificarCodigo).toHaveBeenCalledWith("123456");
  });

  it("pegar el código con guion también se acepta", async () => {
    const valor = valorDe(VERIFICAR);
    montar(valor, <CodigoVerificacion />);

    await usuario.click(campoCodigo());
    await usuario.paste("123-456");

    await waitFor(() => expect(valor.verificarCodigo).toHaveBeenCalledTimes(1));
    expect(valor.verificarCodigo).toHaveBeenCalledWith("123456");
  });

  it("un código que no coincide lo dice, vacía el campo y le devuelve el foco", async () => {
    const valor = valorDe(VERIFICAR, {
      verificarCodigo: vi.fn(async () => MENSAJES_SESION.codigoIncorrecto),
    });
    montar(valor, <CodigoVerificacion />);

    await usuario.type(campoCodigo(), "123456");

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(MENSAJES_SESION.codigoIncorrecto);
    expect(campoCodigo().value).toBe("");
    await waitFor(() => expect(document.activeElement).toBe(campoCodigo()));
  });

  it("mientras verifica, el botón se deshabilita y lo dice", async () => {
    let responder: (mensaje: string | null) => void = () => {};
    const valor = valorDe(VERIFICAR, {
      verificarCodigo: vi.fn(() => new Promise<string | null>((r) => (responder = r))),
    });
    montar(valor, <CodigoVerificacion />);

    await usuario.type(campoCodigo(), "123456");

    const boton = await screen.findByRole("button", { name: "Verificando…" });
    expect((boton as HTMLButtonElement).disabled).toBe(true);
    await act(async () => responder(MENSAJES_SESION.codigoIncorrecto));
    expect(screen.getByRole("button", { name: "Verificar" })).toBeTruthy();
  });

  it("«Usar otra cuenta» cierra la sesión", async () => {
    const valor = valorDe(VERIFICAR);
    montar(valor, <CodigoVerificacion />);

    await usuario.click(screen.getByRole("button", { name: "Usar otra cuenta" }));

    expect(valor.cerrarSesion).toHaveBeenCalledTimes(1);
  });
});

describe("Configura la verificación en dos pasos", () => {
  it("muestra el QR y la clave en grupos de 4", async () => {
    const valor = valorDe(INSCRIBIR);
    montar(valor, <ConfigurarVerificacion />);

    const qr = (await screen.findByRole("img")) as HTMLImageElement;
    expect(qr.getAttribute("src")).toBe(ALTA.qr);
    expect(screen.getByText("ABCD EFGH IJKL")).toBeTruthy();
    expect(screen.getByText("¿No puedes escanearlo? Escribe esta clave:")).toBeTruthy();
    expect(valor.iniciarInscripcion).toHaveBeenCalledTimes(1);
  });

  it("«Activar» con 6 dígitos confirma el alta y deja el aviso para el Panel", async () => {
    const valor = valorDe(INSCRIBIR);
    montar(valor, <ConfigurarVerificacion />);
    await screen.findByRole("img");

    await usuario.type(campoCodigo(), "654321");
    await usuario.click(screen.getByRole("button", { name: "Activar" }));

    await waitFor(() => expect(valor.confirmarInscripcion).toHaveBeenCalledTimes(1));
    expect(valor.confirmarInscripcion).toHaveBeenCalledWith("654321");
    expect(leerAvisoDeActivacion()).toBe(true);
  });

  it("si el código no coincide no deja aviso para el Panel", async () => {
    const valor = valorDe(INSCRIBIR, {
      confirmarInscripcion: vi.fn(async () => MENSAJES_SESION.codigoIncorrecto),
    });
    montar(valor, <ConfigurarVerificacion />);
    await screen.findByRole("img");

    await usuario.type(campoCodigo(), "654321");
    await usuario.click(screen.getByRole("button", { name: "Activar" }));

    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES_SESION.codigoIncorrecto);
    expect(leerAvisoDeActivacion()).toBe(false);
  });
});

describe("el aviso de activación", () => {
  it("se lee una sola vez", async () => {
    const { marcarAvisoDeActivacion } = await import("../sesion/avisoDeActivacion");
    marcarAvisoDeActivacion();
    expect(leerAvisoDeActivacion()).toBe(true);
    expect(leerAvisoDeActivacion()).toBe(false);
  });
});

/**
 * Como el proveedor: guardar la contraseña da el enlace por atendido y verificar
 * el código abre la sesión.
 */
function ConEnlace({
  tipo,
  inicial,
  children,
}: {
  tipo: NonNullable<ValorSesion["enlace"]>;
  inicial: EstadoSesion;
  children: ReactNode;
}) {
  const [enlace, setEnlace] = useState<ValorSesion["enlace"]>(tipo);
  const [estado, setEstado] = useState<EstadoSesion>(inicial);
  const valor = valorDe(estado, {
    definirContrasena: async () => {
      setEnlace(null);
      return null;
    },
    verificarCodigo: async () => {
      setEstado({ estado: "con_sesion", correo: CORREO });
      return null;
    },
  });
  return (
    <ContextoSesion.Provider value={{ ...valor, enlace }}>
      <MemoryRouter initialEntries={["/"]}>{children}</MemoryRouter>
    </ContextoSesion.Provider>
  );
}

async function guardarContrasena() {
  await usuario.type(screen.getByLabelText("Contraseña nueva", { exact: false }), "contraseña-de-ejemplo");
  await usuario.type(screen.getByLabelText("Repite la contraseña"), "contraseña-de-ejemplo");
  await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
}

describe("el segundo paso entre las rutas", () => {
  it("al recuperar la contraseña con dispositivo, pide el código antes de definirla", async () => {
    // Supabase no deja cambiar la contraseña de una cuenta protegida sin el código.
    render(
      <ConEnlace tipo="recuperacion" inicial={VERIFICAR}>
        <App />
      </ConEnlace>,
    );

    await titulo("Código de verificación");
    expect(screen.queryByRole("heading", { name: "Define tu contraseña" })).toBeNull();

    await usuario.type(campoCodigo(), "123456");

    await titulo("Define tu contraseña");
    expect(screen.getByText(`Con ella entrarás como ${CORREO}.`)).toBeTruthy();
    await guardarContrasena();

    await titulo("Panel");
  });

  it("al llegar por invitación, define la contraseña antes de dar de alta el dispositivo", async () => {
    render(
      <ConEnlace tipo="invitacion" inicial={INSCRIBIR}>
        <App />
      </ConEnlace>,
    );

    await titulo("Define tu contraseña");
    expect(screen.queryByRole("heading", { name: "Configura la verificación en dos pasos" })).toBeNull();
    await guardarContrasena();

    await titulo("Configura la verificación en dos pasos");
    expect(screen.queryByRole("heading", { name: "Panel" })).toBeNull();
  });

  it("sin enlace, una pantalla de datos muestra el código y no los datos", async () => {
    montar(valorDe(VERIFICAR), <App />, "/gastos");

    await titulo("Código de verificación");
    expect(screen.queryByRole("heading", { name: "Gastos" })).toBeNull();
  });

  it("sin dispositivo, una pantalla de datos muestra el alta", async () => {
    montar(valorDe(INSCRIBIR), <App />, "/gastos");

    await titulo("Configura la verificación en dos pasos");
    expect(screen.queryByRole("heading", { name: "Gastos" })).toBeNull();
  });

  it("la pantalla de entrada no se queda en el formulario", async () => {
    montar(valorDe(VERIFICAR), <App />, "/iniciar-sesion?volver=%2Fgastos");

    await titulo("Código de verificación");
    expect(screen.queryByRole("button", { name: "Entrar" })).toBeNull();
  });

  it("al activarse entra al Panel con el aviso, aunque hubiera adónde volver", async () => {
    function ConAlta({ children }: { children: ReactNode }) {
      const [estado, setEstado] = useState<EstadoSesion>(INSCRIBIR);
      const valor = valorDe(estado, {
        // Como Supabase: MFA_CHALLENGE_VERIFIED llega antes de que la llamada regrese.
        confirmarInscripcion: async () => {
          setEstado({ estado: "con_sesion", correo: CORREO });
          await Promise.resolve();
          return null;
        },
      });
      return (
        <ContextoSesion.Provider value={valor}>
          <MemoryRouter initialEntries={["/iniciar-sesion?volver=%2Fgastos"]}>{children}</MemoryRouter>
        </ContextoSesion.Provider>
      );
    }
    render(
      <ConAlta>
        <App />
      </ConAlta>,
    );
    await screen.findByRole("img");

    await usuario.type(campoCodigo(), "654321");
    await usuario.click(screen.getByRole("button", { name: "Activar" }));

    await titulo("Panel");
    expect(screen.getByText(AVISO_ACTIVADA)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Gastos" })).toBeNull();
    expect(leerAvisoDeActivacion()).toBe(false);
  });

  it("un aviso que quedó de una activación interrumpida no desvía la entrada siguiente", async () => {
    // La pestaña se recargó mientras se confirmaba el alta: el aviso sigue en
    // sessionStorage aunque nadie esté activando nada.
    const { marcarAvisoDeActivacion } = await import("../sesion/avisoDeActivacion");
    marcarAvisoDeActivacion();
    let entrar: () => void = () => {};
    function ConEntrada({ children }: { children: ReactNode }) {
      const [estado, setEstado] = useState<EstadoSesion>({ estado: "sin_sesion" });
      entrar = () => setEstado({ estado: "con_sesion", correo: CORREO });
      return (
        <ContextoSesion.Provider value={valorDe(estado)}>
          <MemoryRouter initialEntries={["/iniciar-sesion?volver=%2Fgastos"]}>{children}</MemoryRouter>
        </ContextoSesion.Provider>
      );
    }
    render(
      <ConEntrada>
        <App />
      </ConEntrada>,
    );
    await screen.findByRole("button", { name: "Entrar" });

    act(() => entrar());

    await titulo("Gastos");
    expect(screen.queryByText(AVISO_ACTIVADA)).toBeNull();
  });
});
