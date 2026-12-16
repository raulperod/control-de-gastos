// Llamadas de las herramientas a la app (Worker `control-gastos`) por Service Binding, con la
// identidad firmada en `X-Gastos-Mcp` (nunca `Authorization`).
import { ErrorDeConexion, ErrorDeHerramienta } from "./errores";
import { firmarTokenInterno } from "./tokenInterno";
import type { Env, PropsMcp } from "./tipos";

export interface RespuestaApp {
  estado: number;
  datos: unknown;
}

/** Esperas entre reintentos (ms) ante un contenedor dormido: suman 20 s. */
const ESPERAS_MS = [1000, 2000, 4000, 8000, 5000];
/** Tope del tiempo total de una petición, esperas y llamadas juntas. */
const TOPE_MS = 20_000;
/** Lo pone `control-gastos` en un 503 cuya petición seguro no llegó al backend (ver `nube/src/worker.ts`). */
export const ENCABEZADO_SIN_ENTREGA = "X-Gastos-Sin-Entrega";
const MENSAJE_DESPERTANDO = "La app está despertando; intenta de nuevo";
const MENSAJE_SIN_CONFIRMAR = "No se pudo confirmar si se guardó. Revisa antes de repetirlo.";
const MENSAJE_GENERICO = "No se pudo completar; no se cambió nada";
const MENSAJE_PERMISO = "Esta conexión no tiene permiso para esta acción";
const MENSAJE_DATOS = "Los datos enviados no son válidos; revisa los campos e intenta de nuevo";

const dormir = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

/**
 * FastAPI manda `{detail: string}`, o `{detail: [...]}` en 422; lo segundo no se muestra: da
 * `siEsLista`.
 */
function detalle(datos: unknown, porOmision: string, siEsLista = MENSAJE_DATOS): string {
  if (datos && typeof datos === "object" && "detail" in datos) {
    const d = (datos as { detail: unknown }).detail;
    if (typeof d === "string" && d.trim()) return d;
    if (Array.isArray(d)) return siEsLista;
  }
  return porOmision;
}

async function leerCuerpo(respuesta: Response): Promise<unknown> {
  const texto = await respuesta.text();
  if (!texto) return null;
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

export async function pedirApp(
  env: Env,
  props: PropsMcp,
  grant: string,
  herramienta: string,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  /** Milisegundos actuales; las pruebas lo sustituyen. */
  ahora: () => number = Date.now,
): Promise<RespuestaApp> {
  const inicio = ahora();
  const url = `${env.URL_APP.trim().replace(/\/+$/, "")}${ruta}`;
  const esLectura = metodo.toUpperCase() === "GET";

  for (let intento = 0; ; intento++) {
    // Un token por intento: la espera acumulada puede acercarse a su vigencia de 60 s.
    const token = await firmarTokenInterno(props, grant, herramienta, env.LLAVE_PRIVADA_INTERNA ?? "");
    const encabezados: Record<string, string> = { "X-Gastos-Mcp": token, Accept: "application/json" };
    if (cuerpo !== undefined) encabezados["Content-Type"] = "application/json";

    let respuesta: Response | null = null;
    try {
      respuesta = await env.APP.fetch(url, {
        method: metodo,
        headers: encabezados,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
    } catch {
      // Una excepción puede llegar después de que el backend aplicó el cambio: solo un GET se repite.
      if (!esLectura) throw new ErrorDeHerramienta(MENSAJE_SIN_CONFIRMAR);
      respuesta = null;
    }

    // Una escritura solo se repite si la app marcó que la petición no llegó al backend: un 503
    // sin marca pudo salir de una desconexión posterior a guardar.
    if (respuesta && respuesta.status === 503 && !esLectura && respuesta.headers.get(ENCABEZADO_SIN_ENTREGA) !== "1") {
      throw new ErrorDeHerramienta(MENSAJE_SIN_CONFIRMAR);
    }

    if (respuesta && respuesta.status !== 503) {
      const datos = await leerCuerpo(respuesta);
      const estado = respuesta.status;
      if (estado >= 200 && estado < 300) return { estado, datos };
      if (estado === 401) throw new ErrorDeConexion();
      if (estado === 403) throw new ErrorDeHerramienta(detalle(datos, MENSAJE_PERMISO, MENSAJE_PERMISO));
      if ([400, 404, 409, 422].includes(estado)) throw new ErrorDeHerramienta(detalle(datos, MENSAJE_GENERICO));
      // Un 5xx en una escritura no prueba que no se guardó.
      if (estado >= 500 && !esLectura) throw new ErrorDeHerramienta(MENSAJE_SIN_CONFIRMAR);
      throw new ErrorDeHerramienta(MENSAJE_GENERICO);
    }

    const restante = TOPE_MS - (ahora() - inicio);
    const espera = ESPERAS_MS[intento];
    if (espera === undefined || restante <= 0) throw new ErrorDeHerramienta(MENSAJE_DESPERTANDO);
    await dormir(Math.min(espera, restante));
  }
}
