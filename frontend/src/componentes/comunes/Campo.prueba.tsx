// @vitest-environment jsdom

/**
 * Pruebas del aviso de `Campo`.
 *
 * «Guardar» se deshabilita mientras el formulario no está completo. Sin el aviso,
 * el usuario tenía que adivinar qué campo lo bloqueaba.
 */

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { avisoMonto, avisoTexto, Campo, CLASES_ENTRADA } from "./Basicos";
import { CampoMonto } from "./CampoMonto";

afterEach(cleanup);

function Formulario() {
  const [descripcion, setDescripcion] = useState("");
  const [monto, setMonto] = useState<number | null>(null);
  return (
    <>
      <Campo etiqueta="Descripción" requerido error={avisoTexto(descripcion, "una descripción")}>
        <input
          className={CLASES_ENTRADA}
          value={descripcion}
          onChange={(evento) => setDescripcion(evento.target.value)}
        />
      </Campo>
      <Campo etiqueta="Monto" requerido error={avisoMonto(monto)}>
        <CampoMonto valorCentavos={monto} onCambio={setMonto} />
      </Campo>
    </>
  );
}

describe("el aviso de un campo", () => {
  it("no aparece antes de que el usuario pase por el campo", () => {
    render(<Formulario />);
    expect(screen.queryByText("Escribe una descripción.")).toBeNull();
    expect(screen.getByLabelText(/Descripción/).getAttribute("aria-invalid")).toBeNull();
  });

  it("aparece al salir del campo vacío y queda ligado a él", async () => {
    const persona = usuario.setup();
    render(<Formulario />);

    await persona.click(screen.getByLabelText(/Descripción/));
    await persona.tab();

    const campo = screen.getByLabelText(/Descripción/);
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Escribe una descripción.")).toBeTruthy();
    // El lector lo lee al volver al campo, no solo cuando aparece.
    const descripcion = document.getElementById(campo.getAttribute("aria-describedby")!);
    expect(descripcion?.textContent).toBe("Escribe una descripción.");
  });

  it("se va en cuanto el valor es válido", async () => {
    const persona = usuario.setup();
    render(<Formulario />);

    await persona.click(screen.getByLabelText(/Descripción/));
    await persona.tab();
    await persona.type(screen.getByLabelText(/Descripción/), "Supermercado Ejemplo");

    expect(screen.queryByText("Escribe una descripción.")).toBeNull();
    expect(screen.getByLabelText(/Descripción/).getAttribute("aria-invalid")).toBeNull();
  });

  it("también marca un campo de monto, que no es un input suelto", async () => {
    const persona = usuario.setup();
    render(<Formulario />);

    await persona.type(screen.getByLabelText(/Monto/), "0");
    await persona.tab();

    expect(screen.getByLabelText(/Monto/).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Escribe un monto mayor que cero.")).toBeTruthy();
  });
});
