// Carga el escenario normal por la API del Worker. Se niega si la cuenta ya tiene gastos.
import { pathToFileURL } from "node:url";
import { escenarioNormal } from "./escenario.ts";
import { iniciarSesion, leerEntornoDeEnsayo, obtenedorDeCodigo } from "./sesionDePrueba.ts";

async function main(): Promise<void> {
  const entorno = leerEntornoDeEnsayo();
  const token = await iniciarSesion(
    entorno.urlSupabase,
    entorno.llavePublica,
    entorno.correo,
    entorno.contrasena,
    obtenedorDeCodigo(entorno),
  );

  const pedir = async (metodo: string, ruta: string, cuerpo?: unknown) => {
    const respuesta = await fetch(`${entorno.urlApp}${ruta}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await respuesta.text();
    if (!respuesta.ok) throw new Error(`${metodo} ${ruta} respondió HTTP ${respuesta.status}: ${texto.slice(0, 300)}`);
    return JSON.parse(texto);
  };

  const existentes = await pedir("GET", "/api/gastos?por_pagina=1");
  if (existentes.total > 0) {
    throw new Error(`La cuenta ya tiene ${existentes.total} gastos; no se siembra para no duplicar.`);
  }

  const ahora = new Date();
  const hoy = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, "0")}-${String(ahora.getDate()).padStart(2, "0")}`;
  const escenario = escenarioNormal(hoy);
  const inicio = performance.now();

  const idsTarjeta: number[] = [];
  for (const tarjeta of escenario.tarjetas) idsTarjeta.push((await pedir("POST", "/api/tarjetas", tarjeta)).id);

  for (const { tarjeta_indice, ...gasto } of escenario.gastos) {
    await pedir("POST", "/api/gastos", {
      ...gasto,
      tarjeta_id: tarjeta_indice === null ? null : idsTarjeta[tarjeta_indice],
    });
  }
  for (const ingreso of escenario.ingresos) await pedir("POST", "/api/ingresos", ingreso);
  for (const { tarjeta_indice, ...compra } of escenario.comprasMsi) {
    await pedir("POST", "/api/msi", { ...compra, tarjeta_id: idsTarjeta[tarjeta_indice] });
  }
  for (const credito of escenario.creditos) await pedir("POST", "/api/creditos", credito);

  const segundos = (performance.now() - inicio) / 1000;
  console.log(
    `Sembrado en ${segundos.toFixed(1)} s: ${escenario.tarjetas.length} tarjetas, ${escenario.gastos.length} gastos, ` +
      `${escenario.ingresos.length} ingresos, ${escenario.comprasMsi.length} compras MSI y ${escenario.creditos.length} créditos.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(`Falló la siembra: ${error.message}`);
    process.exit(1);
  });
}
