// Las dieciséis herramientas de captura, confirmación y pago (permiso `gastos:escribir`,
// especificación §7). Viven por tema en `registros.ts`, `pagos.ts` y `recurrentesYCuentas.ts`; aquí
// se reúnen en su orden fijo.
import type { Herramienta } from "../tipos";
import { HERRAMIENTAS_PAGOS } from "./pagos";
import { HERRAMIENTAS_RECURRENTES_Y_CUENTAS } from "./recurrentesYCuentas";
import { HERRAMIENTAS_REGISTROS } from "./registros";

export const HERRAMIENTAS_CAPTURA: Herramienta[] = [
  ...HERRAMIENTAS_REGISTROS,
  ...HERRAMIENTAS_PAGOS,
  ...HERRAMIENTAS_RECURRENTES_Y_CUENTAS,
];
