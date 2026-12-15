// @vitest-environment jsdom

/**
 * Pruebas del control segmentado y del interruptor.
 *
 * Los dos se construyen sobre `<button>` y no sobre los controles nativos, así que
 * el comportamiento que un radio o una casilla traen gratis —teclado, estado
 * anunciado, qué pasa al pulsar la etiqueta— hay que garantizarlo a mano.
 */

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Campo } from "./Basicos";
import { ControlSegmentado, Interruptor } from "./Controles";

afterEach(cleanup);

type Metodo = "efectivo" | "debito" | "credito";

function FormularioConSegmentado({ agrupa = true }: { agrupa?: boolean }) {
  const [metodo, setMetodo] = useState<Metodo>("debito");
  return (
    <>
      <Campo etiqueta="Método de pago" agrupa={agrupa}>
        <ControlSegmentado<Metodo>
          etiqueta="Método de pago"
          valor={metodo}
          onCambio={setMetodo}
          opciones={[
            { valor: "efectivo", texto: "Efectivo" },
            { valor: "debito", texto: "Débito" },
            { valor: "credito", texto: "Crédito" },
          ]}
        />
      </Campo>
      <button type="button">Después</button>
    </>
  );
}

const elegida = () =>
  screen.getAllByRole("radio").find((r) => r.getAttribute("aria-checked") === "true")
    ?.textContent;

describe("ControlSegmentado", () => {
  it("anuncia el grupo y la opción elegida", () => {
    render(<FormularioConSegmentado />);
    expect(screen.getByRole("radiogroup", { name: "Método de pago" })).toBeTruthy();
    expect(elegida()).toBe("Débito");
  });

  it("se desplaza por su cuenta en lugar de ensanchar la página", () => {
    render(<FormularioConSegmentado />);
    const grupo = screen.getByRole("radiogroup", { name: "Método de pago" });
    expect(grupo.className).toContain("max-w-full");
    expect(grupo.className).toContain("overflow-x-auto");
  });

  it("cambia de opción al pulsarla", async () => {
    const persona = usuario.setup();
    render(<FormularioConSegmentado />);
    await persona.click(screen.getByRole("radio", { name: "Crédito" }));
    expect(elegida()).toBe("Crédito");
  });

  it("pulsar el texto de la etiqueta no cambia la opción", async () => {
    // Un <label> reenvía el clic de su texto al primer control que contiene. Con
    // el grupo dentro de uno, pulsar «Método de pago» elegía «Efectivo».
    const persona = usuario.setup();
    render(<FormularioConSegmentado />);
    await persona.click(screen.getByText("Método de pago"));
    expect(elegida()).toBe("Débito");
  });

  it("cuesta una sola parada de Tab y se recorre con las flechas", async () => {
    const persona = usuario.setup();
    render(<FormularioConSegmentado />);

    await persona.tab();
    expect(document.activeElement?.textContent).toBe("Débito");

    await persona.keyboard("{ArrowRight}");
    expect(elegida()).toBe("Crédito");
    expect(document.activeElement?.textContent).toBe("Crédito");

    // Da la vuelta al llegar al final, como un grupo de radio nativo.
    await persona.keyboard("{ArrowRight}");
    expect(elegida()).toBe("Efectivo");

    await persona.keyboard("{ArrowLeft}");
    expect(elegida()).toBe("Crédito");

    // El siguiente Tab sale del grupo en vez de pasar por cada opción.
    await persona.tab();
    expect(document.activeElement?.textContent).toBe("Después");
  });
});

function AjusteConInterruptor() {
  const [activo, setActivo] = useState(false);
  return <Interruptor etiqueta="Ver archivadas" activo={activo} onCambio={setActivo} />;
}

describe("Interruptor", () => {
  it("se anuncia como interruptor con su nombre y su estado", () => {
    render(<AjusteConInterruptor />);
    const interruptor = screen.getByRole("switch", { name: "Ver archivadas" });
    expect(interruptor.getAttribute("aria-checked")).toBe("false");
  });

  it("cambia al pulsarlo", async () => {
    const persona = usuario.setup();
    render(<AjusteConInterruptor />);
    const interruptor = screen.getByRole("switch", { name: "Ver archivadas" });
    await persona.click(interruptor);
    expect(interruptor.getAttribute("aria-checked")).toBe("true");
  });

  it("pulsar el texto lo cambia una sola vez, no dos", async () => {
    // La etiqueta envuelve al botón. Si el clic del texto se reenviara y además
    // contara como clic propio, se encendería y apagaría en el mismo gesto.
    const persona = usuario.setup();
    render(<AjusteConInterruptor />);
    await persona.click(screen.getByText("Ver archivadas"));
    expect(
      screen.getByRole("switch", { name: "Ver archivadas" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("se acciona con la barra espaciadora", async () => {
    const persona = usuario.setup();
    render(<AjusteConInterruptor />);
    await persona.tab();
    await persona.keyboard(" ");
    expect(
      screen.getByRole("switch", { name: "Ver archivadas" }).getAttribute("aria-checked"),
    ).toBe("true");
  });
});
