/** Las secciones de la aplicación: ruta, nombre, símbolo y color. */

import {
  ArrowDown,
  ArrowUp,
  CalendarRange,
  ChartLine,
  ChartPie,
  CreditCard,
  Landmark,
  LayoutGrid,
  Repeat,
  Settings,
  Target,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { COLOR_SECCION } from "./colores";

export interface Seccion {
  ruta: string;
  texto: string;
  Icono: LucideIcon;
  color: string;
}

/*
  Cada sección con su símbolo y su color, como en los Ajustes de macOS. El color
  sale de `COLOR_SECCION` y es identidad, no estado: el nombre es lo que se lee.
  SF Symbols no se puede usar fuera de equipos Apple; Lucide es la alternativa
  libre de trazo redondeado que más se le parece.
*/
const PANEL: Seccion = { ruta: "/", texto: "Panel", Icono: LayoutGrid, color: COLOR_SECCION.panel };
const AJUSTES: Seccion = { ruta: "/ajustes", texto: "Ajustes", Icono: Settings, color: COLOR_SECCION.ajustes };

export interface GrupoDeSecciones {
  /** Los grupos sin título (Panel y Ajustes) se pintan sin encabezado. */
  titulo: string | null;
  secciones: Seccion[];
}

/** El orden de la barra lateral: por lo que la persona viene a hacer. */
export const GRUPOS_DE_SECCIONES: GrupoDeSecciones[] = [
  { titulo: null, secciones: [PANEL] },
  {
    titulo: "Día a día",
    secciones: [
      { ruta: "/cuentas", texto: "Cuentas", Icono: Wallet, color: COLOR_SECCION.cuentas },
      { ruta: "/gastos", texto: "Gastos", Icono: ArrowDown, color: COLOR_SECCION.gastos },
      { ruta: "/ingresos", texto: "Ingresos", Icono: ArrowUp, color: COLOR_SECCION.ingresos },
      { ruta: "/recurrentes", texto: "Fijos y nómina", Icono: Repeat, color: COLOR_SECCION.recurrentes },
    ],
  },
  {
    titulo: "Deudas",
    secciones: [
      { ruta: "/tarjetas", texto: "Tarjetas", Icono: CreditCard, color: COLOR_SECCION.tarjetas },
      { ruta: "/msi", texto: "Meses sin intereses", Icono: CalendarRange, color: COLOR_SECCION.msi },
      { ruta: "/creditos", texto: "Créditos", Icono: Landmark, color: COLOR_SECCION.creditos },
    ],
  },
  {
    titulo: "Planear",
    secciones: [
      { ruta: "/presupuestos", texto: "Presupuestos", Icono: ChartPie, color: COLOR_SECCION.presupuestos },
      { ruta: "/proyeccion", texto: "Proyección", Icono: ChartLine, color: COLOR_SECCION.simulador },
    ],
  },
  {
    titulo: "Ahorro",
    secciones: [
      { ruta: "/metas", texto: "Metas de ahorro", Icono: Target, color: COLOR_SECCION.metas },
    ],
  },
  { titulo: null, secciones: [AJUSTES] },
];

export const SECCIONES: Seccion[] = GRUPOS_DE_SECCIONES.flatMap((grupo) => grupo.secciones);

/**
 * La sección a la que pertenece una ruta. El detalle de una tarjeta es de
 * Tarjetas; una ruta que no se reconoce no es de ninguna.
 */
export function seccionDeRuta(ruta: string): Seccion | undefined {
  if (ruta.startsWith("/tarjetas/")) return SECCIONES.find((s) => s.ruta === "/tarjetas");
  return SECCIONES.find((seccion) => seccion.ruta === ruta);
}
