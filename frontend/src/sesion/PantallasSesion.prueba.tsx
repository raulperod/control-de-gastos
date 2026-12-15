// @vitest-environment jsdom

/**
 * Pruebas de las pantallas de sesión y de las rutas protegidas.
 *
 * Se monta la aplicación como en `main.tsx` —proveedor de sesión, enrutador del
 * navegador y estructura general— con Supabase reemplazado por un falso. El
 * enrutador es el del navegador a propósito: al entrar o salir, el proveedor
 * vuelve a montar todo lo de adentro, y un enrutador en memoria volvería a su
 * ruta inicial y escondería errores de navegación.
 *
 * Las pantallas de datos se sustituyen por un encabezado: lo que se prueba es a
 * cuál se llega, no lo que consultan.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import usuario from "@testing-library/user-event";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Oyente = (evento: string, sesion: unknown) => void;
type Respuesta = { error: unknown } | Error;

const { falso, pantalla } = vi.hoisted(() => {
  const falso = {
    oyentes: new Set<(evento: string, sesion: unknown) => void>(),
    sesion: null as unknown,
    emitirInicial: true,
    // La sesión con que Supabase contesta a un inicio de sesión correcto.
    sesionAlEntrar: null as unknown,
    respuestaAlEntrar: { error: null } as Respuesta,
    respuestaAlRecuperar: { error: null } as Respuesta,
    respuestaAlDefinir: { error: null } as Respuesta,
    respuestaAlSalir: { error: null } as Respuesta,
    llamadas: {
      entrar: [] as unknown[],
      recuperar: [] as unknown[][],
      definir: [] as unknown[],
      salir: [] as unknown[],
    },
    emitir(evento: string, sesion: unknown) {
      falso.sesion = sesion;
      for (const oyente of falso.oyentes) oyente(evento, sesion);
    },
  };
  const pantalla = async (titulo: string) => {
    const { createElement } = await import("react");
    const { EncabezadoPagina } = await import("../componentes/comunes/Basicos");
    return { default: () => createElement(EncabezadoPagina, { titulo }) };
  };
  return { falso, pantalla };
});

async function responder(respuesta: Respuesta, alAcertar?: () => void) {
  await Promise.resolve();
  if (respuesta instanceof Error) throw respuesta;
  if (!respuesta.error) alAcertar?.();
  return { data: {}, ...respuesta };
}

vi.mock("./clienteSupabase", async () => {
  const { enlacePendienteDe } = await import("./enlaceDeCorreo");
  const { crearAlmacenSesion } = await import("./desbloqueo/almacenSesion");
  return {
    // Sin registro cifrado el almacén real se comporta como `localStorage`.
    almacenSesion: crearAlmacenSesion(window.localStorage),
    almacenamientoDelEquipo: window.localStorage,
    // Como el real, que lo lee de la dirección antes de que Supabase la limpie.
    get enlaceAlAbrir() {
      return enlacePendienteDe(window.location.href);
    },
    clienteSupabase: {
      auth: {
        getSession: async () => ({ data: { session: falso.sesion }, error: null }),
        onAuthStateChange: (oyente: Oyente) => {
          falso.oyentes.add(oyente);
          if (falso.emitirInicial) queueMicrotask(() => oyente("INITIAL_SESSION", falso.sesion));
          return {
            data: { subscription: { unsubscribe: () => falso.oyentes.delete(oyente) } },
          };
        },
        signInWithPassword: (credenciales: unknown) => {
          falso.llamadas.entrar.push(credenciales);
          return responder(falso.respuestaAlEntrar, () =>
            falso.emitir("SIGNED_IN", falso.sesionAlEntrar),
          );
        },
        resetPasswordForEmail: (correo: string, opciones: unknown) => {
          falso.llamadas.recuperar.push([correo, opciones]);
          return responder(falso.respuestaAlRecuperar);
        },
        updateUser: (atributos: unknown) => {
          falso.llamadas.definir.push(atributos);
          return responder(falso.respuestaAlDefinir, () =>
            falso.emitir("USER_UPDATED", falso.sesion),
          );
        },
        signOut: (opciones: unknown) => {
          falso.llamadas.salir.push(opciones);
          return responder(falso.respuestaAlSalir, () => falso.emitir("SIGNED_OUT", null));
        },
      },
    },
  };
});

vi.mock("../paginas/Panel", () => pantalla("Panel"));
vi.mock("../paginas/Gastos", () => pantalla("Gastos"));
vi.mock("../paginas/Ingresos", () => pantalla("Ingresos"));
vi.mock("../paginas/Tarjetas", () => pantalla("Tarjetas"));
vi.mock("../paginas/DetalleTarjeta", () => pantalla("Tarjeta Ejemplo"));
vi.mock("../paginas/Msi", () => pantalla("Meses sin intereses"));
vi.mock("../paginas/Creditos", () => pantalla("Créditos"));
vi.mock("../paginas/Ahorro", () => pantalla("Cajas de ahorro"));
vi.mock("../paginas/Recurrentes", () => pantalla("Fijos y nómina"));
vi.mock("../paginas/Proyeccion", () => pantalla("Proyección"));
vi.mock("../paginas/Presupuestos", () => pantalla("Presupuestos"));
vi.mock("../paginas/Metas", () => pantalla("Metas de ahorro"));
vi.mock("../paginas/Ajustes", () => pantalla("Ajustes"));

import { api, establecerObtenerToken } from "../api/cliente";
import App from "../App";
import { ProveedorSesion } from "./ProveedorSesion";

/** Un JWT sin firma válida: el enlace solo se empareja por su `sub`. */
function tokenDe(usuario: string, aal?: "aal2"): string {
  const carga = btoa(JSON.stringify({ sub: usuario, aal })).replace(/=+$/, "");
  return `encabezado.${carga}.firma`;
}
const TOKEN_ANA = tokenDe("usuario-ana");
// Con el segundo paso ya hecho: estas pruebas son de la contraseña y los enlaces.
const SESION_BETO = {
  access_token: tokenDe("usuario-beto", "aal2"),
  user: { id: "usuario-beto", email: "beto@ejemplo.test" },
};

const SESION_ANA = {
  access_token: tokenDe("usuario-ana", "aal2"),
  user: { id: "usuario-ana", email: "ana@ejemplo.test" },
};
const CORREO = "ana@ejemplo.test";
const CONTRASENA = "contraseña-de-ejemplo";
const CREDENCIALES_INCORRECTAS = {
  error: {
    name: "AuthApiError",
    status: 400,
    code: "invalid_credentials",
    message: "Invalid login credentials",
  },
};

Element.prototype.scrollIntoView = vi.fn();

function abrirEn(ruta: string) {
  window.history.replaceState(null, "", ruta);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ProveedorSesion>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ProveedorSesion>
    </QueryClientProvider>,
  );
}

const titulo = (nombre: string) => screen.findByRole("heading", { level: 1, name: nombre });
const busqueda = () => new URLSearchParams(window.location.search);

async function escribirEn(etiqueta: string, texto: string) {
  const campo = screen.getByLabelText(etiqueta, { exact: false });
  await usuario.clear(campo);
  await usuario.type(campo, texto);
}

beforeEach(() => {
  falso.sesionAlEntrar = SESION_ANA;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  establecerObtenerToken();
  falso.oyentes.clear();
  falso.sesion = null;
  falso.emitirInicial = true;
  falso.respuestaAlEntrar = { error: null };
  falso.respuestaAlRecuperar = { error: null };
  falso.respuestaAlDefinir = { error: null };
  falso.respuestaAlSalir = { error: null };
  for (const lista of Object.values(falso.llamadas)) lista.length = 0;
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
});

async function confirmarCierre() {
  const dialogo = await screen.findByRole("dialog", { name: "¿Cerrar sesión?" });
  await usuario.click(within(dialogo).getByRole("button", { name: "Cerrar sesión" }));
}

describe("las rutas protegidas", () => {
  it("test_sin_sesion_redirige_y_al_entrar_regresa", async () => {
    abrirEn("/gastos?nuevo");

    await titulo("Iniciar sesión");
    expect(window.location.pathname).toBe("/iniciar-sesion");
    expect(busqueda().get("volver")).toBe("/gastos?nuevo");
    expect(screen.queryByRole("heading", { name: "Gastos" })).toBeNull();

    await escribirEn("Correo", CORREO);
    await escribirEn("Contraseña", CONTRASENA);
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    await titulo("Gastos");
    expect(window.location.pathname + window.location.search).toBe("/gastos?nuevo");
    expect(falso.llamadas.entrar).toEqual([{ email: CORREO, password: CONTRASENA }]);
  });

  it("mientras se lee la sesión no muestra ni el Panel ni la entrada", async () => {
    falso.emitirInicial = false;
    abrirEn("/");

    expect(await screen.findByText("Cargando…", {}, { timeout: 1000 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Panel" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).toBeNull();
    expect(window.location.pathname).toBe("/");
  });

  it("un enlace de regreso a otro sitio lleva al Panel", async () => {
    abrirEn("/iniciar-sesion?volver=%2F%2Fotro.sitio");
    await titulo("Iniciar sesión");

    await escribirEn("Correo", CORREO);
    await escribirEn("Contraseña", CONTRASENA);
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    await titulo("Panel");
    expect(window.location.pathname).toBe("/");
  });

  it("con sesión abierta, la pantalla de entrada lleva al Panel", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/iniciar-sesion");

    await titulo("Panel");
  });
});

describe("Iniciar sesión", () => {
  it("test_error_de_credenciales_no_dice_cual_fallo", async () => {
    falso.respuestaAlEntrar = CREDENCIALES_INCORRECTAS;
    abrirEn("/iniciar-sesion");
    await titulo("Iniciar sesión");

    await escribirEn("Correo", "nadie@ejemplo.test");
    await escribirEn("Contraseña", "otra-contraseña");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe("Correo o contraseña incorrectos.");
    expect(document.body.textContent).not.toMatch(/invalid/i);
    expect(window.location.pathname).toBe("/iniciar-sesion");
  });

  it("sin red lo dice en español", async () => {
    falso.respuestaAlEntrar = {
      error: { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" },
    };
    abrirEn("/iniciar-sesion");
    await titulo("Iniciar sesión");

    await escribirEn("Correo", CORREO);
    await escribirEn("Contraseña", CONTRASENA);
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "No se pudo contactar al servidor. Revisa tu conexión e intenta de nuevo.",
    );
    expect(document.body.textContent).not.toMatch(/fetch/i);
  });

  it("pide los dos campos junto a cada uno sin llamar a Supabase", async () => {
    abrirEn("/iniciar-sesion");
    await titulo("Iniciar sesión");

    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    expect(screen.getByText("Escribe tu correo.")).toBeTruthy();
    expect(screen.getByText("Escribe tu contraseña.")).toBeTruthy();
    expect(falso.llamadas.entrar).toEqual([]);
  });

  it("ofrece recuperar la contraseña", async () => {
    abrirEn("/iniciar-sesion");
    await titulo("Iniciar sesión");

    await usuario.click(screen.getByRole("link", { name: "¿Olvidaste tu contraseña?" }));

    await titulo("Recuperar contraseña");
  });
});

describe("Recuperar contraseña", () => {
  const AVISO =
    "Si el correo tiene una cuenta, te enviamos un enlace para restablecer la contraseña.";

  async function pedirEnlace(correo: string) {
    abrirEn("/recuperar-contrasena");
    await titulo("Recuperar contraseña");
    await escribirEn("Correo", correo);
    await usuario.click(screen.getByRole("button", { name: "Enviar enlace" }));
    return (await screen.findByText(AVISO)).closest("[role=status]");
  }

  it("test_recuperar_responde_igual_exista_o_no", async () => {
    const respuestas: Respuesta[] = [
      { error: null },
      { error: { name: "AuthApiError", status: 400, message: "User not found" } },
      { error: { name: "AuthApiError", status: 429, message: "Email rate limit exceeded" } },
      new TypeError("Failed to fetch"),
    ];
    const textos: string[] = [];
    for (const respuesta of respuestas) {
      falso.respuestaAlRecuperar = respuesta;
      const aviso = await pedirEnlace("alguien@ejemplo.test");
      expect(aviso).toBeTruthy();
      textos.push(document.querySelector("main")?.textContent ?? "");
      cleanup();
    }

    expect(new Set(textos).size).toBe(1);
    expect(textos[0]).not.toMatch(/not found|rate|fetch/i);
    expect(falso.llamadas.recuperar).toHaveLength(respuestas.length);
    for (const llamada of falso.llamadas.recuperar) {
      expect(llamada).toEqual([
        "alguien@ejemplo.test",
        { redirectTo: `${window.location.origin}/definir-contrasena` },
      ]);
    }
  });
});

describe("Define tu contraseña", () => {
  it("test_definir_valida_largo_y_coincidencia", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/definir-contrasena");
    await titulo("Define tu contraseña");
    expect(screen.getByText("Al menos 8 caracteres.")).toBeTruthy();

    await escribirEn("Contraseña nueva", "corta");
    await escribirEn("Repite la contraseña", "corta");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
    expect(screen.getByText("Debe tener al menos 8 caracteres.")).toBeTruthy();

    await escribirEn("Contraseña nueva", "larga-larga");
    await escribirEn("Repite la contraseña", "larga-largo");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
    expect(screen.getByText("Las contraseñas no coinciden.")).toBeTruthy();
    expect(screen.queryByText("Debe tener al menos 8 caracteres.")).toBeNull();
    expect(falso.llamadas.definir).toEqual([]);

    await escribirEn("Repite la contraseña", "larga-larga");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));

    await titulo("Panel");
    expect(falso.llamadas.definir).toEqual([{ password: "larga-larga" }]);
  });

  it("un error de Supabase se dice en español", async () => {
    falso.sesion = SESION_ANA;
    falso.respuestaAlDefinir = {
      error: { name: "AuthApiError", status: 422, code: "same_password", message: "New password should be different from the old password." },
    };
    abrirEn("/definir-contrasena");
    await titulo("Define tu contraseña");

    await escribirEn("Contraseña nueva", "larga-larga");
    await escribirEn("Repite la contraseña", "larga-larga");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).not.toMatch(/password|different/i);
    expect(window.location.pathname).toBe("/definir-contrasena");
  });

  it("test_enlace_vencido_ofrece_pedir_otro", async () => {
    abrirEn("/definir-contrasena");

    expect(await screen.findByText("El enlace ya no es válido. Pide uno nuevo.")).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña nueva", { exact: false })).toBeNull();

    await usuario.click(screen.getByRole("link", { name: "Pedir un enlace nuevo" }));
    await titulo("Recuperar contraseña");
  });

  it("un enlace que Supabase rechaza también lo dice, aunque haya otra sesión", async () => {
    falso.sesion = SESION_ANA;
    abrirEn(
      "/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );

    expect(await screen.findByText("El enlace ya no es válido. Pide uno nuevo.")).toBeTruthy();
    expect(window.location.pathname).toBe("/definir-contrasena");
    expect(document.body.textContent).not.toMatch(/expired/i);

    // Ya avisado, no vuelve a atrapar a la persona: puede pedir otro enlace.
    await usuario.click(screen.getByRole("link", { name: "Pedir un enlace nuevo" }));
    await titulo("Recuperar contraseña");
  });
});

describe("los enlaces de los correos", () => {
  it("una invitación abierta en la raíz lleva a definir la contraseña", async () => {
    // Supabase recoge la sesión del fragmento y avisa SIGNED_IN, no PASSWORD_RECOVERY.
    falso.sesion = SESION_ANA;
    abrirEn(
      `/#access_token=${TOKEN_ANA}&expires_in=3600&refresh_token=r&token_type=bearer&type=invite`,
    );

    await titulo("Define tu contraseña");
    expect(window.location.pathname).toBe("/definir-contrasena");
    expect(screen.queryByRole("heading", { name: "Panel" })).toBeNull();
  });

  it("una recuperación avisa PASSWORD_RECOVERY y lleva a definir la contraseña", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/");
    await titulo("Panel");

    act(() => falso.emitir("PASSWORD_RECOVERY", SESION_ANA));

    await titulo("Define tu contraseña");
  });

  it("tras definirla, la invitación ya no vuelve a pedirla", async () => {
    falso.sesion = SESION_ANA;
    abrirEn(`/#access_token=${TOKEN_ANA}&type=invite`);
    await titulo("Define tu contraseña");

    await escribirEn("Contraseña nueva", "larga-larga");
    await escribirEn("Repite la contraseña", "larga-larga");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));

    await titulo("Panel");
    await usuario.click(screen.getAllByRole("link", { name: "Gastos" })[0]);
    await titulo("Gastos");
  });

  it("test_invitacion_que_no_se_pudo_usar_no_cambia_la_contrasena_de_otro", async () => {
    // Supabase no logró recoger la sesión del enlace —sin red, o un enlace viejo
    // que se reabre— y conservó la que ya había: la de Beto.
    falso.sesion = SESION_BETO;
    abrirEn(`/#access_token=${TOKEN_ANA}&expires_in=3600&refresh_token=r&token_type=bearer&type=invite`);

    expect(await screen.findByText("El enlace ya no es válido. Pide uno nuevo.")).toBeTruthy();
    expect(window.location.pathname).toBe("/definir-contrasena");
    expect(screen.queryByLabelText("Contraseña nueva", { exact: false })).toBeNull();
    expect(document.body.textContent).not.toContain("beto@ejemplo.test");
    expect(falso.llamadas.definir).toEqual([]);
  });

  it("una invitación sin token legible tampoco se acepta", async () => {
    falso.sesion = SESION_BETO;
    abrirEn("/?token_hash=abc&type=invite");

    expect(await screen.findByText("El enlace ya no es válido. Pide uno nuevo.")).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña nueva", { exact: false })).toBeNull();
  });

  it("test_recargar_antes_de_guardar_vuelve_a_pedir_la_contrasena", async () => {
    falso.sesion = SESION_ANA;
    abrirEn(`/#access_token=${TOKEN_ANA}&type=invite`);
    await titulo("Define tu contraseña");
    cleanup();
    falso.oyentes.clear();

    // Supabase ya limpió la dirección; la persona recarga en la raíz.
    abrirEn("/");
    await titulo("Define tu contraseña");

    await escribirEn("Contraseña nueva", "larga-larga");
    await escribirEn("Repite la contraseña", "larga-larga");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
    await titulo("Panel");
    cleanup();
    falso.oyentes.clear();

    abrirEn("/");
    await titulo("Panel");
  });

  it("el enlace guardado es de quien lo abrió, no de quien entre después", async () => {
    falso.sesion = SESION_ANA;
    abrirEn(`/#access_token=${TOKEN_ANA}&type=invite`);
    await titulo("Define tu contraseña");
    cleanup();
    falso.oyentes.clear();

    falso.sesion = SESION_BETO;
    abrirEn("/");

    expect(await screen.findByText("El enlace ya no es válido. Pide uno nuevo.")).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña nueva", { exact: false })).toBeNull();
  });

  it("al cerrar sesión se olvida el enlace guardado", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/");
    await titulo("Panel");
    act(() => falso.emitir("PASSWORD_RECOVERY", SESION_ANA));
    await titulo("Define tu contraseña");
    expect(window.sessionStorage.length).toBe(1);

    act(() => falso.emitir("SIGNED_OUT", null));

    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });
});

describe("el regreso tras entrar", () => {
  it("un tabulador en `volver` no lleva a otro sitio ni rompe la pantalla", async () => {
    abrirEn("/iniciar-sesion?volver=%2F%09%2Fotro.sitio");
    await titulo("Iniciar sesión");

    await escribirEn("Correo", CORREO);
    await escribirEn("Contraseña", CONTRASENA);
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    await titulo("Panel");
    expect(window.location.pathname).toBe("/");
  });
});

describe("el foco", () => {
  it("al fallar la validación pasa al primer campo con problema", async () => {
    abrirEn("/iniciar-sesion");
    await titulo("Iniciar sesión");
    await escribirEn("Correo", CORREO);

    await usuario.click(screen.getByRole("button", { name: "Entrar" }));

    expect(document.activeElement).toBe(screen.getByLabelText("Contraseña", { exact: false }));
  });

  it("al definir, pasa a la repetición si es la que no coincide", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/definir-contrasena");
    await titulo("Define tu contraseña");
    await escribirEn("Contraseña nueva", "larga-larga");
    await escribirEn("Repite la contraseña", "otra-cosa");

    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));

    expect(document.activeElement).toBe(
      screen.getByLabelText("Repite la contraseña", { exact: false }),
    );
  });

  it("al pedir el enlace pasa a la confirmación", async () => {
    abrirEn("/recuperar-contrasena");
    await titulo("Recuperar contraseña");
    const campo = screen.getByLabelText("Correo", { exact: false });
    expect(campo.getAttribute("autocomplete")).toBe("email");
    await escribirEn("Correo", CORREO);

    await usuario.click(screen.getByRole("button", { name: "Enviar enlace" }));

    const aviso = await screen.findByText(
      "Si el correo tiene una cuenta, te enviamos un enlace para restablecer la contraseña.",
    );
    expect(document.activeElement).toBe(aviso);
  });
});

describe("la sesión que termina", () => {
  it("test_401_lleva_a_iniciar_sesion_con_aviso", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/gastos");
    await titulo("Gastos");

    establecerObtenerToken(async () => "token-de-ana");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: "Inicia sesión." }), { status: 401 })),
    );
    await act(async () => {
      await expect(api.obtener("/etiquetas")).rejects.toThrow();
    });

    expect(await screen.findByText("Tu sesión expiró. Inicia sesión de nuevo.")).toBeTruthy();
    expect(window.location.pathname).toBe("/iniciar-sesion");
    expect(busqueda().get("volver")).toBe("/gastos");
    expect(busqueda().get("motivo")).toBe("expirada");
    expect(screen.queryByRole("heading", { name: "Gastos" })).toBeNull();
    expect(falso.llamadas.salir).toEqual([{ scope: "local" }]);
  });

  it("test_sesion_cerrada_por_supabase_lleva_a_iniciar_sesion_con_aviso", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/gastos?nuevo");
    await titulo("Gastos");

    // Supabase no pudo renovar la sesión (token revocado o usuario borrado).
    act(() => falso.emitir("SIGNED_OUT", null));

    expect(await screen.findByText("Tu sesión expiró. Inicia sesión de nuevo.")).toBeTruthy();
    expect(window.location.pathname).toBe("/iniciar-sesion");
    expect(busqueda().get("volver")).toBe("/gastos?nuevo");
    expect(busqueda().get("motivo")).toBe("expirada");
  });

  it("test_barra_muestra_correo_y_cerrar_sesion", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/tarjetas");
    await titulo("Tarjetas");

    expect(screen.getByText(CORREO)).toBeTruthy();
    expect(screen.queryByText("Datos guardados solo en este equipo")).toBeNull();
    const botones = screen.getAllByRole("button", { name: "Cerrar sesión" });
    // Uno en la barra lateral y otro al final del menú compacto.
    expect(botones).toHaveLength(2);
    const compacto = document.querySelector('[data-menu="compacto"]');
    expect(compacto?.lastElementChild?.textContent).toBe("Cerrar sesión");

    await usuario.click(botones[0]);
    await confirmarCierre();

    await titulo("Iniciar sesión");
    expect(window.location.pathname).toBe("/iniciar-sesion");
    expect(window.location.search).toBe("");
    expect(screen.queryByText(CORREO)).toBeNull();
    expect(falso.llamadas.salir).toEqual([{ scope: "local" }]);
  });

  it("cerrar sesión sin red también sale de este navegador", async () => {
    falso.sesion = SESION_ANA;
    falso.respuestaAlSalir = new TypeError("Failed to fetch");
    abrirEn("/");
    await titulo("Panel");

    await usuario.click(screen.getAllByRole("button", { name: "Cerrar sesión" })[1]);
    await confirmarCierre();

    await titulo("Iniciar sesión");
    expect(window.location.pathname).toBe("/iniciar-sesion");
    await waitFor(() => expect(falso.llamadas.salir).toEqual([{ scope: "local" }]));
    expect(screen.queryByRole("heading", { name: "Panel" })).toBeNull();
  });

  it("cerrar sesión pide confirmación y Cancelar deja la sesión abierta", async () => {
    falso.sesion = SESION_ANA;
    abrirEn("/gastos");
    await titulo("Gastos");

    await usuario.click(screen.getAllByRole("button", { name: "Cerrar sesión" })[0]);

    const dialogo = await screen.findByRole("dialog", { name: "¿Cerrar sesión?" });
    expect(dialogo.textContent).toContain(CORREO);
    expect(within(dialogo).getByText(/contraseña y el código/)).toBeTruthy();
    expect(falso.llamadas.salir).toEqual([]);

    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/gastos");
    expect(falso.llamadas.salir).toEqual([]);
  });
});
