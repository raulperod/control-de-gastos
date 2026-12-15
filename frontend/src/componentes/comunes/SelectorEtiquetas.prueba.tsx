// @vitest-environment jsdom

/**
 * Pruebas del selector de etiquetas.
 *
 * Existe por un defecto real: la ficha elegida pintaba su texto con el color de la
 * etiqueta. Con la paleta anterior, terrosa y oscura, pasaba; con los colores de
 * sistema de Apple, 9 de 10 quedaban por debajo de 4.5:1 sobre su propio tinte, y
 * el amarillo en 1.4. La auditoría de contraste no lo vio porque ninguna ficha
 * estaba elegida al medir y las etiquetas guardadas conservaban el color viejo.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Etiqueta } from "../../tipos";
import { SelectorEtiquetas } from "./SelectorEtiquetas";

afterEach(cleanup);

const AMARILLO: Etiqueta = { id: 1, nombre: "Gasolina", color: "#ffcc00", activa: true };
const MENTA: Etiqueta = { id: 2, nombre: "Despensa", color: "#00c7be", activa: true };

describe("SelectorEtiquetas", () => {
  it("la ficha elegida no pinta su texto con el color de la etiqueta", () => {
    render(
      <SelectorEtiquetas etiquetas={[AMARILLO, MENTA]} seleccionadas={[1]} onCambio={() => {}} />,
    );
    const elegida = screen.getByRole("button", { name: "Gasolina" });

    // El texto sale del tema, que ya está medido en los dos modos.
    expect(elegida.style.color).toBe("");
    expect(elegida.className).toContain("text-texto");
    // El color de la etiqueta sigue ahí, donde no carga texto.
    expect(elegida.style.borderColor).not.toBe("");
    expect(elegida.getAttribute("aria-pressed")).toBe("true");
  });

  it("la no elegida va en gris secundario y no anuncia estar pulsada", () => {
    render(
      <SelectorEtiquetas etiquetas={[AMARILLO, MENTA]} seleccionadas={[1]} onCambio={() => {}} />,
    );
    const otra = screen.getByRole("button", { name: "Despensa" });
    expect(otra.className).toContain("text-suave");
    expect(otra.getAttribute("aria-pressed")).toBe("false");
  });
});
