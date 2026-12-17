// Mide el Panel a través del Worker: primera petición (arranque en frío) y 50 en serie.
import { pathToFileURL } from "node:url";
import { iniciarSesion, leerEntornoDeEnsayo, obtenedorDeCodigo } from "./sesionDePrueba.ts";

const PETICIONES = 50;

// Rango más cercano; p en [0, 100].
export function percentil(muestras: number[], p: number): number {
  if (muestras.length === 0) throw new Error("No hay muestras para calcular el percentil.");
  const ordenadas = [...muestras].sort((a, b) => a - b);
  const posicion = Math.max(1, Math.ceil((p / 100) * ordenadas.length));
  return ordenadas[Math.min(posicion, ordenadas.length) - 1];
}

export interface Intento {
  estado: number;
  ms: number;
  tiempos?: Record<string, number>;
}

// `app`, `bd` y `viaje` vienen del contenedor; `sesion` y `contenedor`, del Worker.
export function desglosar(encabezado: string | null): Record<string, number> {
  const partes: Record<string, number> = {};
  for (const metrica of (encabezado ?? "").split(",")) {
    const [nombre, ...atributos] = metrica.trim().split(";");
    if (!nombre) continue;
    for (const atributo of atributos) {
      const [clave, valor] = atributo.split("=");
      if (clave === "dur") partes[nombre] = Number(valor);
      const consultas = clave === "desc" ? /(\d+) consultas/.exec(valor ?? "") : null;
      if (consultas) partes.consultas = Number(consultas[1]);
    }
  }
  return partes;
}

export interface ArranqueEnFrio {
  ms: number;
  intentos: number;
  fallas: string[];
}

const INTENTOS_DE_ARRANQUE = 3;

// Un 503 en el arranque en frío es un dato de la medición, no un fallo de ella.
export async function arrancarEnFrio(pedir: () => Promise<Intento>): Promise<ArranqueEnFrio> {
  const fallas: string[] = [];
  for (let intentos = 1; intentos <= INTENTOS_DE_ARRANQUE; intentos++) {
    const { estado, ms } = await pedir();
    if (estado === 200) return { ms, intentos, fallas };
    if (estado !== 503) throw new Error(`/api/dashboard respondió HTTP ${estado}, no 200.`);
    fallas.push(`El contenedor no respondió a tiempo en el arranque en frío: ${ms.toFixed(0)} ms`);
  }
  throw new Error(`El contenedor respondió 503 en ${INTENTOS_DE_ARRANQUE} intentos seguidos.`);
}

async function main(): Promise<void> {
  const entorno = leerEntornoDeEnsayo();
  const token = await iniciarSesion(
    entorno.urlSupabase,
    entorno.llavePublica,
    entorno.correo,
    entorno.contrasena,
    obtenedorDeCodigo(entorno),
  );

  const pedirPanel = async (): Promise<Intento> => {
    const inicio = performance.now();
    const respuesta = await fetch(`${entorno.urlApp}/api/dashboard`, { headers: { Authorization: `Bearer ${token}` } });
    await respuesta.arrayBuffer();
    const ms = performance.now() - inicio;
    return { estado: respuesta.status, ms, tiempos: desglosar(respuesta.headers.get("Server-Timing")) };
  };

  const arranque = await arrancarEnFrio(pedirPanel);
  const tiempos: number[] = [];
  const partes: Record<string, number[]> = {};
  for (let i = 0; i < PETICIONES; i++) {
    const { estado, ms, tiempos: desglose } = await pedirPanel();
    if (estado !== 200) throw new Error(`/api/dashboard respondió HTTP ${estado}, no 200.`);
    tiempos.push(ms);
    for (const [nombre, valor] of Object.entries(desglose ?? {})) (partes[nombre] ??= []).push(valor);
  }

  for (const falla of arranque.fallas) console.log(falla);
  console.log(`Primera petición al Panel (intento ${arranque.intentos}): ${arranque.ms.toFixed(0)} ms`);
  console.log(`Panel, ${PETICIONES} peticiones en serie (ms):`);
  console.log(`  mediana ${percentil(tiempos, 50).toFixed(0)}`);
  console.log(`  p95     ${percentil(tiempos, 95).toFixed(0)}`);
  console.log(`  máximo  ${Math.max(...tiempos).toFixed(0)}`);
  const mediana = (nombre: string) => (partes[nombre] ? percentil(partes[nombre], 50).toFixed(0) : "sin dato");
  console.log("Desglose, medianas (ms):");
  console.log(`  verificar la sesión en el Worker   ${mediana("sesion")}`);
  console.log(`  Worker -> contenedor, ida y vuelta ${mediana("contenedor")}`);
  console.log(`    dentro del contenedor            ${mediana("app")}`);
  console.log(`      esperando a la base            ${mediana("bd")} (${mediana("consultas")} consultas)`);
  console.log(`      viaje más corto a la base      ${mediana("viaje")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(`Falló la medición: ${error.message}`);
    process.exit(1);
  });
}
