// @vitest-environment jsdom

/** Pruebas del botón que copia un monto al portapapeles. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BotonCopiar } from "./BotonCopiar";

// El portapapeles falso se pone sobre `navigator`, que es global: si no se quita,
// lo heredan las pruebas que corran después en el mismo entorno.
const portapapelesOriginal = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function ponerPortapapeles(escribir: (texto: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: escribir },
    configurable: true,
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (portapapelesOriginal) {
    Object.defineProperty(navigator, "clipboard", portapapelesOriginal);
  } else {
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
});

describe("BotonCopiar", () => {
  it("copia el texto y dice «Copiado»", async () => {
    const escribir = vi.fn().mockResolvedValue(undefined);
    ponerPortapapeles(escribir);
    render(<BotonCopiar texto="1234.56" />);

    fireEvent.click(screen.getByRole("button", { name: "Copiar el monto" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copiado"));
    expect(escribir).toHaveBeenCalledWith("1234.56");
  });

  it("vuelve a su texto a los 2 segundos", async () => {
    vi.useFakeTimers();
    ponerPortapapeles(vi.fn().mockResolvedValue(undefined));
    render(<BotonCopiar texto="10.00" />);

    fireEvent.click(screen.getByRole("button", { name: "Copiar el monto" }));
    await vi.advanceTimersByTimeAsync(10);
    expect(screen.getByRole("status").textContent).toContain("Copiado");
    await vi.advanceTimersByTimeAsync(2000);

    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("avisa si el portapapeles rechaza", async () => {
    ponerPortapapeles(vi.fn().mockRejectedValue(new Error("denegado")));
    render(<BotonCopiar texto="1234.56" />);

    fireEvent.click(screen.getByRole("button", { name: "Copiar el monto" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("No se pudo copiar"),
    );
  });

  it("conserva el contexto del monto en el nombre accesible tras copiar", async () => {
    ponerPortapapeles(vi.fn().mockResolvedValue(undefined));
    render(<BotonCopiar texto="10.00" etiqueta="Copiar el pago de Tarjeta Ficticia" />);

    fireEvent.click(screen.getByRole("button", { name: "Copiar el pago de Tarjeta Ficticia" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copiado"));
    expect(screen.getByRole("button", { name: "Copiar el pago de Tarjeta Ficticia" })).toBeTruthy();
  });

  it("no crea el temporizador si se desmonta durante el await", async () => {
    vi.useFakeTimers();
    let resolver: () => void = () => {};
    ponerPortapapeles(() => new Promise<void>((r) => (resolver = r)));
    const { unmount } = render(<BotonCopiar texto="10.00" />);

    fireEvent.click(screen.getByRole("button", { name: "Copiar el monto" }));
    unmount();
    resolver();
    await vi.advanceTimersByTimeAsync(10);

    expect(vi.getTimerCount()).toBe(0);
  });
});
