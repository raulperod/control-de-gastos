// @vitest-environment jsdom

/** Pruebas de los encabezados que ordenan la tabla. */

import { act, cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tabla, type DireccionOrden } from "./Tabla";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Orden = "fecha" | "monto";

/** Tabla con el mismo trato que Gastos: la columna activa se invierte, otra empieza desc. */
function TablaOrdenable() {
  const [orden, setOrden] = useState<{ columna: Orden; direccion: DireccionOrden }>({
    columna: "fecha",
    direccion: "desc",
  });
  const ordenablePor = (columna: Orden) => ({
    direccion: orden.columna === columna ? orden.direccion : null,
    onOrdenar: () =>
      setOrden({
        columna,
        direccion:
          orden.columna === columna && orden.direccion === "desc" ? "asc" : "desc",
      }),
  });
  return (
    <Tabla
      columnas={[
        { titulo: "Fecha", ordenable: ordenablePor("fecha") },
        { titulo: "Descripción" },
        { titulo: "Monto", numerica: true, ordenable: ordenablePor("monto") },
      ]}
    >
      <tr>
        <td>01/08/2026</td>
        <td>Supermercado Ejemplo</td>
        <td>$100.00</td>
      </tr>
    </Tabla>
  );
}

const encabezado = (nombre: string) => screen.getByRole("columnheader", { name: nombre });

describe("encabezados ordenables", () => {
  it("dicen al lector por qué columna y en qué dirección está ordenada", () => {
    render(<TablaOrdenable />);
    expect(encabezado("Fecha").getAttribute("aria-sort")).toBe("descending");
    // Solo la columna activa lleva `aria-sort`: marcar las demás como «none»
    // haría que el lector repitiera «sin ordenar» en cada una.
    expect(encabezado("Monto").hasAttribute("aria-sort")).toBe(false);
  });

  it("una columna que no ordena no se vuelve botón", () => {
    render(<TablaOrdenable />);
    expect(screen.queryByRole("button", { name: "Descripción" })).toBeNull();
  });

  it("pulsar otra columna ordena por ella, y pulsarla otra vez invierte", async () => {
    const persona = usuario.setup();
    render(<TablaOrdenable />);

    await persona.click(screen.getByRole("button", { name: "Monto" }));
    expect(encabezado("Monto").getAttribute("aria-sort")).toBe("descending");
    expect(encabezado("Fecha").hasAttribute("aria-sort")).toBe(false);

    await persona.click(screen.getByRole("button", { name: "Monto" }));
    expect(encabezado("Monto").getAttribute("aria-sort")).toBe("ascending");
  });
});

/** Fija el ancho del contenido y el visible de todo elemento (jsdom no hace diseño). */
function anchos(contenido: number, visible: number) {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(contenido);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(visible);
}

function TablaConTitulo() {
  return (
    <Tabla titulo="Movimientos de ejemplo" columnas={[{ titulo: "Descripción" }]}>
      <tr>
        <td>Supermercado Ejemplo</td>
      </tr>
    </Tabla>
  );
}

describe("contenedor con título", () => {
  it("sin desplazamiento horizontal no se vuelve una parada del tabulador", () => {
    anchos(400, 400);
    render(<TablaConTitulo />);
    const region = screen.getByRole("region", { name: "Movimientos de ejemplo" });
    expect(region.hasAttribute("tabindex")).toBe(false);
  });

  it("con desplazamiento horizontal se puede recorrer con el teclado", () => {
    anchos(900, 400);
    render(<TablaConTitulo />);
    expect(screen.getByRole("region", { name: "Movimientos de ejemplo" }).getAttribute("tabindex")).toBe("0");
  });

  it("vuelve a medir cuando cambia el tamaño (ResizeObserver)", () => {
    let avisar: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(llamada: () => void) {
          avisar = llamada;
        }
        observe() {}
        disconnect() {}
      },
    );
    anchos(400, 400);
    render(<TablaConTitulo />);
    const region = screen.getByRole("region", { name: "Movimientos de ejemplo" });
    expect(region.hasAttribute("tabindex")).toBe(false);

    anchos(900, 400);
    act(() => avisar());
    expect(region.getAttribute("tabindex")).toBe("0");
  });
});
