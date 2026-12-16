import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Las pruebas corren en Node con el proveedor OAuth real sobre un KV en memoria
// (`pruebas/entorno.ts`). Node no tiene el módulo virtual `cloudflare:workers`: se sustituye, y el
// proveedor se procesa con Vite (`inline`) para que la sustitución le llegue.
export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workers": resolve(dirname(fileURLToPath(import.meta.url)), "pruebas/cloudflare-workers.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.prueba.ts"],
    server: { deps: { inline: ["@cloudflare/workers-oauth-provider"] } },
  },
});
