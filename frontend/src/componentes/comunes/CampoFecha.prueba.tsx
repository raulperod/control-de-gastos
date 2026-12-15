// @vitest-environment jsdom

/**
 * Pruebas de `CampoFecha`: el campo de fecha con los atajos «Hoy» y «Ayer».
 */

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { diaAnteriorISO, hoyISO } from "../../utilidades/fechas";
import { CampoFecha } from "./CampoFecha";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 2, 1, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function Prueba({ conAtajos = true, inicial = "2026-01-15" }) {
  const [valor, setValor] = useState(inicial);
  return (
    <CampoFecha etiqueta="Fecha" valor={valor} alCambiar={setValor} conAtajos={conAtajos} />
  );
}

describe("CampoFecha", () => {
  it("«Ayer» escribe el día anterior a hoy", async () => {
    render(<Prueba />);
    await usuario.click(screen.getByRole("button", { name: "Ayer" }));
    const campo = screen.getByLabelText(/Fecha/) as HTMLInputElement;
    expect(campo.value).toBe(diaAnteriorISO(hoyISO()));
    expect(campo.value).toBe("2026-02-28");
  });

  it("«Hoy» escribe la fecha de hoy", async () => {
    render(<Prueba />);
    await usuario.click(screen.getByRole("button", { name: "Hoy" }));
    expect((screen.getByLabelText(/Fecha/) as HTMLInputElement).value).toBe("2026-03-01");
  });

  it("el botón marcado sigue al valor", async () => {
    render(<Prueba />);
    const hoy = screen.getByRole("button", { name: "Hoy" });
    const ayer = screen.getByRole("button", { name: "Ayer" });
    expect(hoy.getAttribute("aria-pressed")).toBe("false");
    expect(ayer.getAttribute("aria-pressed")).toBe("false");
    await usuario.click(ayer);
    expect(ayer.getAttribute("aria-pressed")).toBe("true");
    expect(hoy.getAttribute("aria-pressed")).toBe("false");
    await usuario.click(hoy);
    expect(hoy.getAttribute("aria-pressed")).toBe("true");
    expect(ayer.getAttribute("aria-pressed")).toBe("false");
  });

  it("sin atajos solo muestra el campo", () => {
    render(<Prueba conAtajos={false} />);
    expect(screen.queryByRole("button", { name: "Hoy" })).toBeNull();
    expect(screen.getByLabelText(/Fecha/)).toBeTruthy();
  });
});
