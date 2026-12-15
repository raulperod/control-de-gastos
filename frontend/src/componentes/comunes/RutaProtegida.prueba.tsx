// @vitest-environment jsdom

/**
 * `RutaProtegida` deja pasar solo una sesión completa. Con el segundo paso
 * pendiente, el servidor rechaza el token: montar una pantalla de datos sería
 * despertar al contenedor para recibir un 401.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { ContextoSesion, type EstadoSesion, type ValorSesion } from "../../sesion/contextoSesion";
import { RutaProtegida } from "./RutaProtegida";

afterEach(cleanup);

function montarCon(estado: EstadoSesion) {
  const valor = { ...estado, enlace: null } as unknown as ValorSesion;
  return render(
    <ContextoSesion.Provider value={valor}>
      <MemoryRouter initialEntries={["/gastos"]}>
        <Routes>
          <Route path="/iniciar-sesion" element={<p>Pantalla de entrada</p>} />
          <Route
            path="/gastos"
            element={
              <RutaProtegida>
                <p>Datos de la persona</p>
              </RutaProtegida>
            }
          />
        </Routes>
      </MemoryRouter>
    </ContextoSesion.Provider>,
  );
}

describe("RutaProtegida", () => {
  it("con la sesión completa muestra lo que protege", () => {
    montarCon({ estado: "con_sesion", correo: "ana@ejemplo.test" });
    expect(screen.getByText("Datos de la persona")).toBeTruthy();
  });

  it("sin sesión lleva a la pantalla de entrada", () => {
    montarCon({ estado: "sin_sesion" });
    expect(screen.getByText("Pantalla de entrada")).toBeTruthy();
    expect(screen.queryByText("Datos de la persona")).toBeNull();
  });

  it.each(["verificar", "inscribir"] as const)(
    "con el segundo paso pendiente (%s) no monta lo que protege",
    (paso) => {
      montarCon({ estado: "falta_segundo_paso", correo: "ana@ejemplo.test", paso });
      expect(screen.queryByText("Datos de la persona")).toBeNull();
      expect(screen.queryByText("Pantalla de entrada")).toBeNull();
    },
  );
});
