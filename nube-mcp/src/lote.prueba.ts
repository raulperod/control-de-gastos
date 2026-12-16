// Lotes JSON-RPC (un arreglo de mensajes en un solo POST). `createMcpHandler` de agents 0.37.0 los
// ejecuta en el modo de clientes de 2025: se rechazan antes, sin ejecutar nada, para que un 429 a
// mitad de lote no oculte una escritura ya hecha.
import { describe, expect, it } from "vitest";
import { TODOS, entornoMcp, enviar, json, peticionMcp } from "../pruebas/mcp";

const GASTO = { monto: "350", descripcion: "Supermercado Ejemplo", metodo_pago: "efectivo" };

function lote(version: string | null): Request {
  const encabezados = new Headers({
    Authorization: peticionMcp("tools/list").headers.get("Authorization")!,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });
  if (version) encabezados.set("MCP-Protocol-Version", version);
  const mensaje = (id: number) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "registrar_gasto", arguments: GASTO },
  });
  return new Request("https://mcp.example.com/mcp", {
    method: "POST",
    headers: encabezados,
    body: JSON.stringify([mensaje(1), mensaje(2)]),
  });
}

describe("lote JSON-RPC", () => {
  it.each([null, "2025-03-26", "2025-06-18", "2026-07-28"])(
    "con versión %s se rechaza con un error JSON-RPC y sin llamar a la app",
    async (version) => {
      const { env, llamadas } = await entornoMcp({
        "POST /api/gastos": json({ id: 3, monto_centavos: 35000, fecha: "2026-12-15", descripcion: "Supermercado Ejemplo" }, 201),
      });
      const respuesta = await enviar(env, TODOS, lote(version));
      expect(llamadas).toEqual([]);
      expect(respuesta.status).toBe(400);
      const cuerpo = (await respuesta.json()) as { jsonrpc: string; id: null; error: { code: number; message: string } };
      expect(cuerpo).toEqual({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "No se aceptan lotes: manda un mensaje JSON-RPC por petición." },
      });
    },
  );

  it("un lote vacío también se rechaza", async () => {
    const { env, llamadas } = await entornoMcp({});
    const base = lote(null);
    const respuesta = await enviar(env, TODOS, new Request(base.url, { method: "POST", headers: base.headers, body: "[]" }));
    expect(respuesta.status).toBe(400);
    expect(llamadas).toEqual([]);
  });

  it("un mensaje suelto sigue funcionando", async () => {
    const { env, llamadas } = await entornoMcp({
      "POST /api/gastos": json({ id: 3, monto_centavos: 35000, fecha: "2026-12-15", descripcion: "Supermercado Ejemplo" }, 201),
    });
    const respuesta = await enviar(env, TODOS, peticionMcp("tools/call", { name: "registrar_gasto", arguments: GASTO }));
    expect(respuesta.status).toBe(200);
    expect(llamadas).toContain("POST /api/gastos");
  });
});
