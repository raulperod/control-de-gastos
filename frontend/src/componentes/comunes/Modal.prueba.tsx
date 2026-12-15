// @vitest-environment jsdom

/**
 * Pruebas del comportamiento de foco de los modales.
 *
 * Existen por un defecto real: el efecto que monta la trampa de foco dependía de
 * `onCerrar`, que las pantallas pasan siempre como función en línea. Cada tecla
 * volvía a montar el efecto, el efecto devolvía el foco al diálogo y el usuario
 * solo lograba escribir la primera letra de cada campo.
 *
 * Por eso los modales de estas pruebas se abren desde un componente con estado que
 * pasa `onCerrar` en línea, igual que las pantallas de verdad: un arnés que pasara
 * una función estable no reproduciría el defecto y la prueba no serviría de nada.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { aplazarExpulsion } from "../../sesion/esperaDeExpulsion";
import { DialogoConfirmacion, Modal } from "./Modal";

afterEach(cleanup);

/** Pantalla mínima con la misma forma que las reales: estado y función en línea. */
function PantallaConModal({ conAutoFoco = false }: { conAutoFoco?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [alias, setAlias] = useState("");

  return (
    <>
      <button type="button" onClick={() => setAbierto(true)}>
        Nueva tarjeta
      </button>
      <Modal
        abierto={abierto}
        titulo="Nueva tarjeta de crédito"
        onCerrar={() => setAbierto(false)}
      >
        <label>
          Alias
          <input
            type="text"
            value={alias}
            autoFocus={conAutoFoco}
            onChange={(evento) => setAlias(evento.target.value)}
          />
        </label>
      </Modal>
    </>
  );
}

describe("Modal", () => {
  it("deja escribir de corrido en un campo, sin perder el foco", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));

    const campo = screen.getByLabelText<HTMLInputElement>("Alias");
    await teclado.click(campo);
    await teclado.type(campo, "Tarjeta Ficticia");

    expect(campo.value).toBe("Tarjeta Ficticia");
    expect(document.activeElement).toBe(campo);
  });

  it("no le quita el foco a un campo que lo pidió con autoFocus", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal conAutoFoco />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));

    expect(document.activeElement).toBe(screen.getByLabelText("Alias"));
  });

  it("cierra con Escape y devuelve el foco a quien lo tenía", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    const abrir = screen.getByRole("button", { name: "Nueva tarjeta" });
    await teclado.click(abrir);
    expect(screen.getByRole("dialog")).toBeTruthy();

    await teclado.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(abrir);
  });

  it("la capa que se va deja de capturar clics antes de desaparecer", async () => {
    // El diálogo tarda un cuarto de segundo en irse de la pantalla. Durante ese
    // rato sigue en el DOM, y si conservara los clics el botón de atrás quedaría
    // muerto justo después de cerrar, que es cuando el usuario vuelve a usarlo.
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    const abrir = screen.getByRole("button", { name: "Nueva tarjeta" });
    await teclado.click(abrir);
    await teclado.keyboard("{Escape}");

    const capa = document.querySelector(".velo-modal");
    expect(capa).not.toBeNull();
    expect((capa as HTMLElement).className).toContain("pointer-events-none");
    expect(capa!.getAttribute("aria-hidden")).toBe("true");
    // `inert` es el que saca el subárbol del orden de tabulación; `aria-hidden`
    // solo lo oculta de los lectores. Sin él quedaría lo peor de los dos mundos:
    // un campo alcanzable con Tab que el lector de pantalla ya no anuncia.
    // jsdom no implementa el comportamiento de `inert`, así que aquí se verifica
    // el atributo; que de verdad rechace el foco se comprobó en el navegador.
    expect(capa!.hasAttribute("inert")).toBe(true);

    // Y el botón de atrás vuelve a responder de inmediato, sin esperar la salida.
    await teclado.click(abrir);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("no se cierra al hacer clic en el fondo", async () => {
    // Decisión deliberada: estos diálogos contienen formularios y un clic
    // accidental al lado borraría lo capturado.
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));

    const fondo = screen.getByRole("dialog").parentElement;
    expect(fondo).not.toBeNull();
    await teclado.click(fondo as HTMLElement);

    expect(screen.queryByRole("dialog")).toBeTruthy();
  });
});

describe("Modal con cambios sin guardar", () => {
  it("sin haber escrito nada, Escape cierra sin preguntar", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));

    await teclado.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("con algo escrito, Escape pregunta antes de descartarlo", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));
    await teclado.type(screen.getByLabelText("Alias"), "Tarjeta Ficticia");

    await teclado.keyboard("{Escape}");

    const pregunta = screen.getByRole("dialog", { name: "¿Descartar los cambios?" });
    expect(pregunta).toBeTruthy();
    // Lo seguro va primero: un Enter por inercia no tira lo capturado.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));

    // Seguir editando deja el formulario como estaba.
    await teclado.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "¿Descartar los cambios?" })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Alias").value).toBe("Tarjeta Ficticia");
  });

  it("la ✕ también pregunta, y «Descartar» cierra el formulario", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));
    await teclado.type(screen.getByLabelText("Alias"), "Tarjeta Ficticia");

    await teclado.click(screen.getByRole("button", { name: "Cerrar" }));
    await teclado.click(screen.getByRole("button", { name: "Descartar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("al volver a abrirlo, empieza sin cambios", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    const abrir = screen.getByRole("button", { name: "Nueva tarjeta" });
    await teclado.click(abrir);
    await teclado.type(screen.getByLabelText("Alias"), "Tarjeta Ficticia");
    await teclado.keyboard("{Escape}");
    await teclado.click(screen.getByRole("button", { name: "Descartar" }));

    await teclado.click(abrir);
    await teclado.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/** Un detalle abierto y, encima, la confirmación de una acción irreversible. */
function PantallaConModalesApilados() {
  const [detalle, setDetalle] = useState(false);
  const [confirmando, setConfirmando] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setDetalle(true)}>
        Ver crédito
      </button>
      <Modal
        abierto={detalle}
        titulo="Automóvil (ejemplo)"
        onCerrar={() => setDetalle(false)}
      >
        <button type="button" onClick={() => setConfirmando(true)}>
          Eliminar crédito
        </button>
      </Modal>
      <DialogoConfirmacion
        abierto={confirmando}
        titulo="Eliminar el crédito"
        mensaje="Se eliminará el crédito junto con toda su tabla de pagos."
        onCancelar={() => setConfirmando(false)}
        onConfirmar={() => setConfirmando(false)}
      />
    </>
  );
}

describe("Modales apilados", () => {
  it("Escape cierra solo el de encima, no los dos", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModalesApilados />);
    await teclado.click(screen.getByRole("button", { name: "Ver crédito" }));
    await teclado.click(screen.getByRole("button", { name: "Eliminar crédito" }));

    expect(screen.getAllByRole("dialog")).toHaveLength(2);

    await teclado.keyboard("{Escape}");
    const restantes = screen.getAllByRole("dialog");
    expect(restantes).toHaveLength(1);
    expect(restantes[0].getAttribute("aria-label")).toBe("Automóvil (ejemplo)");

    await teclado.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("el foco inicial de la confirmación va a Cancelar, no a la acción destructiva", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModalesApilados />);
    await teclado.click(screen.getByRole("button", { name: "Ver crédito" }));
    await teclado.click(screen.getByRole("button", { name: "Eliminar crédito" }));

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));
  });
});

/** Un formulario que abre otro encima, los dos con algo escrito. */
function PantallaConDosFormularios() {
  const [gasto, setGasto] = useState(false);
  const [etiqueta, setEtiqueta] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setGasto(true)}>
        Nuevo gasto
      </button>
      <Modal abierto={gasto} titulo="Nuevo gasto" onCerrar={() => setGasto(false)}>
        <label>
          Descripción
          <input type="text" />
        </label>
        <button type="button" onClick={() => setEtiqueta(true)}>
          Nueva etiqueta
        </button>
      </Modal>
      <Modal abierto={etiqueta} titulo="Nueva etiqueta" onCerrar={() => setEtiqueta(false)}>
        <label>
          Nombre
          <input type="text" />
        </label>
      </Modal>
    </>
  );
}

describe("sesión vencida con un formulario a medio llenar", () => {
  const AVISO =
    "Tu sesión expiró y estos datos no se guardaron. Entra de nuevo para continuar.";

  async function abrirYEscribir() {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));
    await teclado.type(screen.getByLabelText("Alias"), "Tarjeta Ficticia");
    return teclado;
  }

  async function vencer(expulsar: () => void): Promise<boolean> {
    let aplazada = false;
    await act(async () => {
      aplazada = aplazarExpulsion(expulsar);
    });
    return aplazada;
  }

  it("con cambios, la expulsión espera y el modal avisa hasta pulsar «Entrar de nuevo»", async () => {
    const teclado = await abrirYEscribir();
    const expulsar = vi.fn();

    expect(await vencer(expulsar)).toBe(true);
    expect(expulsar).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain(AVISO);
    expect(screen.getByLabelText<HTMLInputElement>("Alias").value).toBe("Tarjeta Ficticia");

    await teclado.click(screen.getByRole("button", { name: "Entrar de nuevo" }));
    expect(expulsar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("al descartar el formulario con la expulsión pendiente, expulsa", async () => {
    const teclado = await abrirYEscribir();
    const expulsar = vi.fn();
    await vencer(expulsar);

    await teclado.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(expulsar).not.toHaveBeenCalled();
    await teclado.click(screen.getByRole("button", { name: "Descartar" }));

    expect(expulsar).toHaveBeenCalledTimes(1);
  });

  it("con dos modales con cambios, avisa solo el de más arriba", async () => {
    const teclado = usuario.setup();
    render(<PantallaConDosFormularios />);
    await teclado.click(screen.getByRole("button", { name: "Nuevo gasto" }));
    await teclado.type(screen.getByLabelText("Descripción"), "Supermercado Ejemplo");
    await teclado.click(screen.getByRole("button", { name: "Nueva etiqueta" }));
    await teclado.type(screen.getByLabelText("Nombre"), "Despensa");

    const expulsar = vi.fn();
    expect(await vencer(expulsar)).toBe(true);

    const avisos = screen.getAllByRole("alert");
    expect(avisos).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Nueva etiqueta" }).contains(avisos[0])).toBe(true);
    expect(avisos[0].textContent).toContain(
      "Tu sesión expiró y no se guardaron estos datos ni los de las ventanas de abajo. Entra de nuevo para continuar.",
    );

    // Al descartar el de arriba, el aviso pasa al que queda: la espera sigue.
    await teclado.keyboard("{Escape}");
    await teclado.click(screen.getByRole("button", { name: "Descartar" }));
    expect(expulsar).not.toHaveBeenCalled();
    const restantes = screen.getAllByRole("alert");
    expect(restantes).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Nuevo gasto" }).contains(restantes[0])).toBe(true);
    // Ya no queda ninguna ventana debajo: vuelve el texto de siempre.
    expect(restantes[0].textContent).toContain(AVISO);
    expect(restantes[0].textContent).not.toContain("ventanas de abajo");

    await teclado.click(screen.getByRole("button", { name: "Entrar de nuevo" }));
    expect(expulsar).toHaveBeenCalledTimes(1);
  });

  it("sin cambios, no se aplaza", async () => {
    const teclado = usuario.setup();
    render(<PantallaConModal />);
    await teclado.click(screen.getByRole("button", { name: "Nueva tarjeta" }));

    expect(aplazarExpulsion(vi.fn())).toBe(false);
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});
