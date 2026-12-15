// Solo para ensayar en Windows, donde `wrangler dev` no corre contenedores: el Worker real
// (`atender`) reenvía a un contenedor que se levantó aparte con `docker run -p 18080:8080`.
import type { JWTVerifyGetKey } from "jose";
import { llavesRemotas } from "./sesion";
import { atender, urlDeSupabase, type Entorno } from "./worker";

const DESTINO = "http://127.0.0.1:18080";
let llaves: JWTVerifyGetKey | undefined;

export default {
  async fetch(peticion: Request, entorno: Entorno): Promise<Response> {
    llaves ??= llavesRemotas(urlDeSupabase(entorno));
    const obtener = llaves;
    return atender(peticion, entorno, {
      llaves: (cabecera, token) => obtener(cabecera, token),
      contenedor: {
        fetch: (reenviada) => {
          const origen = new URL(reenviada.url);
          return fetch(new Request(`${DESTINO}${origen.pathname}${origen.search}`, reenviada));
        },
      },
    });
  },
};
