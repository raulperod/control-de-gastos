/**
 * Estructura general: las pantallas de sesión por su lado y, con la sesión
 * abierta, la navegación lateral y el área de contenido.
 */

import { LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

import { alSesionExpirada } from "./api/cliente";
import { BotonFlotanteNuevoGasto } from "./componentes/comunes/BotonFlotanteNuevoGasto";
import { PreguntaDesbloqueo } from "./componentes/PreguntaDesbloqueo";
import { DialogoConfirmacion, ProveedorModales } from "./componentes/comunes/Modal";
import { MarcaConNombre } from "./componentes/comunes/MarcaAplicacion";
import { RutaProtegida } from "./componentes/comunes/RutaProtegida";
import Ajustes from "./paginas/Ajustes";
import CodigoVerificacion from "./paginas/CodigoVerificacion";
import Conectar from "./paginas/Conectar";
import ConfigurarVerificacion from "./paginas/ConfigurarVerificacion";
import Creditos from "./paginas/Creditos";
import Cuentas from "./paginas/Cuentas";
import DefinirContrasena from "./paginas/DefinirContrasena";
import Desbloquear from "./paginas/Desbloquear";
import DetalleTarjeta from "./paginas/DetalleTarjeta";
import Gastos from "./paginas/Gastos";
import IniciarSesion from "./paginas/IniciarSesion";
import Ingresos from "./paginas/Ingresos";
import Metas from "./paginas/Metas";
import Msi from "./paginas/Msi";
import Panel from "./paginas/Panel";
import Presupuestos from "./paginas/Presupuestos";
import RecuperarContrasena from "./paginas/RecuperarContrasena";
import Recurrentes from "./paginas/Recurrentes";
import Proyeccion from "./paginas/Proyeccion";
import Tarjetas from "./paginas/Tarjetas";
import { useSesion } from "./sesion/contextoSesion";
import { aplazarExpulsion } from "./sesion/esperaDeExpulsion";
import {
  esRutaDeSesion,
  RUTA_DEFINIR_CONTRASENA,
  RUTA_INICIAR_SESION,
  RUTA_RECUPERAR_CONTRASENA,
  rutaParaIniciarSesion,
} from "./sesion/rutas";
import { GRUPOS_DE_SECCIONES, SECCIONES } from "./utilidades/secciones";

const NOMBRE_APLICACION = "Control de Gastos";
const RUTA_CONECTAR = "/conectar";
const ID_CONTENIDO = "contenido";

const PANTALLAS_DE_SESION: Record<string, string> = {
  [RUTA_INICIAR_SESION]: "Iniciar sesión",
  [RUTA_RECUPERAR_CONTRASENA]: "Recuperar contraseña",
  [RUTA_DEFINIR_CONTRASENA]: "Define tu contraseña",
};

/** El nombre de la pantalla para la pestaña del navegador. */
function nombreDePantalla(ruta: string): string | undefined {
  if (ruta.startsWith("/tarjetas/")) return "Tarjeta";
  if (ruta === RUTA_CONECTAR) return "Conectar una app";
  if (ruta in PANTALLAS_DE_SESION) return PANTALLAS_DE_SESION[ruta];
  return SECCIONES.find((seccion) => seccion.ruta === ruta)?.texto;
}

/**
 * Lo que el navegador hace solo al cargar una página y una aplicación de una
 * sola página tiene que hacer a mano: poner el título de la pestaña y llevar el
 * foco al principio del contenido nuevo.
 *
 * Sin lo segundo, al elegir una sección el foco se quedaba en el menú: el lector
 * de pantalla no anunciaba nada y el teclado seguía recorriendo el menú como si
 * la pantalla no hubiera cambiado.
 */
function useCambioDePantalla() {
  const { pathname } = useLocation();
  const anterior = useRef<string | null>(null);

  useEffect(() => {
    const nombre = nombreDePantalla(pathname);
    document.title = nombre ? `${nombre} · ${NOMBRE_APLICACION}` : NOMBRE_APLICACION;

    // Al abrir la aplicación no se mueve nada: el foco ya está al principio. Se
    // compara con la ruta anterior y no con una bandera de «primera vez» porque
    // el modo estricto de React corre el efecto dos veces al montar.
    const cambio = anterior.current !== null && anterior.current !== pathname;
    anterior.current = pathname;
    if (!cambio) return;

    // Al título si ya está pintado; si la pantalla todavía carga, al contenido.
    const destino =
      document.querySelector<HTMLElement>("main h1") ?? document.getElementById(ID_CONTENIDO);
    destino?.focus();
  }, [pathname]);

  // En ventana angosta el menú es una tira de doce píldoras que se desplaza de
  // lado. La de la sección actual podía quedar fuera de la vista —Ajustes, al
  // final— y no se sabía dónde se estaba.
  useEffect(() => {
    document
      .querySelector<HTMLElement>('[data-menu="compacto"] [aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);
}

/**
 * «N» abre un gasto nuevo desde cualquier pantalla: capturar un gasto es lo que
 * más se hace, y llegar a él costaba ir a Gastos y buscar el botón. Una sola
 * tecla, sin modificadores, como los atajos de una letra de Mail: Ctrl+N ya es
 * «ventana nueva» del navegador. No actúa mientras se escribe en un campo ni
 * con una ventana abierta.
 *
 * Desde Gastos se conservan sus filtros, que viven en la URL.
 */
function useAtajoNuevoGasto() {
  const navegar = useNavigate();
  const actual = useLocation();
  const ubicacion = useRef(actual);
  ubicacion.current = actual;
  useEffect(() => {
    const alPresionar = (evento: KeyboardEvent) => {
      if (evento.key.toLowerCase() !== "n") return;
      if (evento.ctrlKey || evento.metaKey || evento.altKey || evento.repeat) return;
      const destino = evento.target as HTMLElement | null;
      if (destino?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector('[role="dialog"]')) return;
      evento.preventDefault();
      const { pathname, search } = ubicacion.current;
      const parametros = new URLSearchParams(pathname.replace(/\/+$/, "") === "/gastos" ? search : "");
      parametros.set("nuevo", "");
      navegar(`/gastos?${parametros}`);
    };
    document.addEventListener("keydown", alPresionar);
    return () => document.removeEventListener("keydown", alPresionar);
  }, [navegar]);
}

/**
 * Una respuesta 401 dice que el servidor ya no acepta la sesión: se olvida en
 * este navegador y se lleva a la persona a entrar de nuevo, con aviso y con la
 * pantalla en que estaba para regresar a ella.
 *
 * Con un formulario a medio llenar la expulsión espera: el modal lo avisa y
 * expulsa cuando la persona pulsa «Entrar de nuevo».
 *
 * Se registra una sola vez y lee lo último por referencia: registrarse de nuevo
 * en cada navegación reiniciaría la cuenta de avisos del cliente.
 */
function useAvisoDeSesionExpirada() {
  const navegar = useNavigate();
  const ubicacion = useLocation();
  const { cerrarSesion } = useSesion();
  const actual = useRef({ navegar, ubicacion, cerrarSesion });
  useEffect(() => {
    actual.current = { navegar, ubicacion, cerrarSesion };
  });

  useEffect(
    () =>
      alSesionExpirada(() => {
        if (esRutaDeSesion(actual.current.ubicacion.pathname)) return;
        const expulsar = () => {
          // Se lee al pulsar y no al vencer: la ruta de regreso es la de ese momento.
          const { navegar, ubicacion, cerrarSesion } = actual.current;
          // Navegar y olvidar la sesión en el mismo turno: el árbol que el
          // proveedor vuelve a montar nace ya en la pantalla de entrada.
          navegar(rutaParaIniciarSesion(ubicacion.pathname + ubicacion.search, "expirada"), {
            replace: true,
          });
          void cerrarSesion();
        };
        if (!aplazarExpulsion(expulsar)) expulsar();
      }),
    [],
  );
}

export default function App() {
  useCambioDePantalla();
  useAvisoDeSesionExpirada();
  const sesion = useSesion();
  const { enlace } = sesion;
  const { pathname } = useLocation();

  // La sesión guardada está cifrada: ninguna otra regla aplica hasta abrirla.
  if (sesion.estado === "bloqueada") return <Desbloquear />;

  // Quien llega desde una invitación o una recuperación define su contraseña
  // antes que nada. Las invitaciones del tablero de Supabase abren la raíz, no
  // `/definir-contrasena`, así que esto se mira en cualquier ruta.
  if (enlace && !esRutaDeSesion(pathname)) {
    return <Navigate to={RUTA_DEFINIR_CONTRASENA} replace />;
  }

  // Con la contraseña puesta pero sin el código, el servidor rechaza todo: en
  // cualquier ruta se pide el segundo paso, sin cambiar la dirección para que al
  // completarlo se siga adonde se iba. Recuperar la contraseña no abre la puerta.
  // Quien ya tiene dispositivo verifica antes de definirla, porque Supabase no
  // cambia la contraseña de una cuenta protegida sin el código; el enlace queda
  // guardado y, con la sesión completa, la regla de arriba lleva a definirla.
  // Sin dispositivo, la contraseña va primero: ahí Supabase sí la cambia.
  if (
    sesion.estado === "falta_segundo_paso" &&
    (sesion.paso === "verificar" || !(enlace && pathname === RUTA_DEFINIR_CONTRASENA))
  ) {
    return sesion.paso === "verificar" ? <CodigoVerificacion /> : <ConfigurarVerificacion />;
  }

  return (
    <Routes>
      <Route path={RUTA_INICIAR_SESION} element={<IniciarSesion />} />
      <Route path={RUTA_RECUPERAR_CONTRASENA} element={<RecuperarContrasena />} />
      <Route path={RUTA_DEFINIR_CONTRASENA} element={<DefinirContrasena />} />
      {/* Sin el menú: se llega desde otra app y solo hay una decisión que tomar. */}
      <Route
        path={RUTA_CONECTAR}
        element={
          <RutaProtegida>
            <Conectar />
          </RutaProtegida>
        }
      />
      <Route
        element={
          <RutaProtegida>
            <Marco />
          </RutaProtegida>
        }
      >
        <Route path="/" element={<Panel />} />
        <Route path="/gastos" element={<Gastos />} />
        <Route path="/ingresos" element={<Ingresos />} />
        <Route path="/tarjetas" element={<Tarjetas />} />
        <Route path="/tarjetas/:id" element={<DetalleTarjeta />} />
        <Route path="/msi" element={<Msi />} />
        <Route path="/creditos" element={<Creditos />} />
        <Route path="/cuentas" element={<Cuentas />} />
        <Route path="/ahorro" element={<Navigate to="/cuentas" replace />} />
        <Route path="/recurrentes" element={<Recurrentes />} />
        <Route path="/proyeccion" element={<Proyeccion />} />
        <Route path="/simulador" element={<Navigate to="/proyeccion" replace />} />
        <Route path="/presupuestos" element={<Presupuestos />} />
        <Route path="/metas" element={<Metas />} />
        <Route path="/ajustes" element={<Ajustes />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** La barra lateral, el menú compacto y el contenido: lo que se ve con sesión. */
function Marco() {
  useAtajoNuevoGasto();
  const sesion = useSesion();
  const navegar = useNavigate();
  const { pathname } = useLocation();
  const correo = sesion.estado === "con_sesion" ? sesion.correo : "";

  // El botón vive junto a las secciones del menú compacto: un toque de más en el
  // teléfono no debe sacar a nadie, y volver a entrar pide contraseña y código.
  const [confirmandoSalida, setConfirmandoSalida] = useState(false);

  // Navegar y cerrar en el mismo turno: el proveedor olvida la sesión sin
  // esperar a Supabase y React pinta los dos cambios juntos. Así la pantalla de
  // entrada no recibe un `volver` con la ruta de quien acaba de salir.
  const salir = () => {
    setConfirmandoSalida(false);
    navegar(RUTA_INICIAR_SESION, { replace: true });
    void sesion.cerrarSesion();
  };

  return (
    <ProveedorModales>
    <PreguntaDesbloqueo />
    <DialogoConfirmacion
      abierto={confirmandoSalida}
      titulo="¿Cerrar sesión?"
      mensaje={`Saldrás de ${correo} en este equipo. Para volver a entrar necesitarás tu contraseña y el código de tu app autenticadora.`}
      textoConfirmar="Cerrar sesión"
      peligroso={false}
      onConfirmar={salir}
      onCancelar={() => setConfirmandoSalida(false)}
    />
    <div className="flex min-h-screen">
      {/* Doce secciones son doce pulsaciones de Tab antes de llegar a la
          pantalla. Este enlace es la primera parada y solo se ve al recibirla. */}
      <a
        href={`#${ID_CONTENIDO}`}
        onClick={(evento) => {
          // El `#` en la dirección solo desplaza la ventana; el foco hay que
          // moverlo a mano para que el siguiente Tab siga desde el contenido.
          evento.preventDefault();
          document.getElementById(ID_CONTENIDO)?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-elevada focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-acento focus:shadow-flotante"
      >
        Saltar al contenido
      </a>

      <nav
        aria-label="Secciones de la aplicación"
        // Pegada al borde superior y con su propio desplazamiento: en Créditos o
        // MSI la página mide varias pantallas, y con el menú subiéndose junto al
        // contenido no quedaba forma de saltar a otra sección sin volver arriba.
        className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto border-r border-borde-suave bg-superficie md:flex"
      >
        <div className="px-5 pb-4 pt-6">
          <MarcaConNombre />
        </div>

        <div className="flex flex-1 flex-col px-3">
          {GRUPOS_DE_SECCIONES.map((grupo, indice) => {
            const idTitulo = grupo.titulo ? `grupo-nav-${indice}` : undefined;
            const esUltimo = indice === GRUPOS_DE_SECCIONES.length - 1;
            return (
              <div
                key={grupo.titulo ?? grupo.secciones[0].ruta}
                role={grupo.titulo ? "group" : undefined}
                aria-labelledby={idTitulo}
                // Ajustes va al final y separado: no es parte de ningún flujo.
                className={`${grupo.titulo ? "mt-4" : ""} ${esUltimo ? "mt-auto pt-4" : ""}`}
              >
                {grupo.titulo && (
                  <p id={idTitulo} className="px-2 pb-1 text-xs font-medium text-suave">
                    {grupo.titulo}
                  </p>
                )}
                <ul className="flex flex-col gap-px">
                  {grupo.secciones.map(({ ruta, texto, Icono, color }) => (
                    <li key={ruta}>
                      <NavLink
                        to={ruta}
                        end={ruta === "/"}
                        // La fila elegida va en gris y no en el acento: el cuadro de
                        // color de la sección ya lleva el color, y un relleno azul detrás
                        // del icono azul del Panel se lo comía.
                        className={({ isActive }) =>
                          `pulsable flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm ${
                            isActive
                              ? "bg-control-intenso font-semibold text-texto"
                              : "font-medium text-texto hover:bg-control"
                          }`
                        }
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
                          style={{ backgroundColor: color }}
                        >
                          <Icono className="h-3.5 w-3.5" strokeWidth={2.5} />
                        </span>
                        {texto}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        <div className="px-3 pb-4 pt-3">
          {/* `title` porque un correo largo se corta con puntos suspensivos. */}
          <p className="truncate px-2 text-xs text-suave" title={correo}>
            {correo}
          </p>
          <button
            type="button"
            onClick={() => setConfirmandoSalida(true)}
            className="pulsable mt-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium text-texto hover:bg-control"
          >
            <LogOut aria-hidden="true" className="h-4 w-4 text-suave" strokeWidth={2.25} />
            Cerrar sesión
          </button>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Navegación compacta para ventanas angostas */}
        <nav
          aria-label="Secciones de la aplicación"
          // Traslúcida y fija: el contenido pasa por debajo en vez de chocar con
          // una franja opaca. La línea es la más suave del tema y solo está para
          // que la separación sobreviva cuando el sistema pide menos transparencia
          // y el material se vuelve sólido.
          data-menu="compacto"
          className="material-flotante sticky top-0 z-40 flex gap-1 overflow-x-auto border-b border-borde-suave px-3 py-2 md:hidden"
        >
          {SECCIONES.map((seccion) => (
            <NavLink
              key={seccion.ruta}
              to={seccion.ruta}
              end={seccion.ruta === "/"}
              className={({ isActive }) =>
                `pulsable whitespace-nowrap rounded-full px-3 py-1.5 text-xs ${
                  isActive
                    ? "bg-control-intenso font-semibold text-texto"
                    : "font-medium text-texto hover:bg-control"
                }`
              }
            >
              {seccion.texto}
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => setConfirmandoSalida(true)}
            className="pulsable whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium text-texto hover:bg-control"
          >
            Cerrar sesión
          </button>
        </nav>

        {/* El tope crece por tramos en vez de soltarse: en 1080p el contenido
            llena la pantalla, y en un ultrapanorámico se ensancha hasta donde
            sigue siendo cómodo leer, dejando margen a los lados a propósito. */}
        <main
          id={ID_CONTENIDO}
          tabIndex={-1}
          className="mx-auto w-full max-w-[1600px] flex-1 px-5 py-6 pb-24 md:px-8 md:py-8 3xl:max-w-[2000px] 4xl:max-w-[2300px]"
        >
          <Outlet />
        </main>
      </div>

      {/* En Gastos el botón lo pinta la propia pantalla: abre el formulario sin
          navegar. */}
      {pathname.replace(/\/+$/, "") !== "/gastos" && <BotonFlotanteNuevoGasto />}
    </div>
    </ProveedorModales>
  );
}
