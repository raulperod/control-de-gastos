// Token interno que `gastos-mcp` firma por cada llamada a una herramienta (especificación §5).
// Lo verifican `nube/src/identidadMcp.ts` y `backend/app/identidad_mcp.py`: no cambiar un campo
// aquí sin cambiarlo allá.
import { importJWK, SignJWT } from "jose";
import type { PropsMcp } from "./tipos";

export const EMISOR_INTERNO = "gastos-mcp";
export const AUDIENCIA_INTERNA = "gastos-api";
export const TIPO_TOKEN_INTERNO = "gastos-mcp+jwt";
export const VIGENCIA_TOKEN_INTERNO_S = 60;

/**
 * Firma con EdDSA (Ed25519) la identidad de una llamada. `llavePrivada` es la JWK en JSON;
 * `ahora` son segundos Unix y existe para las pruebas.
 */
export async function firmarTokenInterno(
  props: PropsMcp,
  grant: string,
  herramienta: string,
  llavePrivada: string,
  ahora: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  if (!llavePrivada) throw new Error("Falta LLAVE_PRIVADA_INTERNA");
  let llave: Awaited<ReturnType<typeof importJWK>>;
  try {
    llave = await importJWK(JSON.parse(llavePrivada), "EdDSA");
  } catch {
    // Sin `cause`: el SyntaxError de V8 cita un fragmento de la llave.
    throw new Error("La llave interna no es válida.");
  }
  return new SignJWT({
    permisos: props.permisos,
    grant,
    cliente: props.cliente,
    herramienta,
  })
    .setProtectedHeader({ alg: "EdDSA", typ: TIPO_TOKEN_INTERNO })
    .setIssuer(EMISOR_INTERNO)
    .setAudience(AUDIENCIA_INTERNA)
    .setSubject(props.usuario_id)
    .setIssuedAt(ahora)
    .setExpirationTime(ahora + VIGENCIA_TOKEN_INTERNO_S)
    .sign(llave);
}
