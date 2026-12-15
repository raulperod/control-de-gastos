/**
 * Pruebas del token de sesión en las peticiones a la API.
 *
 * El backend rechaza con 401 toda petición sin `Authorization`. Se prueba con el
 * token que da Supabase por omisión —reemplazado por uno falso— y con aviso de
 * sesión expirada que no debe repetirse en cada 401 de una misma ráfaga.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sesionFalsa } = vi.hoisted(() => ({
  sesionFalsa: {
    token: null as string | null,
    error: null as { message: string } | null,
    // Lo que entrega `refreshSession`; `null` es una renovación fallida.
    renovado: null as string | null,
  },
}));

vi.mock("../sesion/clienteSupabase", () => ({
  clienteSupabase: {
    auth: {
      getSession: async () => ({
        data: {
          session: sesionFalsa.token ? { access_token: sesionFalsa.token } : null,
        },
        error: sesionFalsa.error,
      }),
      refreshSession: async () => {
        if (sesionFalsa.renovado) sesionFalsa.token = sesionFalsa.renovado;
        return {
          data: {
            session: sesionFalsa.renovado ? { access_token: sesionFalsa.renovado } : null,
          },
          error: sesionFalsa.renovado ? null : { message: "Refresh Token Not Found" },
        };
      },
    },
  },
}));

import {
  alSesionExpirada,
  api,
  descargar,
  ErrorApi,
  establecerObtenerToken,
  establecerRenovarSesion,
  reintentarConsulta,
} from "./cliente";
import { aplazarExpulsion, registrarFormularioConCambios } from "../sesion/esperaDeExpulsion";

/** Un JWT sin firma: el cliente solo lee de él el `sub`. */
function jwt(carga: object): string {
  const base64url = btoa(JSON.stringify(carga))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `encabezado.${base64url}.firma`;
}

const TOKEN_ANA_VIEJO = jwt({ sub: "usuario-ana", exp: 1 });
const TOKEN_ANA_NUEVO = jwt({ sub: "usuario-ana", exp: 2 });
const TOKEN_BETO = jwt({ sub: "usuario-beto", exp: 2 });

function respuesta(codigo: number, cuerpo: unknown = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: codigo,
    headers: { "Content-Type": "application/json" },
  });
}

function encabezado(llamada: unknown[], nombre: string): string | null {
  const opciones = (llamada[1] ?? {}) as RequestInit;
  return new Headers(opciones.headers).get(nombre);
}

let fetchFalso: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchFalso = vi.fn(async () => respuesta(200, { ok: true }));
  vi.stubGlobal("fetch", fetchFalso);
});

afterEach(() => {
  vi.unstubAllGlobals();
  sesionFalsa.token = null;
  sesionFalsa.error = null;
  sesionFalsa.renovado = null;
  establecerRenovarSesion();
});

describe("token de sesión en las peticiones", () => {
  it("test_agrega_el_token_a_cada_peticion", async () => {
    sesionFalsa.token = "token-de-ejemplo";
    fetchFalso.mockImplementation(async (ruta: string) =>
      ruta.startsWith("/api/exportar")
        ? new Response("a,b", { status: 200 })
        : respuesta(200, { ok: true }),
    );
    // jsdom no está: la descarga solo necesita lo mínimo del documento.
    vi.stubGlobal("document", {
      createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild() {} },
    });

    await api.obtener("/gastos", { mes: "2026-11" });
    await api.crear("/gastos", { monto_centavos: 12_345 });
    await api.eliminar("/gastos/1");
    await descargar("/exportar/gastos");

    expect(fetchFalso).toHaveBeenCalledTimes(4);
    for (const llamada of fetchFalso.mock.calls) {
      expect(encabezado(llamada, "Authorization")).toBe("Bearer token-de-ejemplo");
    }
    expect(encabezado(fetchFalso.mock.calls[1], "Content-Type")).toBe("application/json");
  });

  it("test_sin_red_el_error_dice_que_no_hay_conexion", async () => {
    sesionFalsa.token = null;
    fetchFalso.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = (await api.obtener("/gastos").catch((e: unknown) => e)) as Error;

    expect(error).toBeInstanceOf(ErrorApi);
    expect(error.message).toBe(
      "No hay conexión con el servidor. Revisa tu conexión a internet e intenta de nuevo.",
    );
  });

  it("test_sin_token_no_manda_encabezado", async () => {
    sesionFalsa.token = null;

    await api.obtener("/gastos");

    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(encabezado(fetchFalso.mock.calls[0], "Authorization")).toBeNull();
  });

  it("test_varias_401_avisan_una_sola_vez", async () => {
    sesionFalsa.token = "token-vencido";
    fetchFalso.mockImplementation(async () =>
      respuesta(401, { detail: "Tu sesión expiró. Inicia sesión de nuevo." }),
    );
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    const resultados = await Promise.allSettled([
      api.obtener("/gastos"),
      api.obtener("/tarjetas"),
      api.obtener("/etiquetas"),
    ]);

    for (const resultado of resultados) {
      expect(resultado.status).toBe("rejected");
      const error = (resultado as PromiseRejectedResult).reason as unknown;
      expect(error).toBeInstanceOf(ErrorApi);
      expect((error as ErrorApi).codigo).toBe(401);
      expect((error as ErrorApi).message).toBe("Tu sesión expiró. Inicia sesión de nuevo.");
    }
    expect(oyente).toHaveBeenCalledTimes(1);

    // Con otra sesión, una nueva 401 sí vuelve a avisar.
    sesionFalsa.token = "token-nuevo";
    await expect(api.obtener("/gastos")).rejects.toBeInstanceOf(ErrorApi);
    expect(oyente).toHaveBeenCalledTimes(2);

    quitar();
  });

  it("test_401_tardia_con_token_viejo_reenvia_con_el_vigente_sin_renovar", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => "token-otro");
    establecerRenovarSesion(renovar);
    fetchFalso
      .mockImplementationOnce(async () => {
        // Mientras la petición viajaba, la sesión se renovó.
        sesionFalsa.token = TOKEN_ANA_NUEVO;
        return respuesta(401, { detail: "Tu sesión expiró. Inicia sesión de nuevo." });
      })
      .mockResolvedValueOnce(respuesta(200, { ok: true }));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).resolves.toEqual({ ok: true });
    expect(renovar).not.toHaveBeenCalled();
    expect(encabezado(fetchFalso.mock.calls[1], "Authorization")).toBe(`Bearer ${TOKEN_ANA_NUEVO}`);
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_401_sin_token_no_avisa", async () => {
    // Sin sesión no hay nada que cerrar: si la sesión de verdad se fue,
    // Supabase emite SIGNED_OUT y la ruta protegida lleva a entrar.
    sesionFalsa.token = null;
    fetchFalso.mockImplementation(async () =>
      respuesta(401, { detail: "Inicia sesión para continuar." }),
    );
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toBeInstanceOf(ErrorApi);
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_401_con_el_token_vigente_avisa", async () => {
    sesionFalsa.token = "token-vigente";
    fetchFalso.mockImplementation(async () =>
      respuesta(401, { detail: "Tu sesión expiró. Inicia sesión de nuevo." }),
    );
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toBeInstanceOf(ErrorApi);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });
});

describe("sesión que no se pudo renovar", () => {
  // Con el token vencido y Supabase sin responder, getSession devuelve un error
  // y conserva la sesión guardada: no hay que mandar la petición sin token ni
  // cerrar una sesión que sigue siendo válida.
  it("test_error_al_obtener_el_token_no_pide_ni_avisa", async () => {
    sesionFalsa.token = null;
    sesionFalsa.error = { message: "Failed to fetch" };
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    const promesa = api.obtener("/gastos");

    await expect(promesa).rejects.toBeInstanceOf(ErrorApi);
    await expect(promesa).rejects.toMatchObject({
      codigo: 503,
      message: "No se pudo verificar tu sesión. Intenta de nuevo en un momento.",
    });
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });
});

describe("renovar la sesión antes de expulsar", () => {
  const EXPIRADA = { detail: "Tu sesión expiró. Inicia sesión de nuevo." };

  it("test_401_renueva_una_vez_y_reenvia_sin_avisar", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => {
      sesionFalsa.token = TOKEN_ANA_NUEVO;
      return TOKEN_ANA_NUEVO;
    });
    establecerRenovarSesion(renovar);
    fetchFalso
      .mockResolvedValueOnce(respuesta(401, EXPIRADA))
      .mockResolvedValueOnce(respuesta(201, { id: 7 }));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    const creado = await api.crear("/gastos", { descripcion: "Supermercado Ejemplo" });

    expect(creado).toEqual({ id: 7 });
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    const [primera, segunda] = fetchFalso.mock.calls as [string, RequestInit][];
    expect(segunda[0]).toBe(primera[0]);
    expect(segunda[1].method).toBe("POST");
    expect(segunda[1].body).toBe(primera[1].body);
    expect(encabezado(segunda, "Authorization")).toBe(`Bearer ${TOKEN_ANA_NUEVO}`);
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_la_renovacion_por_omision_usa_refresh_session", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    sesionFalsa.renovado = TOKEN_ANA_NUEVO;
    fetchFalso
      .mockResolvedValueOnce(respuesta(401, EXPIRADA))
      .mockResolvedValueOnce(respuesta(200, { ok: true }));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).resolves.toEqual({ ok: true });
    expect(encabezado(fetchFalso.mock.calls[1], "Authorization")).toBe(
      `Bearer ${TOKEN_ANA_NUEVO}`,
    );
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_si_la_renovacion_no_da_token_avisa", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    establecerRenovarSesion(async () => null);
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_si_la_renovacion_da_el_mismo_token_avisa_sin_reenviar", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    establecerRenovarSesion(async () => TOKEN_ANA_VIEJO);
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_si_la_renovacion_lanza_avisa", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    establecerRenovarSesion(async () => {
      throw new Error("sin red");
    });
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_si_el_reenvio_vuelve_a_dar_401_avisa", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => {
      sesionFalsa.token = TOKEN_ANA_NUEVO;
      return TOKEN_ANA_NUEVO;
    });
    establecerRenovarSesion(renovar);
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_tres_401_simultaneas_renuevan_una_sola_vez", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => {
      sesionFalsa.token = TOKEN_ANA_NUEVO;
      return TOKEN_ANA_NUEVO;
    });
    establecerRenovarSesion(renovar);
    fetchFalso.mockImplementation(async (_ruta: string, opciones: RequestInit) =>
      new Headers(opciones.headers).get("Authorization") === `Bearer ${TOKEN_ANA_VIEJO}`
        ? respuesta(401, EXPIRADA)
        : respuesta(200, { ok: true }),
    );
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    const resultados = await Promise.all([
      api.obtener("/gastos"),
      api.obtener("/tarjetas"),
      api.obtener("/etiquetas"),
    ]);

    expect(resultados).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(fetchFalso).toHaveBeenCalledTimes(6);
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_no_reenvia_con_el_token_de_otra_persona", async () => {
    // A tenía una petición en vuelo y B entró en el mismo navegador: reenviarla
    // con el token de B dejaría lo que capturó A en la cuenta de B.
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => TOKEN_BETO);
    establecerRenovarSesion(renovar);
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.crear("/gastos", { monto_centavos: 100 })).rejects.toMatchObject({
      codigo: 401,
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_no_reenvia_con_el_token_vigente_de_otra_persona", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => TOKEN_ANA_NUEVO);
    establecerRenovarSesion(renovar);
    fetchFalso.mockImplementation(async () => {
      // Mientras viajaba, B entró en el mismo navegador.
      sesionFalsa.token = TOKEN_BETO;
      return respuesta(401, EXPIRADA);
    });

    await expect(api.crear("/gastos", { monto_centavos: 100 })).rejects.toMatchObject({
      codigo: 401,
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it("test_no_avisa_si_el_token_vigente_es_de_otra_persona", async () => {
    // B ya entró en este navegador: la 401 de A no habla de la sesión de B, y
    // cerrarla lo sacaría sin motivo.
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    establecerRenovarSesion(vi.fn(async () => TOKEN_ANA_NUEVO));
    fetchFalso.mockImplementation(async () => {
      sesionFalsa.token = TOKEN_BETO;
      return respuesta(401, EXPIRADA);
    });
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(oyente).not.toHaveBeenCalled();

    quitar();
  });

  it("test_lee_un_sub_cuya_carga_lleva_guion_y_guion_bajo", async () => {
    // Este `sub` hace que la carga en base64 lleve «+» y «/», que en base64url
    // viajan como «-» y «_». `atob` no los acepta sin traducirlos.
    const viejo = jwt({ sub: "???>?", exp: 1 });
    const nuevo = jwt({ sub: "???>?", exp: 2 });
    expect(viejo.split(".")[1]).toMatch(/-/);
    expect(viejo.split(".")[1]).toMatch(/_/);
    sesionFalsa.token = viejo;
    establecerRenovarSesion(vi.fn(async () => nuevo));
    fetchFalso
      .mockResolvedValueOnce(respuesta(401, EXPIRADA))
      .mockResolvedValueOnce(respuesta(200, { ok: true }));

    // Misma persona: se reenvía con el token renovado.
    await expect(api.obtener("/gastos")).resolves.toEqual({ ok: true });
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    expect(encabezado(fetchFalso.mock.calls[1], "Authorization")).toBe(`Bearer ${nuevo}`);
  });

  it("test_no_reenvia_si_no_se_puede_leer_el_sub", async () => {
    sesionFalsa.token = "token-ilegible";
    establecerRenovarSesion(async () => "otro-token-ilegible");
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(oyente).toHaveBeenCalledTimes(1);

    quitar();
  });

  it("test_mientras_la_expulsion_espera_no_sale_ninguna_peticion", async () => {
    sesionFalsa.token = "token-vigente";
    const quitarFormulario = registrarFormularioConCambios();
    const expulsar = vi.fn();
    expect(aplazarExpulsion(expulsar)).toBe(true);

    await expect(api.crear("/gastos", { monto_centavos: 100 })).rejects.toMatchObject({
      codigo: 401,
    });
    sesionFalsa.token = null;
    await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
    expect(fetchFalso).not.toHaveBeenCalled();

    quitarFormulario();
    expect(expulsar).toHaveBeenCalledTimes(1);
    await api.obtener("/gastos");
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it("test_un_401_durante_la_espera_no_intenta_renovar", async () => {
    sesionFalsa.token = TOKEN_ANA_VIEJO;
    const renovar = vi.fn(async () => TOKEN_ANA_NUEVO);
    establecerRenovarSesion(renovar);
    const expulsar = vi.fn();
    let quitarFormulario = () => {};
    fetchFalso.mockImplementation(async () => {
      // Mientras viajaba, la sesión venció con un formulario a medio llenar.
      quitarFormulario = registrarFormularioConCambios();
      aplazarExpulsion(expulsar);
      return respuesta(401, EXPIRADA);
    });

    try {
      await expect(api.crear("/gastos", { monto_centavos: 100 })).rejects.toMatchObject({
        codigo: 401,
      });
      expect(renovar).not.toHaveBeenCalled();
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    } finally {
      quitarFormulario();
    }
    expect(expulsar).toHaveBeenCalledTimes(1);
  });

  it("test_la_espera_que_empieza_al_leer_el_token_vigente_no_renueva", async () => {
    const renovar = vi.fn(async () => TOKEN_ANA_NUEVO);
    establecerRenovarSesion(renovar);
    const expulsar = vi.fn();
    let quitarFormulario = () => {};
    let lecturas = 0;
    establecerObtenerToken(async () => {
      lecturas += 1;
      // La segunda lectura es la de antes de renovar: ahí vence la sesión.
      if (lecturas === 2) {
        quitarFormulario = registrarFormularioConCambios();
        aplazarExpulsion(expulsar);
      }
      return TOKEN_ANA_VIEJO;
    });
    fetchFalso.mockResolvedValue(respuesta(401, EXPIRADA));
    const oyente = vi.fn();
    const quitar = alSesionExpirada(oyente);

    try {
      await expect(api.obtener("/gastos")).rejects.toMatchObject({ codigo: 401 });
      expect(lecturas).toBe(2);
      expect(renovar).not.toHaveBeenCalled();
      expect(oyente).not.toHaveBeenCalled();
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    } finally {
      quitarFormulario();
      quitar();
      establecerObtenerToken();
    }
    expect(expulsar).toHaveBeenCalledTimes(1);
  });

  it("test_401_por_falta_del_segundo_paso_no_renueva", async () => {
    sesionFalsa.token = "token-sin-segundo-paso";
    const renovar = vi.fn(async () => TOKEN_ANA_NUEVO);
    establecerRenovarSesion(renovar);
    fetchFalso.mockResolvedValue(
      respuesta(401, { detail: "Falta la verificación en dos pasos." }),
    );

    await expect(api.obtener("/gastos")).rejects.toMatchObject({
      codigo: 401,
      message: "Falta la verificación en dos pasos.",
    });
    expect(renovar).not.toHaveBeenCalled();
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });
});

describe("reintentos de las consultas", () => {
  it("test_no_reintenta_un_401_ni_un_403", () => {
    expect(reintentarConsulta(0, new ErrorApi("Inicia sesión para continuar.", 401))).toBe(false);
    expect(reintentarConsulta(0, new ErrorApi("No tienes acceso.", 403))).toBe(false);
  });

  it("test_reintenta_una_vez_lo_demas", () => {
    const caido = new ErrorApi(
      "No se pudo verificar tu sesión. Intenta de nuevo en un momento.",
      503,
    );
    expect(reintentarConsulta(0, caido)).toBe(true);
    expect(reintentarConsulta(1, caido)).toBe(false);
    expect(reintentarConsulta(0, new Error("otro"))).toBe(true);
  });
});
