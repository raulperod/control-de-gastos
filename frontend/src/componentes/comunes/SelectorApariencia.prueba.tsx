// @vitest-environment jsdom

/** Pruebas del selector de apariencia de Ajustes. */

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ATRIBUTO_ESQUEMA, CLAVE_APARIENCIA } from "../../utilidades/apariencia";
import { SelectorApariencia } from "./SelectorApariencia";

function fingirWindowsEnOscuro() {
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: consulta.includes("dark"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(ATRIBUTO_ESQUEMA);
  fingirWindowsEnOscuro();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SelectorApariencia", () => {
  it("empieza en automático y dice en qué modo está Windows", () => {
    render(<SelectorApariencia />);
    expect(
      screen.getByRole("radio", { name: "Automático" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByText(/ahora está en oscuro/)).toBeTruthy();
  });

  it("elegir «Claro» pone el tema claro aunque Windows esté en oscuro", async () => {
    const persona = usuario.setup();
    render(<SelectorApariencia />);

    await persona.click(screen.getByRole("radio", { name: "Claro" }));

    expect(document.documentElement.getAttribute(ATRIBUTO_ESQUEMA)).toBe("claro");
    expect(window.localStorage.getItem(CLAVE_APARIENCIA)).toBe("claro");
    expect(screen.getByText(/aunque Windows cambie de modo/)).toBeTruthy();
  });

  it("recuerda la elección al volver a abrir Ajustes", () => {
    window.localStorage.setItem(CLAVE_APARIENCIA, "oscuro");
    render(<SelectorApariencia />);
    expect(
      screen.getByRole("radio", { name: "Oscuro" }).getAttribute("aria-checked"),
    ).toBe("true");
  });
});
