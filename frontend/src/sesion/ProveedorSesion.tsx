/**
 * Estado de la sesión de Supabase para toda la interfaz.
 *
 * Varias personas pueden usar el mismo navegador: cuando una sesión termina, aquí
 * o en otra pestaña, la caché de consultas se vacía para que la siguiente no vea
 * datos ajenos ni por un instante.
 *
 * Vaciar la caché no basta: las consultas montadas conservan su último resultado
 * y no se enteran. Por eso los hijos llevan como `key` el id del usuario, y al
 * terminar la sesión o cambiar de usuario se desmontan y vuelven a montarse.
 *
 * Las pantallas no hablan con Supabase: piden aquí entrar, salir o cambiar la
 * contraseña y reciben el resultado ya en español. Así ninguna importa el
 * cliente, que exige la configuración al cargarse.
 */

import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  almacenamientoDelEquipo,
  almacenSesion,
  clienteSupabase,
  enlaceAlAbrir,
} from "./clienteSupabase";
import { ContextoSesion, type EstadoSesion } from "./contextoSesion";
import { leerLlaveRecordada, olvidarLlave, recordarLlave } from "./desbloqueo/almacenSesion";
import { aBase64url, deBase64url } from "./desbloqueo/base64url";
import { derivarLlave } from "./desbloqueo/cifrado";
import {
  crearLlave,
  ErrorDesbloqueo,
  obtenerSecreto,
  soportaDesbloqueo,
} from "./desbloqueo/llaveDeAcceso";
import { LIMITE_SEGUNDO_PLANO_MS, vigilarSegundoPlano } from "./desbloqueo/segundoPlano";
import {
  confirmarEnlace,
  guardarEnlace,
  leerEnlaceGuardado,
  type EnlacePendiente,
} from "./enlaceDeCorreo";
import {
  MENSAJES_SESION,
  mensajeAlCambiar,
  mensajeAlDefinir,
  mensajeAlEntrar,
  mensajeAlInscribir,
  mensajeAlVerificar,
} from "./errores";
import { aplazarExpulsion, cancelarExpulsion } from "./esperaDeExpulsion";
import { nivelDeSesion } from "./nivelDeSesion";
import { RUTA_DEFINIR_CONTRASENA } from "./rutas";

// Quien ya los importaba de aquí sigue pudiendo; las pantallas los toman de
// `contextoSesion` para no cargar el cliente de Supabase.
export { useSesion, type EstadoSesion } from "./contextoSesion";

function aEstado(sesion: Session | null, expirada: boolean): EstadoSesion {
  if (sesion) {
    const correo = sesion.user.email ?? "";
    const { actual, siguiente } = nivelDeSesion(sesion);
    if (actual === "aal2") return { estado: "con_sesion", correo };
    return {
      estado: "falta_segundo_paso",
      correo,
      paso: siguiente === "aal2" ? "verificar" : "inscribir",
    };
  }
  return expirada ? { estado: "sin_sesion", expirada: true } : { estado: "sin_sesion" };
}

const EMISOR_TOTP = "Control de Gastos";
const NOMBRE_PRIMER_DISPOSITIVO = "Dispositivo principal";

/**
 * Un alta que se quedó a medias —se cerró la pestaña o el diálogo antes del
 * primer código— deja un factor sin verificar. Se borra antes de dar de alta
 * otro: si no, su nombre sale como repetido sin que la lista lo muestre, y
 * cuenta para el tope de factores por persona.
 */
async function darDeAltaTotp(
  nombre: string,
): Promise<{ id: string; qr: string; clave: string } | { error: string }> {
  try {
    const lista = await clienteSupabase.auth.mfa.listFactors();
    if (lista.error) return { error: mensajeAlInscribir(lista.error) };
    for (const factor of lista.data.all) {
      if (factor.factor_type !== "totp" || factor.status !== "unverified") continue;
      const { error } = await clienteSupabase.auth.mfa.unenroll({ factorId: factor.id });
      if (error) return { error: mensajeAlInscribir(error) };
    }
    const { data, error } = await clienteSupabase.auth.mfa.enroll({
      factorType: "totp",
      issuer: EMISOR_TOTP,
      friendlyName: nombre,
    });
    if (error) return { error: mensajeAlInscribir(error) };
    return { id: data.id, qr: data.totp.qr_code, clave: data.totp.secret };
  } catch (error) {
    return { error: mensajeAlInscribir(error) };
  }
}

// Supabase avisa SIGNED_OUT a todas las pestañas sin decir por qué. La que
// cierra a propósito deja aquí cuál sesión cerró, antes de pedírselo, para que
// las demás no lo tomen por una sesión expirada. Se identifica por usuario y
// vencimiento —nunca por el token—: renovarla cambia la marca, así que una
// marca vieja no tapa una expiración posterior del mismo usuario.
const CLAVE_CIERRE_PROPIO = "finanzas.cierre_de_sesion";

function marcaDe(sesion: Session): string {
  return `${sesion.user.id}:${sesion.expires_at ?? ""}`;
}

function anotarCierrePropio(sesion: Session | null): void {
  if (!sesion) return;
  try {
    window.localStorage.setItem(CLAVE_CIERRE_PROPIO, marcaDe(sesion));
  } catch {
    // Sin almacenamiento, las otras pestañas avisarán de más: no es grave.
  }
}

function seCerroAProposito(sesion: Session): boolean {
  try {
    return window.localStorage.getItem(CLAVE_CIERRE_PROPIO) === marcaDe(sesion);
  } catch {
    return false;
  }
}

const BYTES_SAL = 32;

function esCancelacion(error: unknown): boolean {
  return error instanceof ErrorDesbloqueo && error.motivo === "cancelado";
}

/** Nunca el texto del navegador: un error que no es nuestro se dice genérico. */
function mensajeAlActivar(error: unknown): string {
  if (!(error instanceof ErrorDesbloqueo)) return MENSAJES_SESION.noSeActivoDesbloqueo;
  if (error.motivo === "cancelado") return MENSAJES_SESION.desbloqueoCancelado;
  if (error.motivo === "no_disponible" || error.motivo === "sin_prf") {
    return MENSAJES_SESION.sinDesbloqueo;
  }
  return MENSAJES_SESION.noSeActivoDesbloqueo;
}

async function llaveDesdeSecreto(secreto: Uint8Array): Promise<CryptoKey> {
  try {
    return await derivarLlave(secreto);
  } finally {
    secreto.fill(0);
  }
}

function estadoInicial(): EstadoSesion {
  // Bloqueado, Supabase espera al almacén y la sesión inicial no llega hasta
  // que se abre o se descarta: este estado no lo puede dar el oyente.
  return almacenSesion.estado() === "bloqueado" ? { estado: "bloqueada" } : { estado: "cargando" };
}

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const clienteConsultas = useQueryClient();
  const [estado, setEstado] = useState<EstadoSesion>(estadoInicial);
  const [estadoAlmacen, setEstadoAlmacen] = useState(() => almacenSesion.estado());
  // La pregunta de proteger la sesión solo tiene sentido justo después de entrar
  // con contraseña en esta pestaña; restaurar una sesión guardada no pregunta.
  const [entroConContrasena, setEntroConContrasena] = useState(false);
  const [usuarioId, setUsuarioId] = useState<string | null>(null);
  const [enlace, setEnlace] = useState<EnlacePendiente | null>(
    () => enlaceAlAbrir ?? leerEnlaceGuardado(),
  );
  // El enlace se compara con la primera sesión que llega: es la que Supabase
  // sacó del enlace o, si no pudo, la que ya estaba.
  const primerEvento = useRef(true);
  // `undefined` mientras no llega la sesión inicial: ese primer valor no es un
  // cambio de usuario y no debe vaciar nada.
  const usuarioAnterior = useRef<string | null | undefined>(undefined);
  const sesionActual = useRef<Session | null>(null);
  // El factor que dio de alta `iniciarInscripcion` y espera su primer código.
  const inscripcionEnCurso = useRef<string | null>(null);

  const aplicarSesion = useCallback(
    (sesion: Session | null, expirada = false) => {
      const id = sesion?.user.id ?? null;
      if (usuarioAnterior.current !== undefined && usuarioAnterior.current !== id) {
        clienteConsultas.clear();
      }
      usuarioAnterior.current = id;
      sesionActual.current = sesion;
      setUsuarioId(id);
      setEstado(aEstado(sesion, expirada));
    },
    [clienteConsultas],
  );

  useEffect(() => {
    // Supabase emite INITIAL_SESSION al suscribirse, así que basta con escuchar:
    // consultar aparte con getSession podría pisar un evento más reciente.
    const {
      data: { subscription },
    } = clienteSupabase.auth.onAuthStateChange((evento, sesion) => {
      // Supabase reparte aquí lo que pasa en otras pestañas aunque esta siga
      // esperando al almacén, y su arranque no termina hasta que se abre o se
      // descarta: aplicarlo dejaría una sesión cuyas llamadas no responden.
      // Cada pestaña se desbloquea por su cuenta.
      if (almacenSesion.estado() === "bloqueado") return;
      if (primerEvento.current) {
        primerEvento.current = false;
        setEnlace((pendiente) => confirmarEnlace(pendiente, sesion?.user.id ?? null));
      }
      let expirada = false;
      if (evento === "SIGNED_OUT") {
        clienteConsultas.clear();
        setEnlace(null);
        // Si se cerró desde esta pestaña, `cerrarSesion` ya la olvidó y aquí
        // no queda ninguna.
        const previa = sesionActual.current;
        expirada = previa !== null && !seCerroAProposito(previa);
        // Una sesión que venció sola, con un formulario a medio llenar, espera
        // a que la persona lo deje: aplicarla ahora volvería a montar el árbol y
        // tiraría lo capturado. La caché ya se vació y el cliente HTTP no manda
        // nada mientras tanto. Un cierre a propósito no espera.
        if (expirada && aplazarExpulsion(() => aplicarSesion(null, true))) return;
      }
      // Cualquier otro cambio manda sobre una espera: si entró otra persona,
      // la expulsión pendiente cerraría su sesión.
      const esperaba = cancelarExpulsion();
      const mismaPersona = sesion !== null && sesion.user.id === usuarioAnterior.current;
      // Este evento lo emite Supabase con la sesión que sacó del enlace: es de
      // quien lo abrió.
      if (evento === "PASSWORD_RECOVERY") {
        setEnlace({ tipo: "recuperacion", usuario: sesion?.user.id ?? null, confirmado: true });
      }
      aplicarSesion(sesion, expirada);
      // La misma persona volvió a entrar y el árbol no se vuelve a montar: lo
      // que se pidió durante la espera quedó en error detrás del modal. Sin el
      // segundo paso no se recarga nada: la API lo rechazaría.
      if (esperaba && mismaPersona && sesion && nivelDeSesion(sesion).actual === "aal2") {
        void clienteConsultas.invalidateQueries();
      }
    });
    return () => subscription.unsubscribe();
  }, [clienteConsultas, aplicarSesion]);

  useEffect(() => {
    const alCambiar = () => {
      const actual = almacenSesion.estado();
      setEstadoAlmacen(actual);
      // Al abrir o descartar la sesión guardada, Supabase termina de arrancar y
      // su sesión inicial manda. Proteger o desproteger desde Ajustes no toca
      // el estado: la sesión y la persona son las mismas.
      if (actual !== "bloqueado") {
        setEstado((previo) => (previo.estado === "bloqueada" ? { estado: "cargando" } : previo));
      }
    };
    const dejar = almacenSesion.alCambiar(alCambiar);
    alCambiar();
    return dejar;
  }, []);

  // Solo con la sesión guardada abierta: sin protección o bloqueada no hay nada
  // que volver a cifrar. Recargar vuelve a leer el registro cifrado y pide Face ID.
  // La página sigue viva hasta que llega la nueva, y en el mismo evento Supabase
  // renueva el token: sin bloquear antes, la rotación se perdería con la descarga y
  // al desbloquear renovaría con un token ya usado. Este oyente está en `document`
  // y el de Supabase en `window`, así que corre antes.
  useEffect(() => {
    if (estadoAlmacen !== "abierto") return;
    return vigilarSegundoPlano({
      documento: document,
      ahora: () => Date.now(),
      limiteMs: LIMITE_SEGUNDO_PLANO_MS,
      alVencer: () => {
        almacenSesion.bloquear();
        window.location.reload();
      },
    });
  }, [estadoAlmacen]);

  useEffect(() => guardarEnlace(enlace), [enlace]);

  const olvidarEnlace = useCallback(() => setEnlace(null), []);

  const iniciarSesion = useCallback(async (correo: string, contrasena: string) => {
    try {
      const { error } = await clienteSupabase.auth.signInWithPassword({
        email: correo.trim(),
        password: contrasena,
      });
      if (error) return mensajeAlEntrar(error);
      // Quien entra con su contraseña ya no viene de un enlace rechazado.
      setEnlace(null);
      setEntroConContrasena(true);
      return null;
    } catch (error) {
      return mensajeAlEntrar(error);
    }
  }, []);

  const pedirEnlaceDeRecuperacion = useCallback(async (correo: string) => {
    try {
      await clienteSupabase.auth.resetPasswordForEmail(correo.trim(), {
        redirectTo: `${window.location.origin}${RUTA_DEFINIR_CONTRASENA}`,
      });
    } catch {
      // Decir que falló delataría que el correo existe —o que no—.
    }
  }, []);

  const definirContrasena = useCallback(async (contrasena: string) => {
    try {
      const { error } = await clienteSupabase.auth.updateUser({ password: contrasena });
      if (error) return mensajeAlDefinir(error);
      setEnlace(null);
      return null;
    } catch (error) {
      return mensajeAlDefinir(error);
    }
  }, []);

  const cambiarContrasena = useCallback(async (contrasena: string) => {
    try {
      const { error } = await clienteSupabase.auth.updateUser({ password: contrasena });
      return error ? mensajeAlCambiar(error) : null;
    } catch (error) {
      return mensajeAlCambiar(error);
    }
  }, []);

  // La sesión se olvida aquí antes de hablar con Supabase, sin esperar: la parte
  // síncrona corre en el mismo turno que quien llama, así que si este acaba de
  // navegar, React pinta los dos cambios juntos y el árbol vuelto a montar ya
  // nace en la ruta nueva. `scope: "local"` borra la sesión de este navegador
  // aunque no haya red; la global se quedaría con ella al fallar.
  const cerrarSesion = useCallback(async () => {
    cancelarExpulsion();
    anotarCierrePropio(sesionActual.current);
    setEntroConContrasena(false);
    clienteConsultas.clear();
    setEnlace(null);
    aplicarSesion(null);
    try {
      await clienteSupabase.auth.signOut({ scope: "local" });
    } catch {
      // La sesión de este navegador ya se olvidó; no hay nada más que hacer.
    }
  }, [clienteConsultas, aplicarSesion]);

  // Estas acciones hablan solo con Supabase Auth y nunca desde el oyente de
  // `onAuthStateChange`, así que no chocan con su candado.

  const verificarFactor = useCallback(async (factorId: string, codigo: string) => {
    try {
      const { error } = await clienteSupabase.auth.mfa.challengeAndVerify({ factorId, code: codigo });
      return error ? mensajeAlVerificar(error) : null;
    } catch (error) {
      return mensajeAlVerificar(error);
    }
  }, []);

  const verificarCodigo = useCallback(
    async (codigo: string) => {
      try {
        const { data, error } = await clienteSupabase.auth.mfa.listFactors();
        if (error) return mensajeAlVerificar(error);
        if (data.totp.length === 0) return MENSAJES_SESION.noSeActivo;
        // Cada dispositivo tiene su propio secreto y la pantalla no pregunta
        // cuál se usó: el código se prueba contra todos, en orden. Cualquier
        // respuesta que no sea «no coincide» —se aceptó, demasiados intentos,
        // sin red— es la definitiva.
        for (const factor of data.totp) {
          const mensaje = await verificarFactor(factor.id, codigo);
          if (mensaje !== MENSAJES_SESION.codigoIncorrecto) return mensaje;
        }
        return MENSAJES_SESION.codigoIncorrecto;
      } catch (error) {
        return mensajeAlVerificar(error);
      }
    },
    [verificarFactor],
  );

  const iniciarInscripcion = useCallback(async () => {
    const alta = await darDeAltaTotp(NOMBRE_PRIMER_DISPOSITIVO);
    if ("error" in alta) return alta;
    inscripcionEnCurso.current = alta.id;
    return { qr: alta.qr, clave: alta.clave };
  }, []);

  const confirmarInscripcion = useCallback(
    async (codigo: string) => {
      const factorId = inscripcionEnCurso.current;
      if (!factorId) return MENSAJES_SESION.noSeActivo;
      const mensaje = await verificarFactor(factorId, codigo);
      if (mensaje === null) inscripcionEnCurso.current = null;
      return mensaje;
    },
    [verificarFactor],
  );

  const listarDispositivos = useCallback(async () => {
    try {
      const { data, error } = await clienteSupabase.auth.mfa.listFactors();
      if (error) return { error: mensajeAlInscribir(error, MENSAJES_SESION.noSeLeyeronDispositivos) };
      return data.totp.map((factor) => ({
        id: factor.id,
        nombre: factor.friendly_name ?? "",
        creadoEn: factor.created_at,
      }));
    } catch (error) {
      return { error: mensajeAlInscribir(error, MENSAJES_SESION.noSeLeyeronDispositivos) };
    }
  }, []);

  const agregarDispositivo = useCallback(
    (nombre: string) => darDeAltaTotp(nombre.trim()),
    [],
  );

  const confirmarDispositivo = verificarFactor;

  const quitarDispositivo = useCallback(async (id: string) => {
    try {
      const { error } = await clienteSupabase.auth.mfa.unenroll({ factorId: id });
      return error ? mensajeAlInscribir(error, MENSAJES_SESION.noSeQuitoDispositivo) : null;
    } catch (error) {
      return mensajeAlInscribir(error, MENSAJES_SESION.noSeQuitoDispositivo);
    }
  }, []);

  // Igual que las de dos pasos, estas hablan con el almacén y con WebAuthn,
  // nunca desde el oyente de `onAuthStateChange`.

  // Un fallo solo se anota si la sesión guardada sigue esperando: si entretanto
  // se abrió o llegó otra por un enlace, el oyente de Supabase ya manda.
  const quedarBloqueada = useCallback((bloqueo: EstadoSesion & { estado: "bloqueada" }) => {
    if (almacenSesion.estado() !== "bloqueado") return;
    setEstado((previo) => (previo.estado === "bloqueada" ? bloqueo : previo));
  }, []);

  const desbloquear = useCallback(async () => {
    try {
      const registro = almacenSesion.registro();
      const recordada =
        registro && almacenamientoDelEquipo
          ? leerLlaveRecordada(almacenamientoDelEquipo, registro.usuarioId)
          : null;
      if (!registro || !recordada) throw new Error("Sin llave recordada para el registro");
      const secreto = await obtenerSecreto(registro.credencialId, deBase64url(recordada.sal));
      const llave = await llaveDesdeSecreto(secreto);
      await almacenSesion.abrir(llave, {
        usuarioId: registro.usuarioId,
        credencialId: registro.credencialId,
      });
    } catch (error) {
      quedarBloqueada(
        esCancelacion(error)
          ? { estado: "bloqueada", mensaje: MENSAJES_SESION.desbloqueoCancelado }
          : { estado: "bloqueada", mensaje: MENSAJES_SESION.sesionGuardadaNoAbre, irrecuperable: true },
      );
    }
  }, [quedarBloqueada]);

  const usarContrasena = useCallback(() => almacenSesion.descartar(), []);

  const estadoDesbloqueo = useCallback(async () => {
    const activo = almacenSesion.estado() !== "sin_desbloqueo";
    if (!almacenamientoDelEquipo) return { soportado: false, activo };
    try {
      return { soportado: await soportaDesbloqueo(), activo };
    } catch {
      return { soportado: false, activo };
    }
  }, []);

  /**
   * Si el equipo ya recuerda una llave de acceso de esta persona se reusa: crear
   * otra cada vez llenaría el llavero de copias. Si la recordada falla —la
   * borraron del teléfono—, se olvida; si no, fallaría siempre.
   */
  const activarDesbloqueo = useCallback(async () => {
    const sesion = sesionActual.current;
    if (!sesion || nivelDeSesion(sesion).actual !== "aal2") {
      return MENSAJES_SESION.noSeActivoDesbloqueo;
    }
    const almacenamiento = almacenamientoDelEquipo;
    if (!almacenamiento) return MENSAJES_SESION.sinDesbloqueo;
    const usuarioId = sesion.user.id;
    try {
      let credencialId: string | null = null;
      let secreto: Uint8Array | null = null;
      const recordada = leerLlaveRecordada(almacenamiento, usuarioId);
      if (recordada) {
        try {
          secreto = await obtenerSecreto(recordada.credencialId, deBase64url(recordada.sal));
          credencialId = recordada.credencialId;
        } catch (error) {
          olvidarLlave(almacenamiento, usuarioId);
          // En iOS una llave borrada del llavero da lo mismo que cancelar. Se
          // olvida igual, pero no se pide otra hasta el siguiente toque.
          if (esCancelacion(error)) throw error;
        }
      }
      if (!secreto || !credencialId) {
        const nueva = await crearLlave({ id: usuarioId, correo: sesion.user.email ?? "" });
        const sal = crypto.getRandomValues(new Uint8Array(BYTES_SAL));
        recordarLlave(almacenamiento, usuarioId, {
          credencialId: nueva.credencialId,
          sal: aBase64url(sal),
        });
        secreto = await obtenerSecreto(nueva.credencialId, sal);
        credencialId = nueva.credencialId;
      }
      const llave = await llaveDesdeSecreto(secreto);
      await almacenSesion.proteger(llave, { usuarioId, credencialId });
      setEntroConContrasena(false);
      return null;
    } catch (error) {
      return mensajeAlActivar(error);
    }
  }, []);

  const desactivarDesbloqueo = useCallback(async () => {
    try {
      await almacenSesion.desproteger();
      setEntroConContrasena(false);
      return null;
    } catch {
      return MENSAJES_SESION.noSeDesactivoDesbloqueo;
    }
  }, []);

  const debePreguntarDesbloqueo = useMemo(
    () =>
      entroConContrasena &&
      estado.estado === "con_sesion" &&
      estadoAlmacen === "sin_desbloqueo" &&
      usuarioId !== null &&
      almacenamientoDelEquipo !== null &&
      leerLlaveRecordada(almacenamientoDelEquipo, usuarioId) !== null,
    [entroConContrasena, estado, estadoAlmacen, usuarioId],
  );

  const noPreguntarDesbloqueo = useCallback(() => setEntroConContrasena(false), []);

  const valor = useMemo(
    () => ({
      ...estado,
      enlace: enlace?.tipo ?? null,
      olvidarEnlace,
      iniciarSesion,
      pedirEnlaceDeRecuperacion,
      definirContrasena,
      cambiarContrasena,
      cerrarSesion,
      verificarCodigo,
      iniciarInscripcion,
      confirmarInscripcion,
      listarDispositivos,
      agregarDispositivo,
      confirmarDispositivo,
      quitarDispositivo,
      desbloquear,
      usarContrasena,
      estadoDesbloqueo,
      activarDesbloqueo,
      desactivarDesbloqueo,
      debePreguntarDesbloqueo,
      noPreguntarDesbloqueo,
    }),
    [
      estado,
      enlace,
      olvidarEnlace,
      iniciarSesion,
      pedirEnlaceDeRecuperacion,
      definirContrasena,
      cambiarContrasena,
      cerrarSesion,
      verificarCodigo,
      iniciarInscripcion,
      confirmarInscripcion,
      listarDispositivos,
      agregarDispositivo,
      confirmarDispositivo,
      quitarDispositivo,
      desbloquear,
      usarContrasena,
      estadoDesbloqueo,
      activarDesbloqueo,
      desactivarDesbloqueo,
      debePreguntarDesbloqueo,
      noPreguntarDesbloqueo,
    ],
  );

  return (
    <ContextoSesion.Provider value={valor}>
      <Fragment key={usuarioId ?? "sin_sesion"}>{children}</Fragment>
    </ContextoSesion.Provider>
  );
}
