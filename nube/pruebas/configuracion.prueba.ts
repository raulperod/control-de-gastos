import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DORMIR_TRAS, ESPERA_ARRANQUE_MS, PUERTO_CONTENEDOR } from "../src/ajustesContenedor";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sinComentarios = (texto: string) => texto.replace(/^\s*\/\/.*$/gm, "");
const leerConfiguracion = (nombre: string) =>
  JSON.parse(sinComentarios(readFileSync(resolve(raiz, nombre), "utf8")));
const ARCHIVOS = ["wrangler.jsonc", "wrangler.produccion.jsonc"];

describe.each(ARCHIVOS)("%s", (archivo) => {
  const wrangler = leerConfiguracion(archivo);

  it("limita el contenedor a una instancia pequeña", () => {
    const contenedor = wrangler.containers[0];
    expect(contenedor.max_instances).toBe(1);
    // Los tamaños que se miden en el ensayo; uno mayor tiene que decidirse a propósito.
    expect(["lite", "basic", "standard-1"]).toContain(contenedor.instance_type);
    expect(contenedor.class_name).toBe("ContenedorApi");
  });

  it("fija el contenedor en la región ENAM, cerca de la base", () => {
    expect(wrangler.containers[0].constraints.regions).toEqual(["ENAM"]);
  });

  it("apaga las URLs de vista previa", () => {
    expect(wrangler.preview_urls).toBe(false);
  });

  it("limita la CPU y apaga la observabilidad", () => {
    expect(wrangler.limits.cpu_ms).toBe(50);
    expect(wrangler.observability.enabled).toBe(false);
  });

  it("ejecuta primero el Worker solo para /api/* y deja la SPA como respaldo", () => {
    expect(wrangler.assets.run_worker_first).toEqual(["/api/*"]);
    expect(wrangler.assets.not_found_handling).toBe("single-page-application");
  });

  it("apunta a una imagen que existe cuyo puerto coincide", () => {
    const imagen = resolve(raiz, wrangler.containers[0].image);
    expect(existsSync(imagen)).toBe(true);
    expect(readFileSync(imagen, "utf8")).toContain(`FINANZAS_PUERTO=${PUERTO_CONTENEDOR}`);
  });

  it("declara el Durable Object con SQLite", () => {
    expect(wrangler.durable_objects.bindings).toEqual([{ name: "CONTENEDOR", class_name: "ContenedorApi" }]);
    expect(wrangler.migrations[0].new_sqlite_classes).toEqual(["ContenedorApi"]);
  });

  it("deja la URL de Supabase vacía hasta publicar", () => {
    expect(wrangler.vars.FINANZAS_SUPABASE_URL).toBe("");
  });
});

describe("wrangler.jsonc (ensayo)", () => {
  it("se publica en workers.dev y sin rutas", () => {
    const ensayo = leerConfiguracion("wrangler.jsonc");
    expect(ensayo.name).toBe("control-gastos-ensayo");
    expect(ensayo.workers_dev).toBe(true);
    expect(ensayo.routes).toBeUndefined();
  });

  it("no enlaza el MCP: gastos-mcp solo existe en producción y el ensayo no debe llamarlo", () => {
    expect(leerConfiguracion("wrangler.jsonc").services).toBeUndefined();
  });
});

describe("wrangler.produccion.jsonc", () => {
  const produccion = leerConfiguracion("wrangler.produccion.jsonc");

  it("producción no publica en workers.dev y no versiona su dominio propio", () => {
    expect(produccion.name).toBe("control-gastos");
    expect(produccion.workers_dev).toBe(false);
    // El repositorio es público: scripts/desplegar.py agrega `routes` desde frontend/.env.produccion.local.
    expect(produccion.routes).toBeUndefined();
  });

  it.each(["wrangler.produccion.jsonc", "../nube-mcp/wrangler.produccion.jsonc"])(
    "%s no trae rutas ni direcciones https://",
    (archivo) => {
      const texto = readFileSync(resolve(raiz, archivo), "utf8");
      expect(texto).not.toMatch(/"routes"\s*:/);
      expect(texto).not.toMatch(/"https:\/\/[^"]*\.(com|mx|net|org|dev|app)\b/);
    },
  );

  it("enlaza el MCP de producción", () => {
    expect(produccion.services).toEqual([{ binding: "MCP", service: "gastos-mcp" }]);
  });

  it("difiere del ensayo solo en nombre, workers_dev, rutas, el enlace al MCP y su llave pública", () => {
    const sinDiferencias = ({
      name: _n,
      workers_dev: _w,
      routes: _r,
      services: _s,
      vars,
      ...resto
    }: Record<string, unknown>) => {
      const { FINANZAS_LLAVE_PUBLICA_MCP: _l, ...otras } = vars as Record<string, unknown>;
      return { ...resto, vars: otras };
    };
    expect(sinDiferencias(produccion)).toEqual(sinDiferencias(leerConfiguracion("wrangler.jsonc")));
  });
});

describe("wrangler.sin-contenedor.jsonc", () => {
  const local = leerConfiguracion("wrangler.sin-contenedor.jsonc");

  it("apaga la observabilidad", () => {
    expect(local.observability.enabled).toBe(false);
  });

  it("enlaza el gastos-mcp local de wrangler dev", () => {
    expect(local.services).toEqual([{ binding: "MCP", service: "gastos-mcp" }]);
  });

  it("es el Worker al que enlaza nube-mcp/wrangler.jsonc, en el puerto que este usa como URL_APP", () => {
    const mcp = JSON.parse(sinComentarios(readFileSync(resolve(raiz, "../nube-mcp/wrangler.jsonc"), "utf8")));
    expect(mcp.services).toEqual([{ binding: "APP", service: local.name }]);
    expect(mcp.vars.URL_APP).toBe("http://127.0.0.1:8787");
  });
});

describe("ajustes del contenedor", () => {
  it("usa el puerto 8080 y duerme a los 3 minutos", () => {
    expect(PUERTO_CONTENEDOR).toBe(8080);
    expect(DORMIR_TRAS).toBe("3m");
  });

  it("espera hasta 60 s el arranque en frío del contenedor", () => {
    expect(ESPERA_ARRANQUE_MS).toBe(60_000);
  });
});
