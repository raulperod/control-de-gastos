// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const { sesion } = vi.hoisted(() => ({
  sesion: {
    estado: "bloqueada" as const,
    mensaje: undefined as string | undefined,
    irrecuperable: undefined as boolean | undefined,
    desbloquear: undefined as unknown as () => Promise<void>,
    usarContrasena: undefined as unknown as () => void,
  },
}));

vi.mock("../sesion/contextoSesion", () => ({ useSesion: () => sesion }));

import Desbloquear from "./Desbloquear";

afterEach(() => {
  cleanup();
  sesion.mensaje = undefined;
  sesion.irrecuperable = undefined;
});

function preparar() {
  sesion.desbloquear = vi.fn(async () => {});
  sesion.usarContrasena = vi.fn();
  render(<Desbloquear />);
}

describe("pantalla de desbloqueo", () => {
  it("muestra «Desbloquear» y no pide Face ID hasta que se toca", () => {
    preparar();

    expect(screen.getByRole("button", { name: "Desbloquear" })).toBeTruthy();
    expect(sesion.desbloquear).not.toHaveBeenCalled();
  });

  it("tocar «Desbloquear» llama desbloquear una vez aunque se toque dos veces", async () => {
    const persona = usuario.setup();
    let terminar: () => void = () => {};
    sesion.desbloquear = vi.fn(() => new Promise<void>((alto) => (terminar = alto)));
    sesion.usarContrasena = vi.fn();
    render(<Desbloquear />);
    const boton = screen.getByRole("button", { name: "Desbloquear" });

    await persona.click(boton);
    await persona.click(boton);

    expect(sesion.desbloquear).toHaveBeenCalledTimes(1);
    terminar();
  });

  it("vuelve a habilitar «Desbloquear» si el intento falla", async () => {
    const persona = usuario.setup();
    preparar();

    await persona.click(screen.getByRole("button", { name: "Desbloquear" }));

    const boton = screen.getByRole<HTMLButtonElement>("button", { name: "Desbloquear" });
    expect(boton.disabled).toBe(false);
  });

  it("«Iniciar sesión con contraseña» llama usarContrasena", async () => {
    const persona = usuario.setup();
    preparar();

    await persona.click(screen.getByRole("button", { name: "Iniciar sesión con contraseña" }));

    expect(sesion.usarContrasena).toHaveBeenCalledTimes(1);
  });

  it("con mensaje lo muestra como aviso con texto", () => {
    sesion.mensaje = "No se confirmó tu identidad. Intenta de nuevo.";
    preparar();

    expect(screen.getByRole("alert").textContent).toContain(
      "No se confirmó tu identidad. Intenta de nuevo.",
    );
    expect(screen.getByRole("button", { name: "Desbloquear" })).toBeTruthy();
  });

  it("con mensaje irrecuperable oculta «Desbloquear» y muestra el texto", () => {
    sesion.mensaje = "No se pudo abrir la sesión guardada.";
    sesion.irrecuperable = true;
    preparar();

    expect(screen.queryByRole("button", { name: "Desbloquear" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("No se pudo abrir la sesión guardada");
    expect(screen.getByRole("button", { name: "Iniciar sesión con contraseña" })).toBeTruthy();
  });
});
