/**
 * Vocabulario y reglas de las apps conectadas, compartidos por «Conectar una app»
 * (`/conectar`) y «Apps conectadas» (Ajustes): un permiso se llama igual en las dos.
 */

import type { ActividadMcp, PermisoConexion } from "../tipos";

export interface DescripcionPermiso {
  permiso: PermisoConexion;
  titulo: string;
  descripcion: string;
  /** Lo que concede no se puede deshacer: se marca con texto, no solo con color. */
  irreversible: boolean;
}

export const PERMISOS_CONEXION: DescripcionPermiso[] = [
  {
    permiso: "gastos:leer",
    titulo: "Consultar",
    descripcion: "Ver gastos, ingresos, tarjetas, cuentas, presupuestos y resúmenes.",
    irreversible: false,
  },
  {
    permiso: "gastos:escribir",
    titulo: "Capturar y editar",
    descripcion: "Registrar y cambiar gastos, ingresos y pagos, y confirmar fijos y nómina.",
    irreversible: false,
  },
  {
    permiso: "gastos:borrar",
    titulo: "Borrar",
    descripcion: "Eliminar gastos, ingresos y otros registros. Lo eliminado no se recupera.",
    irreversible: true,
  },
];

export const TITULO_PERMISO: Record<PermisoConexion, string> = Object.fromEntries(
  PERMISOS_CONEXION.map(({ permiso, titulo }) => [permiso, titulo]),
) as Record<PermisoConexion, string>;

export const TEXTO_IRREVERSIBLE = "Irreversible";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export type SeguridadDestino = "segura" | "app_local" | "sin_cifrar";

export interface Destino {
  /** Protocolo y anfitrión, con puerto si lo trae: lo que identifica a quién recibe el código. */
  texto: string;
  seguridad: SeguridadDestino;
}

/**
 * A dónde vuelve el navegador tras decidir. `https` es lo normal; `http` a la
 * propia máquina o un esquema propio (`cursor://`) abren una app instalada; `http`
 * a otro anfitrión viaja sin cifrar.
 */
export function destinoDe(direccion: string): Destino {
  let url: URL;
  try {
    url = new URL(direccion);
  } catch {
    return { texto: direccion, seguridad: "sin_cifrar" };
  }
  const texto = `${url.protocol}//${url.host}`;
  if (url.protocol === "https:") return { texto, seguridad: "segura" };
  if (url.protocol === "http:") {
    return { texto, seguridad: LOOPBACK.has(url.hostname) ? "app_local" : "sin_cifrar" };
  }
  return { texto, seguridad: "app_local" };
}

/**
 * La redirección que devolvió el Worker va al mismo protocolo y anfitrión que el
 * destino que la persona vio. Si no, no se sigue: el código iría a otro lado.
 */
export function mismoDestino(redireccion: string, mostrado: string): boolean {
  try {
    const a = new URL(redireccion);
    const b = new URL(mostrado);
    return a.protocol === b.protocol && a.host === b.host;
  } catch {
    return false;
  }
}

const VERBO: Record<ActividadMcp["metodo"], string> = {
  POST: "Registró",
  PUT: "Modificó",
  DELETE: "Borró",
};

/** El tipo de registro de la bitácora (`RUTAS_MCP` del backend) dicho en español. */
const COSA: Record<string, string> = {
  gasto: "un gasto",
  ingreso: "un ingreso",
  compra_msi: "una compra a meses",
  credito: "un crédito",
  tarjeta: "una tarjeta",
  pago_tarjeta: "un pago de tarjeta",
  cuenta: "una cuenta",
  movimiento_cuenta: "un ajuste de saldo",
  transferencia: "una transferencia",
  movimiento_ahorro: "un rendimiento",
  etiqueta: "una etiqueta",
  presupuesto: "un presupuesto",
  meta: "una meta",
  aportacion: "una aportación a meta",
  recurrente: "un recurrente",
  configuracion: "las preferencias",
};

/** Herramientas cuyo efecto no se lee bien con «verbo + cosa». */
const FRASE_DE_HERRAMIENTA: Record<string, string> = {
  confirmar_recurrente: "Confirmó un recurrente",
  omitir_recurrente: "Omitió un recurrente",
  pagar_tarjeta: "Registró un pago de tarjeta",
  marcar_mensualidad_msi: "Marcó una mensualidad",
  marcar_pago_credito: "Marcó un pago de crédito",
  abonar_a_credito: "Abonó a un crédito",
  liquidar: "Liquidó una deuda",
  aportar_a_meta: "Aportó a una meta",
  transferir_entre_cuentas: "Transfirió entre cuentas",
  ajustar_saldo: "Ajustó un saldo",
  registrar_rendimiento: "Registró un rendimiento",
  guardar_preferencias: "Cambió las preferencias",
};

/** «Registró un gasto», «Borró una meta»: lo que hizo la app, sin nombres técnicos. */
export function fraseDeActividad(fila: Pick<ActividadMcp, "herramienta" | "metodo" | "tipo">): string {
  if (fila.metodo !== "DELETE" && FRASE_DE_HERRAMIENTA[fila.herramienta]) {
    return FRASE_DE_HERRAMIENTA[fila.herramienta];
  }
  const verbo = VERBO[fila.metodo] ?? fila.metodo;
  return `${verbo} ${COSA[fila.tipo] ?? "un dato"}`;
}
