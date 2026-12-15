export const PUERTO_CONTENEDOR = 8080;
export const DORMIR_TRAS = "3m";
// La librería espera 20 s por omisión. Con `standard-1` la primera petición tras dormir
// tardó 6.7 s en el ensayo, pero el aprovisionamiento de Cloudflare varía: 60 s da margen.
export const ESPERA_ARRANQUE_MS = 60_000;
