/** Ventana modal y diálogo de confirmación para acciones irreversibles. */

import { X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  ejecutarExpulsion,
  formularioDeArriba,
  formulariosConCambios,
  hayExpulsionPendiente,
  registrarFormularioConCambios,
  suscribirExpulsion,
} from "../../sesion/esperaDeExpulsion";
import { Boton, MensajeError } from "./Basicos";

// Pila de modales abiertos. Escape solo debe cerrar el que está encima: al cancelar
// un diálogo de confirmación no puede desaparecer también la ventana que lo abrió.
const pilaDeModales: symbol[] = [];
// Cuántos modales se han abierto: el número de cada apertura dice cuál quedó
// encima de cuál.
let aperturas = 0;

/**
 * Cuántos modales hay abiertos, para quien necesite saberlo desde fuera (el
 * botón flotante se quita mientras haya uno). Es un contexto y no un
 * `MutationObserver` sobre `[role=dialog]`: React ya sabe cuándo se abre cada
 * uno. Sin proveedor, `Modal` funciona igual y nadie se entera.
 */
interface ValorModales {
  cantidad: number;
  registrar: () => () => void;
}
const ContextoModales = createContext<ValorModales | null>(null);

export function ProveedorModales({ children }: { children: ReactNode }) {
  const [cantidad, setCantidad] = useState(0);
  const registrar = useCallback(() => {
    setCantidad((n) => n + 1);
    return () => setCantidad((n) => n - 1);
  }, []);
  const valor = useMemo(() => ({ cantidad, registrar }), [cantidad, registrar]);
  return <ContextoModales.Provider value={valor}>{children}</ContextoModales.Provider>;
}

/** Si hay algún modal abierto. Sin proveedor, siempre `false`. */
export function useHayModalAbierto(): boolean {
  return (useContext(ContextoModales)?.cantidad ?? 0) > 0;
}

/**
 * Lo que tarda en irse, en milisegundos. Tiene que coincidir con
 * `--duracion-aparecer` de estilos.css: si aquí fuera menos, la ventana
 * desaparecería de golpe a media animación.
 */
const DURACION_SALIDA = 260;

export function Modal({
  abierto,
  titulo,
  onCerrar,
  children,
  ancho = "max-w-lg",
}: {
  abierto: boolean;
  titulo: string;
  onCerrar: () => void;
  children: ReactNode;
  ancho?: string;
}) {
  const contenedor = useRef<HTMLDivElement>(null);
  const registrar = useContext(ContextoModales)?.registrar;
  const identidad = useRef<symbol>(Symbol("modal"));
  const ordenDeApertura = useRef(0);
  useEffect(() => {
    if (abierto) ordenDeApertura.current = ++aperturas;
  }, [abierto]);

  // Dos estados en vez de uno. `abierto` es la intención y manda sobre el foco, la
  // pila y el árbol de accesibilidad: al cerrar, todo eso ocurre de inmediato.
  // `montado` solo gobierna los píxeles, que se toman un cuarto de segundo en
  // irse. Separarlos es lo que evita que el teclado tenga que esperar a que
  // termine una animación para recuperar el foco.
  const [montado, setMontado] = useState(abierto);

  useEffect(() => {
    if (abierto) {
      setMontado(true);
      return;
    }
    const temporizador = setTimeout(() => setMontado(false), DURACION_SALIDA);
    return () => clearTimeout(temporizador);
  }, [abierto]);

  // `onCerrar` casi siempre llega como función en línea, así que cambia de
  // identidad en cada render. Si el efecto dependiera de ella, se desmontaría y
  // volvería a montar con cada tecla, y al montarse devuelve el foco al diálogo:
  // el usuario solo lograba escribir la primera letra de cada campo.
  const alCerrar = useRef(onCerrar);
  useEffect(() => {
    alCerrar.current = onCerrar;
  });

  // Si el usuario ya escribió o eligió algo, Escape y la ✕ preguntan antes de
  // tirarlo, como una hoja de macOS con cambios. «Cancelar» no pregunta: es un
  // botón que se pulsa a propósito, no una tecla que se escapa. Guardar tampoco,
  // porque cierra la pantalla que abrió el diálogo, no el diálogo mismo.
  const [conCambios, setConCambios] = useState(false);
  const [preguntando, setPreguntando] = useState(false);
  const conCambiosActual = useRef(false);
  conCambiosActual.current = conCambios;

  useEffect(() => {
    if (!abierto) return;
    setConCambios(false);
    setPreguntando(false);
  }, [abierto]);

  const pedirCierre = useRef(() => {
    if (conCambiosActual.current) setPreguntando(true);
    else alCerrar.current();
  });

  useEffect(() => {
    if (!abierto || !registrar) return;
    return registrar();
  }, [abierto, registrar]);

  useEffect(() => {
    if (!abierto || !conCambios) return;
    return registrarFormularioConCambios(ordenDeApertura.current);
  }, [abierto, conCambios]);

  const expulsionPendiente = useSyncExternalStore(suscribirExpulsion, hayExpulsionPendiente);
  const deArriba = useSyncExternalStore(suscribirExpulsion, formularioDeArriba);
  const hayOtrosDebajo = useSyncExternalStore(suscribirExpulsion, formulariosConCambios) > 1;
  const avisarExpulsion =
    abierto && conCambios && expulsionPendiente && deArriba === ordenDeApertura.current;

  useEffect(() => {
    if (!abierto) return;

    const propio = identidad.current;
    pilaDeModales.push(propio);

    // Se recuerda quién tenía el foco para devolvérselo al cerrar.
    const anterior = document.activeElement as HTMLElement | null;
    // Si un campo pidió el foco con autoFocus, se respeta: robárselo dejaría el
    // cursor fuera del formulario justo cuando el usuario va a escribir.
    if (!contenedor.current?.contains(document.activeElement)) {
      contenedor.current?.focus();
    }

    const alPresionar = (evento: KeyboardEvent) => {
      if (evento.key === "Escape" && pilaDeModales.at(-1) === propio) {
        pedirCierre.current();
        return;
      }
      if (evento.key !== "Tab" || pilaDeModales.at(-1) !== propio) return;

      // El tabulador no debe salirse del diálogo mientras está abierto.
      const enfocables = contenedor.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!enfocables || enfocables.length === 0) return;

      const primero = enfocables[0];
      const ultimo = enfocables[enfocables.length - 1];
      if (evento.shiftKey && document.activeElement === primero) {
        evento.preventDefault();
        ultimo.focus();
      } else if (!evento.shiftKey && document.activeElement === ultimo) {
        evento.preventDefault();
        primero.focus();
      }
    };

    document.addEventListener("keydown", alPresionar);
    return () => {
      document.removeEventListener("keydown", alPresionar);
      const posicion = pilaDeModales.indexOf(propio);
      if (posicion !== -1) pilaDeModales.splice(posicion, 1);
      anterior?.focus();
    };
    // Solo `abierto`: el efecto debe correr al abrir y al cerrar, nunca en cada
    // render, o se lleva el foco consigo.
  }, [abierto]);

  if (!montado) return null;

  return (
    // El clic en el fondo NO cierra: estos diálogos contienen formularios y un
    // clic accidental al lado borraría lo capturado. Se cierra con la ✕ o con Escape.
    //
    // Mientras se va, la capa deja de existir para el teclado y para los lectores
    // de pantalla, aunque todavía se vea: lo contrario dejaría un diálogo
    // fantasma capturando pulsaciones durante un cuarto de segundo después de
    // haberlo cerrado.
    //
    // `inert` es el que hace el trabajo: saca el subárbol del orden de
    // tabulación, bloquea el puntero y lo oculta de los lectores. `aria-hidden`
    // por sí solo NO quita del tabulador —solo del árbol de accesibilidad—, así
    // que dejarlo suelto produce lo peor de los dos mundos: un campo al que se
    // puede llegar con Tab pero que el lector ya no anuncia. Se conservan
    // `aria-hidden` y `pointer-events-none` como respaldo para navegadores sin
    // `inert`.
    //
    // React 18 no reconoce `inert` como atributo booleano; con `true` avisa por
    // consola y no lo escribe. La cadena vacía sí produce `inert` a secas, que es
    // la forma correcta en HTML.
    <div
      inert={abierto ? undefined : ""}
      aria-hidden={abierto ? undefined : true}
      className={`velo-modal fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:items-center ${
        abierto ? "modal-velo-entra" : "pointer-events-none modal-velo-sale"
      }`}
    >
      <div
        ref={contenedor}
        tabIndex={abierto ? -1 : undefined}
        role={abierto ? "dialog" : undefined}
        aria-modal={abierto ? "true" : undefined}
        aria-label={abierto ? titulo : undefined}
        // `bg-elevada` y no `bg-superficie`: en oscuro lo que flota es más claro
        // que lo de atrás, porque sobre negro la sombra no se ve y la elevación
        // se dice con luz. Sin divisor bajo el título, como las hojas de Apple.
        className={`w-full ${ancho} rounded-2xl bg-elevada shadow-flotante outline-none ${
          abierto ? "modal-panel-entra" : "modal-panel-sale"
        }`}
        // Cualquier escritura cuenta como cambio, y también elegir en un control
        // segmentado o en un interruptor, que son botones y no disparan `input`.
        onInput={() => setConCambios(true)}
        onChange={() => setConCambios(true)}
        onClick={(evento) => {
          if ((evento.target as Element).closest('[role="radio"], [role="switch"]')) {
            setConCambios(true);
          }
        }}
        onKeyDown={(evento) => {
          if (
            evento.key.startsWith("Arrow") &&
            (evento.target as Element).closest('[role="radio"]')
          ) {
            setConCambios(true);
          }
        }}
      >
        <header className="flex items-center justify-between gap-4 px-5 pt-4">
          <h2 className="text-lg font-semibold">{titulo}</h2>
          {/* El botón de cierre circular y gris de las hojas de iOS: se
              encuentra sin buscarlo y no compite con la acción principal. */}
          <button
            type="button"
            onClick={() => pedirCierre.current()}
            aria-label="Cerrar"
            className="pulsable flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-control text-suave hover:bg-control-intenso hover:text-texto"
          >
            <X aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </header>
        <div className="px-5 pb-5 pt-4">
          {avisarExpulsion && (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-atencion-suave px-4 py-3 text-sm text-atencion"
            >
              <p className="font-semibold">
                {hayOtrosDebajo
                  ? "Tu sesión expiró y no se guardaron estos datos ni los de las ventanas de abajo. Entra de nuevo para continuar."
                  : "Tu sesión expiró y estos datos no se guardaron. Entra de nuevo para continuar."}
              </p>
              <Boton variante="principal" onClick={ejecutarExpulsion}>
                Entrar de nuevo
              </Boton>
            </div>
          )}
          {children}
        </div>

        <DialogoConfirmacion
          abierto={abierto && preguntando}
          titulo="¿Descartar los cambios?"
          mensaje={`Lo que capturaste en «${titulo}» todavía no se guarda.`}
          textoConfirmar="Descartar"
          onCancelar={() => setPreguntando(false)}
          onConfirmar={() => {
            setPreguntando(false);
            alCerrar.current();
          }}
        />
      </div>
    </div>
  );
}

export function DialogoConfirmacion({
  abierto,
  titulo,
  mensaje,
  detalle,
  textoConfirmar = "Eliminar",
  onConfirmar,
  onCancelar,
  peligroso = true,
  procesando = false,
  deshabilitado = false,
  error,
}: {
  abierto: boolean;
  titulo: string;
  mensaje: string;
  detalle?: ReactNode;
  /** Si confirmar falló, se dice aquí, sin cerrar: la persona decide si reintenta. */
  error?: unknown;
  textoConfirmar?: string;
  onConfirmar: () => void;
  onCancelar: () => void;
  peligroso?: boolean;
  procesando?: boolean;
  /** La acción no se puede confirmar, por ejemplo porque no se sabe qué hará. */
  deshabilitado?: boolean;
}) {
  return (
    <Modal abierto={abierto} titulo={titulo} onCerrar={onCancelar} ancho="max-w-md">
      <p className="text-sm">{mensaje}</p>
      {detalle && (
        <div className="mt-3 rounded-lg bg-control px-4 py-3 text-sm">
          {detalle}
        </div>
      )}
      {error ? (
        <div className="mt-3">
          <MensajeError error={error} />
        </div>
      ) : null}
      <div className="mt-6 flex justify-end gap-2">
        {/* Cancelar recibe el foco inicial: la acción destructiva nunca debe ser
            lo primero que se active al pulsar Enter por inercia. */}
        <Boton onClick={onCancelar} deshabilitado={procesando} autoFocus>
          Cancelar
        </Boton>
        <Boton
          variante={peligroso ? "peligro" : "principal"}
          onClick={onConfirmar}
          deshabilitado={procesando || deshabilitado}
        >
          {procesando ? "Procesando…" : textoConfirmar}
        </Boton>
      </div>
    </Modal>
  );
}
