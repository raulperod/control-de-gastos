/** Textos del respaldo: cuánto hace del último y qué trae un archivo. */

import type { CopiaDeDatos, EstadoRespaldo } from "../tipos";
import { formatearFecha } from "./fechas";

/** «hoy», «ayer» o «hace 9 días». */
export function haceCuanto(dias: number): string {
  if (dias <= 0) return "hoy";
  if (dias === 1) return "ayer";
  return `hace ${dias} días`;
}

/** La línea de estado de Ajustes. */
export function textoUltimoRespaldo(estado: EstadoRespaldo): string {
  // El color de atención acompaña al texto, nunca lo sustituye.
  if (estado.ultimo_respaldo === null || estado.dias_desde_el_ultimo === null) {
    return "Todavía no has hecho ningún respaldo. Haz el primero ahora.";
  }
  const base = `Último respaldo: ${haceCuanto(estado.dias_desde_el_ultimo)} (${formatearFecha(estado.ultimo_respaldo)}).`;
  return estado.toca_recordar ? `${base} Toca hacer uno nuevo.` : base;
}

/** El cuerpo del aviso del Panel. */
export function textoAvisoRespaldo(estado: EstadoRespaldo): string {
  if (estado.dias_desde_el_ultimo === null) {
    return "Todavía no has hecho ningún respaldo. Si este servicio fallara, un archivo en tu equipo es lo que te deja recuperar tus datos.";
  }
  return `Tu último respaldo fue ${haceCuanto(estado.dias_desde_el_ultimo)}. Lo que registraste desde entonces no está en ningún respaldo.`;
}

// Lo que una persona reconoce como «sus datos», en el orden en que lo buscaría.
const PARTES: { tabla: string; singular: string; plural: string }[] = [
  { tabla: "gastos", singular: "gasto", plural: "gastos" },
  { tabla: "ingresos", singular: "ingreso", plural: "ingresos" },
  { tabla: "tarjetas", singular: "tarjeta", plural: "tarjetas" },
  { tabla: "compras_msi", singular: "compra a MSI", plural: "compras a MSI" },
  { tabla: "creditos", singular: "crédito", plural: "créditos" },
  { tabla: "cuentas", singular: "cuenta", plural: "cuentas" },
  { tabla: "gastos_recurrentes", singular: "gasto fijo", plural: "gastos fijos" },
  { tabla: "presupuestos", singular: "presupuesto", plural: "presupuestos" },
  { tabla: "metas_ahorro", singular: "meta de ahorro", plural: "metas de ahorro" },
  { tabla: "etiquetas", singular: "etiqueta", plural: "etiquetas" },
];

/** «412 gastos», «1 tarjeta»… solo lo que el archivo sí trae. */
export function resumenDeLaCopia(copia: CopiaDeDatos): string[] {
  return PARTES.flatMap(({ tabla, singular, plural }) => {
    const cuantos = copia.tablas[tabla]?.length ?? 0;
    if (cuantos === 0) return [];
    return [`${cuantos.toLocaleString("es-MX")} ${cuantos === 1 ? singular : plural}`];
  });
}

/** Revisión mínima del contenido descifrado; el servidor valida el resto. */
export function esCopiaDeDatos(valor: unknown): valor is CopiaDeDatos {
  if (typeof valor !== "object" || valor === null) return false;
  const copia = valor as Partial<CopiaDeDatos>;
  return (
    typeof copia.version === "number" &&
    typeof copia.generado_el === "string" &&
    typeof copia.tablas === "object" &&
    copia.tablas !== null &&
    Object.values(copia.tablas).every(Array.isArray)
  );
}
