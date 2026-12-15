// Excepción a `utilidades/memoria.ts`: este módulo sí lee y escribe directamente en el
// `Storage` recibido (localStorage en producción) porque su trabajo es custodiar la sesión
// de Supabase en el equipo: en claro, o cifrada bajo `finanzas.sesion_cifrada` cuando el
// desbloqueo con Face ID o huella está activo. Todo acceso va en try/catch: el
// almacenamiento puede faltar o estar bloqueado y la aplicación debe seguir funcionando.
import type { SupportedStorage } from "@supabase/supabase-js";
import {
  cifrar,
  descifrar,
  ErrorDeDescifrado,
  esRegistroCifrado,
  type ContextoCifrado,
  type RegistroCifrado,
} from "./cifrado";

export type EstadoAlmacen = "sin_desbloqueo" | "bloqueado" | "abierto";
export type LlaveRecordada = { credencialId: string; sal: string };

export type AlmacenSesion = SupportedStorage & {
  estado(): EstadoAlmacen;
  registro(): RegistroCifrado | null;
  abrir(llave: CryptoKey, contexto: ContextoCifrado): Promise<string>;
  descartar(): void;
  bloquear(): void;
  proteger(llave: CryptoKey, contexto: ContextoCifrado): Promise<void>;
  desproteger(): Promise<void>;
  alCambiar(oyente: () => void): () => void;
};

const CLAVE_REGISTRO = "finanzas.sesion_cifrada";
const SUFIJO_CLAVE_SESION = "-auth-token";
const PREFIJO_LLAVE_RECORDADA = "finanzas.llave_de_acceso.";

const esClaveDeSesion = (clave: string): boolean => clave.endsWith(SUFIJO_CLAVE_SESION);

function leer(almacen: Storage, clave: string): string | null {
  try {
    return almacen.getItem(clave);
  } catch {
    return null;
  }
}

function escribir(almacen: Storage, clave: string, valor: string): void {
  try {
    almacen.setItem(clave, valor);
  } catch {
    // Sin almacenamiento no hay nada que conservar.
  }
}

function borrar(almacen: Storage, clave: string): void {
  try {
    almacen.removeItem(clave);
  } catch {
    // Sin almacenamiento no hay nada que borrar.
  }
}

function buscarClaveDeSesion(almacen: Storage): string | null {
  try {
    for (let i = 0; i < almacen.length; i += 1) {
      const clave = almacen.key(i);
      if (clave !== null && esClaveDeSesion(clave)) return clave;
    }
  } catch {
    // Se trata como si no hubiera sesión.
  }
  return null;
}

function borrarSesionesEnClaro(almacen: Storage): void {
  try {
    const claves: string[] = [];
    for (let i = 0; i < almacen.length; i += 1) {
      const clave = almacen.key(i);
      if (clave !== null && esClaveDeSesion(clave)) claves.push(clave);
    }
    claves.forEach((clave) => borrar(almacen, clave));
  } catch {
    // Se trata como si no hubiera sesiones en claro.
  }
}

function usuarioDeSesion(texto: string): string | null {
  try {
    const id = (JSON.parse(texto) as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

function leerRegistro(almacen: Storage): RegistroCifrado | null {
  const texto = leer(almacen, CLAVE_REGISTRO);
  if (texto === null) return null;
  try {
    const valor: unknown = JSON.parse(texto);
    return esRegistroCifrado(valor) ? valor : null;
  } catch {
    return null;
  }
}

export function crearAlmacenSesion(almacen: Storage): AlmacenSesion {
  let estado: EstadoAlmacen = "sin_desbloqueo";
  let llave: CryptoKey | null = null;
  let contexto: ContextoCifrado | null = null;
  let claveSesion: string | null = null;
  let resolverEspera: ((texto: string | null) => void) | null = null;
  let espera: Promise<string | null> | null = null;
  const oyentes = new Set<() => void>();

  const cambiarEstado = (nuevo: EstadoAlmacen): void => {
    if (nuevo === estado) return;
    estado = nuevo;
    oyentes.forEach((oyente) => oyente());
  };

  const recordarClave = (clave: string): void => {
    if (esClaveDeSesion(clave)) claveSesion = clave;
  };

  const dejarSinDesbloqueo = (): void => {
    borrar(almacen, CLAVE_REGISTRO);
    llave = null;
    contexto = null;
    resolverEspera?.(null);
    resolverEspera = null;
    espera = null;
    cambiarEstado("sin_desbloqueo");
  };

  if (leer(almacen, CLAVE_REGISTRO) !== null) {
    if (leerRegistro(almacen) !== null) {
      estado = "bloqueado";
      borrarSesionesEnClaro(almacen);
      espera = new Promise<string | null>((resolver) => {
        resolverEspera = resolver;
      });
    } else {
      borrar(almacen, CLAVE_REGISTRO);
    }
  }

  const abierto = (): { llave: CryptoKey; contexto: ContextoCifrado } | null =>
    estado === "abierto" && llave !== null && contexto !== null ? { llave, contexto } : null;

  return {
    async getItem(clave) {
      if (!esClaveDeSesion(clave)) return leer(almacen, clave);
      recordarClave(clave);
      if (estado === "bloqueado" && espera !== null) return espera;
      const datos = abierto();
      if (datos === null) return leer(almacen, clave);
      const registro = leerRegistro(almacen);
      if (registro === null) return null;
      try {
        return await descifrar(datos.llave, registro, datos.contexto);
      } catch {
        return null;
      }
    },

    async setItem(clave, valor) {
      if (!esClaveDeSesion(clave)) {
        escribir(almacen, clave, valor);
        return;
      }
      recordarClave(clave);
      const datos = abierto();
      if (datos !== null) {
        const registro = await cifrar(datos.llave, valor, datos.contexto);
        // Un cierre o un bloqueo durante el cifrado manda: escribir ahora resucitaría
        // el registro.
        if (abierto()?.llave !== datos.llave) return;
        escribir(almacen, CLAVE_REGISTRO, JSON.stringify(registro));
        borrar(almacen, clave);
        return;
      }
      if (estado === "bloqueado") dejarSinDesbloqueo();
      escribir(almacen, clave, valor);
    },

    async removeItem(clave) {
      if (!esClaveDeSesion(clave)) {
        borrar(almacen, clave);
        return;
      }
      recordarClave(clave);
      if (estado === "sin_desbloqueo") {
        borrar(almacen, clave);
        borrar(almacen, CLAVE_REGISTRO);
        return;
      }
      dejarSinDesbloqueo();
    },

    estado: () => estado,

    registro: () => leerRegistro(almacen),

    async abrir(llaveNueva, contextoNuevo) {
      const registro = leerRegistro(almacen);
      if (estado !== "bloqueado" || registro === null) throw new ErrorDeDescifrado();
      const crudo = leer(almacen, CLAVE_REGISTRO);
      const texto = await descifrar(llaveNueva, registro, contextoNuevo);
      if (usuarioDeSesion(texto) !== contextoNuevo.usuarioId) throw new ErrorDeDescifrado();
      // Mientras se descifraba pudo llegar una sesión nueva (enlace) o cambiar el registro:
      // abrir con la sesión anterior la resucitaría.
      if (estado !== "bloqueado" || leer(almacen, CLAVE_REGISTRO) !== crudo) {
        throw new ErrorDeDescifrado();
      }
      borrarSesionesEnClaro(almacen);
      llave = llaveNueva;
      contexto = contextoNuevo;
      resolverEspera?.(texto);
      resolverEspera = null;
      espera = null;
      cambiarEstado("abierto");
      return texto;
    },

    descartar() {
      dejarSinDesbloqueo();
    },

    // Síncrono a propósito: debe ganarle a la lectura que Supabase hace en el mismo
    // evento de visibilidad, o renovaría con la llave vieja mientras la página recarga.
    bloquear() {
      if (abierto() === null) return;
      llave = null;
      contexto = null;
      espera = new Promise<string | null>((resolver) => {
        resolverEspera = resolver;
      });
      cambiarEstado("bloqueado");
    },

    async proteger(llaveNueva, contextoNuevo) {
      const clave = claveSesion ?? buscarClaveDeSesion(almacen);
      const texto = clave === null ? null : leer(almacen, clave);
      if (clave === null || texto === null) throw new Error("No hay una sesión que proteger");
      if (usuarioDeSesion(texto) !== contextoNuevo.usuarioId) {
        throw new Error("La sesión guardada no es de este usuario");
      }
      const registro = await cifrar(llaveNueva, texto, contextoNuevo);
      escribir(almacen, CLAVE_REGISTRO, JSON.stringify(registro));
      borrarSesionesEnClaro(almacen);
      claveSesion = clave;
      llave = llaveNueva;
      contexto = contextoNuevo;
      cambiarEstado("abierto");
    },

    async desproteger() {
      const datos = abierto();
      if (datos === null) return;
      const registro = leerRegistro(almacen);
      if (registro === null || claveSesion === null) throw new ErrorDeDescifrado();
      const texto = await descifrar(datos.llave, registro, datos.contexto);
      escribir(almacen, claveSesion, texto);
      dejarSinDesbloqueo();
    },

    alCambiar(oyente) {
      oyentes.add(oyente);
      return () => {
        oyentes.delete(oyente);
      };
    },
  };
}

function claveDeLlave(usuarioId: string): string {
  return `${PREFIJO_LLAVE_RECORDADA}${usuarioId}`;
}

export function leerLlaveRecordada(almacen: Storage, usuarioId: string): LlaveRecordada | null {
  const texto = leer(almacen, claveDeLlave(usuarioId));
  if (texto === null) return null;
  try {
    const valor = JSON.parse(texto) as Record<string, unknown> | null;
    if (typeof valor?.credencialId === "string" && typeof valor.sal === "string") {
      return { credencialId: valor.credencialId, sal: valor.sal };
    }
  } catch {
    // Un valor ilegible equivale a no tener llave recordada.
  }
  return null;
}

export function recordarLlave(almacen: Storage, usuarioId: string, llave: LlaveRecordada): void {
  escribir(almacen, claveDeLlave(usuarioId), JSON.stringify(llave));
}

export function olvidarLlave(almacen: Storage, usuarioId: string): void {
  borrar(almacen, claveDeLlave(usuarioId));
}
