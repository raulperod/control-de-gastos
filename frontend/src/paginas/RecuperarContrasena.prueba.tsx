// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../sesion/contextoSesion", () => ({
  useSesion: () => ({ pedirEnlaceDeRecuperacion: async () => undefined }),
}));

import RecuperarContrasena from "./RecuperarContrasena";

afterEach(cleanup);

describe("Recuperar contraseña", () => {
  it("la descripción promete un enlace futuro, no uno ya enviado", () => {
    render(
      <MemoryRouter>
        <RecuperarContrasena />
      </MemoryRouter>,
    );

    expect(screen.getByText("Te mandaremos un enlace para que definas una nueva.")).toBeTruthy();
  });
});
