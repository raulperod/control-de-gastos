import { Container } from "@cloudflare/containers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ESPERA_ARRANQUE_MS, PUERTO_CONTENEDOR } from "../src/ajustesContenedor";
import { ContenedorApi, variablesDe } from "../src/contenedor";

type Estado = "healthy" | "stopped" | "running";

// El constructor real exige el runtime de Cloudflare; el método se ejercita sobre el prototipo.
function montar(estado: Estado, arranque: () => Promise<void> = async () => {}, encendido = estado === "healthy") {
  const instancia = Object.create(ContenedorApi.prototype) as ContenedorApi;
  const arrancar = vi.fn(arranque);
  Object.assign(instancia, {
    startAndWaitForPorts: arrancar,
    getState: async () => ({ status: estado, lastChange: 0 }),
    ctx: { container: { running: encendido } },
  });
  return { instancia, arrancar };
}

afterEach(() => vi.restoreAllMocks());

describe("ContenedorApi.fetch", () => {
  it("espera el arranque con el plazo largo antes de reenviar", async () => {
    const orden: string[] = [];
    const reenviar = vi.spyOn(Container.prototype, "fetch").mockImplementation(async () => {
      orden.push("reenvio");
      return new Response("{}");
    });
    const { instancia, arrancar } = montar("stopped", async () => {
      orden.push("arranque");
    });
    const respuesta = await instancia.fetch(new Request("https://app.test/api/gastos"));
    expect(respuesta.status).toBe(200);
    expect(arrancar).toHaveBeenCalledWith({
      ports: PUERTO_CONTENEDOR,
      cancellationOptions: { portReadyTimeoutMS: ESPERA_ARRANQUE_MS },
    });
    expect(orden).toEqual(["arranque", "reenvio"]);
    expect(reenviar).toHaveBeenCalledTimes(1);
  });

  it("no vuelve a esperar si el contenedor ya está sano", async () => {
    vi.spyOn(Container.prototype, "fetch").mockResolvedValue(new Response("{}"));
    const { instancia, arrancar } = montar("healthy");
    await instancia.fetch(new Request("https://app.test/api/gastos"));
    expect(arrancar).not.toHaveBeenCalled();
  });

  it("espera el arranque si el estado guardado es sano pero el contenedor está apagado", async () => {
    vi.spyOn(Container.prototype, "fetch").mockResolvedValue(new Response("{}"));
    const { instancia, arrancar } = montar("healthy", async () => {}, false);
    await instancia.fetch(new Request("https://app.test/api/gastos"));
    expect(arrancar).toHaveBeenCalledTimes(1);
  });

  it("la falla del arranque responde como la librería, sin reenviar ni filtrar el error", async () => {
    const reenviar = vi.spyOn(Container.prototype, "fetch").mockResolvedValue(new Response("{}"));
    const registro = vi.spyOn(console, "error").mockImplementation(() => {});
    const { instancia } = montar("stopped", async () => {
      throw new Error("sin puerto postgresql://secreto");
    });
    const respuesta = await instancia.fetch(new Request("https://app.test/api/gastos"));
    expect(respuesta.status).toBe(500);
    const texto = await respuesta.text();
    // El Worker reconoce este prefijo como «no llegó al backend» y marca el 503.
    expect(texto.startsWith("Failed to start container")).toBe(true);
    expect(texto).not.toContain("secreto");
    expect(reenviar).not.toHaveBeenCalled();
    expect(registro).toHaveBeenCalledWith("Falla del contenedor:", "sin puerto postgresql://secreto");
  });
});

describe("variablesDe", () => {
  const construir = (extra: Record<string, string>) =>
    variablesDe({
      FINANZAS_URL_BASE_DATOS: "postgresql://ficticia",
      FINANZAS_SUPABASE_URL: "https://abc.supabase.co",
      ...extra,
    });

  it("pasa FINANZAS_LLAVE_PUBLICA_MCP al contenedor cuando existe", () => {
    expect(construir({ FINANZAS_LLAVE_PUBLICA_MCP: '{"kty":"OKP"}' })).toMatchObject({
      FINANZAS_LLAVE_PUBLICA_MCP: '{"kty":"OKP"}',
    });
  });

  it("no la pasa cuando está vacía", () => {
    expect(construir({ FINANZAS_LLAVE_PUBLICA_MCP: "" })).not.toHaveProperty("FINANZAS_LLAVE_PUBLICA_MCP");
  });
});
