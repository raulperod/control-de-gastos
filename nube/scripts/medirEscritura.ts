// Mide una escritura a través del Worker: registrar un gasto y borrarlo, 20 veces.
import { pathToFileURL } from "node:url";
import { desglosar, percentil } from "./medir.ts";
import { iniciarSesion, leerEntornoDeEnsayo, obtenedorDeCodigo } from "./sesionDePrueba.ts";

const REPETICIONES = 20;
export const DESCRIPCION_DE_MEDICION = "Supermercado Ejemplo (medición)";

export function gastoDeMedicion(fecha: string) {
  return {
    fecha,
    descripcion: DESCRIPCION_DE_MEDICION,
    monto_centavos: 12_345,
    metodo_pago: "efectivo",
    tarjeta_id: null,
    etiquetas: [],
  };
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
  const encabezados = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  // El texto ISO del día local, sin pasar por `new Date("AAAA-MM-DD")`.
  const hoy = new Date().toLocaleDateString("en-CA");

  const altas: number[] = [];
  const bajas: number[] = [];
  const consultasAlta: number[] = [];
  const pendientes: number[] = [];
  try {
    // Calienta el contenedor para que el arranque en frío no cuente como escritura.
    await (await fetch(`${entorno.urlApp}/api/estado`, { headers: encabezados })).arrayBuffer();
    for (let i = 0; i < REPETICIONES; i++) {
      let inicio = performance.now();
      const alta = await fetch(`${entorno.urlApp}/api/gastos`, {
        method: "POST",
        headers: encabezados,
        body: JSON.stringify(gastoDeMedicion(hoy)),
      });
      const creado = (await alta.json()) as { id: number };
      if (alta.status !== 201) throw new Error(`Registrar el gasto respondió HTTP ${alta.status}, no 201.`);
      altas.push(performance.now() - inicio);
      consultasAlta.push(desglosar(alta.headers.get("Server-Timing")).consultas ?? 0);
      pendientes.push(creado.id);

      inicio = performance.now();
      const baja = await fetch(`${entorno.urlApp}/api/gastos/${creado.id}`, { method: "DELETE", headers: encabezados });
      await baja.arrayBuffer();
      if (baja.status !== 204) throw new Error(`Borrar el gasto respondió HTTP ${baja.status}, no 204.`);
      bajas.push(performance.now() - inicio);
      pendientes.pop();
    }
  } finally {
    for (const id of pendientes) {
      await fetch(`${entorno.urlApp}/api/gastos/${id}`, { method: "DELETE", headers: encabezados });
    }
  }

  console.log(`Registrar un gasto, ${REPETICIONES} veces (ms): mediana ${percentil(altas, 50).toFixed(0)}, p95 ${percentil(altas, 95).toFixed(0)}, ${percentil(consultasAlta, 50)} consultas`);
  console.log(`Borrar un gasto, ${REPETICIONES} veces (ms):    mediana ${percentil(bajas, 50).toFixed(0)}, p95 ${percentil(bajas, 95).toFixed(0)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(`Falló la medición: ${error.message}`);
    process.exit(1);
  });
}
