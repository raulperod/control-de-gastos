// @vitest-environment jsdom

/**
 * Pruebas del proveedor de sesión.
 *
 * Varios usuarios comparten el navegador: al cerrar la sesión, aquí o en otra
 * pestaña, la caché de consultas debe vaciarse para que nadie vea los datos del
 * anterior. Supabase se reemplaza por un falso que emite los eventos a mano.
 */

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

type Oyente = (evento: string, sesion: unknown) => void;

const { falso, mfa, almacen, almacenSesion } = vi.hoisted(() => {
  const falso = {
    oyentes: new Set<(evento: string, sesion: unknown) => void>(),
    sesion: null as unknown,
    // La que Supabase emite al entrar con contraseña.
    sesionAlEntrar: null as unknown,
    // El real emite SIGNED_OUT al cerrar; se apaga para probar que la limpieza
    // no depende de que el evento llegue.
    signOutEmite: true,
    emitir(evento: string, sesion: unknown) {
      falso.sesion = sesion;
      for (const oyente of falso.oyentes) oyente(evento, sesion);
    },
  };
  const mfa = {
    enroll: vi.fn(),
    challengeAndVerify: vi.fn(),
    listFactors: vi.fn(),
    unenroll: vi.fn(),
  };
  // El almacén real deja a Supabase esperando mientras está bloqueado: la sesión
  // inicial no llega hasta que se abre o se descarta.
  const almacen = {
    estadoActual: "sin_desbloqueo" as "sin_desbloqueo" | "bloqueado" | "abierto",
    registroActual: null as unknown,
    oyentes: new Set<() => void>(),
    pendientes: [] as Array<() => void>,
    cambiar(nuevo: "sin_desbloqueo" | "bloqueado" | "abierto") {
      const salioDelBloqueo = almacen.estadoActual === "bloqueado" && nuevo !== "bloqueado";
      almacen.estadoActual = nuevo;
      for (const oyente of almacen.oyentes) oyente();
      if (salioDelBloqueo) almacen.pendientes.splice(0).forEach((emitir) => emitir());
    },
  };
  const almacenSesion = {
    estado: () => almacen.estadoActual,
    registro: () => almacen.registroActual,
    abrir: vi.fn(),
    descartar: vi.fn(),
    bloquear: vi.fn(),
    proteger: vi.fn(),
    desproteger: vi.fn(),
    alCambiar: (oyente: () => void) => {
      almacen.oyentes.add(oyente);
      return () => {
        almacen.oyentes.delete(oyente);
      };
    },
  };
  return { falso, mfa, almacen, almacenSesion };
});

vi.mock("./desbloqueo/llaveDeAcceso", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("./desbloqueo/llaveDeAcceso")>()),
  soportaDesbloqueo: vi.fn(),
  crearLlave: vi.fn(),
  obtenerSecreto: vi.fn(),
}));

vi.mock("./clienteSupabase", () => ({
  enlaceAlAbrir: null,
  almacenSesion,
  get almacenamientoDelEquipo() {
    return window.localStorage;
  },
  clienteSupabase: {
    auth: {
      getSession: async () => ({ data: { session: falso.sesion }, error: null }),
      signInWithPassword: async () => {
        falso.emitir("SIGNED_IN", falso.sesionAlEntrar);
        return { data: { session: falso.sesionAlEntrar }, error: null };
      },
      onAuthStateChange: (oyente: Oyente) => {
        falso.oyentes.add(oyente);
        // Como el real: la sesión inicial llega después de suscribirse, no antes.
        const emitirInicial = () => queueMicrotask(() => oyente("INITIAL_SESSION", falso.sesion));
        if (almacen.estadoActual === "bloqueado") almacen.pendientes.push(emitirInicial);
        else emitirInicial();
        return {
          data: { subscription: { unsubscribe: () => falso.oyentes.delete(oyente) } },
        };
      },
      mfa,
      signOut: async () => {
        if (!falso.signOutEmite) {
          return { error: { message: "No se pudo contactar al servidor de sesiones." } };
        }
        falso.emitir("SIGNED_OUT", null);
        return { error: null };
      },
    },
  },
}));

import { Modal } from "../componentes/comunes/Modal";
import { RutaProtegida } from "../componentes/comunes/RutaProtegida";
import type { ValorSesion } from "./contextoSesion";
import { aBase64url, deBase64url } from "./desbloqueo/base64url";
import { leerLlaveRecordada, recordarLlave } from "./desbloqueo/almacenSesion";
import {
  crearLlave,
  ErrorDesbloqueo,
  obtenerSecreto,
  soportaDesbloqueo,
} from "./desbloqueo/llaveDeAcceso";
import { MENSAJES_SESION } from "./errores";
import { ProveedorSesion, useSesion } from "./ProveedorSesion";

/** Un JWT sin firma válida: el proveedor solo lee de él el nivel `aal`. */
function tokenCon(carga: object): string {
  const base64url = btoa(JSON.stringify(carga))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `encabezado.${base64url}.firma`;
}

const FACTOR_VERIFICADO = {
  id: "factor-principal",
  friendly_name: "Dispositivo principal",
  factor_type: "totp",
  status: "verified",
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
};
const FACTOR_SIN_VERIFICAR = {
  ...FACTOR_VERIFICADO,
  id: "factor-a-medias",
  status: "unverified",
};

const SESION_EJEMPLO = {
  access_token: tokenCon({ sub: "usuario-ana", aal: "aal2" }),
  user: { id: "usuario-ana", email: "ana@ejemplo.test", factors: [FACTOR_VERIFICADO] },
};
const SESION_OTRA = {
  access_token: tokenCon({ sub: "usuario-beto", aal: "aal2" }),
  user: { id: "usuario-beto", email: "beto@ejemplo.test", factors: [FACTOR_VERIFICADO] },
};
const SESION_SIN_CODIGO = {
  access_token: tokenCon({ sub: "usuario-ana", aal: "aal1" }),
  user: { id: "usuario-ana", email: "ana@ejemplo.test", factors: [FACTOR_VERIFICADO] },
};
const SESION_SIN_DISPOSITIVO = {
  access_token: tokenCon({ sub: "usuario-ana", aal: "aal1" }),
  user: { id: "usuario-ana", email: "ana@ejemplo.test", factors: [FACTOR_SIN_VERIFICAR] },
};

// Simula una pantalla abierta: lee cifras del usuario de la sesión actual y no
// vuelve a pedirlas por su cuenta, como cualquier consulta todavía fresca.
function MuestraCifras() {
  const consulta = useQuery({
    queryKey: ["cifras"],
    queryFn: async () => {
      const sesion = falso.sesion as typeof SESION_EJEMPLO | null;
      return sesion ? `Cifras de ${sesion.user.email}` : "Sin cifras";
    },
    staleTime: Infinity,
  });
  return <p>{consulta.data ?? "cargando cifras"}</p>;
}

function MuestraSesion() {
  const sesion = useSesion();
  return (
    <div>
      <p>
        {sesion.estado === "con_sesion"
          ? `con_sesion:${sesion.correo}`
          : sesion.estado === "falta_segundo_paso"
            ? `falta_segundo_paso:${sesion.paso}:${sesion.correo}`
            : sesion.estado}
      </p>
      {sesion.estado === "sin_sesion" && sesion.expirada && <p>la sesión expiró</p>}
      {sesion.estado === "bloqueada" && sesion.mensaje && <p>{sesion.mensaje}</p>}
      {sesion.estado === "bloqueada" && sesion.irrecuperable && <p>irrecuperable</p>}
      <button type="button" onClick={() => void sesion.cerrarSesion()}>
        Cerrar sesión
      </button>
    </div>
  );
}

function montar(clienteConsultas: QueryClient, hijos: ReactNode = <MuestraSesion />) {
  return render(
    <QueryClientProvider client={clienteConsultas}>
      <ProveedorSesion>{hijos}</ProveedorSesion>
    </QueryClientProvider>,
  );
}

function clienteConDatos(): QueryClient {
  const clienteConsultas = new QueryClient();
  clienteConsultas.setQueryData(["gastos"], [{ id: 1, monto_centavos: 12_345 }]);
  return clienteConsultas;
}

// Deja a mano el valor del contexto para llamar a las acciones desde la prueba.
function CapturaSesion({ en }: { en: { actual: ValorSesion | null } }) {
  en.actual = useSesion();
  return null;
}

async function montarYCapturar(): Promise<{ actual: ValorSesion | null }> {
  const captura: { actual: ValorSesion | null } = { actual: null };
  montar(
    new QueryClient(),
    <>
      <MuestraSesion />
      <CapturaSesion en={captura} />
    </>,
  );
  await waitFor(() => expect(captura.actual?.estado).not.toBe("cargando"));
  return captura;
}

afterEach(() => {
  cleanup();
  for (const funcion of Object.values(mfa)) funcion.mockReset();
  falso.signOutEmite = true;
  falso.oyentes.clear();
  falso.sesion = null;
  falso.sesionAlEntrar = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
  almacen.estadoActual = "sin_desbloqueo";
  almacen.registroActual = null;
  almacen.oyentes.clear();
  almacen.pendientes = [];
  for (const funcion of [
    almacenSesion.abrir,
    almacenSesion.descartar,
    almacenSesion.bloquear,
    almacenSesion.proteger,
    almacenSesion.desproteger,
    vi.mocked(soportaDesbloqueo),
    vi.mocked(crearLlave),
    vi.mocked(obtenerSecreto),
  ]) {
    funcion.mockReset();
  }
});

describe("ProveedorSesion", () => {
  it("test_estado_pasa_de_cargando_a_con_sesion", async () => {
    falso.sesion = SESION_EJEMPLO;

    montar(new QueryClient());

    expect(screen.getByText("cargando")).toBeTruthy();
    expect(await screen.findByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
  });

  it("test_cerrar_sesion_vacia_la_cache", async () => {
    falso.sesion = SESION_EJEMPLO;
    const clienteConsultas = clienteConDatos();
    montar(clienteConsultas);
    await screen.findByText("con_sesion:ana@ejemplo.test");

    await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    expect(clienteConsultas.getQueryData(["gastos"])).toBeUndefined();
    expect(await screen.findByText("sin_sesion")).toBeTruthy();
  });

  it("test_cierre_en_otra_pestana_vacia_la_cache", async () => {
    falso.sesion = SESION_EJEMPLO;
    const clienteConsultas = clienteConDatos();
    montar(clienteConsultas);
    await screen.findByText("con_sesion:ana@ejemplo.test");

    act(() => falso.emitir("SIGNED_OUT", null));

    expect(clienteConsultas.getQueryData(["gastos"])).toBeUndefined();
    expect(screen.getByText("sin_sesion")).toBeTruthy();
  });

  it("test_cerrar_sesion_sin_evento_tambien_vacia_la_cache", async () => {
    falso.sesion = SESION_EJEMPLO;
    falso.signOutEmite = false;
    const clienteConsultas = clienteConDatos();
    montar(clienteConsultas);
    await screen.findByText("con_sesion:ana@ejemplo.test");

    await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    expect(clienteConsultas.getQueryData(["gastos"])).toBeUndefined();
    expect(await screen.findByText("sin_sesion")).toBeTruthy();
  });

  it("test_al_cerrar_sesion_la_pantalla_abierta_no_muestra_datos_previos", async () => {
    falso.sesion = SESION_EJEMPLO;
    const clienteConsultas = new QueryClient();
    montar(
      clienteConsultas,
      <>
        <MuestraSesion />
        <MuestraCifras />
      </>,
    );
    await screen.findByText("Cifras de ana@ejemplo.test");

    await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    await waitFor(() => expect(screen.queryByText("Cifras de ana@ejemplo.test")).toBeNull());
    expect(clienteConsultas.getQueryData(["cifras"])).not.toBe("Cifras de ana@ejemplo.test");
  });

  it("test_cambio_de_usuario_en_otra_pestana_no_deja_datos_del_anterior", async () => {
    falso.sesion = SESION_EJEMPLO;
    const clienteConsultas = new QueryClient();
    montar(
      clienteConsultas,
      <>
        <MuestraSesion />
        <MuestraCifras />
      </>,
    );
    await screen.findByText("Cifras de ana@ejemplo.test");

    act(() => falso.emitir("SIGNED_IN", SESION_OTRA));

    expect(await screen.findByText("Cifras de beto@ejemplo.test")).toBeTruthy();
    expect(screen.queryByText("Cifras de ana@ejemplo.test")).toBeNull();
    expect(clienteConsultas.getQueryData(["cifras"])).toBe("Cifras de beto@ejemplo.test");
  });

  it("test_sesion_terminada_por_supabase_se_marca_expirada", async () => {
    // Un token de renovación revocado o un usuario borrado: Supabase cierra la
    // sesión por su cuenta, sin que nadie haya pulsado «Cerrar sesión».
    falso.sesion = SESION_EJEMPLO;
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    act(() => falso.emitir("SIGNED_OUT", null));

    expect(screen.getByText("sin_sesion")).toBeTruthy();
    expect(screen.getByText("la sesión expiró")).toBeTruthy();
  });

  it("test_cerrar_sesion_aqui_no_se_marca_expirada", async () => {
    falso.sesion = SESION_EJEMPLO;
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    expect(await screen.findByText("sin_sesion")).toBeTruthy();
    expect(screen.queryByText("la sesión expiró")).toBeNull();
  });

  it("test_cerrar_sesion_en_otra_pestana_no_se_marca_expirada", async () => {
    // Dos proveedores con el mismo Supabase falso son dos pestañas: el
    // SIGNED_OUT de la que cierra llega también a la otra.
    falso.sesion = SESION_EJEMPLO;
    render(
      <>
        <QueryClientProvider client={new QueryClient()}>
          <ProveedorSesion>
            <section aria-label="pestaña que cierra">
              <MuestraSesion />
            </section>
          </ProveedorSesion>
        </QueryClientProvider>
        <QueryClientProvider client={new QueryClient()}>
          <ProveedorSesion>
            <section aria-label="otra pestaña">
              <MuestraSesion />
            </section>
          </ProveedorSesion>
        </QueryClientProvider>
      </>,
    );
    await waitFor(() =>
      expect(screen.getAllByText("con_sesion:ana@ejemplo.test")).toHaveLength(2),
    );

    const [cierra] = screen.getAllByRole("button", { name: "Cerrar sesión" });
    await usuario.click(cierra);

    await waitFor(() => expect(screen.getAllByText("sin_sesion")).toHaveLength(2));
    expect(screen.queryByText("la sesión expiró")).toBeNull();
  });
});

describe("sesión que vence con un formulario a medio llenar", () => {
  const AVISO =
    "Tu sesión expiró y estos datos no se guardaron. Entra de nuevo para continuar.";

  function PantallaConFormulario() {
    const [abierto, setAbierto] = useState(true);
    return (
      <>
        <MuestraSesion />
        <Modal abierto={abierto} titulo="Nuevo gasto" onCerrar={() => setAbierto(false)}>
          <label>
            Descripción
            <input type="text" />
          </label>
        </Modal>
      </>
    );
  }

  function PantallaDeEntrada() {
    const { search } = useLocation();
    return <p>Pantalla de entrada{search}</p>;
  }

  async function montarConFormulario(clienteConsultas = new QueryClient()) {
    falso.sesion = SESION_EJEMPLO;
    render(
      <QueryClientProvider client={clienteConsultas}>
        <ProveedorSesion>
          <MemoryRouter initialEntries={["/gastos"]}>
            <Routes>
              <Route path="/iniciar-sesion" element={<PantallaDeEntrada />} />
              <Route
                path="/gastos"
                element={
                  <RutaProtegida>
                    <PantallaConFormulario />
                  </RutaProtegida>
                }
              />
            </Routes>
          </MemoryRouter>
        </ProveedorSesion>
      </QueryClientProvider>,
    );
    const persona = usuario.setup();
    await persona.type(await screen.findByLabelText("Descripción"), "Supermercado Ejemplo");
    return persona;
  }

  it("test_signed_out_involuntario_espera_y_avisa_en_el_modal", async () => {
    const persona = await montarConFormulario();

    act(() => falso.emitir("SIGNED_OUT", null));

    expect(screen.getByLabelText<HTMLInputElement>("Descripción").value).toBe(
      "Supermercado Ejemplo",
    );
    expect(screen.getByRole("alert").textContent).toContain(AVISO);
    expect(screen.queryByText(/Pantalla de entrada/)).toBeNull();

    await persona.click(screen.getByRole("button", { name: "Entrar de nuevo" }));

    expect(await screen.findByText(/Pantalla de entrada/)).toBeTruthy();
    expect(screen.getByText(/Pantalla de entrada/).textContent).toContain("expirada");
    expect(screen.queryByLabelText("Descripción")).toBeNull();
  });

  it("test_otra_persona_que_entra_durante_la_espera_se_aplica_de_inmediato", async () => {
    await montarConFormulario();
    act(() => falso.emitir("SIGNED_OUT", null));
    expect(screen.getByRole("alert")).toBeTruthy();

    act(() => falso.emitir("SIGNED_IN", SESION_OTRA));

    expect(await screen.findByText("con_sesion:beto@ejemplo.test")).toBeTruthy();
    // El árbol se volvió a montar: lo capturado por Ana no le llega a Beto, y
    // la expulsión de Ana no le cierra la sesión.
    expect(screen.getByLabelText<HTMLInputElement>("Descripción").value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Pantalla de entrada/)).toBeNull();
  });

  it("test_la_misma_persona_que_vuelve_a_entrar_recarga_las_consultas", async () => {
    // Lo que se pidió durante la espera quedó en error detrás del modal; sin
    // volver a montar el árbol, solo se recupera si se vuelve a pedir.
    const clienteConsultas = new QueryClient();
    await montarConFormulario(clienteConsultas);
    act(() => falso.emitir("SIGNED_OUT", null));
    expect(screen.getByRole("alert")).toBeTruthy();
    const invalidar = vi.spyOn(clienteConsultas, "invalidateQueries");

    act(() => falso.emitir("SIGNED_IN", SESION_EJEMPLO));

    expect(await screen.findByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Descripción").value).toBe(
      "Supermercado Ejemplo",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(invalidar).toHaveBeenCalledTimes(1);
    expect(invalidar).toHaveBeenCalledWith();
  });

  it("test_volver_a_entrar_sin_el_segundo_paso_no_recarga", async () => {
    const clienteConsultas = new QueryClient();
    await montarConFormulario(clienteConsultas);
    act(() => falso.emitir("SIGNED_OUT", null));
    const invalidar = vi.spyOn(clienteConsultas, "invalidateQueries");

    act(() => falso.emitir("SIGNED_IN", SESION_SIN_CODIGO));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(invalidar).not.toHaveBeenCalled();
  });

  it("test_sin_espera_un_evento_de_la_misma_persona_no_recarga", async () => {
    const clienteConsultas = new QueryClient();
    await montarConFormulario(clienteConsultas);
    const invalidar = vi.spyOn(clienteConsultas, "invalidateQueries");

    act(() => falso.emitir("TOKEN_REFRESHED", SESION_EJEMPLO));

    expect(invalidar).not.toHaveBeenCalled();
  });

  it("test_cierre_a_proposito_en_otra_pestana_no_espera", async () => {
    await montarConFormulario();
    window.localStorage.setItem("finanzas.cierre_de_sesion", "usuario-ana:");

    act(() => falso.emitir("SIGNED_OUT", null));

    expect(await screen.findByText(/Pantalla de entrada/)).toBeTruthy();
    expect(screen.queryByLabelText("Descripción")).toBeNull();
  });
});

describe("ProveedorSesion con la verificación en dos pasos", () => {
  const SIN_FACTORES = { data: { all: [], totp: [], phone: [], webauthn: [] }, error: null };
  const CON_FACTOR_VERIFICADO = {
    data: {
      all: [FACTOR_SIN_VERIFICAR, FACTOR_VERIFICADO],
      totp: [FACTOR_VERIFICADO],
      phone: [],
      webauthn: [],
    },
    error: null,
  };

  it("test_sesion_aal2_queda_con_sesion", async () => {
    falso.sesion = SESION_EJEMPLO;

    montar(new QueryClient());

    expect(await screen.findByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
  });

  it("test_sesion_aal1_con_dispositivo_pide_el_codigo", async () => {
    falso.sesion = SESION_SIN_CODIGO;

    montar(new QueryClient());

    expect(
      await screen.findByText("falta_segundo_paso:verificar:ana@ejemplo.test"),
    ).toBeTruthy();
  });

  it("test_sesion_aal1_sin_dispositivo_pide_inscribirlo", async () => {
    falso.sesion = SESION_SIN_DISPOSITIVO;

    montar(new QueryClient());

    expect(
      await screen.findByText("falta_segundo_paso:inscribir:ana@ejemplo.test"),
    ).toBeTruthy();
  });

  it("test_codigo_verificado_en_otra_pestana_abre_la_sesion", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    montar(new QueryClient());
    await screen.findByText("falta_segundo_paso:verificar:ana@ejemplo.test");

    act(() => falso.emitir("MFA_CHALLENGE_VERIFIED", SESION_EJEMPLO));

    expect(screen.getByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
  });

  it("test_token_renovado_en_aal2_abre_la_sesion", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    montar(new QueryClient());
    await screen.findByText("falta_segundo_paso:verificar:ana@ejemplo.test");

    act(() => falso.emitir("TOKEN_REFRESHED", SESION_EJEMPLO));

    expect(screen.getByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
  });

  it("test_iniciar_inscripcion_borra_el_factor_a_medias_antes_del_alta", async () => {
    falso.sesion = SESION_SIN_DISPOSITIVO;
    const orden: string[] = [];
    mfa.listFactors.mockResolvedValue({
      data: { all: [FACTOR_SIN_VERIFICAR], totp: [], phone: [], webauthn: [] },
      error: null,
    });
    mfa.unenroll.mockImplementation(async ({ factorId }: { factorId: string }) => {
      orden.push(`unenroll:${factorId}`);
      return { data: { id: factorId }, error: null };
    });
    mfa.enroll.mockImplementation(async () => {
      orden.push("enroll");
      return {
        data: {
          id: "factor-nuevo",
          type: "totp",
          totp: { qr_code: "<svg>qr-de-ejemplo</svg>", secret: "CLAVEFICTICIA", uri: "otpauth://x" },
        },
        error: null,
      };
    });
    const captura = await montarYCapturar();

    const resultado = await captura.actual!.iniciarInscripcion();

    expect(orden).toEqual(["unenroll:factor-a-medias", "enroll"]);
    expect(mfa.enroll).toHaveBeenCalledWith({
      factorType: "totp",
      issuer: "Control de Gastos",
      friendlyName: "Dispositivo principal",
    });
    expect(resultado).toEqual({ qr: "<svg>qr-de-ejemplo</svg>", clave: "CLAVEFICTICIA" });
  });

  it("test_confirmar_inscripcion_verifica_con_el_factor_inscrito", async () => {
    falso.sesion = SESION_SIN_DISPOSITIVO;
    mfa.listFactors.mockResolvedValue(SIN_FACTORES);
    mfa.enroll.mockResolvedValue({
      data: { id: "factor-nuevo", type: "totp", totp: { qr_code: "q", secret: "s", uri: "u" } },
      error: null,
    });
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    const captura = await montarYCapturar();
    await captura.actual!.iniciarInscripcion();

    const resultado = await captura.actual!.confirmarInscripcion("123456");

    expect(resultado).toBeNull();
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: "factor-nuevo",
      code: "123456",
    });
  });

  it("test_confirmar_inscripcion_sin_alta_en_curso_no_se_activa", async () => {
    falso.sesion = SESION_SIN_DISPOSITIVO;
    const captura = await montarYCapturar();

    expect(await captura.actual!.confirmarInscripcion("123456")).toBe(MENSAJES_SESION.noSeActivo);
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("test_verificar_codigo_usa_el_factor_verificado", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_FACTOR_VERIFICADO);
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    const captura = await montarYCapturar();

    const resultado = await captura.actual!.verificarCodigo("654321");

    expect(resultado).toBeNull();
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: "factor-principal",
      code: "654321",
    });
  });

  it("test_verificar_codigo_incorrecto_lo_dice", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_FACTOR_VERIFICADO);
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { name: "AuthApiError", status: 422, code: "mfa_verification_failed" },
    });
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("000000")).toBe(
      "El código no coincide. Escribe el que muestra tu app ahora y, si sigue fallando, revisa que la hora de tu celular esté al día.",
    );
  });

  it("test_verificar_codigo_con_demasiados_intentos_lo_dice", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_FACTOR_VERIFICADO);
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { name: "AuthApiError", status: 429 },
    });
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("000000")).toBe(
      "Demasiados intentos. Espera un minuto e intenta de nuevo.",
    );
  });

  const FACTOR_RESPALDO = { ...FACTOR_VERIFICADO, id: "factor-respaldo", friendly_name: "Celular" };
  const CON_DOS_FACTORES = {
    data: {
      all: [FACTOR_VERIFICADO, FACTOR_RESPALDO],
      totp: [FACTOR_VERIFICADO, FACTOR_RESPALDO],
      phone: [],
      webauthn: [],
    },
    error: null,
  };
  const CODIGO_EQUIVOCADO = {
    data: null,
    error: { name: "AuthApiError", status: 422, code: "mfa_verification_failed" },
  };

  it("test_verificar_codigo_del_dispositivo_de_respaldo_abre_la_sesion", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_DOS_FACTORES);
    mfa.challengeAndVerify.mockImplementation(async ({ factorId }: { factorId: string }) =>
      factorId === "factor-respaldo" ? { data: {}, error: null } : CODIGO_EQUIVOCADO,
    );
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("654321")).toBeNull();
    expect(mfa.challengeAndVerify.mock.calls.map(([argumentos]) => argumentos)).toEqual([
      { factorId: "factor-principal", code: "654321" },
      { factorId: "factor-respaldo", code: "654321" },
    ]);
  });

  it("test_verificar_codigo_se_detiene_en_el_primero_que_lo_acepta", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_DOS_FACTORES);
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("654321")).toBeNull();
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);
  });

  it("test_verificar_codigo_que_ningun_dispositivo_acepta_dice_que_no_coincide", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_DOS_FACTORES);
    mfa.challengeAndVerify.mockResolvedValue(CODIGO_EQUIVOCADO);
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("000000")).toBe(MENSAJES_SESION.codigoIncorrecto);
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(2);
  });

  it("test_verificar_codigo_con_demasiados_intentos_no_prueba_el_siguiente", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_DOS_FACTORES);
    mfa.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { name: "AuthApiError", status: 429 },
    });
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("000000")).toBe(
      MENSAJES_SESION.demasiadosIntentosCodigo,
    );
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);
  });

  it("test_verificar_codigo_sin_red_lo_dice", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    mfa.listFactors.mockResolvedValue(CON_DOS_FACTORES);
    mfa.challengeAndVerify.mockRejectedValue(new TypeError("Failed to fetch"));
    const captura = await montarYCapturar();

    expect(await captura.actual!.verificarCodigo("000000")).toBe(MENSAJES_SESION.sinConexion);
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(1);
  });

  it("test_agregar_dispositivo_borra_el_factor_a_medias_antes_del_alta", async () => {
    // Un alta de respaldo abandonada en Ajustes: su nombre saldría como repetido.
    falso.sesion = SESION_EJEMPLO;
    const orden: string[] = [];
    mfa.listFactors.mockResolvedValue(CON_FACTOR_VERIFICADO);
    mfa.unenroll.mockImplementation(async ({ factorId }: { factorId: string }) => {
      orden.push(`unenroll:${factorId}`);
      return { data: { id: factorId }, error: null };
    });
    mfa.enroll.mockImplementation(async () => {
      orden.push("enroll");
      return {
        data: { id: "factor-respaldo", type: "totp", totp: { qr_code: "q", secret: "s", uri: "u" } },
        error: null,
      };
    });
    const captura = await montarYCapturar();

    const resultado = await captura.actual!.agregarDispositivo("Tableta");

    expect(orden).toEqual(["unenroll:factor-a-medias", "enroll"]);
    expect(resultado).toEqual({ id: "factor-respaldo", qr: "q", clave: "s" });
  });

  it("test_agregar_dispositivo_con_nombre_repetido_lo_dice", async () => {
    falso.sesion = SESION_EJEMPLO;
    mfa.listFactors.mockResolvedValue(SIN_FACTORES);
    mfa.enroll.mockResolvedValue({
      data: null,
      error: { name: "AuthApiError", status: 422, code: "mfa_factor_name_conflict" },
    });
    const captura = await montarYCapturar();

    const resultado = await captura.actual!.agregarDispositivo("Celular viejo");

    expect(resultado).toEqual({ error: "Ya tienes un dispositivo con ese nombre." });
    expect(mfa.enroll).toHaveBeenCalledWith({
      factorType: "totp",
      issuer: "Control de Gastos",
      friendlyName: "Celular viejo",
    });
  });

  it("test_agregar_y_confirmar_dispositivo", async () => {
    falso.sesion = SESION_EJEMPLO;
    mfa.listFactors.mockResolvedValue(SIN_FACTORES);
    mfa.enroll.mockResolvedValue({
      data: { id: "factor-respaldo", type: "totp", totp: { qr_code: "q", secret: "s", uri: "u" } },
      error: null,
    });
    mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
    const captura = await montarYCapturar();

    expect(await captura.actual!.agregarDispositivo("Tableta")).toEqual({
      id: "factor-respaldo",
      qr: "q",
      clave: "s",
    });
    expect(await captura.actual!.confirmarDispositivo("factor-respaldo", "111222")).toBeNull();
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: "factor-respaldo",
      code: "111222",
    });
  });

  it("test_listar_dispositivos_solo_da_los_verificados", async () => {
    falso.sesion = SESION_EJEMPLO;
    mfa.listFactors.mockResolvedValue(CON_FACTOR_VERIFICADO);
    const captura = await montarYCapturar();

    expect(await captura.actual!.listarDispositivos()).toEqual([
      { id: "factor-principal", nombre: "Dispositivo principal", creadoEn: "2026-11-01T10:00:00Z" },
    ]);
  });

  it("test_quitar_dispositivo", async () => {
    falso.sesion = SESION_EJEMPLO;
    mfa.unenroll.mockResolvedValue({ data: { id: "factor-respaldo" }, error: null });
    const captura = await montarYCapturar();

    expect(await captura.actual!.quitarDispositivo("factor-respaldo")).toBeNull();
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "factor-respaldo" });
  });
});

describe("ProveedorSesion con el desbloqueo con Face ID o huella", () => {
  const SAL = new Uint8Array(32).fill(9);
  const REGISTRO_ANA = {
    version: 1,
    usuarioId: "usuario-ana",
    credencialId: "credencial-ana",
    iv: "vector-ficticio",
    cifrado: "cifrado-ficticio",
  };

  function secretoFicticio(): Uint8Array {
    return new Uint8Array(32).fill(7);
  }

  function recordarLlaveDeAna(credencialId = "credencial-ana") {
    recordarLlave(window.localStorage, "usuario-ana", { credencialId, sal: aBase64url(SAL) });
  }

  function arrancarBloqueado() {
    almacen.estadoActual = "bloqueado";
    almacen.registroActual = REGISTRO_ANA;
    recordarLlaveDeAna();
    // Como el real: abrir le entrega a Supabase la sesión descifrada.
    almacenSesion.abrir.mockImplementation(async () => {
      falso.sesion = SESION_EJEMPLO;
      almacen.cambiar("abierto");
      return JSON.stringify(SESION_EJEMPLO);
    });
    almacenSesion.descartar.mockImplementation(() => {
      falso.sesion = null;
      almacen.cambiar("sin_desbloqueo");
    });
  }

  function protegerAbre() {
    almacenSesion.proteger.mockImplementation(async () => almacen.cambiar("abierto"));
  }

  it("con el almacén bloqueado arranca en «bloqueada»", async () => {
    arrancarBloqueado();

    montar(new QueryClient());

    expect(screen.getByText("bloqueada")).toBeTruthy();
    // La sesión inicial no llega mientras el almacén espera: el estado no se mueve.
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 10));
    });
    expect(screen.getByText("bloqueada")).toBeTruthy();
    expect(screen.queryByText(MENSAJES_SESION.desbloqueoCancelado)).toBeNull();
  });

  it("desbloquear con éxito pasa a la sesión que llega de Supabase", async () => {
    arrancarBloqueado();
    vi.mocked(obtenerSecreto).mockResolvedValue(secretoFicticio());
    const captura = await montarYCapturar();

    await act(() => captura.actual!.desbloquear());

    expect(await screen.findByText("con_sesion:ana@ejemplo.test")).toBeTruthy();
    expect(vi.mocked(obtenerSecreto)).toHaveBeenCalledWith("credencial-ana", SAL);
    expect(almacenSesion.abrir).toHaveBeenCalledTimes(1);
    const [llave, contexto] = almacenSesion.abrir.mock.calls[0]!;
    expect(llave).toBeInstanceOf(CryptoKey);
    expect(contexto).toEqual({ usuarioId: "usuario-ana", credencialId: "credencial-ana" });
  });

  it("cancelar Face ID deja «bloqueada» con el mensaje de reintento", async () => {
    arrancarBloqueado();
    vi.mocked(obtenerSecreto).mockRejectedValue(new ErrorDesbloqueo("cancelado"));
    const captura = await montarYCapturar();

    await act(() => captura.actual!.desbloquear());

    expect(screen.getByText("bloqueada")).toBeTruthy();
    expect(screen.getByText(MENSAJES_SESION.desbloqueoCancelado)).toBeTruthy();
    expect(screen.queryByText("irrecuperable")).toBeNull();
    expect(almacenSesion.abrir).not.toHaveBeenCalled();
  });

  it("una credencial ajena deja «bloqueada» e irrecuperable", async () => {
    arrancarBloqueado();
    vi.mocked(obtenerSecreto).mockRejectedValue(new ErrorDesbloqueo("credencial_ajena"));
    const captura = await montarYCapturar();

    await act(() => captura.actual!.desbloquear());

    expect(screen.getByText("bloqueada")).toBeTruthy();
    expect(screen.getByText(MENSAJES_SESION.sesionGuardadaNoAbre)).toBeTruthy();
    expect(screen.getByText("irrecuperable")).toBeTruthy();
  });

  it("un error crudo del navegador al desbloquear no llega a la pantalla", async () => {
    arrancarBloqueado();
    vi.mocked(obtenerSecreto).mockRejectedValue(
      new DOMException("Detalle técnico del navegador", "InvalidStateError"),
    );
    const captura = await montarYCapturar();

    await act(() => captura.actual!.desbloquear());

    expect(screen.getByText(MENSAJES_SESION.sesionGuardadaNoAbre)).toBeTruthy();
    expect(screen.getByText("irrecuperable")).toBeTruthy();
    expect(screen.queryByText(/Detalle técnico/)).toBeNull();
  });

  it("sin la llave recordada del usuario del registro no se puede desbloquear", async () => {
    arrancarBloqueado();
    window.localStorage.removeItem("finanzas.llave_de_acceso.usuario-ana");
    const captura = await montarYCapturar();

    await act(() => captura.actual!.desbloquear());

    expect(screen.getByText("irrecuperable")).toBeTruthy();
    expect(vi.mocked(obtenerSecreto)).not.toHaveBeenCalled();
  });

  it("usarContrasena descarta el registro y lleva a sin sesión", async () => {
    arrancarBloqueado();
    const captura = await montarYCapturar();

    act(() => captura.actual!.usarContrasena());

    expect(await screen.findByText("sin_sesion")).toBeTruthy();
    expect(almacenSesion.descartar).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("la sesión expiró")).toBeNull();
  });

  it("activar sin llave recordada crea una y la recuerda", async () => {
    falso.sesion = SESION_EJEMPLO;
    protegerAbre();
    vi.mocked(crearLlave).mockResolvedValue({ credencialId: "credencial-nueva" });
    vi.mocked(obtenerSecreto).mockResolvedValue(secretoFicticio());
    const clienteConsultas = clienteConDatos();
    const captura: { actual: ValorSesion | null } = { actual: null };
    montar(
      clienteConsultas,
      <>
        <MuestraSesion />
        <MuestraCifras />
        <CapturaSesion en={captura} />
      </>,
    );
    await screen.findByText("Cifras de ana@ejemplo.test");
    // Si el árbol se volviera a montar, la consulta pediría de nuevo y lo notaría.
    falso.sesion = SESION_OTRA;

    const resultado = await act(() => captura.actual!.activarDesbloqueo());

    expect(resultado).toBeNull();
    expect(vi.mocked(crearLlave)).toHaveBeenCalledWith({
      id: "usuario-ana",
      correo: "ana@ejemplo.test",
    });
    const recordada = leerLlaveRecordada(window.localStorage, "usuario-ana");
    expect(recordada?.credencialId).toBe("credencial-nueva");
    const sal = deBase64url(recordada!.sal);
    expect(sal).toHaveLength(32);
    expect(vi.mocked(obtenerSecreto)).toHaveBeenCalledWith("credencial-nueva", sal);
    expect(almacenSesion.proteger).toHaveBeenCalledWith(expect.any(CryptoKey), {
      usuarioId: "usuario-ana",
      credencialId: "credencial-nueva",
    });
    // La sesión y la persona son las mismas: ni se vacía la caché ni se remonta el árbol.
    expect(clienteConsultas.getQueryData(["gastos"])).toEqual([{ id: 1, monto_centavos: 12_345 }]);
    expect(screen.getByText("Cifras de ana@ejemplo.test")).toBeTruthy();
  });

  it("activar con llave recordada no crea otra", async () => {
    falso.sesion = SESION_EJEMPLO;
    protegerAbre();
    recordarLlaveDeAna();
    vi.mocked(obtenerSecreto).mockResolvedValue(secretoFicticio());
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBeNull();

    expect(vi.mocked(crearLlave)).not.toHaveBeenCalled();
    expect(vi.mocked(obtenerSecreto)).toHaveBeenCalledWith("credencial-ana", SAL);
    expect(almacenSesion.proteger).toHaveBeenCalledWith(expect.any(CryptoKey), {
      usuarioId: "usuario-ana",
      credencialId: "credencial-ana",
    });
  });

  it("activar con llave recordada que ya no existe la olvida y crea otra", async () => {
    falso.sesion = SESION_EJEMPLO;
    protegerAbre();
    recordarLlaveDeAna("credencial-borrada");
    vi.mocked(obtenerSecreto)
      .mockRejectedValueOnce(new DOMException("La llave no existe", "InvalidStateError"))
      .mockResolvedValue(secretoFicticio());
    vi.mocked(crearLlave).mockResolvedValue({ credencialId: "credencial-nueva" });
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBeNull();

    expect(vi.mocked(crearLlave)).toHaveBeenCalledTimes(1);
    const recordada = leerLlaveRecordada(window.localStorage, "usuario-ana");
    expect(recordada?.credencialId).toBe("credencial-nueva");
    expect(recordada?.sal).not.toBe(aBase64url(SAL));
    expect(vi.mocked(obtenerSecreto)).toHaveBeenLastCalledWith(
      "credencial-nueva",
      deBase64url(recordada!.sal),
    );
    expect(almacenSesion.proteger).toHaveBeenCalledWith(expect.any(CryptoKey), {
      usuarioId: "usuario-ana",
      credencialId: "credencial-nueva",
    });
  });

  it("activar cancelado con llave recordada la olvida y el siguiente intento crea otra", async () => {
    // En iOS, una llave borrada del llavero se ve igual que cancelar.
    falso.sesion = SESION_EJEMPLO;
    protegerAbre();
    recordarLlaveDeAna();
    vi.mocked(obtenerSecreto)
      .mockRejectedValueOnce(new ErrorDesbloqueo("cancelado"))
      .mockResolvedValue(secretoFicticio());
    vi.mocked(crearLlave).mockResolvedValue({ credencialId: "credencial-nueva" });
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBe(MENSAJES_SESION.desbloqueoCancelado);

    expect(vi.mocked(crearLlave)).not.toHaveBeenCalled();
    expect(leerLlaveRecordada(window.localStorage, "usuario-ana")).toBeNull();
    expect(almacenSesion.proteger).not.toHaveBeenCalled();

    expect(await captura.actual!.activarDesbloqueo()).toBeNull();

    expect(vi.mocked(crearLlave)).toHaveBeenCalledTimes(1);
    expect(leerLlaveRecordada(window.localStorage, "usuario-ana")?.credencialId).toBe(
      "credencial-nueva",
    );
    expect(almacenSesion.proteger).toHaveBeenCalledWith(expect.any(CryptoKey), {
      usuarioId: "usuario-ana",
      credencialId: "credencial-nueva",
    });
  });

  it("activar sin el segundo paso no toca WebAuthn", async () => {
    falso.sesion = SESION_SIN_CODIGO;
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBe(MENSAJES_SESION.noSeActivoDesbloqueo);
    expect(vi.mocked(crearLlave)).not.toHaveBeenCalled();
    expect(vi.mocked(obtenerSecreto)).not.toHaveBeenCalled();
  });

  it("un fallo crudo al activar se dice sin el texto del navegador", async () => {
    falso.sesion = SESION_EJEMPLO;
    vi.mocked(crearLlave).mockRejectedValue(new DOMException("Detalle técnico", "UnknownError"));
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBe(MENSAJES_SESION.noSeActivoDesbloqueo);
  });

  it("un equipo sin PRF al activar dice que no permite el desbloqueo", async () => {
    falso.sesion = SESION_EJEMPLO;
    vi.mocked(crearLlave).mockRejectedValue(new ErrorDesbloqueo("sin_prf"));
    const captura = await montarYCapturar();

    expect(await captura.actual!.activarDesbloqueo()).toBe(MENSAJES_SESION.sinDesbloqueo);
  });

  it("estadoDesbloqueo y desactivarDesbloqueo hablan con el almacén", async () => {
    falso.sesion = SESION_EJEMPLO;
    vi.mocked(soportaDesbloqueo).mockResolvedValue(true);
    almacen.estadoActual = "abierto";
    almacenSesion.desproteger.mockImplementation(async () => almacen.cambiar("sin_desbloqueo"));
    const captura = await montarYCapturar();

    expect(await captura.actual!.estadoDesbloqueo()).toEqual({ soportado: true, activo: true });
    expect(await act(() => captura.actual!.desactivarDesbloqueo())).toBeNull();
    expect(await captura.actual!.estadoDesbloqueo()).toEqual({ soportado: true, activo: false });

    almacenSesion.desproteger.mockRejectedValue(new Error("fallo ficticio"));
    expect(await captura.actual!.desactivarDesbloqueo()).toBe(
      MENSAJES_SESION.noSeDesactivoDesbloqueo,
    );
  });

  it("un evento de otra pestaña no saca de «bloqueada»", async () => {
    // Supabase reparte a todas las pestañas lo que pasa en una, aunque esta
    // siga esperando al almacén: cada pestaña se desbloquea por su cuenta.
    arrancarBloqueado();
    montar(new QueryClient());

    act(() => falso.emitir("SIGNED_IN", SESION_EJEMPLO));
    act(() => falso.emitir("TOKEN_REFRESHED", SESION_EJEMPLO));

    expect(screen.getByText("bloqueada")).toBeTruthy();
    expect(screen.queryByText("con_sesion:ana@ejemplo.test")).toBeNull();
  });

  /** Entra con contraseña y después con el código, como en la pantalla. */
  async function entrarConContrasena(captura: { actual: ValorSesion | null }) {
    falso.sesionAlEntrar = SESION_SIN_CODIGO;
    await act(async () => {
      expect(await captura.actual!.iniciarSesion("ana@ejemplo.test", "contrasena-ficticia")).toBeNull();
    });
    await screen.findByText("falta_segundo_paso:verificar:ana@ejemplo.test");
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);
    act(() => falso.emitir("MFA_CHALLENGE_VERIFIED", SESION_EJEMPLO));
    await screen.findByText("con_sesion:ana@ejemplo.test");
  }

  it("restaurar una sesión guardada no pregunta aunque haya llave recordada", async () => {
    falso.sesion = SESION_EJEMPLO;
    recordarLlaveDeAna();
    const captura = await montarYCapturar();
    await screen.findByText("con_sesion:ana@ejemplo.test");

    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);
  });

  it("entrar con contraseña y el segundo paso pregunta solo con llave recordada", async () => {
    const sinLlave = await montarYCapturar();
    await entrarConContrasena(sinLlave);
    expect(sinLlave.actual!.debePreguntarDesbloqueo).toBe(false);
    cleanup();
    falso.oyentes.clear();
    falso.sesion = null;

    recordarLlaveDeAna();
    const conLlave = await montarYCapturar();
    await entrarConContrasena(conLlave);
    expect(conLlave.actual!.debePreguntarDesbloqueo).toBe(true);
  });

  it("«Ahora no» apaga la pregunta solo hasta la siguiente entrada con contraseña", async () => {
    recordarLlaveDeAna();
    const captura = await montarYCapturar();
    await entrarConContrasena(captura);
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(true);

    act(() => captura.actual!.noPreguntarDesbloqueo());
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);

    await act(() => captura.actual!.cerrarSesion());
    await screen.findByText("sin_sesion");
    await entrarConContrasena(captura);
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(true);
  });

  it("activar y luego desactivar no vuelve a preguntar", async () => {
    recordarLlaveDeAna();
    protegerAbre();
    almacenSesion.desproteger.mockImplementation(async () => almacen.cambiar("sin_desbloqueo"));
    vi.mocked(obtenerSecreto).mockResolvedValue(secretoFicticio());
    const captura = await montarYCapturar();
    await entrarConContrasena(captura);
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(true);

    expect(await act(() => captura.actual!.activarDesbloqueo())).toBeNull();
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);

    expect(await act(() => captura.actual!.desactivarDesbloqueo())).toBeNull();
    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);
  });

  it("debePreguntarDesbloqueo es falso con el desbloqueo ya activo", async () => {
    falso.sesion = SESION_EJEMPLO;
    almacen.estadoActual = "abierto";
    recordarLlaveDeAna();
    const captura = await montarYCapturar();
    await screen.findByText("con_sesion:ana@ejemplo.test");

    expect(captura.actual!.debePreguntarDesbloqueo).toBe(false);
  });
});

describe("ProveedorSesion y el segundo plano", () => {
  const MINUTO = 60 * 1000;

  function ocultarYVolverTras(minutos: number) {
    const reloj = vi.spyOn(Date, "now");
    let visibilidad: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidad,
    });
    reloj.mockReturnValue(0);
    document.dispatchEvent(new Event("visibilitychange"));
    reloj.mockReturnValue(minutos * MINUTO);
    visibilidad = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  }

  // `reload` de jsdom no se deja redefinir: se sustituye todo `location`.
  const ubicacionOriginal = Object.getOwnPropertyDescriptor(window, "location")!;
  function sustituirRecarga(recargar: () => void) {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload: recargar },
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", ubicacionOriginal);
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("con la sesión guardada abierta, volver tras más de 5 minutos recarga", async () => {
    const recargar = vi.fn();
    sustituirRecarga(recargar);
    falso.sesion = SESION_EJEMPLO;
    almacen.estadoActual = "abierto";
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    ocultarYVolverTras(6);

    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it("bloquea el almacén antes de recargar", async () => {
    const orden: string[] = [];
    sustituirRecarga(() => orden.push("recargar"));
    almacenSesion.bloquear.mockImplementation(() => orden.push("bloquear"));
    falso.sesion = SESION_EJEMPLO;
    almacen.estadoActual = "abierto";
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    ocultarYVolverTras(6);

    expect(orden).toEqual(["bloquear", "recargar"]);
  });

  it("con la sesión guardada abierta, volver antes de 5 minutos no recarga", async () => {
    const recargar = vi.fn();
    sustituirRecarga(recargar);
    falso.sesion = SESION_EJEMPLO;
    almacen.estadoActual = "abierto";
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    ocultarYVolverTras(4);

    expect(recargar).not.toHaveBeenCalled();
  });

  it("sin desbloqueo activo no vigila", async () => {
    const recargar = vi.fn();
    sustituirRecarga(recargar);
    falso.sesion = SESION_EJEMPLO;
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");

    ocultarYVolverTras(6);

    expect(recargar).not.toHaveBeenCalled();
  });

  it("al dejar de estar abierta deja de vigilar", async () => {
    const recargar = vi.fn();
    sustituirRecarga(recargar);
    falso.sesion = SESION_EJEMPLO;
    almacen.estadoActual = "abierto";
    montar(new QueryClient());
    await screen.findByText("con_sesion:ana@ejemplo.test");
    act(() => almacen.cambiar("sin_desbloqueo"));

    ocultarYVolverTras(6);

    expect(recargar).not.toHaveBeenCalled();
  });
});
