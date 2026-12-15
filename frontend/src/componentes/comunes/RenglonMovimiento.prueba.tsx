// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MenuAcciones } from "./MenuAcciones";
import { RenglonMovimiento } from "./RenglonMovimiento";

afterEach(cleanup);

function pintarRenglon(alAbrir = vi.fn(), alRepetir = vi.fn(), alEliminar = vi.fn()) {
  render(
    <ul>
      <RenglonMovimiento
        descripcion="Supermercado Ejemplo"
        montoCentavos={123456}
        fecha="2026-10-20"
        detalle={<span>Efectivo</span>}
        alAbrir={alAbrir}
        acciones={[
          { etiqueta: "Repetir", alElegir: alRepetir },
          { etiqueta: "Eliminar", alElegir: alEliminar, peligrosa: true },
        ]}
      />
    </ul>,
  );
}

describe("RenglonMovimiento", () => {
  it("muestra descripción, monto, fecha y detalle", () => {
    pintarRenglon();
    expect(screen.getByText("Supermercado Ejemplo")).toBeTruthy();
    expect(screen.getByText("$1,234.56")).toBeTruthy();
    expect(screen.getByText("20/10/2026")).toBeTruthy();
    expect(screen.getByText("Efectivo")).toBeTruthy();
  });

  it("tocar el renglón llama a alAbrir", async () => {
    const alAbrir = vi.fn();
    pintarRenglon(alAbrir);
    await usuario.click(screen.getByRole("button", { name: /^Supermercado Ejemplo/ }));
    expect(alAbrir).toHaveBeenCalledTimes(1);
  });

  it("abrir el menú no abre el renglón", async () => {
    const alAbrir = vi.fn();
    pintarRenglon(alAbrir);
    await usuario.click(screen.getByRole("button", { name: /^Más acciones/ }));
    expect(alAbrir).not.toHaveBeenCalled();
  });

  it("elegir una opción la ejecuta y cierra el menú", async () => {
    const alEliminar = vi.fn();
    pintarRenglon(vi.fn(), vi.fn(), alEliminar);
    await usuario.click(screen.getByRole("button", { name: /^Más acciones/ }));
    await usuario.click(screen.getByRole("menuitem", { name: "Eliminar" }));
    expect(alEliminar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("MenuAcciones", () => {
  function pintarMenu() {
    render(
      <MenuAcciones
        acciones={[
          { etiqueta: "Repetir", alElegir: vi.fn() },
          { etiqueta: "Eliminar", alElegir: vi.fn(), peligrosa: true },
        ]}
      />,
    );
    return screen.getByRole("button", { name: "Más acciones" });
  }

  it("«Más acciones» abre un menú con Repetir y Eliminar", async () => {
    const boton = pintarMenu();
    expect(screen.queryByRole("menu")).toBeNull();
    await usuario.click(boton);
    expect(boton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Repetir" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Eliminar" })).toBeTruthy();
  });

  it("se abre con Enter y con Espacio", async () => {
    const boton = pintarMenu();
    boton.focus();
    await usuario.keyboard("{Enter}");
    expect(screen.getByRole("menu")).toBeTruthy();
    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await usuario.keyboard(" ");
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("Esc lo cierra y el foco vuelve al botón", async () => {
    const boton = pintarMenu();
    await usuario.click(boton);
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Repetir" }));
    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(boton);
  });

  it("al elegir, el foco ya está en el botón cuando corre la acción", async () => {
    // Así un diálogo que abra la acción recuerda el botón y le devuelve el foco
    // al cerrarse, en vez de perderlo en la página.
    let enfocadoAlElegir: Element | null = null;
    render(
      <MenuAcciones
        acciones={[
          { etiqueta: "Eliminar", alElegir: () => (enfocadoAlElegir = document.activeElement) },
        ]}
      />,
    );
    const boton = screen.getByRole("button", { name: "Más acciones" });
    await usuario.click(boton);
    await usuario.click(screen.getByRole("menuitem", { name: "Eliminar" }));
    expect(enfocadoAlElegir).toBe(boton);
  });

  it("salir con Tab lo cierra", async () => {
    render(
      <>
        <MenuAcciones
          acciones={[
            { etiqueta: "Repetir", alElegir: vi.fn() },
            { etiqueta: "Eliminar", alElegir: vi.fn(), peligrosa: true },
          ]}
        />
        <button type="button">Siguiente</button>
      </>,
    );
    await usuario.click(screen.getByRole("button", { name: "Más acciones" }));
    await usuario.tab();
    expect(screen.getByRole("menu")).toBeTruthy();
    await usuario.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Inicio lleva a la primera opción y Fin a la última", async () => {
    render(
      <MenuAcciones
        acciones={[
          { etiqueta: "Editar", alElegir: vi.fn() },
          { etiqueta: "Repetir", alElegir: vi.fn() },
          { etiqueta: "Eliminar", alElegir: vi.fn(), peligrosa: true },
        ]}
      />,
    );
    await usuario.click(screen.getByRole("button", { name: "Más acciones" }));
    await usuario.keyboard("{End}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Eliminar" }));
    await usuario.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Repetir" }));
    await usuario.keyboard("{Home}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Editar" }));
  });

  it("tocar fuera lo cierra", async () => {
    const boton = pintarMenu();
    await usuario.click(boton);
    await usuario.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
