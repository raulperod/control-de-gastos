// Las ocho herramientas de administración (permiso `gastos:escribir`, especificación §7): sin el
// registro dan de alta (POST); con él, corrigen (PUT). Viven por tema en `administracionCatalogos.ts`
// y `administracionPlaneacion.ts`; aquí se reúnen en su orden fijo.
import type { Herramienta } from "../tipos";
import { HERRAMIENTAS_ADMINISTRACION_CATALOGOS } from "./administracionCatalogos";
import { HERRAMIENTAS_ADMINISTRACION_PLANEACION } from "./administracionPlaneacion";

export const HERRAMIENTAS_ADMINISTRACION: Herramienta[] = [
  ...HERRAMIENTAS_ADMINISTRACION_CATALOGOS,
  ...HERRAMIENTAS_ADMINISTRACION_PLANEACION,
];
