import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { archivoDeEncabezados } from "../src/encabezados.ts";

const dist = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));
const urlSupabase = process.env.VITE_SUPABASE_URL;

if (!urlSupabase) {
  console.error("Falta la variable de entorno VITE_SUPABASE_URL.");
  process.exit(1);
}
if (!existsSync(`${dist}index.html`)) {
  console.error("No existe frontend/dist/index.html: ejecuta primero «npm run build» en frontend.");
  process.exit(1);
}

try {
  writeFileSync(`${dist}_headers`, archivoDeEncabezados(urlSupabase));
} catch {
  console.error("VITE_SUPABASE_URL no es una URL válida.");
  process.exit(1);
}
console.log("Escrito frontend/dist/_headers");
