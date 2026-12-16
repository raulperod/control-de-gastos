// @vitest-environment jsdom

/**
 * Pruebas de «Cambiar contraseña», «Verificación en dos pasos», «Mis datos» y «Respaldo» en Ajustes.
 *
 * La sesión se sustituye por un falso: lo que se prueba es lo que la pantalla
 * valida, manda y avisa, no lo que Supabase responde.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Dispositivo } from "../sesion/contextoSesion";

const cambiarContrasena = vi.fn<(contrasena: string) => Promise<string | null>>();
const listarDispositivos = vi.fn<() => Promise<Dispositivo[] | { error: string }>>();
const agregarDispositivo =
  vi.fn<(nombre: string) => Promise<{ id: string; qr: string; clave: string } | { error: string }>>();
const confirmarDispositivo = vi.fn<(id: string, codigo: string) => Promise<string | null>>();
const quitarDispositivo = vi.fn<(id: string) => Promise<string | null>>();
const estadoDesbloqueo = vi.fn<() => Promise<{ soportado: boolean; activo: boolean }>>();
const activarDesbloqueo = vi.fn<() => Promise<string | null>>();
const desactivarDesbloqueo = vi.fn<() => Promise<string | null>>();

vi.mock("../sesion/contextoSesion", () => ({
  useSesion: () => ({
    estado: "con_sesion",
    correo: "ana@ejemplo.test",
    cambiarContrasena: (contrasena: string) => cambiarContrasena(contrasena),
    listarDispositivos: () => listarDispositivos(),
    agregarDispositivo: (nombre: string) => agregarDispositivo(nombre),
    confirmarDispositivo: (id: string, codigo: string) => confirmarDispositivo(id, codigo),
    quitarDispositivo: (id: string) => quitarDispositivo(id),
    estadoDesbloqueo: () => estadoDesbloqueo(),
    activarDesbloqueo: () => activarDesbloqueo(),
    desactivarDesbloqueo: () => desactivarDesbloqueo(),
  }),
}));

const PRINCIPAL: Dispositivo = {
  id: "factor-principal",
  nombre: "Dispositivo principal",
  creadoEn: "2026-11-01T18:00:00Z",
};
const CELULAR: Dispositivo = { id: "factor-celular", nombre: "Celular", creadoEn: "2026-11-05T18:00:00Z" };
const TABLETA: Dispositivo = { id: "factor-tableta", nombre: "Tableta", creadoEn: "2026-11-08T18:00:00Z" };
const ALTA = { id: "factor-tableta", qr: "data:image/svg+xml;base64,PHN2Zy8+", clave: "CLAVEDEEJEMPLO234" };

const actualizarConfiguracion = vi.fn(async (datos: unknown) => datos);
const descargar = vi.fn<(ruta: string, parametros?: Record<string, unknown>) => Promise<void>>();

vi.mock("../api/cliente", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../api/cliente")>()),
  descargar: (ruta: string, parametros?: Record<string, unknown>) => descargar(ruta, parametros),
}));

const ESTADO_RESPALDO = {
  ultimo_respaldo: "2026-12-05",
  dias_desde_el_ultimo: 9,
  aviso_activo: true,
  pospuesto_hasta: null,
  toca_recordar: true,
};
const COPIA = {
  version: 1,
  generado_el: "2026-12-14",
  tablas: {
    gastos: Array.from({ length: 12 }, (_, i) => ({ id: i + 1 })),
    tarjetas: [{ id: 1 }],
    configuracion: [],
  },
};
const estadoRespaldo = vi.fn(async () => ESTADO_RESPALDO);
const copiaRespaldo = vi.fn(async () => COPIA);
const registrarRespaldo = vi.fn(async () => ({
  ...ESTADO_RESPALDO,
  ultimo_respaldo: "2026-12-14",
  dias_desde_el_ultimo: 0,
  toca_recordar: false,
}));
const cambiarAviso = vi.fn(async (activo: boolean) => ({ ...ESTADO_RESPALDO, aviso_activo: activo }));
const restaurarRespaldo = vi.fn(async (_copia: unknown) => ({
  tablas: { gastos: 12 },
  generado_el: "2026-12-14",
}));
const cifrarRespaldo = vi.fn(async (_contenido: string, _contrasena: string) => new Uint8Array([1, 2, 3]));
const descifrarRespaldo = vi.fn(async (_archivo: Uint8Array, _contrasena: string) => JSON.stringify(COPIA));
const guardarArchivo = vi.fn((_contenido: Blob, _nombre: string) => undefined);

vi.mock("../utilidades/cifradoRespaldo", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../utilidades/cifradoRespaldo")>()),
  cifrarRespaldo: (contenido: string, contrasena: string) => cifrarRespaldo(contenido, contrasena),
  descifrarRespaldo: (archivo: Uint8Array, contrasena: string) => descifrarRespaldo(archivo, contrasena),
}));

vi.mock("../utilidades/archivos", () => ({
  guardarArchivo: (contenido: Blob, nombre: string) => guardarArchivo(contenido, nombre),
  // jsdom 25 no implementa `Blob.arrayBuffer`; el contenido lo inventa el descifrado simulado.
  leerBytes: async () => new Uint8Array([1, 2, 3]),
}));

vi.mock("../api/conexiones", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("../api/conexiones")>()),
  conexionesApi: { lista: async () => [], actividad: async () => [], revocar: async () => undefined },
}));

vi.mock("../api/recursos", () => ({
  CLAVE_RESPALDO: ["respaldo"],
  etiquetasApi: { listar: async () => [] },
  respaldoApi: {
    estado: () => estadoRespaldo(),
    copia: () => copiaRespaldo(),
    registrar: () => registrarRespaldo(),
    cambiarAviso: (activo: boolean) => cambiarAviso(activo),
    restaurar: (copia: unknown) => restaurarRespaldo(copia),
  },
  sistemaApi: {
    configuracion: async () => ({
      umbral_utilizacion_medio: 30,
      umbral_utilizacion_alto: 70,
      umbral_presupuesto_alerta: 80,
      umbral_presupuesto_excedido: 100,
      tasa_isr_ahorro_bps: 50,
    }),
    actualizarConfiguracion: (datos: unknown) => actualizarConfiguracion(datos),
  },
}));

import Ajustes from "./Ajustes";

beforeEach(() => {
  listarDispositivos.mockResolvedValue([PRINCIPAL]);
  estadoDesbloqueo.mockResolvedValue({ soportado: true, activo: false });
});

afterEach(() => {
  cleanup();
  cambiarContrasena.mockReset();
  descargar.mockReset();
  actualizarConfiguracion.mockClear();
  listarDispositivos.mockReset();
  agregarDispositivo.mockReset();
  confirmarDispositivo.mockReset();
  quitarDispositivo.mockReset();
  estadoDesbloqueo.mockReset();
  activarDesbloqueo.mockReset();
  desactivarDesbloqueo.mockReset();
  for (const simulado of [
    estadoRespaldo,
    copiaRespaldo,
    registrarRespaldo,
    cambiarAviso,
    restaurarRespaldo,
    cifrarRespaldo,
    descifrarRespaldo,
    guardarArchivo,
  ]) {
    simulado.mockClear();
  }
});

function abrir() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Ajustes />
    </QueryClientProvider>,
  );
}

async function escribir(nueva: string, repetida: string) {
  // Dentro de su panel: «Respaldo» también tiene un «Repite la contraseña…».
  const panel = screen.getByRole("heading", { level: 2, name: "Contraseña" }).closest("section") as HTMLElement;
  await usuario.type(within(panel).getByLabelText("Contraseña nueva", { exact: false }), nueva);
  await usuario.type(within(panel).getByLabelText("Repite la contraseña", { exact: false }), repetida);
}

describe("Cambiar contraseña en Ajustes", () => {
  it("cambia la contraseña y avisa", async () => {
    cambiarContrasena.mockResolvedValue(null);
    abrir();
    await escribir("clave-segura-1", "clave-segura-1");
    await usuario.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    await waitFor(() => expect(screen.getByText("Contraseña cambiada")).toBeTruthy());
    expect(cambiarContrasena).toHaveBeenCalledWith("clave-segura-1");
    expect((screen.getByLabelText("Contraseña nueva", { exact: false }) as HTMLInputElement).value).toBe("");
  });

  it("no envía si no coinciden", async () => {
    abrir();
    await escribir("clave-segura-1", "clave-segura-2");
    await usuario.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    expect(screen.getByText("Las contraseñas no coinciden.")).toBeTruthy();
    expect(cambiarContrasena).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      within(screen.getByRole("heading", { level: 2, name: "Contraseña" }).closest("section") as HTMLElement)
        .getByLabelText("Repite la contraseña", { exact: false }),
    );
  });

  it("muestra el error de Supabase en español", async () => {
    cambiarContrasena.mockResolvedValue(
      "No se pudo cambiar la contraseña. Usa una distinta a la anterior.",
    );
    abrir();
    await escribir("clave-segura-1", "clave-segura-1");
    await usuario.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    await waitFor(() =>
      expect(
        screen.getByText("No se pudo cambiar la contraseña. Usa una distinta a la anterior."),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Contraseña cambiada")).toBeNull();
  });
});

describe("Verificación en dos pasos en Ajustes", () => {
  const avisoDeRespaldo = "Agrega un dispositivo de respaldo por si pierdes tu celular.";

  async function pedirAlta(nombre: string) {
    await usuario.click(await screen.findByRole("button", { name: "Agregar dispositivo de respaldo" }));
    await usuario.type(screen.getByLabelText("Nombre del dispositivo", { exact: false }), nombre);
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
  }

  it("con un solo dispositivo no deja quitarlo y lo explica", async () => {
    abrir();

    const quitar = await screen.findByRole("button", { name: "Quitar «Dispositivo principal»" });
    expect((quitar as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Es tu único dispositivo. Agrega otro antes de quitar este.")).toBeTruthy();
  });

  it("con un solo dispositivo recomienda, con color y texto, agregar uno de respaldo", async () => {
    abrir();

    const aviso = await screen.findByText(avisoDeRespaldo);
    expect(aviso.className).toContain("text-atencion");
  });

  it("muestra la fecha de alta en dd/mm/aaaa", async () => {
    abrir();

    expect(await screen.findByText(/01\/11\/2026/)).toBeTruthy();
  });

  it("con dos dispositivos, «Quitar» confirma nombrando el dispositivo y lo quita", async () => {
    listarDispositivos.mockResolvedValue([PRINCIPAL, CELULAR]);
    quitarDispositivo.mockResolvedValue(null);
    abrir();

    const quitar = await screen.findByRole("button", { name: "Quitar «Celular»" });
    expect((quitar as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(avisoDeRespaldo)).toBeNull();
    await usuario.click(quitar);

    const dialogo = await screen.findByRole("dialog", { name: "¿Quitar el dispositivo?" });
    expect(dialogo.textContent).toContain("Celular");
    // La sesión baja de nivel al renovarse si se quita el dispositivo con que se entró.
    expect(dialogo.textContent).toContain(
      "Si entraste con él en este navegador, después te pediremos el código de otro dispositivo.",
    );
    expect(quitarDispositivo).not.toHaveBeenCalled();

    listarDispositivos.mockResolvedValue([PRINCIPAL]);
    await usuario.click(screen.getByRole("button", { name: "Quitar" }));

    await waitFor(() => expect(quitarDispositivo).toHaveBeenCalledWith("factor-celular"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Quitar «Celular»" })).toBeNull());
  });

  it("al agregar uno de respaldo, un nombre vacío no pide el alta", async () => {
    abrir();
    await pedirAlta("   ");

    expect(screen.getByText("Escribe un nombre para reconocerlo.")).toBeTruthy();
    expect(agregarDispositivo).not.toHaveBeenCalled();
  });

  it("al agregar uno de respaldo muestra el QR y la clave, y al terminar recarga la lista", async () => {
    agregarDispositivo.mockResolvedValue(ALTA);
    confirmarDispositivo.mockResolvedValue(null);
    abrir();
    await pedirAlta("  Tableta  ");

    expect(await screen.findByAltText("Código QR para tu app autenticadora")).toBeTruthy();
    expect(screen.getByText("CLAV EDEE JEMP LO23 4")).toBeTruthy();
    expect(agregarDispositivo).toHaveBeenCalledWith("Tableta");

    listarDispositivos.mockResolvedValue([PRINCIPAL, TABLETA]);
    await usuario.type(screen.getByLabelText("Código de 6 dígitos"), "123456");
    await usuario.click(screen.getByRole("button", { name: "Activar" }));

    await waitFor(() => expect(confirmarDispositivo).toHaveBeenCalledWith("factor-tableta", "123456"));
    expect(await screen.findByRole("button", { name: "Quitar «Tableta»" })).toBeTruthy();
    expect(screen.queryByText(avisoDeRespaldo)).toBeNull();
  });

  it("si el nombre ya existe, lo dice y no muestra el QR", async () => {
    agregarDispositivo.mockResolvedValue({ error: "Ya tienes un dispositivo con ese nombre." });
    abrir();
    await pedirAlta("Dispositivo principal");

    expect(await screen.findByText("Ya tienes un dispositivo con ese nombre.")).toBeTruthy();
    expect(screen.queryByAltText("Código QR para tu app autenticadora")).toBeNull();
  });

  it("si el código no coincide, lo dice y no recarga la lista", async () => {
    agregarDispositivo.mockResolvedValue(ALTA);
    confirmarDispositivo.mockResolvedValue("El código no coincide.");
    abrir();
    await pedirAlta("Tableta");
    await usuario.type(await screen.findByLabelText("Código de 6 dígitos"), "123456");
    await usuario.click(screen.getByRole("button", { name: "Activar" }));

    expect(await screen.findByText("El código no coincide.")).toBeTruthy();
    expect(listarDispositivos).toHaveBeenCalledTimes(1);
  });
});

describe("Desbloqueo con Face ID o huella en Ajustes", () => {
  const TITULO = "Desbloqueo con Face ID o huella";
  const panel = () => screen.getByRole("heading", { level: 2, name: TITULO }).closest("section") as HTMLElement;
  const AVISO_CODIGO =
    "Si Face ID falla, el celular ofrece su código de desbloqueo, así que quien lo conozca podrá abrir la app en este equipo";

  it("sin soporte muestra el aviso y no ofrece activar", async () => {
    estadoDesbloqueo.mockResolvedValue({ soportado: false, activo: false });
    abrir();

    expect(await within(panel()).findByText("Este equipo no permite desbloquear con Face ID o huella")).toBeTruthy();
    expect(within(panel()).queryByRole("button")).toBeNull();
  });

  it("inactivo muestra el aviso del código del teléfono y activa", async () => {
    activarDesbloqueo.mockResolvedValue(null);
    abrir();

    expect(await within(panel()).findByText(AVISO_CODIGO, { exact: false })).toBeTruthy();
    estadoDesbloqueo.mockResolvedValue({ soportado: true, activo: true });
    await usuario.click(within(panel()).getByRole("button", { name: "Activar en este equipo" }));

    await waitFor(() => expect(activarDesbloqueo).toHaveBeenCalledTimes(1));
    expect(await within(panel()).findByText("Activo en este equipo")).toBeTruthy();
    expect(within(panel()).queryByRole("button", { name: "Activar en este equipo" })).toBeNull();
  });

  it("no deja activar dos veces mientras la acción corre", async () => {
    let terminar: (mensaje: string | null) => void = () => {};
    activarDesbloqueo.mockReturnValue(new Promise((resolver) => (terminar = resolver)));
    abrir();
    await usuario.click(await within(panel()).findByRole("button", { name: "Activar en este equipo" }));

    const boton = within(panel()).getByRole("button", { name: /Activando/ });
    expect((boton as HTMLButtonElement).disabled).toBe(true);
    await usuario.click(boton);
    expect(activarDesbloqueo).toHaveBeenCalledTimes(1);
    terminar(null);
    await waitFor(() => expect(within(panel()).getByRole("button", { name: "Activar en este equipo" })).toBeTruthy());
  });

  it("activo pide confirmación antes de desactivar", async () => {
    estadoDesbloqueo.mockResolvedValue({ soportado: true, activo: true });
    desactivarDesbloqueo.mockResolvedValue(null);
    abrir();

    expect(await within(panel()).findByText("Activo en este equipo")).toBeTruthy();
    await usuario.click(within(panel()).getByRole("button", { name: "Desactivar" }));

    const dialogo = await screen.findByRole("dialog");
    expect(dialogo.textContent).toContain("La sesión de este equipo dejará de estar protegida con Face ID o huella");
    expect(dialogo.textContent).toContain("desde sus ajustes");
    expect(desactivarDesbloqueo).not.toHaveBeenCalled();

    estadoDesbloqueo.mockResolvedValue({ soportado: true, activo: false });
    await usuario.click(within(dialogo).getByRole("button", { name: "Desactivar" }));

    await waitFor(() => expect(desactivarDesbloqueo).toHaveBeenCalledTimes(1));
    expect(await within(panel()).findByRole("button", { name: "Activar en este equipo" })).toBeTruthy();
  });

  it("muestra el error si activar falla y sigue inactivo", async () => {
    activarDesbloqueo.mockResolvedValue("No se pudo activar el desbloqueo en este equipo.");
    abrir();
    await usuario.click(await within(panel()).findByRole("button", { name: "Activar en este equipo" }));

    expect(await within(panel()).findByText("No se pudo activar el desbloqueo en este equipo.")).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "Activar en este equipo" })).toBeTruthy();
  });

  it("muestra el error si desactivar falla y sigue activo", async () => {
    estadoDesbloqueo.mockResolvedValue({ soportado: true, activo: true });
    desactivarDesbloqueo.mockResolvedValue("No se pudo desactivar el desbloqueo.");
    abrir();
    await usuario.click(await within(panel()).findByRole("button", { name: "Desactivar" }));
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Desactivar" }));

    expect(await within(panel()).findByText("No se pudo desactivar el desbloqueo.")).toBeTruthy();
    expect(within(panel()).getByText("Activo en este equipo")).toBeTruthy();
  });
});

describe("Descargar mis datos en Ajustes", () => {
  it("muestra «Descargar mis datos» y llama a descargar(\"/exportar/mis-datos\")", async () => {
    descargar.mockResolvedValue(undefined);
    abrir();

    expect(screen.getByText(/^Un archivo JSON sin cifrar con todo lo que llevas registrado\./)).toBeTruthy();
    await usuario.click(screen.getByRole("button", { name: "Descargar mis datos" }));

    await waitFor(() => expect(descargar).toHaveBeenCalledWith("/exportar/mis-datos", undefined));
  });

  it("avisa si la descarga falla", async () => {
    descargar.mockRejectedValue(new Error("No se pudo preparar el archivo."));
    abrir();
    await usuario.click(screen.getByRole("button", { name: "Descargar mis datos" }));

    await waitFor(() => expect(screen.getByText("No se pudo preparar el archivo.")).toBeTruthy());
  });
});

describe("Estructura de Ajustes", () => {
  const panelDe = (titulo: string) =>
    screen.getByRole("heading", { level: 2, name: titulo }).closest("section") as HTMLElement;

  it("ordena los paneles como en la spec", async () => {
    abrir();
    await screen.findByRole("heading", { level: 2, name: "Cuentas de ahorro" });

    const titulos = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titulos).toEqual([
      "Apariencia",
      "Etiquetas",
      "Umbrales de alerta",
      "Cuentas de ahorro",
      "Exportar movimientos",
      "Mis datos",
      "Respaldo",
      "Apps conectadas",
      "Contraseña",
      "Verificación en dos pasos",
      "Desbloqueo con Face ID o huella",
    ]);
  });

  it("la retención de ISR vive en «Cuentas de ahorro», no en los umbrales", async () => {
    abrir();
    await screen.findByRole("heading", { level: 2, name: "Cuentas de ahorro" });
    const cajas = await within(panelDe("Cuentas de ahorro")).findByLabelText(/Retención de ISR del ahorro/);

    expect(cajas).toBeTruthy();
    expect(within(panelDe("Umbrales de alerta")).queryByLabelText(/Retención de ISR del ahorro/)).toBeNull();
  });

  it("fuera de los diálogos hay a lo más un botón principal", async () => {
    abrir();
    await within(panelDe("Cuentas de ahorro")).findByLabelText(/Retención de ISR del ahorro/);

    // Un interruptor encendido también lleva el relleno del acento, y no es un botón de acción.
    const principales = Array.from(document.querySelectorAll("button")).filter(
      (b) => b.className.includes("bg-acento-relleno") && b.getAttribute("role") !== "switch",
    );
    expect(principales.length).toBeLessThanOrEqual(1);
  });

  it("«Guardar retención» manda solo la retención, en puntos base", async () => {
    abrir();
    const campo = await within(panelDe("Cuentas de ahorro")).findByLabelText(/Retención de ISR del ahorro/);
    await usuario.clear(campo);
    await usuario.type(campo, "1.25");
    await usuario.click(screen.getByRole("button", { name: "Guardar retención" }));

    await waitFor(() => expect(actualizarConfiguracion).toHaveBeenCalledWith({ tasa_isr_ahorro_bps: 125 }));
  });

  it("una retención fuera de rango se avisa y no se guarda", async () => {
    abrir();
    const campo = await within(panelDe("Cuentas de ahorro")).findByLabelText(/Retención de ISR del ahorro/);
    await usuario.clear(campo);
    await usuario.type(campo, "25");

    expect(screen.getByText("La retención de ISR debe ser un porcentaje entre 0 y 20.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Guardar retención" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Exportar movimientos", () => {
  const panel = () =>
    screen.getByRole("heading", { level: 2, name: "Exportar movimientos" }).closest("section") as HTMLElement;

  it("avisa «Archivo descargado» tras la descarga", async () => {
    descargar.mockResolvedValue(undefined);
    abrir();
    await usuario.click(within(panel()).getByRole("button", { name: "Descargar CSV" }));

    expect(await screen.findByText("Archivo descargado")).toBeTruthy();
  });

  it("al empezar otra descarga y al fallar ya no dice «Archivo descargado»", async () => {
    descargar.mockResolvedValueOnce(undefined);
    abrir();
    await usuario.click(within(panel()).getByRole("button", { name: "Descargar CSV" }));
    expect(await screen.findByText("Archivo descargado")).toBeTruthy();

    let fallar: (error: Error) => void = () => {};
    descargar.mockReturnValueOnce(new Promise<void>((_, rechazar) => (fallar = rechazar)));
    await usuario.click(within(panel()).getByRole("button", { name: "Descargar Excel" }));
    expect(screen.queryByText("Archivo descargado")).toBeNull();

    fallar(new Error("No se pudo preparar el archivo."));
    expect(await within(panel()).findByText("No se pudo preparar el archivo.")).toBeTruthy();
    expect(screen.queryByText("Archivo descargado")).toBeNull();
  });

  it("dice «Preparando…» en el botón activo mientras descarga", async () => {
    let terminar: () => void = () => {};
    descargar.mockReturnValue(new Promise<void>((resolver) => (terminar = resolver)));
    abrir();
    await usuario.click(within(panel()).getByRole("button", { name: "Descargar Excel" }));

    expect(await within(panel()).findByRole("button", { name: "Preparando…" })).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "Descargar CSV" })).toHaveProperty("disabled", true);
    terminar();
    await waitFor(() => expect(within(panel()).getByRole("button", { name: "Descargar Excel" })).toBeTruthy());
  });

  it("con la fecha inicial posterior a la final avisa y deshabilita ambos formatos", async () => {
    abrir();
    const [desde, hasta] = Array.from(panel().querySelectorAll("input[type=date]")) as HTMLInputElement[];
    fireEvent.change(hasta, { target: { value: "2026-01-10" } });
    fireEvent.change(desde, { target: { value: "2026-02-01" } });

    expect(within(panel()).getByText("La fecha inicial es posterior a la final. Cambia una de las dos.")).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "Descargar CSV" })).toHaveProperty("disabled", true);
    expect(within(panel()).getByRole("button", { name: "Descargar Excel" })).toHaveProperty("disabled", true);
  });

  it("abre con el rango de «Este mes», y ese atajo sale marcado", async () => {
    // A mitad de mes: el día de hoy no coincide con el último del mes.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 10, 10, 12, 0, 0));
    try {
      abrir();
      const [desde, hasta] = Array.from(panel().querySelectorAll("input[type=date]")) as HTMLInputElement[];
      expect(desde.value).toBe("2026-11-01");
      expect(hasta.value).toBe("2026-11-30");
      expect(within(panel()).getByRole("button", { name: "Este mes" }).getAttribute("aria-pressed")).toBe(
        "true",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("los atajos fijan el rango", async () => {
    abrir();
    await usuario.click(within(panel()).getByRole("button", { name: "Este año" }));
    const [desde, hasta] = Array.from(panel().querySelectorAll("input[type=date]")) as HTMLInputElement[];
    expect(desde.value).toMatch(/^\d{4}-01-01$/);
    expect(hasta.value).toMatch(/^\d{4}-12-31$/);
  });

  it("el atajo que coincide con las fechas queda marcado y se desmarca al editarlas", async () => {
    abrir();
    const atajo = (nombre: string) =>
      within(panel()).getByRole("button", { name: nombre }).getAttribute("aria-pressed");
    expect(atajo("Este año")).toBe("false");

    await usuario.click(within(panel()).getByRole("button", { name: "Este año" }));
    expect(atajo("Este año")).toBe("true");
    expect(atajo("Este mes")).toBe("false");

    const [desde] = Array.from(panel().querySelectorAll("input[type=date]")) as HTMLInputElement[];
    fireEvent.change(desde, { target: { value: "2026-03-01" } });
    expect(atajo("Este año")).toBe("false");
  });
});

describe("Respaldo en Ajustes", () => {
  const panelRespaldo = async () => {
    await screen.findByText("Último respaldo: hace 9 días (05/12/2026). Toca hacer uno nuevo.");
    return screen.getByRole("heading", { level: 2, name: "Respaldo" }).closest("section") as HTMLElement;
  };

  it("dice cuándo fue el último respaldo, con color y texto si ya toca otro", async () => {
    abrir();
    const panel = await panelRespaldo();
    expect(within(panel).getByText(/Último respaldo/).className).toContain("text-atencion");
  });

  it("descarga el respaldo cifrado, con la fecha en el nombre, y lo anota", async () => {
    abrir();
    const panel = await panelRespaldo();
    await usuario.type(within(panel).getByLabelText(/^Contraseña del respaldo/), "una contraseña larga");
    await usuario.type(
      within(panel).getByLabelText("Repite la contraseña del respaldo"),
      "una contraseña larga",
    );
    await usuario.click(within(panel).getByRole("button", { name: "Descargar respaldo" }));

    await waitFor(() =>
      expect(within(panel).getByText(/^Se descargó respaldo-control-gastos-2026-12-14\.cgr\./)).toBeTruthy(),
    );
    expect(cifrarRespaldo).toHaveBeenCalledWith(JSON.stringify(COPIA), "una contraseña larga");
    expect(guardarArchivo).toHaveBeenCalledWith(expect.any(Blob), "respaldo-control-gastos-2026-12-14.cgr");
    expect(registrarRespaldo).toHaveBeenCalledTimes(1);
    expect(within(panel).getByText("Último respaldo: hoy (14/12/2026).")).toBeTruthy();
    expect((within(panel).getByLabelText(/^Contraseña del respaldo/) as HTMLInputElement).value).toBe("");
    // Vacío tras descargar, pero sin estrenarse en rojo.
    expect(within(panel).queryByText("Al menos 12 caracteres.")).toBeNull();
  });

  it("si no se puede anotar la fecha, dice que el archivo sí se descargó", async () => {
    registrarRespaldo.mockRejectedValueOnce(new Error("No hay conexión con el servidor."));
    abrir();
    const panel = await panelRespaldo();
    await usuario.type(within(panel).getByLabelText(/^Contraseña del respaldo/), "una contraseña larga");
    await usuario.type(
      within(panel).getByLabelText("Repite la contraseña del respaldo"),
      "una contraseña larga",
    );
    await usuario.click(within(panel).getByRole("button", { name: "Descargar respaldo" }));

    expect(
      await within(panel).findByText(
        /^Se descargó respaldo-control-gastos-2026-12-14\.cgr, pero no se pudo anotar la fecha/,
      ),
    ).toBeTruthy();
    expect(guardarArchivo).toHaveBeenCalledTimes(1);
  });

  it("ni la contraseña ni los datos quedan en el almacenamiento del navegador", async () => {
    localStorage.clear();
    sessionStorage.clear();
    abrir();
    const panel = await panelRespaldo();
    await usuario.type(within(panel).getByLabelText(/^Contraseña del respaldo/), "una contraseña larga");
    await usuario.type(
      within(panel).getByLabelText("Repite la contraseña del respaldo"),
      "una contraseña larga",
    );
    await usuario.click(within(panel).getByRole("button", { name: "Descargar respaldo" }));
    await waitFor(() => expect(registrarRespaldo).toHaveBeenCalled());

    const guardado = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(guardado).not.toContain("una contraseña larga");
    expect(guardado).not.toContain("gastos");
  });

  it("con una contraseña corta lo dice y no pide los datos", async () => {
    abrir();
    const panel = await panelRespaldo();
    await usuario.type(within(panel).getByLabelText(/^Contraseña del respaldo/), "corta");
    await usuario.click(within(panel).getByRole("button", { name: "Descargar respaldo" }));

    expect(within(panel).getByText("Al menos 12 caracteres.")).toBeTruthy();
    expect(copiaRespaldo).not.toHaveBeenCalled();
  });

  it("si las contraseñas no coinciden no descarga nada", async () => {
    abrir();
    const panel = await panelRespaldo();
    await usuario.type(within(panel).getByLabelText(/^Contraseña del respaldo/), "una contraseña larga");
    await usuario.type(within(panel).getByLabelText("Repite la contraseña del respaldo"), "otra distinta larga");
    await usuario.click(within(panel).getByRole("button", { name: "Descargar respaldo" }));

    expect(within(panel).getByText("Las contraseñas no coinciden.")).toBeTruthy();
    expect(copiaRespaldo).not.toHaveBeenCalled();
    expect(registrarRespaldo).not.toHaveBeenCalled();
  });

  async function revisarArchivo(panel: HTMLElement) {
    const archivo = new File([new Uint8Array([1, 2, 3])], "respaldo-control-gastos-2026-12-14.cgr");
    await usuario.upload(within(panel).getByLabelText(/^Archivo del respaldo/), archivo);
    await usuario.type(within(panel).getByLabelText("Contraseña con que lo cifraste"), "una contraseña larga");
    await usuario.click(within(panel).getByRole("button", { name: "Revisar respaldo" }));
  }

  it("antes de restaurar muestra qué trae el respaldo y pide confirmación", async () => {
    abrir();
    const panel = await panelRespaldo();
    await revisarArchivo(panel);

    const dialogo = await screen.findByRole("dialog", { name: "¿Reemplazar todos tus datos?" });
    expect(within(dialogo).getByText(/respaldo del 14\/12\/2026\. No se puede deshacer\./)).toBeTruthy();
    expect(within(dialogo).getByText("12 gastos")).toBeTruthy();
    expect(within(dialogo).getByText("1 tarjeta")).toBeTruthy();
    expect(restaurarRespaldo).not.toHaveBeenCalled();

    await usuario.click(within(dialogo).getByRole("button", { name: "Reemplazar mis datos" }));

    await waitFor(() =>
      expect(screen.getByText("Se restauraron tus datos del respaldo del 14/12/2026.")).toBeTruthy(),
    );
    expect(restaurarRespaldo).toHaveBeenCalledWith(COPIA);
    expect(descifrarRespaldo).toHaveBeenCalledWith(expect.any(Uint8Array), "una contraseña larga");
    // Todo lo de la pantalla cambió: se vuelve a pedir, empezando por el estado del respaldo.
    await waitFor(() => expect(estadoRespaldo).toHaveBeenCalledTimes(2));
  });

  it("cancelar la confirmación no restaura nada", async () => {
    abrir();
    const panel = await panelRespaldo();
    await revisarArchivo(panel);
    const dialogo = await screen.findByRole("dialog", { name: "¿Reemplazar todos tus datos?" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(restaurarRespaldo).not.toHaveBeenCalled();
  });

  it("con la contraseña equivocada lo dice y no ofrece restaurar", async () => {
    descifrarRespaldo.mockRejectedValueOnce(new Error("La contraseña no es correcta o el archivo está dañado."));
    abrir();
    const panel = await panelRespaldo();
    await revisarArchivo(panel);

    expect(
      await within(panel).findByText("La contraseña no es correcta o el archivo está dañado."),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("si el servidor rechaza el respaldo, cierra el diálogo y muestra el motivo", async () => {
    restaurarRespaldo.mockRejectedValueOnce(
      new Error("La base de datos rechazó el contenido del respaldo. No se cambió nada de tus datos."),
    );
    abrir();
    const panel = await panelRespaldo();
    await revisarArchivo(panel);
    const dialogo = await screen.findByRole("dialog", { name: "¿Reemplazar todos tus datos?" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Reemplazar mis datos" }));

    expect(await within(panel).findByText(/No se cambió nada de tus datos\./)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("si lo descifrado no es un respaldo, lo dice y no ofrece restaurar", async () => {
    descifrarRespaldo.mockResolvedValueOnce("esto no es JSON");
    abrir();
    const panel = await panelRespaldo();
    await revisarArchivo(panel);

    expect(await within(panel).findByText("El archivo no es un respaldo de Control de Gastos.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sin archivo no intenta descifrar", async () => {
    abrir();
    const panel = await panelRespaldo();
    await usuario.click(within(panel).getByRole("button", { name: "Revisar respaldo" }));

    expect(within(panel).getByText("Elige el archivo del respaldo.")).toBeTruthy();
    expect(descifrarRespaldo).not.toHaveBeenCalled();
  });

  it("el recordatorio semanal se puede apagar", async () => {
    abrir();
    const panel = await panelRespaldo();
    const interruptor = within(panel).getByRole("switch", { name: "Recordarme cada semana" });
    expect(interruptor.getAttribute("aria-checked")).toBe("true");

    await usuario.click(interruptor);

    await waitFor(() => expect(cambiarAviso).toHaveBeenCalledWith(false));
    await waitFor(() => expect(interruptor.getAttribute("aria-checked")).toBe("false"));
  });

  it("si apagar el recordatorio falla, vuelve a encendido y dice por qué", async () => {
    cambiarAviso.mockRejectedValueOnce(new Error("No hay conexión con el servidor."));
    abrir();
    const panel = await panelRespaldo();
    const interruptor = within(panel).getByRole("switch", { name: "Recordarme cada semana" });

    await usuario.click(interruptor);

    expect(await within(panel).findByText("No hay conexión con el servidor.")).toBeTruthy();
    expect(interruptor.getAttribute("aria-checked")).toBe("true");
  });
});
