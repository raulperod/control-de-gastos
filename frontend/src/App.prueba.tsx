// @vitest-environment jsdom

/**
 * Pruebas de lo que la estructura general hace al cambiar de pantalla.
 *
 * En una aplicación de una sola página el navegador no recarga nada: si no se
 * hace a mano, la pestaña dice lo mismo en todas las secciones y el foco se queda
 * en el menú, así que el lector de pantalla no anuncia que algo cambió.
 *
 * Las pantallas se sustituyen por un encabezado y nada más: lo que se prueba es
 * la estructura, no lo que cada una consulta.
 */

import { act, cleanup, render, screen, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

// El encabezado es el de verdad y no uno fingido: que el título pueda recibir
// el foco es parte de lo que se prueba.
const { pantalla, modal, expiracion, cerrarSesion, estadoDePrueba } = vi.hoisted(() => ({
  // Si `bloqueada` es true, la sesión guardada espera a Face ID.
  estadoDePrueba: { bloqueada: false },
  // Si `abierto` es true, el Panel pinta además un modal abierto.
  modal: { abierto: false },
  // El oyente que App registra en el cliente HTTP, para simular una expiración.
  expiracion: { oyente: null as (() => void) | null },
  cerrarSesion: vi.fn(async () => {}),
  pantalla: async (titulo: string) => {
    const { createElement, Fragment } = await import("react");
    const { EncabezadoPagina } = await import("./componentes/comunes/Basicos");
    const { Modal } = await import("./componentes/comunes/Modal");
    return {
      default: () =>
        createElement(
          Fragment,
          null,
          createElement(EncabezadoPagina, { titulo }),
          titulo === "Panel"
            ? createElement(Modal, {
                abierto: modal.abierto,
                titulo: "Ventana de ejemplo",
                onCerrar: () => {},
                children: createElement("input", { "aria-label": "Descripción" }),
              })
            : null,
        ),
    };
  },
}));

vi.mock("./paginas/Panel", () => pantalla("Panel"));
vi.mock("./paginas/Gastos", () => pantalla("Gastos"));
vi.mock("./paginas/Ingresos", () => pantalla("Ingresos"));
vi.mock("./paginas/Tarjetas", () => pantalla("Tarjetas"));
vi.mock("./paginas/DetalleTarjeta", () => pantalla("Tarjeta Ejemplo"));
vi.mock("./paginas/Msi", () => pantalla("Meses sin intereses"));
vi.mock("./paginas/Creditos", () => pantalla("Créditos"));
vi.mock("./paginas/Cuentas", () => pantalla("Cuentas"));
vi.mock("./paginas/Recurrentes", () => pantalla("Fijos y nómina"));
vi.mock("./paginas/Proyeccion", () => pantalla("Proyección"));
vi.mock("./paginas/Presupuestos", () => pantalla("Presupuestos"));
vi.mock("./paginas/Metas", () => pantalla("Metas de ahorro"));
vi.mock("./paginas/Ajustes", () => pantalla("Ajustes"));
vi.mock("./paginas/Conectar", () => pantalla("Conectar una app"));

// Una sesión ya abierta: estas pruebas son de lo que pasa dentro de la
// aplicación. La entrada y la salida se prueban en `sesion/PantallasSesion`.
vi.mock("./sesion/contextoSesion", () => {
  const sesion = {
    estado: "con_sesion",
    correo: "ana@ejemplo.test",
    enlace: null,
    iniciarSesion: async () => null,
    pedirEnlaceDeRecuperacion: async () => {},
    definirContrasena: async () => null,
    olvidarEnlace: () => {},
    cerrarSesion,
    desbloquear: async () => {},
    usarContrasena: () => {},
  };
  return { useSesion: () => (estadoDePrueba.bloqueada ? { ...sesion, estado: "bloqueada" } : sesion) };
});

vi.mock("./api/cliente", async (original) => ({
  ...(await original<typeof import("./api/cliente")>()),
  alSesionExpirada: (oyente: () => void) => {
    expiracion.oyente = oyente;
    return () => {
      if (expiracion.oyente === oyente) expiracion.oyente = null;
    };
  },
}));

import App from "./App";

// jsdom no implementa el desplazamiento; el navegador sí.
const desplazar = vi.fn();
Element.prototype.scrollIntoView = desplazar;

afterEach(() => {
  cleanup();
  desplazar.mockClear();
});

function abrirEn(ruta: string) {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <App />
    </MemoryRouter>,
  );
}

/** El menú lateral y el compacto tienen los mismos enlaces; basta el primero. */
const enlaceDelMenu = (nombre: string) => screen.getAllByRole("link", { name: nombre })[0];

describe("al cambiar de pantalla", () => {
  it("la pestaña dice en qué pantalla se está", async () => {
    const persona = usuario.setup();
    abrirEn("/");
    expect(document.title).toBe("Panel · Control de Gastos");

    await persona.click(enlaceDelMenu("Gastos"));
    expect(document.title).toBe("Gastos · Control de Gastos");
  });

  it("la ruta vieja /simulador lleva a la Proyección", () => {
    abrirEn("/simulador");
    expect(document.title).toBe("Proyección · Control de Gastos");
  });

  it("el detalle de una tarjeta también tiene nombre", () => {
    abrirEn("/tarjetas/3");
    expect(document.title).toBe("Tarjeta · Control de Gastos");
  });

  it("el foco pasa al título de la pantalla nueva", async () => {
    const persona = usuario.setup();
    abrirEn("/");

    await persona.click(enlaceDelMenu("Ajustes"));

    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1, name: "Ajustes" }),
    );
  });

  it("al abrir la aplicación no mueve el foco", () => {
    abrirEn("/gastos");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("la pantalla para conectar una app", () => {
  it("se abre sin el menú, con su nombre en la pestaña", () => {
    abrirEn("/conectar?solicitud=sol1");

    expect(screen.getByRole("heading", { level: 1, name: "Conectar una app" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Gastos" })).toBeNull();
    expect(document.title).toBe("Conectar una app · Control de Gastos");
  });
});

describe("el enlace para saltar el menú", () => {
  it("es lo primero a lo que llega el tabulador y lleva al contenido", async () => {
    const persona = usuario.setup();
    abrirEn("/");

    await persona.tab();
    const saltar = screen.getByRole("link", { name: "Saltar al contenido" });
    expect(document.activeElement).toBe(saltar);

    await persona.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });
});

describe("Cuentas reemplaza a Cajas de ahorro", () => {
  it("la ruta vieja /ahorro lleva a Cuentas", () => {
    abrirEn("/ahorro");
    expect(document.title).toBe("Cuentas · Control de Gastos");
    expect(screen.getByRole("heading", { level: 1, name: "Cuentas" })).toBeTruthy();
    expect(enlaceDelMenu("Cuentas").getAttribute("href")).toBe("/cuentas");
    expect(screen.queryByRole("link", { name: "Cajas de ahorro" })).toBeNull();
  });
});

describe("la barra lateral agrupada", () => {
  const barra = () => screen.getAllByRole("navigation", { name: "Secciones de la aplicación" })[0];

  it("muestra los títulos de grupo, cada uno con sus secciones", () => {
    abrirEn("/");
    const esperado: Record<string, string[]> = {
      "Día a día": ["Cuentas", "Gastos", "Ingresos", "Fijos y nómina"],
      Deudas: ["Tarjetas", "Meses sin intereses", "Créditos"],
      Planear: ["Presupuestos", "Proyección"],
      Ahorro: ["Metas de ahorro"],
    };
    for (const [titulo, textos] of Object.entries(esperado)) {
      const grupo = within(barra()).getByRole("group", { name: titulo });
      const enlaces = within(grupo).getAllByRole("link").map((e) => e.textContent);
      expect(enlaces).toEqual(textos);
    }
  });

  it("Panel y Ajustes no llevan título y Ajustes queda al final", () => {
    abrirEn("/");
    const enlaces = within(barra()).getAllByRole("link").map((e) => e.textContent);
    expect(enlaces[0]).toBe("Panel");
    expect(enlaces[enlaces.length - 1]).toBe("Ajustes");
    expect(enlaces).toHaveLength(12);
    expect(within(barra()).getAllByRole("group")).toHaveLength(4);
  });
});

describe("el menú compacto", () => {
  it("conserva una sola fila con las 12 secciones en el orden agrupado", () => {
    abrirEn("/");
    const compacto = document.querySelector('[data-menu="compacto"]') as HTMLElement;
    const textos = within(compacto).getAllByRole("link").map((e) => e.textContent);
    expect(textos).toEqual([
      "Panel", "Cuentas", "Gastos", "Ingresos", "Fijos y nómina",
      "Tarjetas", "Meses sin intereses", "Créditos",
      "Presupuestos", "Proyección", "Metas de ahorro", "Ajustes",
    ]);
  });

  it("lleva a la vista la píldora de la sección actual", async () => {
    const persona = usuario.setup();
    abrirEn("/");

    await persona.click(enlaceDelMenu("Ajustes"));

    const compacto = document.querySelector('[data-menu="compacto"]');
    const activa = compacto?.querySelector('[aria-current="page"]');
    expect(activa?.textContent).toBe("Ajustes");
    expect(desplazar.mock.contexts).toContain(activa);
  });
});

describe("el atajo N", () => {
  it("lleva a un gasto nuevo desde cualquier pantalla", async () => {
    const persona = usuario.setup();
    abrirEn("/");

    await persona.keyboard("n");

    expect(document.title).toBe("Gastos · Control de Gastos");
  });

  it("no actúa mientras se escribe en un campo", async () => {
    const persona = usuario.setup();
    abrirEn("/");
    const campo = document.createElement("input");
    document.body.appendChild(campo);
    campo.focus();

    await persona.keyboard("n");

    expect(document.title).toBe("Panel · Control de Gastos");
    campo.remove();
  });

  it("no choca con Ctrl+N del navegador", async () => {
    const persona = usuario.setup();
    abrirEn("/");

    await persona.keyboard("{Control>}n{/Control}");

    expect(document.title).toBe("Panel · Control de Gastos");
  });

  it("dentro de Gastos conserva los filtros de la URL", async () => {
    const persona = usuario.setup();
    const enUrl = { busqueda: "" };
    function Espia() {
      enUrl.busqueda = useLocation().search;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/gastos?texto=gasolina&metodo=debito"]}>
        <App />
        <Espia />
      </MemoryRouter>,
    );

    await persona.keyboard("n");

    const parametros = new URLSearchParams(enUrl.busqueda);
    expect(parametros.has("nuevo")).toBe(true);
    expect(parametros.get("texto")).toBe("gasolina");
    expect(parametros.get("metodo")).toBe("debito");
  });
});

describe("botón flotante «Nuevo gasto»", () => {
  afterEach(() => {
    modal.abierto = false;
  });

  it("es un enlace a /gastos?nuevo, solo para pantallas angostas", () => {
    window.innerWidth = 375;
    abrirEn("/ingresos");

    const boton = screen.getByRole("link", { name: "Nuevo gasto" });
    expect(boton.getAttribute("href")).toBe("/gastos?nuevo");
    expect(boton.className).toContain("md:hidden");
  });

  it("en /gastos/ con barra final tampoco se duplica", () => {
    window.innerWidth = 375;
    abrirEn("/gastos/");

    expect(screen.queryByRole("link", { name: "Nuevo gasto" })).toBeNull();
  });

  it("no se pinta mientras hay una ventana abierta", () => {
    modal.abierto = true;
    abrirEn("/");

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nuevo gasto" })).toBeNull();
  });
});

describe("con la sesión guardada bloqueada", () => {
  afterEach(() => {
    estadoDePrueba.bloqueada = false;
  });

  it.each(["/", "/gastos", "/iniciar-sesion", "/definir-contrasena"])(
    "muestra la pantalla de desbloqueo en %s",
    (ruta) => {
      estadoDePrueba.bloqueada = true;
      abrirEn(ruta);

      expect(screen.getByRole("button", { name: "Desbloquear" })).toBeTruthy();
      expect(screen.queryByRole("navigation")).toBeNull();
    },
  );
});

describe("la sesión que vence", () => {
  const AVISO =
    "Tu sesión expiró y estos datos no se guardaron. Entra de nuevo para continuar.";

  afterEach(() => {
    modal.abierto = false;
    cerrarSesion.mockClear();
  });

  // La sesión falsa sigue abierta, así que la pantalla de entrada devuelve a la
  // aplicación: se guardan todas las rutas por las que se pasó.
  function abrirConEspia(ruta: string) {
    const enUrl = { rutas: [] as string[] };
    function Espia() {
      const { pathname, search } = useLocation();
      if (enUrl.rutas.at(-1) !== pathname + search) enUrl.rutas.push(pathname + search);
      return null;
    }
    render(
      <MemoryRouter initialEntries={[ruta]}>
        <App />
        <Espia />
      </MemoryRouter>,
    );
    return enUrl;
  }

  it("sin formulario a medio llenar, lleva a entrar de nuevo", async () => {
    const enUrl = abrirConEspia("/gastos");

    await act(async () => expiracion.oyente?.());

    expect(enUrl.rutas.some((r) => r.startsWith("/iniciar-sesion"))).toBe(true);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("con un modal con cambios, avisa y no navega hasta pulsar «Entrar de nuevo»", async () => {
    const persona = usuario.setup();
    modal.abierto = true;
    const enUrl = abrirConEspia("/");
    await persona.type(screen.getByLabelText("Descripción"), "Supermercado Ejemplo");

    await act(async () => expiracion.oyente?.());

    expect(enUrl.rutas).toEqual(["/"]);
    expect(cerrarSesion).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain(AVISO);
    expect(screen.getByLabelText<HTMLInputElement>("Descripción").value).toBe(
      "Supermercado Ejemplo",
    );

    await persona.click(screen.getByRole("button", { name: "Entrar de nuevo" }));

    expect(enUrl.rutas.some((r) => r.startsWith("/iniciar-sesion"))).toBe(true);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });
});
