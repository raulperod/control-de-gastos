import { describe, expect, it } from "vitest";
import { cifrar, derivarLlave, ErrorDeDescifrado, type ContextoCifrado } from "./cifrado";
import {
  crearAlmacenSesion,
  leerLlaveRecordada,
  olvidarLlave,
  recordarLlave,
  type AlmacenSesion,
} from "./almacenSesion";
import type { SupportedStorage } from "@supabase/supabase-js";

class AlmacenEnMemoria implements Storage {
  private datos = new Map<string, string>();
  get length(): number {
    return this.datos.size;
  }
  clear(): void {
    this.datos.clear();
  }
  getItem(clave: string): string | null {
    return this.datos.get(clave) ?? null;
  }
  key(indice: number): string | null {
    return [...this.datos.keys()][indice] ?? null;
  }
  removeItem(clave: string): void {
    this.datos.delete(clave);
  }
  setItem(clave: string, valor: string): void {
    this.datos.set(clave, valor);
  }
}

const CLAVE_SESION = "sb-ejemplo-auth-token";
const CLAVE_REGISTRO = "finanzas.sesion_cifrada";
const contexto: ContextoCifrado = { usuarioId: "usuario-1", credencialId: "credencial-1" };
const sesionEjemplo = (id = "usuario-1", token = "token-a") =>
  JSON.stringify({ access_token: token, user: { id } });

async function llaveDePrueba(relleno = 7): Promise<CryptoKey> {
  return derivarLlave(new Uint8Array(32).fill(relleno));
}

async function almacenBloqueado(opciones: { id?: string; contextoCifrado?: ContextoCifrado } = {}) {
  const almacen = new AlmacenEnMemoria();
  const llave = await llaveDePrueba();
  const registro = await cifrar(
    llave,
    sesionEjemplo(opciones.id ?? "usuario-1"),
    opciones.contextoCifrado ?? contexto,
  );
  almacen.setItem(CLAVE_REGISTRO, JSON.stringify(registro));
  return { almacen, llave, sesion: crearAlmacenSesion(almacen) };
}

const pendiente = async (promesa: unknown): Promise<boolean> => {
  const marca = Symbol("pendiente");
  return (await Promise.race([Promise.resolve(promesa), Promise.resolve(marca)])) === marca;
};

describe("almacén de la sesión", () => {
  it("es asignable al almacenamiento de supabase-js", () => {
    const sesion: AlmacenSesion = crearAlmacenSesion(new AlmacenEnMemoria());
    const comoAlmacenSupabase: SupportedStorage = sesion;
    expect(comoAlmacenSupabase).toBe(sesion);
  });

  it("sin registro se comporta como localStorage", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(await sesion.getItem(CLAVE_SESION)).toBeNull();
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    expect(almacen.getItem(CLAVE_SESION)).toBe(sesionEjemplo());
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo());
    await sesion.removeItem(CLAVE_SESION);
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
  });

  it("con registro arranca bloqueado y getItem espera hasta abrir", async () => {
    const { sesion, llave } = await almacenBloqueado();
    expect(sesion.estado()).toBe("bloqueado");
    expect(sesion.registro()?.usuarioId).toBe("usuario-1");
    const espera = sesion.getItem(CLAVE_SESION);
    await Promise.resolve();
    expect(await pendiente(espera)).toBe(true);
    await sesion.abrir(llave, contexto);
    expect(sesion.estado()).toBe("abierto");
    expect(await espera).toBe(sesionEjemplo());
  });

  it("descartar resuelve la espera con null y borra el registro", async () => {
    const { sesion, almacen } = await almacenBloqueado();
    const espera = sesion.getItem(CLAVE_SESION);
    sesion.descartar();
    expect(await espera).toBeNull();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(sesion.registro()).toBeNull();
  });

  it("abrir rechaza un registro de otro usuario", async () => {
    const { sesion, llave } = await almacenBloqueado({ id: "usuario-2" });
    const espera = sesion.getItem(CLAVE_SESION);
    await expect(sesion.abrir(llave, contexto)).rejects.toBeInstanceOf(ErrorDeDescifrado);
    expect(sesion.estado()).toBe("bloqueado");
    expect(await pendiente(espera)).toBe(true);
  });

  it("abrir no resucita la sesión si llega una sesión nueva mientras descifra", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    const apertura = sesion.abrir(llave, contexto);
    const nueva = sesionEjemplo("usuario-3", "token-enlace");
    await sesion.setItem(CLAVE_SESION, nueva);
    await expect(apertura).rejects.toBeInstanceOf(ErrorDeDescifrado);
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(almacen.getItem(CLAVE_SESION)).toBe(nueva);
  });

  it("al crear el almacén con registro y sesión en claro, la clara se borra", async () => {
    const almacen = new AlmacenEnMemoria();
    const llave = await llaveDePrueba();
    almacen.setItem(CLAVE_REGISTRO, JSON.stringify(await cifrar(llave, sesionEjemplo(), contexto)));
    almacen.setItem(CLAVE_SESION, sesionEjemplo("usuario-1", "token-en-claro"));
    const sesion = crearAlmacenSesion(almacen);
    expect(sesion.estado()).toBe("bloqueado");
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
  });

  it("abrir y proteger borran cualquier sesión en claro sobrante", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    almacen.setItem(CLAVE_SESION, sesionEjemplo("usuario-1", "token-sobrante"));
    await sesion.abrir(llave, contexto);
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();

    const otro = new AlmacenEnMemoria();
    const s2 = crearAlmacenSesion(otro);
    await s2.setItem(CLAVE_SESION, sesionEjemplo());
    otro.setItem("sb-otro-auth-token", sesionEjemplo());
    await s2.proteger(llave, contexto);
    expect(otro.getItem(CLAVE_SESION)).toBeNull();
    expect(otro.getItem("sb-otro-auth-token")).toBeNull();
  });

  it("abrir rechaza un registro de otro contexto", async () => {
    const otro = { usuarioId: "usuario-1", credencialId: "credencial-2" };
    const { sesion, llave } = await almacenBloqueado({ contextoCifrado: otro });
    await expect(sesion.abrir(llave, contexto)).rejects.toBeInstanceOf(ErrorDeDescifrado);
    expect(sesion.estado()).toBe("bloqueado");
  });

  it("abrir rechaza una llave equivocada", async () => {
    const { sesion } = await almacenBloqueado();
    await expect(sesion.abrir(await llaveDePrueba(9), contexto)).rejects.toBeInstanceOf(
      ErrorDeDescifrado,
    );
    expect(sesion.estado()).toBe("bloqueado");
  });

  it("abierto: setItem cifra y nunca deja la sesión en claro", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    await sesion.abrir(llave, contexto);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo("usuario-1", "token-renovado"));
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
    expect(almacen.getItem(CLAVE_REGISTRO)).not.toContain("token-renovado");
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo("usuario-1", "token-renovado"));
  });

  it("abierto: getItem lee lo que escribió otra pestaña", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    await sesion.abrir(llave, contexto);
    const otraPestana = await cifrar(llave, sesionEjemplo("usuario-1", "token-otra-pestana"), contexto);
    almacen.setItem(CLAVE_REGISTRO, JSON.stringify(otraPestana));
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo("usuario-1", "token-otra-pestana"));
  });

  it("abierto: removeItem borra el registro y conserva la llave recordada", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    recordarLlave(almacen, "usuario-1", { credencialId: "credencial-1", sal: "sal-1" });
    await sesion.abrir(llave, contexto);
    await sesion.removeItem(CLAVE_SESION);
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(leerLlaveRecordada(almacen, "usuario-1")).toEqual({
      credencialId: "credencial-1",
      sal: "sal-1",
    });
  });

  it("bloqueado: una sesión nueva de un enlace reemplaza al registro", async () => {
    const { sesion, almacen } = await almacenBloqueado();
    const espera = sesion.getItem(CLAVE_SESION);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo("usuario-3", "token-enlace"));
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(almacen.getItem(CLAVE_SESION)).toBe(sesionEjemplo("usuario-3", "token-enlace"));
    expect(await espera).toBeNull();
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo("usuario-3", "token-enlace"));
  });

  it("proteger cifra la sesión en claro y la borra", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    const llave = await llaveDePrueba();
    await sesion.proteger(llave, contexto);
    expect(sesion.estado()).toBe("abierto");
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
    expect(almacen.getItem(CLAVE_REGISTRO)).not.toBeNull();
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo());
  });

  it("proteger rechaza una sesión de otro usuario", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo("usuario-2"));
    await expect(sesion.proteger(await llaveDePrueba(), contexto)).rejects.toThrow();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_SESION)).toBe(sesionEjemplo("usuario-2"));
  });

  it("desproteger deja la sesión en claro y sin registro", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    await sesion.proteger(await llaveDePrueba(), contexto);
    await sesion.desproteger();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(almacen.getItem(CLAVE_SESION)).toBe(sesionEjemplo());
  });

  it("descartar en estado abierto borra el registro", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    await sesion.abrir(llave, contexto);
    sesion.descartar();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
  });

  it("bloquear deja a getItem esperando y setItem no cifra con la llave olvidada", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    await sesion.abrir(llave, contexto);
    const registroAntes = almacen.getItem(CLAVE_REGISTRO);
    sesion.bloquear();
    expect(sesion.estado()).toBe("bloqueado");
    expect(await pendiente(sesion.getItem(CLAVE_SESION))).toBe(true);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo("usuario-1", "token-tardio"));
    const registroDespues = almacen.getItem(CLAVE_REGISTRO);
    expect(registroDespues === null || registroDespues === registroAntes).toBe(true);
  });

  it("bloquear sin la sesión abierta no hace nada", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    sesion.bloquear();
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(await sesion.getItem(CLAVE_SESION)).toBe(sesionEjemplo());
  });

  it("abierto: un descarte durante el cifrado no hace reaparecer el registro", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    await sesion.abrir(llave, contexto);
    const guardando = sesion.setItem(CLAVE_SESION, sesionEjemplo("usuario-1", "token-renovado"));
    sesion.descartar();
    await guardando;
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
  });

  it("sin desbloqueo: removeItem de la sesión borra también un registro sobrante", async () => {
    const almacen = new AlmacenEnMemoria();
    const sesion = crearAlmacenSesion(almacen);
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    const sobrante = await cifrar(await llaveDePrueba(), sesionEjemplo(), contexto);
    almacen.setItem(CLAVE_REGISTRO, JSON.stringify(sobrante));
    await sesion.removeItem(CLAVE_SESION);
    expect(almacen.getItem(CLAVE_SESION)).toBeNull();
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
  });

  it("un registro corrupto se borra y arranca sin desbloqueo", () => {
    const almacen = new AlmacenEnMemoria();
    almacen.setItem(CLAVE_REGISTRO, "{no es json");
    const sesion = crearAlmacenSesion(almacen);
    expect(sesion.estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();

    almacen.setItem(CLAVE_REGISTRO, JSON.stringify({ version: 2 }));
    expect(crearAlmacenSesion(almacen).estado()).toBe("sin_desbloqueo");
    expect(almacen.getItem(CLAVE_REGISTRO)).toBeNull();
  });

  it("las claves que no son de sesión pasan sin cifrar", async () => {
    const { sesion, almacen, llave } = await almacenBloqueado();
    expect(await sesion.getItem("sb-ejemplo-auth-token-code-verifier")).toBeNull();
    await sesion.abrir(llave, contexto);
    await sesion.setItem("sb-ejemplo-auth-token-code-verifier", "verificador");
    expect(almacen.getItem("sb-ejemplo-auth-token-code-verifier")).toBe("verificador");
    await sesion.removeItem("sb-ejemplo-auth-token-code-verifier");
    expect(almacen.getItem("sb-ejemplo-auth-token-code-verifier")).toBeNull();
    expect(sesion.estado()).toBe("abierto");
  });

  it("alCambiar avisa en cada cambio de estado y permite darse de baja", async () => {
    const { sesion, llave } = await almacenBloqueado();
    let avisos = 0;
    const baja = sesion.alCambiar(() => {
      avisos += 1;
    });
    await sesion.abrir(llave, contexto);
    expect(avisos).toBe(1);
    sesion.descartar();
    expect(avisos).toBe(2);
    sesion.descartar();
    expect(avisos).toBe(2);
    baja();
    await sesion.setItem(CLAVE_SESION, sesionEjemplo());
    await sesion.proteger(llave, contexto);
    expect(avisos).toBe(2);
  });
});

describe("llave recordada", () => {
  it("se guarda, se lee y se olvida por usuario", () => {
    const almacen = new AlmacenEnMemoria();
    expect(leerLlaveRecordada(almacen, "usuario-1")).toBeNull();
    recordarLlave(almacen, "usuario-1", { credencialId: "c", sal: "s" });
    expect(leerLlaveRecordada(almacen, "usuario-1")).toEqual({ credencialId: "c", sal: "s" });
    expect(leerLlaveRecordada(almacen, "usuario-2")).toBeNull();
    olvidarLlave(almacen, "usuario-1");
    expect(leerLlaveRecordada(almacen, "usuario-1")).toBeNull();
  });

  it("ignora un valor corrupto", () => {
    const almacen = new AlmacenEnMemoria();
    almacen.setItem("finanzas.llave_de_acceso.usuario-1", "{roto");
    expect(leerLlaveRecordada(almacen, "usuario-1")).toBeNull();
    almacen.setItem("finanzas.llave_de_acceso.usuario-1", JSON.stringify({ credencialId: 1 }));
    expect(leerLlaveRecordada(almacen, "usuario-1")).toBeNull();
  });
});
