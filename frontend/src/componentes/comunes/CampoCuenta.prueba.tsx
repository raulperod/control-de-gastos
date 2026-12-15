// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Cuenta } from "../../tipos";
import { CampoCuenta } from "./CampoCuenta";

afterEach(cleanup);

function cuenta(datos: Partial<Cuenta> & { id: number; nombre: string }): Cuenta {
  return {
    banco: "Banco Ficticio",
    tipo: "debito",
    color: "#007aff",
    activa: true,
    principal: false,
    saldo_inicial_centavos: 0,
    fecha_saldo_inicial: null,
    saldo_centavos: 0,
    tasa_anual_bps: null,
    periodicidad_abono: null,
    dia_rendimiento: null,
    ...datos,
  };
}

const cuentas = [
  cuenta({ id: 1, nombre: "Nómina", principal: true }),
  cuenta({ id: 2, nombre: "Cartera", tipo: "efectivo", banco: "" }),
  cuenta({ id: 3, nombre: "Vieja", activa: false }),
];

describe("CampoCuenta", () => {
  it("ofrece «Sin cuenta» y solo las cuentas activas", () => {
    render(<CampoCuenta valor={1} onCambio={() => {}} cuentas={cuentas} />);
    const opciones = screen.getAllByRole("option").map((o) => o.textContent);
    expect(opciones).toEqual(["Sin cuenta", "Nómina · Banco Ficticio", "Cartera"]);
  });

  it("muestra la cuenta elegida", () => {
    render(<CampoCuenta valor={2} onCambio={() => {}} cuentas={cuentas} />);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("2");
  });

  it("con valor nulo muestra «Sin cuenta»", () => {
    render(<CampoCuenta valor={null} onCambio={() => {}} cuentas={cuentas} />);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("");
  });

  it("avisa con el número de la cuenta y con nulo al elegir «Sin cuenta»", async () => {
    const alCambiar = vi.fn();
    render(<CampoCuenta valor={1} onCambio={alCambiar} cuentas={cuentas} />);
    await usuario.selectOptions(screen.getByRole("combobox"), "2");
    expect(alCambiar).toHaveBeenLastCalledWith(2);
    await usuario.selectOptions(screen.getByRole("combobox"), "");
    expect(alCambiar).toHaveBeenLastCalledWith(null);
  });

  it("con una cuenta desactivada la muestra elegida y deja elegir «Sin cuenta»", async () => {
    const alCambiar = vi.fn();
    render(<CampoCuenta valor={3} onCambio={alCambiar} cuentas={cuentas} />);
    const campo = screen.getByRole("combobox") as HTMLSelectElement;
    expect(campo.value).toBe("3");
    expect(screen.getByRole("option", { name: "Cuenta desactivada" })).toBeTruthy();
    await usuario.selectOptions(campo, "");
    expect(alCambiar).toHaveBeenLastCalledWith(null);
  });

  it("usa la etiqueta que se le da", () => {
    render(<CampoCuenta valor={null} onCambio={() => {}} cuentas={cuentas} etiqueta="Pagar desde" />);
    expect(screen.getByText("Pagar desde")).toBeTruthy();
  });

  it("no se pinta sin cuentas activas", () => {
    const { container } = render(
      <CampoCuenta valor={null} onCambio={() => {}} cuentas={[cuentas[2]]} />,
    );
    expect(container.innerHTML).toBe("");
  });
});
