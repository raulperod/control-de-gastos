// @vitest-environment jsdom

/** La pregunta que sigue a entrar con contraseña: proteger la sesión con Face ID o no. */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProveedorModales } from "./comunes/Modal";

const activarDesbloqueo = vi.fn<() => Promise<string | null>>();
const noPreguntarDesbloqueo = vi.fn();
let debePreguntarDesbloqueo = true;

vi.mock("../sesion/contextoSesion", () => ({
  useSesion: () => ({
    debePreguntarDesbloqueo,
    activarDesbloqueo: () => activarDesbloqueo(),
    noPreguntarDesbloqueo: () => noPreguntarDesbloqueo(),
  }),
}));

import { PreguntaDesbloqueo } from "./PreguntaDesbloqueo";

afterEach(() => {
  cleanup();
  activarDesbloqueo.mockReset();
  noPreguntarDesbloqueo.mockReset();
  debePreguntarDesbloqueo = true;
});

function abrir() {
  render(
    <ProveedorModales>
      <PreguntaDesbloqueo />
    </ProveedorModales>,
  );
}

describe("PreguntaDesbloqueo", () => {
  it("aparece con debePreguntarDesbloqueo y «Ahora no» la cierra", async () => {
    abrir();

    expect(await screen.findByRole("dialog", { name: "¿Proteger esta sesión con Face ID o huella?" })).toBeTruthy();
    await usuario.click(screen.getByRole("button", { name: "Ahora no" }));
    expect(noPreguntarDesbloqueo).toHaveBeenCalledTimes(1);
    expect(activarDesbloqueo).not.toHaveBeenCalled();
  });

  it("muestra el aviso del código del teléfono antes de activar", async () => {
    abrir();

    expect(
      await screen.findByText(
        "Si Face ID falla, el celular ofrece su código de desbloqueo, así que quien lo conozca podrá abrir la app en este equipo.",
      ),
    ).toBeTruthy();
  });

  it("no aparece sin debePreguntarDesbloqueo", () => {
    debePreguntarDesbloqueo = false;
    abrir();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("«Proteger» activa y, con éxito, no deja error", async () => {
    activarDesbloqueo.mockResolvedValue(null);
    abrir();
    await usuario.click(await screen.findByRole("button", { name: "Proteger" }));

    await waitFor(() => expect(activarDesbloqueo).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("si activar falla muestra el mensaje y la pregunta sigue", async () => {
    activarDesbloqueo.mockResolvedValue("No se pudo activar el desbloqueo en este equipo.");
    abrir();
    await usuario.click(await screen.findByRole("button", { name: "Proteger" }));

    expect(await screen.findByText("No se pudo activar el desbloqueo en este equipo.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Proteger" })).toBeTruthy();
  });

  it("deshabilita los botones mientras activa", async () => {
    let terminar: (mensaje: string | null) => void = () => {};
    activarDesbloqueo.mockReturnValue(new Promise((resolver) => (terminar = resolver)));
    abrir();
    await usuario.click(await screen.findByRole("button", { name: "Proteger" }));

    const boton = screen.getByRole("button", { name: /Protegiendo/ }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Ahora no" }) as HTMLButtonElement).disabled).toBe(true);
    await usuario.click(boton);
    expect(activarDesbloqueo).toHaveBeenCalledTimes(1);
    terminar("Falló.");
    await screen.findByText("Falló.");
  });
});
