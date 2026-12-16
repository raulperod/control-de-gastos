import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Las pruebas corren en Node con el proveedor OAuth real sobre un KV en memoria
// (`pruebas/entorno.ts`). Node no tiene el módulo virtual `cloudflare:workers`: se sustituye, y el
// proveedor se procesa con Vite (`inline`) para que la sustitución le llegue.
export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workers": fileURLToPath(new URL("./pruebas/cloudflare-workers.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.prueba.ts"],
    server: { deps: { inline: ["@cloudflare/workers-oauth-provider"] } },
  },
});
