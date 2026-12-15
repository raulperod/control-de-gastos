// @vitest-environment jsdom

/** Pruebas de la confirmación breve de guardado. */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AvisoGuardado, useTemporal } from "./Basicos";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

let guardar: (valor: string) => void = () => {};

function Pantalla() {
  const [guardado, setGuardado] = useTemporal<string>(4000);
  guardar = setGuardado;
  return <AvisoGuardado mensaje={guardado && `Se guardó ${guardado}.`} />;
}

describe("AvisoGuardado", () => {
  it("la región existe vacía antes de guardar, para que el lector anuncie el aviso", () => {
    render(<Pantalla />);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("dice qué se guardó y se va solo", () => {
    vi.useFakeTimers();
    render(<Pantalla />);

    act(() => guardar("el gasto de Supermercado Ejemplo"));
    expect(screen.getByRole("status").textContent).toBe(
      "Se guardó el gasto de Supermercado Ejemplo.",
    );

    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("un guardado nuevo reinicia la cuenta", () => {
    vi.useFakeTimers();
    render(<Pantalla />);

    act(() => guardar("el primero"));
    act(() => vi.advanceTimersByTime(3000));
    act(() => guardar("el segundo"));
    act(() => vi.advanceTimersByTime(3000));

    expect(screen.getByRole("status").textContent).toBe("Se guardó el segundo.");
  });
});
