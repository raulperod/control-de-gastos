/** Apariencia, contraseña, verificación en dos pasos, etiquetas, umbrales de alerta, exportación, respaldo y apps conectadas. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { descargar } from "../api/cliente";
import { CLAVE_RESPALDO, etiquetasApi, respaldoApi, sistemaApi } from "../api/recursos";
import { AppsConectadas } from "../componentes/AppsConectadas";
import { AltaTotp } from "../componentes/comunes/AltaTotp";
import {
  AvisoGuardado,
  avisoTexto,
  Boton,
  Campo,
  CLASES_ENTRADA,
  clasesBoton,
  EncabezadoPagina,
  EstadoConsulta,
  Insignia,
  MensajeError,
  Panel,
  useTemporal,
} from "../componentes/comunes/Basicos";
import {
  AVISO_CODIGO_INCOMPLETO,
  CampoCodigo,
  DIGITOS_CODIGO,
} from "../componentes/comunes/CampoCodigo";
import { Interruptor } from "../componentes/comunes/Controles";
import { SelectorApariencia } from "../componentes/comunes/SelectorApariencia";
import { AVISO_CODIGO_DEL_TELEFONO } from "../componentes/PreguntaDesbloqueo";
import { DialogoConfirmacion, Modal } from "../componentes/comunes/Modal";
import { useSesion, type Dispositivo } from "../sesion/contextoSesion";
import {
  AVISOS_CONTRASENA,
  LARGO_MINIMO_CONTRASENA,
  validarContrasena,
} from "../sesion/validacion";
import type { Configuracion, CopiaDeDatos, Etiqueta } from "../tipos";
import { guardarArchivo, leerBytes } from "../utilidades/archivos";
import {
  cifrarRespaldo,
  descifrarRespaldo,
  EXTENSION_RESPALDO,
  LARGO_MINIMO_CONTRASENA_RESPALDO,
  MENSAJE_NO_ES_RESPALDO,
  nombreDelRespaldo,
} from "../utilidades/cifradoRespaldo";
import { esCopiaDeDatos, resumenDeLaCopia, textoUltimoRespaldo } from "../utilidades/respaldo";
import { COLORES_ETIQUETA, nombreDeColor } from "../utilidades/colores";
import { tasaABps, tasaATexto } from "../utilidades/tasas";
import {
  fechaISODeMarca,
  formatearFecha,
  hoyISO,
  rangoRapido,
} from "../utilidades/fechas";

const COLORES_SUGERIDOS = COLORES_ETIQUETA;

/** El tope que acepta el servidor: 2,000 puntos base. */
const MAXIMO_ISR = 20;

export default function Ajustes() {
  return (
    <>
      <EncabezadoPagina
        titulo="Ajustes"
        descripcion="Apariencia, etiquetas, umbrales de alerta, cuentas de ahorro con su retención de ISR, exportación de movimientos, descarga y respaldo de tus datos, apps conectadas, contraseña y verificación en dos pasos."
      />
      <div className="grid gap-5">
        {/* Primero, como en los Ajustes de macOS: es lo que se busca al entrar. */}
        <Panel titulo="Apariencia">
          <SelectorApariencia />
        </Panel>
        <SeccionEtiquetas />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SeccionUmbrales />
          <SeccionCajasDeAhorro />
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SeccionExportacion />
          <SeccionMisDatos />
        </div>
        <SeccionRespaldo />
        <AppsConectadas />
        <SeccionContrasena />
        <SeccionDosPasos />
        <SeccionDesbloqueo />
      </div>
    </>
  );
}

// ------------------------------------------------------------------ contraseña

function SeccionContrasena() {
  const sesion = useSesion();
  const { cambiarContrasena } = sesion;
  const correo = sesion.estado === "con_sesion" ? sesion.correo : "";
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cambiada, setCambiada] = useTemporal<true>(4000);
  const campoNueva = useRef<HTMLInputElement>(null);
  const campoRepetida = useRef<HTMLInputElement>(null);

  const aviso = validarContrasena(nueva, repetida);
  const avisoNueva = aviso === AVISOS_CONTRASENA.corta ? aviso : null;
  const avisoRepetida = aviso === AVISOS_CONTRASENA.noCoinciden ? aviso : null;

  async function cambiar(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    setCambiada(null);
    setError(null);
    if (aviso) {
      (avisoNueva ? campoNueva : campoRepetida).current?.focus();
      return;
    }
    setGuardando(true);
    const mensaje = await cambiarContrasena(nueva);
    setGuardando(false);
    if (mensaje) {
      setError(mensaje);
      return;
    }
    setNueva("");
    setRepetida("");
    setIntentado(false);
    setCambiada(true);
  }

  return (
    <Panel titulo="Contraseña">
      <form noValidate onSubmit={cambiar} className="grid gap-4 sm:max-w-md">
        {/* Para que el gestor de contraseñas sepa de qué cuenta es la nueva. */}
        <input type="email" autoComplete="username" value={correo} readOnly hidden />
        {error && <MensajeError error={new Error(error)} />}
        <Campo
          etiqueta="Contraseña nueva"
          ayuda={`Al menos ${LARGO_MINIMO_CONTRASENA} caracteres.`}
          error={avisoNueva}
          mostrarAviso={intentado}
        >
          <input
            ref={campoNueva}
            type="password"
            autoComplete="new-password"
            className={CLASES_ENTRADA}
            value={nueva}
            onChange={(evento) => setNueva(evento.target.value)}
          />
        </Campo>
        <Campo etiqueta="Repite la contraseña" error={avisoRepetida} mostrarAviso={intentado}>
          <input
            ref={campoRepetida}
            type="password"
            autoComplete="new-password"
            className={CLASES_ENTRADA}
            value={repetida}
            onChange={(evento) => setRepetida(evento.target.value)}
          />
        </Campo>
        <div className="flex items-center justify-end gap-3">
          <AvisoGuardado mensaje={cambiada ? "Contraseña cambiada" : null} />
          <Boton tipo="submit" deshabilitado={guardando}>
            {guardando ? "Cambiando…" : "Cambiar contraseña"}
          </Boton>
        </div>
      </form>
    </Panel>
  );
}

// --------------------------------------------------- verificación en dos pasos

const CLAVE_DISPOSITIVOS = ["dispositivos_dos_pasos"];

const LARGO_MAXIMO_NOMBRE_DISPOSITIVO = 40;

const AVISO_NOMBRE_DISPOSITIVO = "Escribe un nombre para reconocerlo.";

/**
 * `creadoEn` es un instante en UTC: su fecha se toma en la hora local, o una
 * alta hecha de noche en México saldría con el día siguiente.
 */
function fechaDeAlta(creadoEn: string): string {
  const marca = Date.parse(creadoEn);
  if (Number.isNaN(marca)) return "—";
  return formatearFecha(fechaISODeMarca(marca).slice(0, 10));
}

function SeccionDosPasos() {
  const { listarDispositivos, quitarDispositivo } = useSesion();
  const clienteConsultas = useQueryClient();
  const [agregando, setAgregando] = useState(false);
  // El dispositivo se conserva al cerrar el diálogo, para que su nombre no
  // desaparezca del mensaje mientras el diálogo se desvanece.
  const [porQuitar, setPorQuitar] = useState<Dispositivo | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [errorAlQuitar, setErrorAlQuitar] = useState<string | null>(null);
  const [aviso, setAviso] = useTemporal<string>(4000);
  const idUnico = useId();

  // Va a Supabase Auth, no a la API: listar los dispositivos no despierta al contenedor.
  const consulta = useQuery({
    queryKey: CLAVE_DISPOSITIVOS,
    queryFn: async () => {
      const resultado = await listarDispositivos();
      if ("error" in resultado) throw new Error(resultado.error);
      return resultado;
    },
  });

  const recargar = () => clienteConsultas.invalidateQueries({ queryKey: CLAVE_DISPOSITIVOS });

  async function quitar() {
    if (!porQuitar) return;
    setQuitando(true);
    setErrorAlQuitar(null);
    const mensaje = await quitarDispositivo(porQuitar.id);
    setQuitando(false);
    if (mensaje) {
      setErrorAlQuitar(mensaje);
      setConfirmando(false);
      return;
    }
    setAviso(`Se quitó «${porQuitar.nombre}».`);
    setConfirmando(false);
    void recargar();
  }

  return (
    <Panel
      titulo="Verificación en dos pasos"
      accion={
        <Boton
          onClick={() => {
            setAviso(null);
            setAgregando(true);
          }}
        >
          Agregar dispositivo de respaldo
        </Boton>
      }
    >
      <p className="mb-4 text-sm text-suave">
        Al entrar, además de tu contraseña, se pide el código de una app autenticadora.
        Cualquiera de estos dispositivos sirve para dártelo.
      </p>

      {errorAlQuitar && (
        <div className="mb-4">
          <MensajeError error={new Error(errorAlQuitar)} />
        </div>
      )}

      <EstadoConsulta consulta={consulta}>
        {(dispositivos) => {
          const unico = dispositivos.length <= 1;
          return (
            <div className="grid gap-4">
              {unico && (
                <p className="rounded-lg bg-atencion-suave px-4 py-2.5 text-sm text-atencion">
                  Agrega un dispositivo de respaldo por si pierdes tu celular.
                </p>
              )}
              <ul className="divide-y divide-borde">
                {dispositivos.map((dispositivo) => (
                  <li
                    key={dispositivo.id}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium break-words">{dispositivo.nombre}</p>
                      <p className="text-xs text-suave">
                        Agregado el {fechaDeAlta(dispositivo.creadoEn)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Boton
                        variante="borrar"
                        aria-label={`Quitar «${dispositivo.nombre}»`}
                        aria-describedby={unico ? idUnico : undefined}
                        deshabilitado={unico}
                        onClick={() => {
                          setErrorAlQuitar(null);
                          setPorQuitar(dispositivo);
                          setConfirmando(true);
                        }}
                      >
                        Quitar
                      </Boton>
                      {unico && (
                        <p id={idUnico} className="text-right text-xs text-suave">
                          Es tu único dispositivo. Agrega otro antes de quitar este.
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        }}
      </EstadoConsulta>

      <AvisoGuardado mensaje={aviso} className="mt-4" />

      {/* Se monta al abrirse y se desmonta al cerrarse: cada alta empieza en el
          paso del nombre, sin el QR ni el código de la anterior. */}
      {agregando && (
        <AltaDeRespaldo
          onCerrar={() => setAgregando(false)}
          onAgregado={(nombre) => {
            setAgregando(false);
            setAviso(`Se agregó «${nombre}».`);
            void recargar();
          }}
        />
      )}

      <DialogoConfirmacion
        abierto={confirmando}
        titulo="¿Quitar el dispositivo?"
        mensaje={`Se quitará «${porQuitar?.nombre ?? ""}». Sus códigos ya no servirán para entrar, pero los demás dispositivos siguen funcionando. Si entraste con él en este navegador, después te pediremos el código de otro dispositivo.`}
        textoConfirmar="Quitar"
        procesando={quitando}
        onCancelar={() => setConfirmando(false)}
        onConfirmar={() => void quitar()}
      />
    </Panel>
  );
}

// ------------------------------------------------- desbloqueo con Face ID o huella

function SeccionDesbloqueo() {
  const { estadoDesbloqueo, activarDesbloqueo, desactivarDesbloqueo } = useSesion();
  // Habla solo con el navegador: no se usa la API ni su caché.
  const [estado, setEstado] = useState<{ soportado: boolean; activo: boolean } | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vigente = true;
    void estadoDesbloqueo().then((nuevo) => {
      if (vigente) setEstado(nuevo);
    });
    return () => {
      vigente = false;
    };
    // Solo al montar: después, `cambiar` vuelve a leerlo.
  }, []);

  async function cambiar(accion: () => Promise<string | null>) {
    setProcesando(true);
    setError(null);
    const mensaje = await accion();
    if (mensaje) setError(mensaje);
    setEstado(await estadoDesbloqueo());
    setProcesando(false);
  }

  return (
    <Panel titulo="Desbloqueo con Face ID o huella">
      {error && (
        <div className="mb-4">
          <MensajeError error={new Error(error)} />
        </div>
      )}
      {estado === null ? null : !estado.soportado ? (
        <p className="text-sm text-suave">
          Este equipo no permite desbloquear con Face ID o huella
        </p>
      ) : estado.activo ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Activo en este equipo</p>
            <p className="text-sm text-suave">
              Al abrir la app se pide Face ID o huella en vez de tu contraseña.
            </p>
          </div>
          <Boton
            variante="borrar"
            deshabilitado={procesando}
            onClick={() => {
              setError(null);
              setConfirmando(true);
            }}
          >
            Desactivar
          </Boton>
        </div>
      ) : (
        <div className="grid gap-4 sm:max-w-md">
          <p className="text-sm text-suave">
            Abre la app con Face ID o huella en este equipo, sin escribir tu contraseña.
          </p>
          <p className="text-sm text-suave">{AVISO_CODIGO_DEL_TELEFONO}</p>
          <div>
            <Boton deshabilitado={procesando} onClick={() => void cambiar(activarDesbloqueo)}>
              {procesando ? "Activando…" : "Activar en este equipo"}
            </Boton>
          </div>
        </div>
      )}

      <DialogoConfirmacion
        abierto={confirmando}
        titulo="¿Desactivar el desbloqueo?"
        mensaje="La sesión de este equipo dejará de estar protegida con Face ID o huella."
        detalle="La llave de acceso queda guardada en el celular y puedes borrarla desde sus ajustes."
        textoConfirmar="Desactivar"
        procesando={procesando}
        onCancelar={() => setConfirmando(false)}
        onConfirmar={() => {
          void cambiar(desactivarDesbloqueo).then(() => setConfirmando(false));
        }}
      />
    </Panel>
  );
}

type Alta = { id: string; qr: string; clave: string };

function AltaDeRespaldo({
  onCerrar,
  onAgregado,
}: {
  onCerrar: () => void;
  onAgregado: (nombre: string) => void;
}) {
  const { agregarDispositivo, confirmarDispositivo } = useSesion();
  const [nombre, setNombre] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [alta, setAlta] = useState<Alta | null>(null);
  const [codigo, setCodigo] = useState("");
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campoNombre = useRef<HTMLInputElement>(null);
  const campoCodigo = useRef<HTMLInputElement>(null);

  const recortado = nombre.trim();
  const avisoNombre = recortado === "" ? AVISO_NOMBRE_DISPOSITIVO : null;

  async function pedirAlta(evento: FormEvent) {
    evento.preventDefault();
    if (procesando) return;
    setIntentado(true);
    setError(null);
    if (avisoNombre) {
      campoNombre.current?.focus();
      return;
    }
    setProcesando(true);
    const resultado = await agregarDispositivo(recortado);
    setProcesando(false);
    if ("error" in resultado) {
      setError(resultado.error);
      campoNombre.current?.focus();
      return;
    }
    setAlta(resultado);
  }

  async function activar(evento: FormEvent) {
    evento.preventDefault();
    if (procesando || !alta) return;
    if (codigo.length < DIGITOS_CODIGO) {
      setError(AVISO_CODIGO_INCOMPLETO);
      campoCodigo.current?.focus();
      return;
    }
    setProcesando(true);
    setError(null);
    const mensaje = await confirmarDispositivo(alta.id, codigo);
    setProcesando(false);
    if (mensaje) {
      setCodigo("");
      setError(mensaje);
      campoCodigo.current?.focus();
      return;
    }
    onAgregado(recortado);
  }

  return (
    <Modal abierto titulo="Agregar dispositivo de respaldo" onCerrar={onCerrar}>
      {alta === null ? (
        <form noValidate onSubmit={pedirAlta} className="grid gap-4">
          {error && <MensajeError error={new Error(error)} />}
          <Campo
            etiqueta="Nombre del dispositivo"
            ayuda="Para reconocerlo en la lista, por ejemplo «Celular» o «1Password»."
            requerido
            error={avisoNombre}
            mostrarAviso={intentado}
          >
            <input
              ref={campoNombre}
              type="text"
              autoFocus
              maxLength={LARGO_MAXIMO_NOMBRE_DISPOSITIVO}
              className={CLASES_ENTRADA}
              value={nombre}
              onChange={(evento) => setNombre(evento.target.value)}
            />
          </Campo>
          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={onCerrar}>Cancelar</Boton>
            <Boton variante="principal" tipo="submit" deshabilitado={procesando}>
              {procesando ? "Preparando…" : "Continuar"}
            </Boton>
          </div>
        </form>
      ) : (
        <form noValidate onSubmit={activar} className="grid gap-5">
          <p className="text-sm">Escanea el código QR con tu app autenticadora.</p>
          <AltaTotp qr={alta.qr} clave={alta.clave} />
          <div className="grid gap-1.5">
            <p className="text-sm">Escribe el código de 6 dígitos que muestra tu app.</p>
            <CampoCodigo
              ref={campoCodigo}
              valor={codigo}
              onCambio={setCodigo}
              deshabilitado={procesando}
              error={error}
            />
          </div>
          {error && <MensajeError error={new Error(error)} />}
          <div className="flex justify-end gap-2">
            <Boton onClick={onCerrar}>Cancelar</Boton>
            <Boton variante="principal" tipo="submit" deshabilitado={procesando}>
              {procesando ? "Activando…" : "Activar"}
            </Boton>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------- etiquetas

function SeccionEtiquetas() {
  const clienteConsultas = useQueryClient();
  const [formularioAbierto, setFormularioAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<Etiqueta | null>(null);
  const [nombre, setNombre] = useState("");
  const [color, setColor] = useState(COLORES_SUGERIDOS[0]);

  const consulta = useQuery({
    queryKey: ["etiquetas", true],
    queryFn: () => etiquetasApi.listar(true),
  });

  const invalidar = () => {
    clienteConsultas.invalidateQueries({ queryKey: ["etiquetas"] });
    clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    // El nombre y el color de la etiqueta vienen embebidos en gastos, compras a
    // MSI y presupuestos: al renombrarla, esas vistas deben releerse.
    clienteConsultas.invalidateQueries({ queryKey: ["gastos"] });
    clienteConsultas.invalidateQueries({ queryKey: ["msi"] });
    clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
  };

  const guardar = useMutation({
    mutationFn: () =>
      enEdicion
        ? etiquetasApi.actualizar(enEdicion.id, { nombre: nombre.trim(), color })
        : etiquetasApi.crear({ nombre: nombre.trim(), color }),
    onSuccess: () => {
      invalidar();
      setFormularioAbierto(false);
    },
  });

  const alternarActiva = useMutation({
    mutationFn: (etiqueta: Etiqueta) =>
      etiquetasApi.actualizar(etiqueta.id, { activa: !etiqueta.activa }),
    onSuccess: invalidar,
  });

  function abrir(etiqueta: Etiqueta | null) {
    setEnEdicion(etiqueta);
    setNombre(etiqueta?.nombre ?? "");
    setColor(etiqueta?.color ?? COLORES_SUGERIDOS[0]);
    guardar.reset();
    setFormularioAbierto(true);
  }


  return (
    <Panel
      titulo="Etiquetas"
      accion={
        // Gris y no azul, como los demás botones de Ajustes: en una pantalla de
        // preferencias no hay una acción principal, y cuatro rellenos azules
        // competían entre sí. El azul queda para «Guardar umbrales».
        <Boton onClick={() => abrir(null)}>
          Nueva etiqueta
        </Boton>
      }
    >
      {alternarActiva.isError && <MensajeError error={alternarActiva.error} />}

      <p className="mb-4 text-sm text-suave">
        Las etiquetas no se eliminan, se desactivan, para que los gastos anteriores
        conserven su clasificación y sigan en el histórico.
      </p>

      <EstadoConsulta consulta={consulta}>
        {(etiquetas) => (
        <ul className="divide-y divide-borde">
          {etiquetas.map((etiqueta) => (
            <li
              key={etiqueta.id}
              className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
            >
              <div className="flex items-center gap-2">
                <Insignia color={etiqueta.color}>{etiqueta.nombre}</Insignia>
                {!etiqueta.activa && <Insignia tono="neutro">Inactiva</Insignia>}
              </div>
              <div className="flex gap-1">
                <Boton
                  variante="discreto"
                  aria-label={`Editar la etiqueta «${etiqueta.nombre}»`}
                  onClick={() => abrir(etiqueta)}
                >
                  Editar
                </Boton>
                <Boton
                  variante="discreto"
                  deshabilitado={alternarActiva.isPending}
                  onClick={() => alternarActiva.mutate(etiqueta)}
                >
                  {etiqueta.activa ? "Desactivar" : "Reactivar"}
                </Boton>
              </div>
            </li>
          ))}
        </ul>
        )}
      </EstadoConsulta>

      <Modal
        abierto={formularioAbierto}
        titulo={enEdicion ? "Editar etiqueta" : "Nueva etiqueta"}
        onCerrar={() => setFormularioAbierto(false)}
      >
        <div className="grid gap-4">
          {guardar.isError && <MensajeError error={guardar.error} />}

          <Campo etiqueta="Nombre" requerido error={avisoTexto(nombre, "un nombre")}>
            <input
              type="text"
              maxLength={60}
              className={CLASES_ENTRADA}
              value={nombre}
              onChange={(evento) => setNombre(evento.target.value)}
            />
          </Campo>

          <div>
            <p className="mb-2 text-xs font-medium text-suave">Color</p>
            <div className="flex flex-wrap gap-2">
              {COLORES_SUGERIDOS.map((sugerido) => (
                <button
                  key={sugerido}
                  type="button"
                  aria-label={`Usar el color ${nombreDeColor(sugerido)}`}
                  aria-pressed={color === sugerido}
                  onClick={() => setColor(sugerido)}
                  className={`pulsable h-8 w-8 rounded-full ${
                    color === sugerido ? "ring-2 ring-acento ring-offset-2" : ""
                  }`}
                  style={{ backgroundColor: sugerido }}
                />
              ))}
            </div>
          </div>

          <div className="mt-2 flex justify-end gap-2">
            <Boton onClick={() => setFormularioAbierto(false)}>Cancelar</Boton>
            <Boton
              variante="principal"
              deshabilitado={nombre.trim() === "" || guardar.isPending}
              onClick={() => guardar.mutate()}
            >
              {guardar.isPending ? "Guardando…" : "Guardar"}
            </Boton>
          </div>
        </div>
      </Modal>
    </Panel>
  );
}

// -------------------------------------------------------------------- umbrales

function SeccionUmbrales() {
  const clienteConsultas = useQueryClient();
  const [valores, setValores] = useState<Configuracion | null>(null);

  const consulta = useQuery({
    queryKey: ["configuracion"],
    queryFn: () => sistemaApi.configuracion(),
  });

  const [guardados, setGuardados] = useTemporal<true>(4000);

  const guardar = useMutation({
    // Solo sus cuatro campos: la retención de ISR la guarda su propio panel.
    mutationFn: () =>
      sistemaApi.actualizarConfiguracion({
        umbral_utilizacion_medio: valores?.umbral_utilizacion_medio,
        umbral_utilizacion_alto: valores?.umbral_utilizacion_alto,
        umbral_presupuesto_alerta: valores?.umbral_presupuesto_alerta,
        umbral_presupuesto_excedido: valores?.umbral_presupuesto_excedido,
      }),
    onSuccess: () => {
      clienteConsultas.invalidateQueries({ queryKey: ["configuracion"] });
      clienteConsultas.invalidateQueries({ queryKey: ["tarjetas"] });
      clienteConsultas.invalidateQueries({ queryKey: ["presupuestos"] });
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
      setValores(null);
      // Tras guardar, los campos muestran lo mismo que antes y el botón se
      // apaga: sin una línea que lo diga, no se distinguía de un fallo mudo.
      setGuardados(true);
    },
  });

  const actuales = valores ?? consulta.data;

  const cambiar = (clave: keyof Configuracion, valor: number) => {
    if (!consulta.data) return;
    setValores({ ...consulta.data, ...valores, [clave]: valor });
  };

  const enRango = (valor: number, maximo = 100) =>
    Number.isInteger(valor) && valor >= 1 && valor <= maximo;

  const problema = !actuales
    ? null
    : !enRango(actuales.umbral_utilizacion_medio) ||
        !enRango(actuales.umbral_utilizacion_alto) ||
        !enRango(actuales.umbral_presupuesto_alerta) ||
        !enRango(actuales.umbral_presupuesto_excedido, 200)
      ? "Todos los umbrales deben ser porcentajes enteros mayores que cero."
      : actuales.umbral_utilizacion_medio >= actuales.umbral_utilizacion_alto
        ? "El umbral medio de uso de tarjeta debe ser menor que el alto."
        : actuales.umbral_presupuesto_alerta >= actuales.umbral_presupuesto_excedido
          ? "El umbral de alerta del presupuesto debe ser menor que el de excedido."
          : null;

  return (
    <Panel titulo="Umbrales de alerta">
      {guardar.isError && <MensajeError error={guardar.error} />}

      <EstadoConsulta consulta={consulta}>
        {() => actuales && (
        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo etiqueta="Uso medio de tarjeta (%)">
              <input
                type="number"
                min={1}
                max={100}
                className={CLASES_ENTRADA}
                value={actuales.umbral_utilizacion_medio}
                onChange={(evento) =>
                  cambiar("umbral_utilizacion_medio", Number(evento.target.value))
                }
              />
            </Campo>
            <Campo etiqueta="Uso alto de tarjeta (%)">
              <input
                type="number"
                min={1}
                max={100}
                className={CLASES_ENTRADA}
                value={actuales.umbral_utilizacion_alto}
                onChange={(evento) =>
                  cambiar("umbral_utilizacion_alto", Number(evento.target.value))
                }
              />
            </Campo>
            <Campo etiqueta="Alerta de presupuesto (%)">
              <input
                type="number"
                min={1}
                max={100}
                className={CLASES_ENTRADA}
                value={actuales.umbral_presupuesto_alerta}
                onChange={(evento) =>
                  cambiar("umbral_presupuesto_alerta", Number(evento.target.value))
                }
              />
            </Campo>
            <Campo etiqueta="Presupuesto excedido (%)">
              <input
                type="number"
                min={1}
                max={200}
                className={CLASES_ENTRADA}
                value={actuales.umbral_presupuesto_excedido}
                onChange={(evento) =>
                  cambiar("umbral_presupuesto_excedido", Number(evento.target.value))
                }
              />
            </Campo>
          </div>

          {problema && <p className="text-sm text-negativo">{problema}</p>}

          <div className="flex items-center justify-end gap-3">
            <AvisoGuardado mensaje={guardados && valores === null ? "Umbrales guardados" : null} />
            <Boton
              deshabilitado={valores === null || problema !== null || guardar.isPending}
              onClick={() => guardar.mutate()}
            >
              {guardar.isPending ? "Guardando…" : "Guardar umbrales"}
            </Boton>
          </div>
        </div>
        )}
      </EstadoConsulta>
    </Panel>
  );
}

// ------------------------------------------------------------- cajas de ahorro

function SeccionCajasDeAhorro() {
  const clienteConsultas = useQueryClient();
  const consulta = useQuery({
    queryKey: ["configuracion"],
    queryFn: () => sistemaApi.configuracion(),
  });
  const [guardada, setGuardada] = useTemporal<true>(4000);

  // La retención se escribe en porcentaje y se guarda en puntos base. El texto
  // se conserva mientras se edita: convertirlo en cada tecla borraría el punto
  // decimal a medio escribir «0.».
  const [isrTexto, setIsrTexto] = useState<string | null>(null);
  const bps = isrTexto === null ? null : tasaABps(isrTexto, MAXIMO_ISR);
  const isrInvalido = isrTexto !== null && bps === null;

  const guardar = useMutation({
    // Solo la retención: los umbrales los guarda su propio panel.
    mutationFn: () => sistemaApi.actualizarConfiguracion({ tasa_isr_ahorro_bps: bps ?? undefined }),
    onSuccess: () => {
      clienteConsultas.invalidateQueries({ queryKey: ["configuracion"] });
      clienteConsultas.invalidateQueries({ queryKey: ["ahorro"] });
      setIsrTexto(null);
      setGuardada(true);
    },
  });

  return (
    <Panel titulo="Cuentas de ahorro">
      {guardar.isError && <MensajeError error={guardar.error} />}
      <EstadoConsulta consulta={consulta}>
        {(actuales) => (
          <div className="grid gap-4">
            <Campo
              etiqueta="Retención de ISR del ahorro (% anual)"
              ayuda="En México el banco retiene sobre el capital ahorrado, no sobre el interés. En 2026 es 0.50 % anual y cambia cada año con la Ley de Ingresos."
              error={
                isrInvalido
                  ? `La retención de ISR debe ser un porcentaje entre 0 y ${MAXIMO_ISR}.`
                  : null
              }
              mostrarAviso
            >
              <div className="relative sm:max-w-xs">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-invalid={isrInvalido || undefined}
                  className={`${CLASES_ENTRADA} cifra pr-8 text-right`}
                  value={isrTexto ?? tasaATexto(actuales.tasa_isr_ahorro_bps)}
                  onChange={(evento) => setIsrTexto(evento.target.value)}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-suave"
                >
                  %
                </span>
              </div>
            </Campo>
            <div className="flex items-center justify-end gap-3">
              <AvisoGuardado mensaje={guardada && isrTexto === null ? "Retención guardada" : null} />
              <Boton
                deshabilitado={bps === null || guardar.isPending}
                onClick={() => guardar.mutate()}
              >
                {guardar.isPending ? "Guardando…" : "Guardar retención"}
              </Boton>
            </div>
          </div>
        )}
      </EstadoConsulta>
    </Panel>
  );
}

// ----------------------------------------------------------------- exportación

const ATAJOS_DE_RANGO = [
  { tipo: "este_mes", texto: "Este mes" },
  { tipo: "mes_pasado", texto: "Mes pasado" },
  { tipo: "este_anio", texto: "Este año" },
] as const;

function SeccionExportacion() {
  // Abre con el rango del atajo «Este mes», del 1.º al último día, para que salga
  // marcado.
  const [desde, setDesde] = useState(() => rangoRapido("este_mes", hoyISO()).desde);
  const [hasta, setHasta] = useState(() => rangoRapido("este_mes", hoyISO()).hasta);
  const [error, setError] = useState<unknown>(null);
  const [descargando, setDescargando] = useState<"csv" | "xlsx" | null>(null);
  const [aviso, setAviso] = useTemporal<string>(4000);
  const rangoInvertido = desde !== "" && hasta !== "" && desde > hasta;

  function aplicarRango(tipo: "este_mes" | "mes_pasado" | "este_anio") {
    const rango = rangoRapido(tipo, hoyISO());
    setDesde(rango.desde);
    setHasta(rango.hasta);
  }

  async function exportar(formato: "csv" | "xlsx") {
    setError(null);
    setAviso(null);
    setDescargando(formato);
    try {
      await descargar("/exportar/movimientos", { desde, hasta, formato });
      setAviso("Archivo descargado");
    } catch (fallo) {
      setError(fallo);
    } finally {
      setDescargando(null);
    }
  }

  return (
    <Panel titulo="Exportar movimientos">
      <div className="grid gap-4">
        {error !== null && <MensajeError error={error} />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo etiqueta="Desde">
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={desde}
              onChange={(evento) => setDesde(evento.target.value)}
            />
          </Campo>
          <Campo etiqueta="Hasta">
            <input
              type="date"
              className={CLASES_ENTRADA}
              value={hasta}
              onChange={(evento) => setHasta(evento.target.value)}
            />
          </Campo>
        </div>

        <div className="flex flex-wrap gap-2">
          {ATAJOS_DE_RANGO.map(({ tipo, texto }) => {
            const rango = rangoRapido(tipo, hoyISO());
            const elegido = rango.desde === desde && rango.hasta === hasta;
            return (
              <Boton
                key={tipo}
                variante={elegido ? "principal" : "secundario"}
                aria-pressed={elegido}
                onClick={() => aplicarRango(tipo)}
              >
                {texto}
              </Boton>
            );
          })}
        </div>

        {rangoInvertido && (
          <p role="alert" className="text-sm font-medium text-negativo">
            La fecha inicial es posterior a la final. Cambia una de las dos.
          </p>
        )}

        <p className="text-sm text-suave">
          Incluye gastos, ingresos, mensualidades MSI y pagos a tarjeta del periodo.
        </p>

        <div className="flex gap-2">
          <Boton
            onClick={() => exportar("csv")}
            deshabilitado={descargando !== null || rangoInvertido}
          >
            {descargando === "csv" ? "Preparando…" : "Descargar CSV"}
          </Boton>
          <Boton
            onClick={() => exportar("xlsx")}
            deshabilitado={descargando !== null || rangoInvertido}
          >
            {descargando === "xlsx" ? "Preparando…" : "Descargar Excel"}
          </Boton>
        </div>

        <AvisoGuardado mensaje={aviso} />
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ mis datos

function SeccionMisDatos() {
  const [error, setError] = useState<unknown>(null);
  const [descargando, setDescargando] = useState(false);

  async function descargarTodo() {
    setError(null);
    setDescargando(true);
    try {
      await descargar("/exportar/mis-datos");
    } catch (fallo) {
      setError(fallo);
    } finally {
      setDescargando(false);
    }
  }

  return (
    <Panel titulo="Mis datos">
      <div className="grid gap-4">
        {error !== null && <MensajeError error={error} />}
        <p className="text-sm text-suave">
          Un archivo JSON sin cifrar con todo lo que llevas registrado. Para guardar una copia
          de seguridad usa «Respaldo», más abajo.
        </p>
        <div>
          <Boton onClick={descargarTodo} deshabilitado={descargando}>
            {descargando ? "Preparando…" : "Descargar mis datos"}
          </Boton>
        </div>
      </div>
    </Panel>
  );
}

// -------------------------------------------------------------------- respaldo

const AVISO_CONTRASENA_RESPALDO_CORTA = `Al menos ${LARGO_MINIMO_CONTRASENA_RESPALDO} caracteres.`;
const AVISO_CONTRASENAS_DISTINTAS = "Las contraseñas no coinciden.";
const AVISO_ELIGE_ARCHIVO = "Elige el archivo del respaldo.";
const AVISO_ESCRIBE_CONTRASENA = "Escribe la contraseña del respaldo.";

/** Más que esto no es un respaldo de esta aplicación: se rechaza sin leerlo. */
const TAMANO_MAXIMO_ARCHIVO = 10 * 1024 * 1024;

function SeccionRespaldo() {
  const consulta = useQuery({ queryKey: CLAVE_RESPALDO, queryFn: respaldoApi.estado });
  const ancla = useRef<HTMLDivElement>(null);
  const cargado = consulta.isSuccess;

  // El aviso del Panel trae aquí: sin esto, la página abre arriba y la sección
  // queda fuera de la vista. Se espera a los datos para desplazarse a su altura
  // final, y el foco va con la vista para quien usa teclado o lector de pantalla.
  useEffect(() => {
    if (cargado && window.location.hash === "#respaldo") {
      ancla.current?.scrollIntoView?.({ block: "start" });
      ancla.current?.focus({ preventScroll: true });
    }
  }, [cargado]);

  return (
    <div id="respaldo" ref={ancla} tabIndex={-1} className="scroll-mt-6 outline-none">
      <Panel titulo="Respaldo">
        <EstadoConsulta consulta={consulta} textoCarga="Consultando tu último respaldo…">
          {(estado) => (
            <div className="grid gap-5">
              <div className="grid gap-1">
                <p className={`text-sm font-medium ${estado.toca_recordar ? "text-atencion" : ""}`}>
                  {textoUltimoRespaldo(estado)}
                </p>
                <p className="text-sm text-suave">
                  Un archivo cifrado con todo lo que llevas registrado. Guárdalo fuera de este
                  equipo, por ejemplo en una memoria USB o en tu nube.
                </p>
              </div>
              <div className="grid gap-1">
                <AvisoSemanal activo={estado.aviso_activo} />
              </div>
              <div className="grid gap-5 border-t border-borde-suave pt-5 lg:grid-cols-2">
                <CrearRespaldo />
                <RestaurarRespaldo />
              </div>
            </div>
          )}
        </EstadoConsulta>
      </Panel>
    </div>
  );
}

function AvisoSemanal({ activo }: { activo: boolean }) {
  const clienteConsultas = useQueryClient();
  const cambio = useMutation({
    mutationFn: respaldoApi.cambiarAviso,
    onSuccess: (estado) => {
      clienteConsultas.setQueryData(CLAVE_RESPALDO, estado);
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  return (
    <>
      <Interruptor
        activo={cambio.isPending ? Boolean(cambio.variables) : activo}
        // Un segundo clic mientras viaja el primero podría llegar antes que él.
        onCambio={(valor) => {
          if (!cambio.isPending) cambio.mutate(valor);
        }}
        etiqueta="Recordarme cada semana"
      />
      <p className="text-sm text-suave">
        Muestra un aviso en el Panel cuando pasan 7 días sin un respaldo nuevo.
      </p>
      {cambio.isError && <MensajeError error={cambio.error} />}
    </>
  );
}

function CrearRespaldo() {
  const clienteConsultas = useQueryClient();
  const [contrasena, setContrasena] = useState("");
  const [repetida, setRepetida] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [listo, setListo] = useTemporal<string>(15000);
  // `Campo` recuerda que la persona ya salió del campo; tras descargar, los campos
  // vacíos se montan de nuevo para no estrenarse en rojo.
  const [vuelta, setVuelta] = useState(0);
  const campoContrasena = useRef<HTMLInputElement>(null);
  const campoRepetida = useRef<HTMLInputElement>(null);

  const avisoContrasena =
    contrasena.length < LARGO_MINIMO_CONTRASENA_RESPALDO ? AVISO_CONTRASENA_RESPALDO_CORTA : null;
  const avisoRepetida = !avisoContrasena && repetida !== contrasena ? AVISO_CONTRASENAS_DISTINTAS : null;

  async function crear(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    setError(null);
    setListo(null);
    if (avisoContrasena || avisoRepetida) {
      (avisoContrasena ? campoContrasena : campoRepetida).current?.focus();
      return;
    }
    setCreando(true);
    let nombre: string;
    try {
      const copia = await respaldoApi.copia();
      const archivo = await cifrarRespaldo(JSON.stringify(copia), contrasena);
      nombre = nombreDelRespaldo(copia.generado_el);
      guardarArchivo(new Blob([archivo as BlobPart], { type: "application/octet-stream" }), nombre);
    } catch (fallo) {
      setError(fallo);
      setCreando(false);
      return;
    }
    setContrasena("");
    setRepetida("");
    setIntentado(false);
    setVuelta((anterior) => anterior + 1);
    // El archivo ya salió: si anotar la fecha falla, no hay que decir que no hay respaldo.
    try {
      const estado = await respaldoApi.registrar();
      clienteConsultas.setQueryData(CLAVE_RESPALDO, estado);
      clienteConsultas.invalidateQueries({ queryKey: ["dashboard"] });
      setListo(
        `Se descargó ${nombre}. Revisa que esté en tu carpeta de descargas, guárdalo fuera de este equipo y conserva la contraseña.`,
      );
    } catch {
      setError(
        new Error(
          `Se descargó ${nombre}, pero no se pudo anotar la fecha del respaldo: el aviso semanal puede seguir apareciendo.`,
        ),
      );
    } finally {
      setCreando(false);
    }
  }

  return (
    <form noValidate onSubmit={crear} className="grid content-start gap-4">
      <h3 className="text-sm font-semibold">Crear un respaldo</h3>
      {error !== null && <MensajeError error={error} />}
      <Campo
        key={`contrasena-${vuelta}`}
        etiqueta="Contraseña del respaldo"
        ayuda={`Al menos ${LARGO_MINIMO_CONTRASENA_RESPALDO} caracteres. Anótala en un lugar seguro: si la olvidas, el respaldo no se puede abrir y nadie puede recuperarla.`}
        error={avisoContrasena}
        mostrarAviso={intentado}
      >
        <input
          ref={campoContrasena}
          type="password"
          autoComplete="new-password"
          className={CLASES_ENTRADA}
          value={contrasena}
          onChange={(evento) => setContrasena(evento.target.value)}
        />
      </Campo>
      <Campo
        key={`repetida-${vuelta}`}
        etiqueta="Repite la contraseña del respaldo"
        error={avisoRepetida}
        mostrarAviso={intentado}
      >
        <input
          ref={campoRepetida}
          type="password"
          autoComplete="new-password"
          className={CLASES_ENTRADA}
          value={repetida}
          onChange={(evento) => setRepetida(evento.target.value)}
        />
      </Campo>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <AvisoGuardado mensaje={listo} className="basis-full" />
        <Boton tipo="submit" deshabilitado={creando}>
          {creando ? "Cifrando…" : "Descargar respaldo"}
        </Boton>
      </div>
    </form>
  );
}

function RestaurarRespaldo() {
  const clienteConsultas = useQueryClient();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [contrasena, setContrasena] = useState("");
  const [intentado, setIntentado] = useState(false);
  const [revisando, setRevisando] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [copia, setCopia] = useState<CopiaDeDatos | null>(null);
  const [listo, setListo] = useTemporal<string>(10000);
  // Ver `CrearRespaldo`: al vaciar los campos se montan de nuevo, sin el aviso en rojo.
  const [vuelta, setVuelta] = useState(0);
  const campoArchivo = useRef<HTMLInputElement>(null);
  const campoContrasena = useRef<HTMLInputElement>(null);

  const avisoArchivo = archivo ? null : AVISO_ELIGE_ARCHIVO;
  const avisoContrasena = contrasena ? null : AVISO_ESCRIBE_CONTRASENA;

  const restauracion = useMutation({
    mutationFn: respaldoApi.restaurar,
    // Las variables son tus datos en claro: que no se queden en la caché de mutaciones.
    gcTime: 0,
    // El mensaje se lee en el formulario: el diálogo no debe quedarse abierto encima.
    onError: () => {
      setCopia(null);
      setContrasena("");
      setVuelta((anterior) => anterior + 1);
    },
    onSuccess: async (resultado) => {
      setCopia(null);
      setArchivo(null);
      setContrasena("");
      setIntentado(false);
      setVuelta((anterior) => anterior + 1);
      setListo(`Se restauraron tus datos del respaldo del ${formatearFecha(resultado.generado_el)}.`);
      // Todo lo que estaba en pantalla cambió.
      await clienteConsultas.invalidateQueries();
    },
  });

  async function revisar(evento: FormEvent) {
    evento.preventDefault();
    setIntentado(true);
    setError(null);
    setListo(null);
    restauracion.reset();
    if (!archivo || !contrasena) {
      (!archivo ? campoArchivo : campoContrasena).current?.focus();
      return;
    }
    if (archivo.size > TAMANO_MAXIMO_ARCHIVO) {
      setError(new Error(MENSAJE_NO_ES_RESPALDO));
      return;
    }
    setRevisando(true);
    try {
      const texto = await descifrarRespaldo(await leerBytes(archivo), contrasena);
      let contenido: unknown;
      try {
        contenido = JSON.parse(texto);
      } catch {
        contenido = null;
      }
      if (!esCopiaDeDatos(contenido)) throw new Error(MENSAJE_NO_ES_RESPALDO);
      setCopia(contenido);
    } catch (fallo) {
      setError(fallo);
    } finally {
      setRevisando(false);
    }
  }

  const resumen = copia ? resumenDeLaCopia(copia) : [];

  return (
    // En una columna, una raya separa la acción que reemplaza datos de la que solo descarga.
    <form
      noValidate
      onSubmit={revisar}
      className="grid content-start gap-4 border-t border-borde-suave pt-5 lg:border-t-0 lg:pt-0"
    >
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">Restaurar un respaldo</h3>
        <p className="text-sm text-suave">
          Reemplaza todos tus datos actuales por los del archivo. Antes, crea un respaldo de lo
          que tienes hoy.
        </p>
      </div>
      {error !== null && <MensajeError error={error} />}
      {restauracion.isError && <MensajeError error={restauracion.error} />}
      <Campo
        key={`archivo-${vuelta}`}
        etiqueta="Archivo del respaldo"
        ayuda={`El archivo ${EXTENSION_RESPALDO} que descargaste con «Descargar respaldo».`}
        error={avisoArchivo}
        mostrarAviso={intentado}
      >
        {/* El control nativo se cortaba en la columna («Sin archi…cionados»): se
            esconde y la etiqueta, que lo envuelve, abre el selector al pulsarla. */}
        <span className="flex min-w-0 items-center gap-3">
          <input
            ref={campoArchivo}
            type="file"
            accept={EXTENSION_RESPALDO}
            className="peer sr-only"
            onChange={(evento) => setArchivo(evento.target.files?.[0] ?? null)}
          />
          <span
            aria-hidden="true"
            className={`${clasesBoton()} shrink-0 cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-acento`}
          >
            Elegir archivo
          </span>
          <span aria-hidden="true" className="min-w-0 truncate text-sm text-suave">
            {archivo?.name ?? "Ningún archivo elegido"}
          </span>
        </span>
      </Campo>
      <Campo
        key={`contrasena-${vuelta}`}
        etiqueta="Contraseña con que lo cifraste"
        error={avisoContrasena}
        mostrarAviso={intentado}
      >
        <input
          ref={campoContrasena}
          type="password"
          autoComplete="off"
          className={CLASES_ENTRADA}
          value={contrasena}
          onChange={(evento) => setContrasena(evento.target.value)}
        />
      </Campo>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <AvisoGuardado mensaje={listo} className="basis-full" />
        <Boton tipo="submit" deshabilitado={revisando || restauracion.isPending}>
          {revisando ? "Descifrando…" : "Revisar respaldo"}
        </Boton>
      </div>

      <DialogoConfirmacion
        abierto={copia !== null}
        titulo="¿Reemplazar todos tus datos?"
        mensaje={`Todo lo que tienes registrado hoy se borrará y quedará lo del respaldo del ${formatearFecha(copia?.generado_el)}. No se puede deshacer.`}
        detalle={
          <div className="grid gap-2">
            <p className="font-medium">El respaldo trae:</p>
            {resumen.length > 0 ? (
              <ul className="grid gap-0.5">
                {resumen.map((parte) => (
                  <li key={parte} className="cifra">
                    {parte}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Ningún movimiento ni catálogo: tus datos quedarían vacíos.</p>
            )}
            <p className="text-suave">
              Si quieres conservar lo de hoy, cancela y usa antes «Descargar respaldo».
            </p>
          </div>
        }
        textoConfirmar="Reemplazar mis datos"
        procesando={restauracion.isPending}
        onCancelar={() => {
          setCopia(null);
          setContrasena("");
          setVuelta((anterior) => anterior + 1);
        }}
        onConfirmar={() => copia && restauracion.mutate(copia)}
      />
    </form>
  );
}
