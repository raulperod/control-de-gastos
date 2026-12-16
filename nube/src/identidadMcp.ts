import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import type { JWK } from "jose";

// Mismos valores que backend/app/identidad_mcp.py: otro algoritmo, emisor y audiencia que
// el token de Supabase, para que uno nunca se acepte como el otro.
const ALGORITMOS = ["EdDSA"];
const TIPO = "gastos-mcp+jwt";
const EMISOR = "gastos-mcp";
const AUDIENCIA = "gastos-api";
const MARGEN_SEGUNDOS = 10;
const VIGENCIA_SEGUNDOS = 60;

const PERMISOS_MCP = ["gastos:leer", "gastos:escribir", "gastos:borrar"];

const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ResultadoMcp = { tipo: "valida"; usuario: string } | { tipo: "invalida" };

const INVALIDA: ResultadoMcp = { tipo: "invalida" };

export async function verificarTokenMcp(token: string, llavePublica: string): Promise<ResultadoMcp> {
  if (llavePublica.trim() === "") return INVALIDA;
  try {
    const encabezado = decodeProtectedHeader(token);
    if (encabezado.typ !== TIPO || !ALGORITMOS.includes(encabezado.alg ?? "")) return INVALIDA;
    const llave = await importJWK(JSON.parse(llavePublica) as JWK, "EdDSA");
    const { payload } = await jwtVerify(token, llave, {
      issuer: EMISOR,
      audience: AUDIENCIA,
      algorithms: ALGORITMOS,
      typ: TIPO,
      requiredClaims: ["exp", "iat", "sub"],
      clockTolerance: MARGEN_SEGUNDOS,
    });
    const { exp, iat, sub } = payload;
    // El backend exige enteros; aquí se pide lo mismo para no aceptar lo que él rechazaría.
    if (typeof exp !== "number" || !Number.isInteger(exp)) return INVALIDA;
    if (typeof iat !== "number" || !Number.isInteger(iat)) return INVALIDA;
    // Un token con vigencia larga no lo firmó este MCP, aunque la firma sea válida.
    const vigencia = exp - iat;
    if (vigencia <= 0 || vigencia > VIGENCIA_SEGUNDOS + MARGEN_SEGUNDOS) {
      return INVALIDA;
    }
    // jose no rechaza un `iat` futuro; PyJWT sí, más allá del margen.
    if (iat > Date.now() / 1000 + MARGEN_SEGUNDOS) return INVALIDA;
    if (typeof sub !== "string" || !UUID_CANONICO.test(sub)) return INVALIDA;
    // El backend decide qué permite cada permiso; aquí solo se rechaza la forma que él no aceptaría.
    const { permisos } = payload;
    if (
      !Array.isArray(permisos) ||
      permisos.length === 0 ||
      !permisos.every((p) => typeof p === "string" && PERMISOS_MCP.includes(p))
    ) {
      return INVALIDA;
    }
    return { tipo: "valida", usuario: sub };
  } catch {
    // Cualquier falla, incluida una llave ilegible, es un token que no se acepta.
    return INVALIDA;
  }
}
