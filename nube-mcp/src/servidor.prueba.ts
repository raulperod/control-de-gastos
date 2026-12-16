// El servidor MCP: la lista de herramientas, los permisos, el límite por minuto (429) y la conexión
// rechazada por la app (401).
import { describe, expect, it, vi } from "vitest";
import { USUARIO } from "../pruebas/entorno";
import { TODOS, entornoMcp, enviar, json, llamar, mensajeDe, peticionMcp } from "../pruebas/mcp";
import { desafio401 } from "./servidor";
import type { PropsMcp } from "./tipos";

const LECTURA = [
  "resumen_del_mes",
  "gasto_del_mes",
  "ingresos_del_mes",
  "buscar_gastos",
  "buscar_ingresos",
  "ver_tarjetas",
  "estado_de_cuenta",
  "ver_msi",
  "ver_creditos",
  "ver_cuentas",
  "ver_presupuestos",
  "ver_metas",
  "ver_recurrentes",
  "ver_etiquetas_y_preferencias",
  "simular",
];

const CAPTURA = [
  "registrar_gasto",
  "editar_gasto",
  "registrar_ingreso",
  "editar_ingreso",
  "guardar_compra_msi",
  "confirmar_recurrente",
  "omitir_recurrente",
  "pagar_tarjeta",
  "marcar_mensualidad_msi",
  "marcar_pago_credito",
  "abonar_a_credito",
  "liquidar",
  "aportar_a_meta",
  "transferir_entre_cuentas",
  "ajustar_saldo",
  "registrar_rendimiento",
];

const ADMINISTRACION = [
  "guardar_tarjeta",
  "guardar_credito",
  "guardar_cuenta",
  "guardar_etiqueta",
  "guardar_presupuesto",
  "guardar_meta",
  "guardar_recurrente",
  "guardar_preferencias",
];

const CONFIGURACION = {
  umbral_utilizacion_medio: 30,
  umbral_utilizacion_alto: 70,
  umbral_presupuesto_alerta: 80,
  umbral_presupuesto_excedido: 100,
  tasa_isr_ahorro_bps: 50,
};

async function listar() {
  const { env } = await entornoMcp({});
  const respuesta = await enviar(env, TODOS, peticionMcp("tools/list"));
  expect(respuesta.status).toBe(200);
  return (await mensajeDe(respuesta)).result.tools as Array<Record<string, any>>;
}

describe("tools/list", () => {
  it("registra las cuarenta de la especificación con sus anotaciones", async () => {
    const herramientas = await listar();
    expect(herramientas).toHaveLength(40);
    expect(herramientas.map((h) => h.name).sort()).toEqual([...LECTURA, ...CAPTURA, ...ADMINISTRACION, "eliminar"].sort());
    for (const h of herramientas) {
      const esperadas = LECTURA.includes(h.name)
        ? { readOnlyHint: true, openWorldHint: false }
        : h.name === "eliminar"
          ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
          : { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
      expect(h.annotations, h.name).toEqual(esperadas);
      expect(h.description, h.name).toBeTruthy();
    }
  });

  it("aunque_haya_parecido lleva descripción", async () => {
    const confirmar = (await listar()).find((h) => h.name === "confirmar_recurrente")!;
    expect(confirmar.inputSchema.properties.aunque_haya_parecido.description).toMatch(/movimiento ya capturado/);
  });
});

describe("tasa_anual_bps no entera", () => {
  it.each([
    ["guardar_credito", { descripcion: "Crédito Ficticio", tasa_anual_bps: 12.5 }],
    ["guardar_cuenta", { nombre: "Ahorro Ficticio", tipo: "ahorro", tasa_anual_bps: 4.5 }],
    ["simular", { tipo: "credito", monto: "1000", num_pagos: 12, tasa_anual_bps: 12.5 }],
  ])("%s explica los puntos base enteros, sin llamar a la app", async (nombre, args) => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, nombre, args);
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("en puntos base enteros: 12.5 % = 1250");
    expect(llamadas).toEqual([]);
  });
});

describe("permisos", () => {
  it("sin gastos:leer → isError «no tiene permiso» sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/configuracion": json(CONFIGURACION) });
    const sinLeer: PropsMcp = { ...TODOS, permisos: ["gastos:escribir"] };
    const r = await llamar(env, "ver_etiquetas_y_preferencias", {}, sinLeer);
    expect(r.estado).toBe(200);
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esta conexión no tiene permiso para leer.");
    expect(llamadas).toEqual([]);
  });
});

describe("clientes de 2025", () => {
  it("initialize sin las cabeceras de 2026-07-28 → 200 (legacy sin estado)", async () => {
    const { env } = await entornoMcp({});
    const peticion = new Request("https://mcp.example.com/mcp", {
      method: "POST",
      headers: {
        Authorization: peticionMcp("tools/list").headers.get("Authorization")!,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "prueba", version: "1" } },
      }),
    });
    const respuesta = await enviar(env, TODOS, peticion);
    expect(respuesta.status).toBe(200);
    expect((await mensajeDe(respuesta)).result.serverInfo.name).toBe("control-de-gastos");
  });
});

describe("límites y conexión", () => {
  it("límite por minuto → HTTP 429 con Retry-After 60 y el mensaje, sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({}, ["LIMITE_USUARIO_LECTURA"]);
    const r = await llamar(env, "resumen_del_mes");
    expect(r.estado).toBe(429);
    expect(r.encabezados.get("Retry-After")).toBe("60");
    expect(r.mensaje.error.message).toBe("Llegaste al límite de uso; intenta de nuevo en 60 segundos");
    expect(r.mensaje.id).toBe(1);
    expect(llamadas).toEqual([]);
  });

  const GASTO = { monto: "350", descripcion: "Supermercado Ejemplo", metodo_pago: "efectivo" };

  it.each([["LIMITE_APP_ESCRITURA"], ["LIMITE_USUARIO_ESCRITURA"]])(
    "%s agotado → registrar_gasto y eliminar dan 429 con Retry-After 60 sin llamar a la app",
    async (limitador) => {
      const { env, llamadas } = await entornoMcp({}, [limitador]);
      for (const [nombre, args] of [
        ["registrar_gasto", GASTO],
        ["eliminar", { tipo: "gasto", id: 21 }],
      ] as const) {
        const r = await llamar(env, nombre, args);
        expect(r.estado, nombre).toBe(429);
        expect(r.encabezados.get("Retry-After"), nombre).toBe("60");
        expect(r.mensaje.error.message).toBe("Llegaste al límite de uso; intenta de nuevo en 60 segundos");
      }
      expect(llamadas).toEqual([]);
    },
  );

  it("borrar cuenta contra los limitadores de escritura, con las llaves de app y de usuario", async () => {
    const { env, limites } = await entornoMcp({}, ["LIMITE_APP_ESCRITURA"]);
    await llamar(env, "eliminar", { tipo: "gasto", id: 21 });
    expect(limites.sort()).toEqual([`LIMITE_APP_ESCRITURA ${USUARIO}:grant1`, `LIMITE_USUARIO_ESCRITURA ${USUARIO}`]);
  });

  it("los cubos de lectura y escritura son independientes", async () => {
    const escrituraAgotada = await entornoMcp(
      { "GET /api/configuracion": json(CONFIGURACION), "GET /api/etiquetas": json([]) },
      ["LIMITE_APP_ESCRITURA", "LIMITE_USUARIO_ESCRITURA"],
    );
    const lectura = await llamar(escrituraAgotada.env, "ver_etiquetas_y_preferencias");
    expect(lectura.estado).toBe(200);
    expect(lectura.esError, lectura.texto).toBe(false);
    expect(escrituraAgotada.limites.every((l) => l.startsWith("LIMITE_APP_LECTURA") || l.startsWith("LIMITE_USUARIO_LECTURA"))).toBe(true);

    const lecturaAgotada = await entornoMcp(
      { "POST /api/gastos": json({ id: 3, fecha: "2026-12-15", descripcion: "Supermercado Ejemplo", monto_centavos: 35000, metodo_pago: "efectivo", etiquetas: [] }, 201) },
      ["LIMITE_APP_LECTURA", "LIMITE_USUARIO_LECTURA"],
    );
    const escritura = await llamar(lecturaAgotada.env, "registrar_gasto", GASTO);
    expect(escritura.estado).toBe(200);
    expect(escritura.esError, escritura.texto).toBe(false);
    expect(lecturaAgotada.llamadas).toContain("POST /api/gastos");
  });

  it("un permiso denegado no consume cupo", async () => {
    const { env, limites, llamadas } = await entornoMcp({});
    const soloLeer: PropsMcp = { ...TODOS, permisos: ["gastos:leer"] };
    const escribir = await llamar(env, "registrar_gasto", GASTO, soloLeer);
    expect(escribir.texto).toBe("Esta conexión no tiene permiso para escribir.");
    const borrar = await llamar(env, "eliminar", { tipo: "gasto", id: 21 }, soloLeer);
    expect(borrar.texto).toBe("Esta conexión no tiene permiso para borrar.");
    expect(limites).toEqual([]);
    expect(llamadas).toEqual([]);
  });

  it("la app responde 401 → HTTP 401 con WWW-Authenticate", async () => {
    const { env } = await entornoMcp({ "GET /api/dashboard": json({ detail: "No autorizado" }, 401) });
    const r = await llamar(env, "resumen_del_mes");
    expect(r.estado).toBe(401);
    const desafio = r.encabezados.get("WWW-Authenticate") ?? "";
    expect(desafio).toBe(desafio401(env));
    expect(desafio).toContain('resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"');
    expect(desafio).toContain('error="invalid_token"');
  });

  it("un error de la app (404) → isError con su mensaje en español", async () => {
    const { env } = await entornoMcp({ "GET /api/metas/9": json({ detail: "No encontré esa meta" }, 404) });
    const r = await llamar(env, "ver_metas", { meta: 9 });
    expect(r.estado).toBe(200);
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("No encontré esa meta");
  });

  it("una falla inesperada → «No se pudo completar; no se cambió nada», sin detalles", async () => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => {});
    const { env } = await entornoMcp({ "GET /api/dashboard": () => new Response("{", { status: 200 }) });
    const r = await llamar(env, "resumen_del_mes");
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("No se pudo completar; no se cambió nada");
    expect(registro).toHaveBeenCalledWith("mcp: falla inesperada en resumen_del_mes: Error");
    registro.mockRestore();
  });

  it("el token interno lleva el grant y el usuario de la conexión", async () => {
    let token = "";
    const { env } = await entornoMcp({
      "GET /api/configuracion": (p) => {
        token = p.headers.get("X-Gastos-Mcp") ?? "";
        return Response.json(CONFIGURACION);
      },
      "GET /api/etiquetas": json([]),
    });
    await llamar(env, "ver_etiquetas_y_preferencias");
    const cuerpo = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
    expect(cuerpo.sub).toBe(USUARIO);
    expect(cuerpo.grant).toBe("grant1");
    expect(cuerpo.herramienta).toBe("ver_etiquetas_y_preferencias");
  });
});
