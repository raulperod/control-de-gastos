// Las quince herramientas de lectura (permiso `gastos:leer`, especificación §7). Viven por tema en
// `movimientos.ts`, `deudas.ts` y `planeacion.ts`; aquí se reúnen en su orden fijo.
import type { Herramienta } from "../tipos";
import { HERRAMIENTAS_DEUDAS } from "./deudas";
import { HERRAMIENTAS_MOVIMIENTOS } from "./movimientos";
import { HERRAMIENTAS_PLANEACION } from "./planeacion";

export const HERRAMIENTAS_LECTURA: Herramienta[] = [
  ...HERRAMIENTAS_MOVIMIENTOS,
  ...HERRAMIENTAS_DEUDAS,
  ...HERRAMIENTAS_PLANEACION,
];
