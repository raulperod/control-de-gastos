// Script de un solo uso: genera el par Ed25519 con el que `gastos-mcp` firma el token interno.
//
//   node scripts/generar_llave_mcp.mjs
//
// Imprime SOLO la JWK pública (va en `vars.FINANZAS_LLAVE_PUBLICA_MCP` de
// `nube/wrangler.produccion.jsonc`). La privada se entrega por tubería (entrada estándar) a
// `wrangler secret put LLAVE_PRIVADA_INTERNA` de `gastos-mcp`: no se escribe en archivo ni en pantalla.
//
// Para ensayar sin tocar Cloudflare: `--destino <ejecutable> [argumentos...]` manda la privada a ese
// comando en vez de a Wrangler. Todo lo que sigue a `--destino` es el comando. Exige además la
// variable `FINANZAS_ENSAYO_LLAVE=1`, para que un `--destino` pegado por error en la publicación real
// no desvíe la llave de producción.
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMANDO_WRANGLER = "npx wrangler secret put LLAVE_PRIVADA_INTERNA -c wrangler.produccion.jsonc";

const argumentos = process.argv.slice(2);
const posicionDestino = argumentos.indexOf("--destino");
const destino = posicionDestino === -1 ? null : argumentos.slice(posicionDestino + 1);
if (destino !== null && destino.length === 0) {
  console.error("Error: --destino necesita un comando.");
  process.exit(2);
}
if (destino !== null && process.env.FINANZAS_ENSAYO_LLAVE !== "1") {
  console.error("Error: --destino solo sirve para ensayar; fija FINANZAS_ENSAYO_LLAVE=1 para usarlo.");
  process.exit(2);
}

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publica = JSON.stringify(publicKey.export({ format: "jwk" }));
const privada = JSON.stringify(privateKey.export({ format: "jwk" }));

// Con `--destino` no hay shell: los argumentos viajan tal cual. Sin él, la cadena es constante.
const hijo =
  destino === null
    ? spawn(COMANDO_WRANGLER, { cwd: path.join(RAIZ, "nube-mcp"), shell: true, stdio: ["pipe", "inherit", "inherit"] })
    : spawn(destino[0], destino.slice(1), { stdio: ["pipe", "inherit", "inherit"] });

hijo.on("error", () => {
  console.error("Error: no se pudo ejecutar el comando que recibe la llave privada.");
  process.exit(1);
});
hijo.stdin.on("error", () => {});
hijo.stdin.end(privada);

hijo.on("close", (codigo) => {
  if (codigo !== 0) {
    console.error(`Error: el comando que recibe la llave privada terminó con código ${codigo}. No uses esta llave pública.`);
    process.exit(codigo ?? 1);
  }
  console.log("Llave pública (JWK) para FINANZAS_LLAVE_PUBLICA_MCP:");
  console.log(publica);
});
