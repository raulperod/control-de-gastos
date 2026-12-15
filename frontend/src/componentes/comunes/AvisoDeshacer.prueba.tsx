// @vitest-environment jsdom

/** Pruebas del aviso con «Deshacer» que se va solo. */

import { act, cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AvisoDeshacer } from "./AvisoDeshacer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AvisoDeshacer", () => {
  it("la región existe vacía sin mensaje", () => {
    render(<AvisoDeshacer mensaje={null} />);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("sin alDeshacer no muestra el botón", () => {
    render(<AvisoDeshacer mensaje="Gasto eliminado" />);
    expect(screen.getByRole("status").textContent).toContain("Gasto eliminado");
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("con alDeshacer el botón lo llama", async () => {
    const alDeshacer = vi.fn();
    render(<AvisoDeshacer mensaje="Gasto eliminado" alDeshacer={alDeshacer} />);
    await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(alDeshacer).toHaveBeenCalledTimes(1);
  });

  it("se va al cumplirse la duración", () => {
    vi.useFakeTimers();
    render(<AvisoDeshacer mensaje="Gasto eliminado" duracion={10000} />);
    act(() => {
      vi.advanceTimersByTime(9999);
    });
    expect(screen.queryByText("Gasto eliminado")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText("Gasto eliminado")).toBeNull();
  });

  it("con deshabilitado activo no vence", () => {
    vi.useFakeTimers();
    render(<AvisoDeshacer mensaje="Gasto eliminado" deshabilitado alDeshacer={() => {}} />);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryByText("Gasto eliminado")).not.toBeNull();
  });

  it("con un error en children no vence", () => {
    vi.useFakeTimers();
    render(
      <AvisoDeshacer mensaje="Gasto eliminado" alDeshacer={() => {}}>
        <div role="alert">No se pudo guardar el gasto.</div>
      </AvisoDeshacer>,
    );
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryByText("Gasto eliminado")).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeNull();
  });
});

describe("AvisoDeshacer se deja ver", () => {
  const original = Element.prototype.scrollIntoView;
  const desplazar = vi.fn();
  function fijarMovimientoReducido(reducido: boolean) {
    vi.stubGlobal(
      "matchMedia",
      (consulta: string) =>
        ({ matches: reducido && consulta.includes("reduced-motion"), media: consulta }) as MediaQueryList,
    );
  }

  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    desplazar.mockReset();
    vi.unstubAllGlobals();
  });

  it("al aparecer se desplaza lo justo para quedar a la vista, con suavidad", () => {
    Element.prototype.scrollIntoView = desplazar;
    fijarMovimientoReducido(false);
    const { rerender } = render(<AvisoDeshacer mensaje={null} />);
    expect(desplazar).not.toHaveBeenCalled();
    rerender(<AvisoDeshacer mensaje="Gasto eliminado" />);
    expect(desplazar).toHaveBeenCalledTimes(1);
    expect(desplazar).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
  });

  it("con movimiento reducido no se desliza", () => {
    Element.prototype.scrollIntoView = desplazar;
    fijarMovimientoReducido(true);
    render(<AvisoDeshacer mensaje="Gasto eliminado" />);
    expect(desplazar).toHaveBeenCalledWith({ block: "nearest" });
  });
});
