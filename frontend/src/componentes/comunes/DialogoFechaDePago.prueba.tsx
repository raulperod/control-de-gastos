// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DialogoFechaDePago } from "./DialogoFechaDePago";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 9, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function mostrar(fechaProgramada: string, pendiente = false) {
  const alConfirmar = vi.fn();
  render(
    <DialogoFechaDePago
      abierto
      fechaProgramada={fechaProgramada}
      alConfirmar={alConfirmar}
      alCancelar={() => {}}
      pendiente={pendiente}
    />,
  );
  return alConfirmar;
}

describe("DialogoFechaDePago", () => {
  it("con una mutación en curso, un submit no vuelve a confirmar", () => {
    const alConfirmar = mostrar("2026-12-15", true);

    fireEvent.submit(screen.getByLabelText(/Fecha en que se pagó/).closest("form")!);

    expect(alConfirmar).not.toHaveBeenCalled();
  });

  it("sin mutación en curso, un submit confirma", () => {
    const alConfirmar = mostrar("2026-12-15");

    fireEvent.submit(screen.getByLabelText(/Fecha en que se pagó/).closest("form")!);

    expect(alConfirmar).toHaveBeenCalledWith("2026-11-09");
  });

  it("si hoy es la fecha programada, solo «Hoy» queda marcado", () => {
    mostrar("2026-11-09");

    expect(screen.getByRole("button", { name: "Hoy" }).getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByRole("button", { name: "En su fecha programada" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("al volver a abrirse empieza otra vez en hoy", () => {
    const alConfirmar = vi.fn();
    const dialogo = (abierto: boolean) => (
      <DialogoFechaDePago
        abierto={abierto}
        fechaProgramada="2026-12-15"
        alConfirmar={alConfirmar}
        alCancelar={() => {}}
      />
    );
    const { rerender } = render(dialogo(true));
    fireEvent.click(screen.getByRole("button", { name: "En su fecha programada" }));
    expect((screen.getByLabelText(/Fecha en que se pagó/) as HTMLInputElement).value).toBe(
      "2026-12-15",
    );

    rerender(dialogo(false));
    rerender(dialogo(true));

    expect((screen.getByLabelText(/Fecha en que se pagó/) as HTMLInputElement).value).toBe(
      "2026-11-09",
    );
    fireEvent.submit(screen.getByLabelText(/Fecha en que se pagó/).closest("form")!);
    expect(alConfirmar).toHaveBeenCalledWith("2026-11-09");
  });

  it("no se cierra con Escape mientras guarda", () => {
    const alCancelar = vi.fn();
    render(
      <DialogoFechaDePago
        abierto
        fechaProgramada="2026-12-15"
        alConfirmar={() => {}}
        alCancelar={alCancelar}
        pendiente
      />,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(alCancelar).not.toHaveBeenCalled();
  });

  it("sin guardar en curso, Escape lo cierra", () => {
    const alCancelar = vi.fn();
    render(
      <DialogoFechaDePago
        abierto
        fechaProgramada="2026-12-15"
        alConfirmar={() => {}}
        alCancelar={alCancelar}
      />,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(alCancelar).toHaveBeenCalled();
  });
});
