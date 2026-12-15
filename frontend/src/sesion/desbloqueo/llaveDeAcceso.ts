import { aBase64url, deBase64url } from "./base64url";

export type MotivoDesbloqueo =
  | "no_disponible"
  | "cancelado"
  | "sin_prf"
  | "credencial_ajena"
  | "sin_verificacion";

const MENSAJES: Record<MotivoDesbloqueo, string> = {
  no_disponible: "Este equipo no permite desbloquear con Face ID o huella",
  cancelado: "Se canceló la verificación",
  sin_prf: "Este equipo no permite desbloquear con Face ID o huella",
  credencial_ajena: "La llave de acceso no corresponde a este equipo",
  sin_verificacion: "No se verificó tu identidad con Face ID o huella",
};

export class ErrorDesbloqueo extends Error {
  readonly motivo: MotivoDesbloqueo;

  constructor(motivo: MotivoDesbloqueo) {
    super(MENSAJES[motivo]);
    this.name = "ErrorDesbloqueo";
    this.motivo = motivo;
  }
}

const BYTES_SECRETO = 32;
const BYTES_ID_USUARIO = 16;
const BANDERA_VERIFICACION = 0x04;
const POSICION_BANDERAS = 32;

function copiar(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(bytes);
}

function credenciales(): CredentialsContainer {
  const contenedor = typeof navigator === "undefined" ? undefined : navigator.credentials;
  if (!contenedor) throw new ErrorDesbloqueo("no_disponible");
  return contenedor;
}

function traducirError(error: unknown): never {
  if (error instanceof ErrorDesbloqueo) throw error;
  const nombre = (error as { name?: unknown } | null)?.name;
  if (nombre === "NotAllowedError" || nombre === "AbortError") throw new ErrorDesbloqueo("cancelado");
  throw error;
}

export async function soportaDesbloqueo(): Promise<boolean> {
  if (typeof PublicKeyCredential === "undefined") return false;
  try {
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
    const capacidades = (
      PublicKeyCredential as unknown as {
        getClientCapabilities?: () => Promise<Record<string, boolean>>;
      }
    ).getClientCapabilities;
    if (capacidades) {
      const dicen = await capacidades.call(PublicKeyCredential);
      if (dicen["extension:prf"] === false) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function crearLlave(usuario: {
  id: string;
  correo: string;
}): Promise<{ credencialId: string }> {
  const contenedor = credenciales();
  let credencial: Credential | null;
  try {
    credencial = await contenedor.create({
      publicKey: {
        rp: { name: "Control de Gastos" },
        // Aleatorio en cada creación: con el mismo `user.id`, el llavero sincronizado
        // (iCloud, Google) sustituye la llave de otro equipo de la misma cuenta.
        user: {
          id: crypto.getRandomValues(new Uint8Array(BYTES_ID_USUARIO)),
          name: usuario.correo,
          displayName: usuario.correo,
        },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        extensions: { prf: {} },
      },
    });
  } catch (error) {
    return traducirError(error);
  }
  const publica = credencial as PublicKeyCredential | null;
  if (!publica || publica.getClientExtensionResults().prf?.enabled !== true) {
    throw new ErrorDesbloqueo("sin_prf");
  }
  return { credencialId: aBase64url(new Uint8Array(publica.rawId)) };
}

export async function obtenerSecreto(credencialId: string, sal: Uint8Array): Promise<Uint8Array> {
  const contenedor = credenciales();
  let credencial: Credential | null;
  try {
    credencial = await contenedor.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: deBase64url(credencialId) }],
        userVerification: "required",
        extensions: { prf: { eval: { first: copiar(sal) } } },
      },
    });
  } catch (error) {
    return traducirError(error);
  }
  const publica = credencial as PublicKeyCredential | null;
  if (!publica) throw new ErrorDesbloqueo("cancelado");
  if (aBase64url(new Uint8Array(publica.rawId)) !== credencialId) {
    throw new ErrorDesbloqueo("credencial_ajena");
  }
  const respuesta = publica.response as AuthenticatorAssertionResponse;
  const banderas = new Uint8Array(respuesta.authenticatorData)[POSICION_BANDERAS];
  if (((banderas ?? 0) & BANDERA_VERIFICACION) === 0) throw new ErrorDesbloqueo("sin_verificacion");
  const original = publica.getClientExtensionResults().prf?.results?.first;
  if (!original) throw new ErrorDesbloqueo("sin_prf");
  const origen = ArrayBuffer.isView(original)
    ? new Uint8Array(original.buffer, original.byteOffset, original.byteLength)
    : new Uint8Array(original);
  if (origen.length !== BYTES_SECRETO) {
    origen.fill(0);
    throw new ErrorDesbloqueo("sin_prf");
  }
  const secreto = copiar(origen);
  origen.fill(0);
  return secreto;
}
