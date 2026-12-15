import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Node 22.4+ trae su propio `localStorage` global, y desde la 25 viene encendido.
// Vitest 2 no reemplaza los globales que ya existen fuera de su lista, así que en
// las pruebas con jsdom `window.localStorage` quedaba como el de Node: sin
// `--localstorage-file`, `undefined`. Apagarlo deja pasar el de jsdom. En un Node
// que no conoce la opción no se manda, porque se negaría a arrancar.
const SIN_ALMACENAMIENTO_DE_NODE = "--no-experimental-webstorage";
const argumentosDeNode = process.allowedNodeEnvironmentFlags.has(SIN_ALMACENAMIENTO_DE_NODE)
  ? [SIN_ALMACENAMIENTO_DE_NODE]
  : [];

// En desarrollo, Vite sirve la interfaz y reenvía /api al servidor de Python.
// En producción, el Worker sirve el resultado de "npm run build" desde el mismo
// origen, así que no hay peticiones entre orígenes.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        // El mismo puerto que el backend, y la misma variable para cambiarlo.
        target: `http://127.0.0.1:${process.env.FINANZAS_PUERTO ?? "8766"}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        // Las gráficas pesan más que el resto de la aplicación: se separan para
        // que la primera carga no las arrastre.
        manualChunks: {
          graficas: ["recharts"],
          react: ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
  test: {
    // Por omisión, node: las pruebas de lógica pura no necesitan un DOM y así
    // corren más rápido. Las de componentes piden jsdom con el comentario
    // "@vitest-environment jsdom" en su primera línea.
    environment: "node",
    include: ["src/**/*.prueba.{ts,tsx}"],
    // Desde Vitest 4 va aquí; dentro de `poolOptions` se ignoraría sin error.
    execArgv: argumentosDeNode,
  },
});
