/**
 * Confirmación de varias ocurrencias de fijos en una sola acción.
 *
 * Dentro de cada plantilla se confirma de la más antigua a la más reciente: la
 * marca de confirmación es una sola y saltarse una haría desaparecer las anteriores.
 * Los ids de ingresos y de gastos son espacios distintos, así que quien llama
 * identifica la plantilla con una clave que incluya el tipo («ingreso:5»).
 */

export function ordenarParaConfirmar<
  T extends { plantillaId: number | string; fecha: string },
>(ocurrencias: T[]): T[][] {
  const grupos = new Map<number | string, T[]>();
  for (const ocurrencia of ocurrencias) {
    const grupo = grupos.get(ocurrencia.plantillaId);
    if (grupo) grupo.push(ocurrencia);
    else grupos.set(ocurrencia.plantillaId, [ocurrencia]);
  }
  return [...grupos.values()].map((grupo) =>
    [...grupo].sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0)),
  );
}

/**
 * Si una falla, el resto de su grupo queda omitido y los demás grupos siguen.
 *
 * `motivos` dice por qué cada omitida no se registró: el mensaje del error de la
 * que falló, o `null` si solo se dejó de intentar por culpa de una anterior.
 */
export async function confirmarEnLote<T>(
  grupos: T[][],
  confirmar: (ocurrencia: T) => Promise<unknown>,
): Promise<{ registradas: T[]; omitidas: T[]; motivos: Map<T, string | null> }> {
  const registradas: T[] = [];
  const omitidas: T[] = [];
  const motivos = new Map<T, string | null>();
  for (const grupo of grupos) {
    let fallo = false;
    for (const ocurrencia of grupo) {
      if (fallo) {
        omitidas.push(ocurrencia);
        motivos.set(ocurrencia, null);
        continue;
      }
      try {
        await confirmar(ocurrencia);
        registradas.push(ocurrencia);
      } catch (error) {
        fallo = true;
        omitidas.push(ocurrencia);
        motivos.set(
          ocurrencia,
          error instanceof Error && error.message !== "" ? error.message : "No se pudo registrar.",
        );
      }
    }
  }
  return { registradas, omitidas, motivos };
}
