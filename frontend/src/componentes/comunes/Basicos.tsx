/**
 * Componentes básicos reutilizados en todas las pantallas.
 *
 * Los colores vienen del tema definido en `estilos.css`: Tailwind genera las
 * utilidades `bg-superficie`, `text-suave`, `border-borde`, etc. a partir de él.
 */

import { Check, ChevronRight, Inbox } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";

import { useInRouterContext, useLocation } from "react-router-dom";

import { formatearMoneda } from "../../utilidades/moneda";
import { seccionDeRuta } from "../../utilidades/secciones";

// ------------------------------------------------------------------ enlaces

/**
 * El «›» con que Apple remata un enlace de acción: «Ver todos ›».
 *
 * Sustituye al subrayado en los enlaces sueltos —los que van solos, no dentro de
 * una oración—, que es lo que los distingue del texto sin depender solo del
 * color. Dentro de una oración el subrayado se queda: ahí es lo único que marca
 * dónde empieza y dónde acaba el enlace. Es decorativo; el lector anuncia el
 * enlace por su texto.
 */
export function Chevron({ className = "" }: { className?: string }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={`h-[1.1em] w-[1.1em] shrink-0 ${className}`}
      strokeWidth={2.25}
    />
  );
}

/** Clases de un enlace de acción suelto: acento, sin subrayado, con chevron. */
export const CLASES_ENLACE_ACCION =
  "pulsable inline-flex min-h-6 items-center gap-0.5 font-medium text-acento hover:underline";

/**
 * Un bloque que se abre y se cierra en su sitio, con el chevron de revelación de
 * Apple: apunta a la derecha cerrado y gira hacia abajo al abrirse.
 *
 * Sobre `<details>` porque ya trae el teclado y lo que anuncia el lector. Lo que
 * se le quita es el triángulo del navegador, que no se parecía al chevron del
 * Simulador y hacía ver dos controles distintos para lo mismo.
 */
export function Desplegable({
  resumen,
  children,
  className = "",
}: {
  resumen: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={`group ${className}`}>
      <summary className="pulsable inline-flex min-h-6 list-none items-center gap-1 text-xs font-medium text-suave hover:text-texto [&::-webkit-details-marker]:hidden">
        <Chevron className="transition-transform duration-200 ease-entrada group-open:rotate-90" />
        {resumen}
      </summary>
      {children}
    </details>
  );
}

// ------------------------------------------------------------------ contenedores

export function Panel({
  children,
  titulo,
  accion,
  className = "",
  refTitulo,
}: {
  children: ReactNode;
  titulo?: string;
  accion?: ReactNode;
  className?: string;
  /** Para llevar el foco al título, por ejemplo cuando desaparece lo que lo tenía. */
  refTitulo?: Ref<HTMLHeadingElement>;
}) {
  const conEncabezado = Boolean(titulo || accion);
  // Tarjeta del estilo agrupado de Apple: blanca sobre el gris de la ventana, sin
  // borde y sin línea bajo el título. Lo que la separa es el tono; el título se
  // separa del contenido por espacio, no por una raya.
  return (
    <section className={`rounded-xl bg-superficie shadow-tarjeta ${className}`}>
      {conEncabezado && (
        <header className="flex items-center justify-between gap-4 px-5 pt-4">
          {titulo ? (
            <h2
              ref={refTitulo}
              tabIndex={refTitulo ? -1 : undefined}
              className="text-base font-semibold"
            >
              {titulo}
            </h2>
          ) : (
            <span />
          )}
          {accion}
        </header>
      )}
      <div className={conEncabezado ? "px-5 pb-5 pt-3" : "p-5"}>{children}</div>
    </section>
  );
}

export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
}: {
  titulo: string;
  /** Texto, o texto con un enlace en línea hacia una pantalla hermana. */
  descripcion?: ReactNode;
  acciones?: ReactNode;
}) {
  return (
    // Título grande a la manera de Apple: negrita, interletraje cerrado —lo pone
    // el tema por tamaño— e interlineado apretado, porque a 30 px el de la letra
    // de lectura deja el título flotando lejos de su descripción.
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {/* Recibe el foco al cambiar de pantalla, para que el lector la anuncie. */}
        <h1 tabIndex={-1} className="text-3xl font-bold leading-tight">
          {titulo}
        </h1>
        {descripcion && <p className="mt-1.5 text-sm text-suave">{descripcion}</p>}
      </div>
      {acciones && <div className="flex flex-wrap gap-2">{acciones}</div>}
    </header>
  );
}

// ----------------------------------------------------------------------- botones

type VarianteBoton = "principal" | "secundario" | "peligro" | "discreto" | "borrar";

/*
  Los cuatro estilos de botón de Apple:

  - principal: relleno del acento. Uno por pantalla o por diálogo, para lo que se
    viene a hacer. `acento-relleno` y no `acento`, porque en oscuro el azul de
    texto es claro y el blanco encima ya no se lee.
  - secundario: relleno gris, sin borde. En Apple un botón no lleva contorno; lo
    delimita su propio relleno.
  - peligro: rojo sobre tinte rojo, no un bloque rojo con letra blanca. Es como
    marca Apple una acción destructiva, y deja el relleno fuerte para lo que se
    confirma al final.
  - discreto: solo texto, como los botones sin borde de las barras de macOS.
  - borrar: texto rojo sin relleno, para el «Eliminar» de cada renglón de una
    lista. Repetido renglón tras renglón, un relleno rojo convertía lo
    destructivo en lo más llamativo de la pantalla.

  Al pasar el ratón se oscurece un poco en vez de aclararse: aclarar el azul le
  bajaba el contraste al texto blanco.
*/
const ESTILOS_BOTON: Record<VarianteBoton, string> = {
  principal: "bg-acento-relleno font-semibold text-white hover:brightness-95",
  secundario: "bg-control text-texto hover:bg-control-intenso",
  peligro: "bg-negativo-suave font-semibold text-negativo hover:brightness-95",
  discreto: "text-suave hover:bg-control hover:text-texto",
  borrar: "text-negativo hover:bg-negativo-suave",
};

/**
 * Las clases de un botón, para lo que tiene que verse como botón sin serlo: un
 * enlace de navegación como «Volver a tarjetas». Meter un `<button>` dentro de
 * un `<a>` es HTML inválido y dejaba dos paradas de Tab para una sola acción.
 */
export function clasesBoton(variante: VarianteBoton = "secundario"): string {
  return `pulsable inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${ESTILOS_BOTON[variante]}`;
}

interface PropiedadesBoton
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  children: ReactNode;
  variante?: VarianteBoton;
  tipo?: "button" | "submit";
  deshabilitado?: boolean;
}

export function Boton({
  children,
  variante = "secundario",
  tipo = "button",
  deshabilitado = false,
  className = "",
  ...resto
}: PropiedadesBoton) {
  return (
    <button
      type={tipo}
      disabled={deshabilitado}
      // `pulsable` es lo que hace que el botón acuse recibo al apoyar el dedo y no
      // al soltarlo; está definido una sola vez en estilos.css para que el tacto
      // de toda la aplicación se cambie desde un lugar.
      className={`${clasesBoton(variante)} ${className}`}
      {...resto}
    >
      {children}
    </button>
  );
}

// --------------------------------------------------------------------- insignias

type TonoInsignia = "neutro" | "positivo" | "atencion" | "negativo" | "acento";

// La neutra lleva el texto principal y no el gris secundario: sobre su propio
// relleno gris, el secundario daba 4.1:1 en claro, por debajo del 4.5 mínimo.
const ESTILOS_INSIGNIA: Record<TonoInsignia, string> = {
  neutro: "bg-control text-texto",
  positivo: "bg-positivo-suave text-positivo",
  atencion: "bg-atencion-suave text-atencion",
  negativo: "bg-negativo-suave text-negativo",
  acento: "bg-acento-suave text-acento",
};

export function Insignia({
  children,
  tono = "neutro",
  color,
}: {
  children: ReactNode;
  tono?: TonoInsignia;
  color?: string;
}) {
  if (color) {
    // El texto va en el color base del tema, no en el de la etiqueta: varios de
    // los colores disponibles no alcanzan contraste 4.5:1 sobre su propio tinte.
    // El color identifica mediante el punto y el borde, que no cargan texto.
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium text-texto"
        style={{ backgroundColor: `${color}14`, borderColor: `${color}66` }}
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        {children}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ESTILOS_INSIGNIA[tono]}`}
    >
      {children}
    </span>
  );
}

// ------------------------------------------------------------------- indicadores

export function BarraProgreso({
  porcentaje,
  color,
  altura = "h-1.5",
  etiqueta,
}: {
  porcentaje: number;
  color: string;
  altura?: string;
  /** De qué es el avance: «Uso de la línea de Tarjeta Ejemplo». Sin él, el
   *  lector solo dice «barra de progreso, 61». */
  etiqueta?: string;
}) {
  const fraccion = Math.min(100, Math.max(0, porcentaje)) / 100;
  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-control ${altura}`}
      role="progressbar"
      aria-label={etiqueta}
      aria-valuenow={Math.round(porcentaje)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      {/* Se desliza en vez de cambiar el ancho: `transform` no recalcula la
          disposición en cada cuadro. Y se desplaza en vez de escalarse para que
          el extremo redondeado no se aplaste cuando el avance es poco. */}
      <div
        className="h-full w-full rounded-full transition-transform duration-300 ease-entrada"
        style={{ transform: `translateX(${(fraccion - 1) * 100}%)`, backgroundColor: color }}
      />
    </div>
  );
}

export function Cifra({
  monto,
  tamanio = "text-2xl",
  colorearSigno = false,
}: {
  monto: number;
  tamanio?: string;
  colorearSigno?: boolean;
}) {
  const color = !colorearSigno ? "" : monto < 0 ? "text-negativo" : "text-positivo";
  return (
    <span className={`cifra font-semibold ${tamanio} ${color}`}>
      {formatearMoneda(monto)}
    </span>
  );
}

export function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-suave">{etiqueta}</dt>
      <dd className="mt-0.5 text-sm font-medium">{children}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------- estados

/**
 * Lo que tarda en aparecer el indicador, en milisegundos. Con el servidor en el
 * mismo equipo casi todo responde antes: mostrarlo de inmediato era un parpadeo
 * de un cuadro o dos en cada pantalla, que se lee como un fallo. Apple tampoco
 * enseña una rueda para lo que no se hace esperar.
 */
export const RETRASO_CARGA = 300;

/**
 * Si la carga pasa de esto, lo más probable es que el servidor estuviera
 * apagado y esté arrancando: se dice, para que no parezca que se trabó.
 */
export const RETRASO_DESPERTAR = 4000;

export function EstadoCarga({ texto = "Cargando…" }: { texto?: string }) {
  const [visible, setVisible] = useState(false);
  const [despertando, setDespertando] = useState(false);
  useEffect(() => {
    const aparecer = setTimeout(() => setVisible(true), RETRASO_CARGA);
    const despertar = setTimeout(() => setDespertando(true), RETRASO_DESPERTAR);
    return () => {
      clearTimeout(aparecer);
      clearTimeout(despertar);
    };
  }, []);

  let anuncio = "";
  if (visible) anuncio = despertando ? "Despertando el servidor…" : texto;

  // Mientras espera ocupa su sitio, transparente: si el contenido entrara a
  // empujones cuando el indicador por fin aparece, saltaría la página. La región
  // `status` existe desde el principio y recibe el texto al mostrarse, que es
  // cuando un lector de pantalla lo anuncia.
  return (
    <div
      className={`flex items-center justify-center gap-3 py-10 text-sm text-suave transition-opacity duration-200 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-control-intenso border-t-suave"
      />
      <span role="status">{anuncio}</span>
    </div>
  );
}

export function EstadoVacio({
  titulo,
  descripcion,
  accion,
  seccion,
}: {
  titulo: string;
  descripcion?: string;
  accion?: ReactNode;
  /**
   * La ruta de la sección de la que se habla, si no es la de la pantalla: en el
   * Panel, «Sin metas activas» lleva el símbolo de Metas y no el del Panel.
   */
  seccion?: string;
}) {
  // El estado vacío de Apple: un símbolo grande y apagado, un título con peso y
  // una línea que dice qué hacer. El símbolo es el de la sección, como en el
  // menú: una bandeja genérica repetida en trece pantallas no decía nada. Es
  // decorativo; lo que informa es el texto, así que no se anuncia.
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      <SimboloDeSeccion seccion={seccion} />
      <p className="text-base font-semibold">{titulo}</p>
      {descripcion && <p className="max-w-md text-sm text-suave">{descripcion}</p>}
      {accion && <div className="mt-2">{accion}</div>}
    </div>
  );
}

const CLASES_SIMBOLO_VACIO = "mb-1 h-9 w-9 text-suave opacity-60";

function SimboloDeSeccion({ seccion }: { seccion?: string }) {
  // Fuera del enrutador —un componente probado suelto— no hay ruta que mirar.
  // Son dos componentes y no un `if` alrededor de `useLocation`, porque un hook
  // no puede llamarse a veces sí y a veces no.
  const enRouter = useInRouterContext();
  if (seccion === undefined && enRouter) return <SimboloDeRutaActual />;
  const Icono = (seccion && seccionDeRuta(seccion)?.Icono) || Inbox;
  return <Icono aria-hidden="true" className={CLASES_SIMBOLO_VACIO} strokeWidth={1.5} />;
}

function SimboloDeRutaActual() {
  const Icono = seccionDeRuta(useLocation().pathname)?.Icono ?? Inbox;
  return <Icono aria-hidden="true" className={CLASES_SIMBOLO_VACIO} strokeWidth={1.5} />;
}

/**
 * Un valor que se olvida solo al cabo de unos segundos: lo recién guardado, para
 * avisar de ello mientras todavía importa. Cada valor nuevo reinicia la cuenta.
 */
export function useTemporal<T>(duracion = 6000) {
  const [valor, setValor] = useState<T | null>(null);
  useEffect(() => {
    if (valor === null) return;
    const temporizador = setTimeout(() => setValor(null), duracion);
    return () => clearTimeout(temporizador);
  }, [valor, duracion]);
  return [valor, setValor] as const;
}

/**
 * Confirma que algo se guardó, solo donde no se ve el resultado.
 *
 * Apple casi nunca confirma un guardado: el elemento nuevo en la lista ya es la
 * confirmación. Esto es para cuando no lo hay —un gasto que cae fuera de los
 * filtros, unos umbrales que no cambian nada a la vista— y el usuario se
 * quedaría preguntándose si de verdad se guardó.
 *
 * La región existe siempre, vacía, para que el lector de pantalla anuncie el
 * mensaje cuando llega.
 */
export function AvisoGuardado({
  mensaje,
  className = "",
}: {
  mensaje: ReactNode;
  className?: string;
}) {
  return (
    <p role="status" className={mensaje ? `flex items-start gap-1.5 text-sm text-positivo ${className}` : ""}>
      {mensaje && (
        <>
          <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.5} />
          <span>{mensaje}</span>
        </>
      )}
    </p>
  );
}

export function MensajeError({ error }: { error: unknown }) {
  const mensaje = error instanceof Error ? error.message : "Ocurrió un error inesperado. Intenta de nuevo.";
  return (
    <div
      role="alert"
      className="rounded-xl bg-negativo-suave px-4 py-3 text-sm font-medium text-negativo"
    >
      {mensaje}
    </div>
  );
}

/**
 * Aviso de que una consulta de apoyo falló.
 *
 * `EstadoConsulta` sustituye el contenido, y eso no sirve para lo que solo llena un
 * desplegable o una vista previa: el formulario debe seguir en pie. Pero fallar en
 * silencio es peor, porque un selector vacío parece «no tienes ninguna» en vez de
 * «no se pudo consultar». Esto ocupa una línea y dice cuál de las dos cosas pasa.
 */
export function AvisoDeApoyo({
  consultas,
  queNoSeCargo,
  singular = false,
}: {
  consultas: { isError: boolean; error: unknown }[];
  /** Qué quedó sin cargar, en plural: «las tarjetas y las etiquetas». */
  queNoSeCargo: string;
  /** Si lo que no cargó va en singular («lo gastado este mes»): «No se pudo cargar». */
  singular?: boolean;
}) {
  const fallida = consultas.find((c) => c.isError);
  if (!fallida) return null;
  const detalle = fallida.error instanceof Error ? fallida.error.message : "";
  return (
    <p role="alert" className="mt-2 text-xs text-negativo">
      {singular ? "No se pudo cargar" : "No se pudieron cargar"} {queNoSeCargo}. {detalle}
    </p>
  );
}

/**
 * Los tres estados de una consulta, resueltos en un solo lugar.
 *
 * Escribirlos sueltos en cada pantalla hacía que se olvidara el de error, y un
 * panel que falla en silencio se ve idéntico a uno sin datos: el usuario cree que
 * no tiene movimientos cuando en realidad la consulta reventó.
 *
 * Los hijos son una función a propósito. Así solo se evalúan cuando hay datos, y
 * dentro `datos` ya no es opcional: no hace falta el `?? []` ni comprobar de nuevo.
 */
export function EstadoConsulta<T>({
  consulta,
  children,
  vacio,
  estaVacio,
  textoCarga,
}: {
  consulta: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    data: T | undefined;
    /** Con él, el error ofrece «Reintentar». La consulta de TanStack ya lo trae. */
    refetch?: () => unknown;
  };
  children: (datos: T) => ReactNode;
  vacio?: ReactNode;
  estaVacio?: (datos: T) => boolean;
  textoCarga?: string;
}) {
  if (consulta.isPending) return <EstadoCarga texto={textoCarga} />;
  if (consulta.isError) {
    const { refetch } = consulta;
    return (
      <div className="grid justify-items-start gap-3">
        <MensajeError error={consulta.error} />
        {refetch && <Boton onClick={() => void refetch()}>Intentar de nuevo</Boton>}
      </div>
    );
  }
  if (consulta.data === undefined) return null;
  if (vacio !== undefined && estaVacio?.(consulta.data)) return <>{vacio}</>;
  return <>{children(consulta.data)}</>;
}

// ----------------------------------------------------------------- formularios

export function Campo({
  etiqueta,
  children,
  ayuda,
  requerido = false,
  agrupa = false,
  error,
  mostrarAviso = false,
}: {
  etiqueta: string;
  children: ReactNode;
  ayuda?: string;
  requerido?: boolean;
  /**
   * Para un grupo de botones —un control segmentado— en vez de un campo nativo.
   *
   * Un `<label>` reenvía el clic de su texto al primer control que contiene: con
   * un grupo de botones dentro, pulsar la etiqueta elegía siempre la primera
   * opción. Aquí se pinta un `<div>`, y el grupo lleva su propio nombre accesible.
   */
  agrupa?: boolean;
  /**
   * Qué le falta al valor, o `null` si está bien. Se muestra bajo el campo
   * cuando el usuario sale de él, no mientras escribe: regañar por un monto a
   * medio teclear es ruido.
   *
   * Es la otra mitad del botón «Guardar» deshabilitado. Deshabilitarlo sin decir
   * por qué dejaba al usuario revisando el formulario entero a ojo.
   */
  error?: string | null;
  /**
   * Muestra el aviso aunque el usuario no haya salido del campo: en un
   * formulario que se envía con Enter —entrar, definir una contraseña— el aviso
   * tiene que verse al intentarlo.
   */
  mostrarAviso?: boolean;
}) {
  const Contenedor = agrupa ? "div" : "label";
  const contenedor = useRef<HTMLDivElement & HTMLLabelElement>(null);
  const idAviso = useId();
  const [salio, setSalio] = useState(false);
  const aviso = (salio || mostrarAviso) && error ? error : null;
  const participa = error !== undefined;

  // El control es de quien lo usa —un `<input>`, un `CampoMonto`, un
  // `<select>`— y no hay una sola forma de pasarle props. Las dos marcas de
  // accesibilidad se ponen sobre el DOM, que es lo que todos tienen en común.
  useEffect(() => {
    if (!participa) return;
    const control = contenedor.current?.querySelector<HTMLElement>(
      "input, select, textarea, [role=radiogroup]",
    );
    if (!control) return;
    if (aviso) {
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", idAviso);
    } else {
      control.removeAttribute("aria-invalid");
      control.removeAttribute("aria-describedby");
    }
  }, [aviso, idAviso, participa]);

  return (
    <Contenedor
      ref={contenedor}
      className="block"
      onBlur={participa ? () => setSalio(true) : undefined}
    >
      <span className="mb-1 block text-xs font-medium text-suave">
        {etiqueta}
        {requerido && <span className="ml-0.5 text-negativo">*</span>}
      </span>
      {children}
      {/* La región existe desde el principio, vacía: un lector de pantalla solo
          anuncia los cambios de una región que ya estaba ahí. */}
      {participa && (
        <span id={idAviso} aria-live="polite" className="block text-xs text-negativo">
          {aviso && <span className="mt-1 block">{aviso}</span>}
        </span>
      )}
      {ayuda && <span className="mt-1 block text-xs text-suave">{ayuda}</span>}
    </Contenedor>
  );
}

/** Los avisos de `Campo`, redactados una vez para que digan lo mismo en todas partes. */
export const AVISOS = {
  texto: (que: string) => `Escribe ${que}.`,
  monto: "Escribe un monto mayor que cero.",
  dia: "Elige un día del 1 al 31.",
  fecha: "Elige una fecha.",
  tarjeta: "Elige una tarjeta.",
  diaRepetido: "Tiene que ser distinto del primero.",
} as const;

/** El aviso de un texto obligatorio, o `null` si ya tiene algo. */
export function avisoTexto(valor: string, que: string): string | null {
  return valor.trim() === "" ? AVISOS.texto(que) : null;
}

/** El aviso de un monto obligatorio, o `null` si es mayor que cero. */
export function avisoMonto(centavos: number | null): string | null {
  return centavos === null || centavos <= 0 ? AVISOS.monto : null;
}

/** El aviso de un día del mes, o `null` si está entre 1 y 31. */
export function avisoDia(dia: number): string | null {
  return Number.isInteger(dia) && dia >= 1 && dia <= 31 ? null : AVISOS.dia;
}

// El campo lleva el relleno gris de Apple, más oscuro que la tarjeta que lo rodea:
// un campo es algo que recibe contenido, y hundirlo lo dice sin un borde grueso.
// Conserva un filo fino porque en una aplicación de captura hay que ver dónde
// empieza cada campo sin pasar el ratón por encima.
//
// Al enfocarse no se pinta el borde de azul: el anillo de `:focus-visible` ya lo
// marca, y los dos juntos dibujaban una doble raya.
//
// Con `aria-invalid` el filo pasa a rojo: así el campo con problema se ve, y no
// solo se lee en el aviso de abajo.
export const CLASES_ENTRADA =
  "w-full rounded-lg border border-borde bg-control px-3 py-2 text-sm outline-none transition-colors placeholder:text-suave aria-[invalid=true]:border-negativo";
