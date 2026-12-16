import { createRemoteJWKSet, decodeProtectedHeader, errors, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";

// Solo asimétricos, igual que el backend: HS256 aceptaría la llave pública como secreto.
export const ALGORITMOS = ["ES256", "RS256"] as const;

// Mismo margen de reloj que MARGEN_SEGUNDOS en backend/app/sesion.py.
const MARGEN_SEGUNDOS = 10;

// Supabase solo emite UUID canónicos; el backend rechaza cualquier otra forma.
const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Lista explícita: el resto (incluido el JOSEError genérico que lanza jose cuando el JWKS
// responde con un estado distinto de 200 o con algo que no es JSON) es falla de las llaves.
const ERRORES_DE_TOKEN = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

export interface MetodoDeAcceso {
  method: string;
  timestamp: number;
}

export type ResultadoSesion =
  | { tipo: "valida"; usuario: string; amr: MetodoDeAcceso[] }
  | { tipo: "sin_token" }
  | { tipo: "invalida" }
  | { tipo: "sin_segundo_paso" }
  | { tipo: "sin_llaves" };

// Supabase pone en `amr` cada método con el que se autenticó la sesión y cuándo; lo que no
// tenga esa forma no sirve como prueba de nada y se descarta.
function metodosDe(amr: unknown): MetodoDeAcceso[] {
  if (!Array.isArray(amr)) return [];
  return amr.flatMap((elemento: unknown) => {
    if (typeof elemento !== "object" || elemento === null) return [];
    const { method, timestamp } = elemento as Record<string, unknown>;
    return typeof method === "string" && typeof timestamp === "number" && Number.isFinite(timestamp)
      ? [{ method, timestamp }]
      : [];
  });
}

export function tokenDe(autorizacion: string | null): string | null {
  if (autorizacion === null) return null;
  const indice = autorizacion.indexOf(" ");
  if (indice === -1) return null;
  const esquema = autorizacion.slice(0, indice);
  const token = autorizacion.slice(indice + 1).trim();
  if (esquema.toLowerCase() !== "bearer" || token === "") return null;
  return token;
}

export async function verificarSesion(
  autorizacion: string | null,
  llaves: JWTVerifyGetKey,
  emisor: string,
): Promise<ResultadoSesion> {
  const token = tokenDe(autorizacion);
  if (token === null) return { tipo: "sin_token" };

  // Como el backend, exige un `kid` de texto no vacío; jose aceptaría uno ausente si el
  // JWKS tuviera una sola llave.
  try {
    const kid = decodeProtectedHeader(token).kid;
    if (typeof kid !== "string" || kid === "") return { tipo: "invalida" };
  } catch {
    return { tipo: "invalida" };
  }

  try {
    const { payload } = await jwtVerify(token, llaves, {
      issuer: emisor,
      audience: "authenticated",
      algorithms: [...ALGORITMOS],
      requiredClaims: ["exp", "sub"],
      clockTolerance: MARGEN_SEGUNDOS,
    });
    // PyJWT rechaza `iat` en el futuro más allá del margen; jose no.
    if (typeof payload.iat === "number" && payload.iat > Date.now() / 1000 + MARGEN_SEGUNDOS) {
      return { tipo: "invalida" };
    }
    // Mismo criterio que el backend: un anónimo de Supabase no es una persona invitada.
    if (payload.is_anonymous === true) return { tipo: "invalida" };
    // Mismo criterio estricto que el backend: solo `aal2` pasa; ausente, otro valor o no texto no.
    if (payload.aal !== "aal2") return { tipo: "sin_segundo_paso" };
    const usuario = payload.sub;
    if (typeof usuario !== "string" || !UUID_CANONICO.test(usuario)) {
      return { tipo: "invalida" };
    }
    return { tipo: "valida", usuario, amr: metodosDe(payload.amr) };
  } catch (error) {
    if (ERRORES_DE_TOKEN.some((clase) => error instanceof clase)) return { tipo: "invalida" };
    return { tipo: "sin_llaves" };
  }
}

export function llavesRemotas(urlSupabase: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(`${urlSupabase}/auth/v1/.well-known/jwks.json`));
}
