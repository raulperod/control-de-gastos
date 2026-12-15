// @vitest-environment jsdom

/**
 * Pruebas de `EstadoConsulta`.
 *
 * El componente existe para que ninguna pantalla pueda pintar contenido sin haber
 * cubierto el caso de error: un panel que falla en silencio se ve idéntico a uno
 * sin datos, y el usuario cree que no tiene movimientos cuando la consulta reventó.
 *
 * Los hijos son una función a propósito, así que la prueba clave es que **no se
 * evalúen** mientras no haya datos: de eso depende que dentro se pueda usar
 * `datos` sin comprobarlo otra vez.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import usuario from "@testing-library/user-event";

import { EstadoCarga, EstadoConsulta, RETRASO_CARGA, RETRASO_DESPERTAR } from "./Basicos";

afterEach(cleanup);

type Consulta<T> = {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  data: T | undefined;
};

const cargando: Consulta<string[]> = {
  isPending: true,
  isError: false,
  error: null,
  data: undefined,
};
const fallida: Consulta<string[]> = {
  isPending: false,
  isError: true,
  error: new Error("No se pudo contactar al servidor."),
  data: undefined,
};
const conDatos = (datos: string[]): Consulta<string[]> => ({
  isPending: false,
  isError: false,
  error: null,
  data: datos,
});

describe("EstadoConsulta", () => {
  it("muestra el mensaje del servidor cuando la consulta falla", () => {
    render(
      <EstadoConsulta consulta={fallida}>{() => <p>Contenido</p>}</EstadoConsulta>,
    );

    expect(screen.getByRole("alert").textContent).toBe(
      "No se pudo contactar al servidor.",
    );
    expect(screen.queryByText("Contenido")).toBeNull();
  });

  it("avisa si la carga se hace esperar, en vez de quedarse en blanco", () => {
    vi.useFakeTimers();
    render(
      <EstadoConsulta consulta={cargando}>{() => <p>Contenido</p>}</EstadoConsulta>,
    );

    act(() => vi.advanceTimersByTime(RETRASO_CARGA));
    expect(screen.getByRole("status").textContent).toBe("Cargando…");
    vi.useRealTimers();
  });

  it("no anuncia nada en una carga que termina enseguida", () => {
    // Con el servidor en el mismo equipo casi todo responde antes del retraso:
    // un indicador que aparece y se va en un cuadro se ve como un parpadeo.
    vi.useFakeTimers();
    render(
      <EstadoConsulta consulta={cargando}>{() => <p>Contenido</p>}</EstadoConsulta>,
    );

    act(() => vi.advanceTimersByTime(RETRASO_CARGA - 1));
    expect(screen.getByRole("status").textContent).toBe("");
    vi.useRealTimers();
  });

  it("no evalúa los hijos si no hay datos", () => {
    // Esta es la garantía que permite usar `datos` sin comprobarlo dentro: si los
    // hijos se evaluaran al fallar, cualquier acceso a los datos reventaría.
    const hijos = vi.fn(() => <p>Contenido</p>);

    render(<EstadoConsulta consulta={cargando}>{hijos}</EstadoConsulta>);
    render(<EstadoConsulta consulta={fallida}>{hijos}</EstadoConsulta>);

    expect(hijos).not.toHaveBeenCalled();
  });

  it("entrega los datos ya definidos a los hijos", () => {
    render(
      <EstadoConsulta consulta={conDatos(["Despensa", "Gasolina"])}>
        {(etiquetas) => <p>{etiquetas.join(" y ")}</p>}
      </EstadoConsulta>,
    );

    expect(screen.getByText("Despensa y Gasolina")).toBeTruthy();
  });

  it("muestra el estado vacío en vez del contenido cuando no hay nada que listar", () => {
    render(
      <EstadoConsulta
        consulta={conDatos([])}
        estaVacio={(lista) => lista.length === 0}
        vacio={<p>Aún no hay etiquetas</p>}
      >
        {() => <p>Contenido</p>}
      </EstadoConsulta>,
    );

    expect(screen.getByText("Aún no hay etiquetas")).toBeTruthy();
    expect(screen.queryByText("Contenido")).toBeNull();
  });

  it("con datos y sin estado vacío declarado, pinta el contenido", () => {
    render(
      <EstadoConsulta consulta={conDatos([])}>{() => <p>Contenido</p>}</EstadoConsulta>,
    );

    expect(screen.getByText("Contenido")).toBeTruthy();
  });

  it("con error y refetch ofrece «Intentar de nuevo», que vuelve a pedir", async () => {
    const refetch = vi.fn();
    render(
      <EstadoConsulta consulta={{ ...fallida, refetch }}>{() => <p>Contenido</p>}</EstadoConsulta>,
    );

    await usuario.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("sin refetch no ofrece «Intentar de nuevo»", () => {
    render(<EstadoConsulta consulta={fallida}>{() => <p>Contenido</p>}</EstadoConsulta>);

    expect(screen.queryByRole("button", { name: "Intentar de nuevo" })).toBeNull();
  });
});

describe("EstadoCarga", () => {
  it("avisa que despierta el servidor a los 4000 ms y no antes", () => {
    vi.useFakeTimers();
    render(<EstadoCarga />);

    expect(RETRASO_DESPERTAR).toBe(4000);
    act(() => vi.advanceTimersByTime(RETRASO_DESPERTAR - 1));
    expect(screen.queryByText("Despertando el servidor…")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Despertando el servidor…")).toBeTruthy();
    vi.useRealTimers();
  });
});
