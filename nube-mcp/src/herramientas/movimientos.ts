// Lectura del mes y de los movimientos: resumen, gasto e ingresos del mes, búsqueda de gastos e
// ingresos. «El gasto del mes» es el dinero que sale ese mes (regla de `CLAUDE.md`): lo calcula la
// app y aquí solo se presenta.
import { z } from "zod";
import { aCentavos } from "../moneda";
import {
  type Objeto,
  fecha as fechaVisible,
  listado,
  lista,
  mesDeHoy,
  objeto,
  paginar,
  pesos,
  porcentaje,
  renglones,
  tomar,
} from "../compacto";
import {
  ANOTACIONES_LECTURA,
  anioYMes,
  consulta,
  definir,
  fecha,
  idONombre,
  leer,
  mes,
  monto,
  pagina,
  porPagina,
} from "./esquemas";

const METODOS = ["efectivo", "debito", "credito"] as const;
const TIPOS_INGRESO = ["nomina", "bono", "trabajo_extra", "rendimiento"] as const;
const ORDEN = z.enum(["fecha", "descripcion", "monto"]).optional().describe("Orden; fecha por omisión");
const DIRECCION = z.enum(["asc", "desc"]).optional().describe("desc (más reciente primero) por omisión");

/** `anio` y `mes` de la consulta, o nada para que la app use el mes en curso. */
const delMes = (texto?: string): Array<[string, unknown]> => {
  if (!texto) return [];
  const { anio, mes: numero } = anioYMes(texto);
  return [
    ["anio", anio],
    ["mes", numero],
  ];
};

const lineaEtiqueta = (e: Objeto) => `${e.nombre}: ${pesos(e.total_centavos)} (${porcentaje(e.porcentaje)})`;

const resumenDelMes = definir({
  nombre: "resumen_del_mes",
  tipo: "lectura",
  descripcion:
    "Panel del mes: ingresos, gasto (el dinero que sale ese mes) y balance, saldo disponible en cuentas, " +
    "gasto por etiqueta, próximos pagos de tarjetas y créditos, recurrentes por confirmar y presupuestos en " +
    "alerta. Úsala para «¿cómo voy este mes?». Sin mes, el mes en curso.",
  esquema: z.object({ mes: mes.optional() }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const panel = objeto(await leer(ctx, `/api/dashboard${consulta(delMes(args.mes))}`));
    const r = objeto(panel.resumen);
    const pagos = lista(panel.pagos_proximos ?? []);
    const creditos = lista(panel.pagos_creditos_proximos ?? []);
    const presupuestos = lista(panel.presupuestos_criticos ?? []);
    const pendientesGastos = lista(panel.gastos_pendientes ?? []).length;
    const pendientesIngresos = lista(panel.ingresos_pendientes ?? []).length;
    const etiquetas = lista(panel.gastos_por_etiqueta ?? []);
    const texto = renglones(
      `Resumen de ${r.etiqueta_periodo} (hoy ${fechaVisible(panel.hoy)})`,
      `Ingresos: ${pesos(r.ingresos_centavos)} · Gasto: ${pesos(r.gastos_centavos)} · Balance: ${pesos(r.balance_centavos)}`,
      `El gasto se compone de: directos ${pesos(r.gastos_directos_centavos)}, mensualidades MSI ` +
        `${pesos(r.mensualidades_msi_centavos)}, pagos de crédito ${pesos(r.pagos_credito_centavos)}, ` +
        `abonos a crédito ${pesos(r.abonos_credito_centavos)}`,
      `Dinero disponible hoy en cuentas: ${pesos(panel.dinero_disponible_centavos)}`,
      etiquetas.length > 0 && `Gasto por etiqueta:\n${listado(etiquetas, lineaEtiqueta, "")}`,
      pagos.length > 0 &&
        `Próximos pagos de tarjeta:\n${listado(
          pagos,
          (p) =>
            `${p.tarjeta_alias}: ${pesos(p.monto_centavos)} a más tardar el ${fechaVisible(p.fecha_limite_pago)}` +
            (p.vencido ? " (VENCIDO)" : ` (en ${p.dias_restantes} días)`),
          "",
        )}`,
      creditos.length > 0 &&
        `Próximos pagos de crédito:\n${listado(
          creditos,
          (p) =>
            `${p.descripcion} (pago ${p.numero} de ${p.num_pagos}): ${pesos(p.monto_centavos)} el ` +
            `${fechaVisible(p.fecha_programada)}${p.descuenta_de_nomina ? ", se descuenta de nómina" : ""}`,
          "",
        )}`,
      (pendientesGastos > 0 || pendientesIngresos > 0) &&
        `Recurrentes por confirmar: ${pendientesGastos} de gasto y ${pendientesIngresos} de ingreso (ver_recurrentes).`,
      presupuestos.length > 0 &&
        `Presupuestos en alerta:\n${listado(
          presupuestos,
          (p) =>
            `${p.etiqueta_nombre}: ${pesos(p.gastado_centavos)} de ${pesos(p.monto_centavos)} ` +
            `(${porcentaje(p.porcentaje)}, ${p.nivel_alerta})`,
          "",
        )}`,
    );
    return {
      texto,
      datos: tomar(panel, [
        "hoy",
        "resumen",
        "dinero_disponible_centavos",
        "cuentas",
        "gastos_por_etiqueta",
        "pagos_proximos",
        "pagos_creditos_proximos",
        "gastos_pendientes",
        "ingresos_pendientes",
        "presupuestos_criticos",
      ]),
    };
  },
});

const ORIGENES: Record<string, string> = {
  gasto: "gasto",
  msi: "mensualidad MSI",
  credito: "pago de crédito",
  abono_credito: "abono a crédito",
};

const gastoDelMes = definir({
  nombre: "gasto_del_mes",
  tipo: "lectura",
  descripcion:
    "De qué se compone el gasto de un mes. vista «detalle» (por omisión): cada movimiento con la fecha en " +
    "que sale el dinero (una compra a crédito cuenta en el mes de su fecha límite de pago). vista " +
    "«por_etiqueta»: el total por etiqueta. Sin mes, el mes en curso.",
  esquema: z.object({
    mes: mes.optional(),
    vista: z.enum(["detalle", "por_etiqueta"]).default("detalle"),
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.vista === "por_etiqueta") {
      const { anio, mes: numero } = args.mes ? anioYMes(args.mes) : mesDeHoy();
      const ruta = `/api/presupuestos/gasto-por-etiqueta${consulta([["anio", anio], ["mes", numero]])}`;
      const etiquetas = lista(await leer(ctx, ruta));
      return {
        texto: renglones(
          `Gasto por etiqueta de ${String(numero).padStart(2, "0")}/${anio}:`,
          listado(etiquetas, lineaEtiqueta, "Sin gasto en ese mes."),
        ),
        datos: { anio, mes: numero, etiquetas },
      };
    }
    const detalle = objeto(await leer(ctx, `/api/dashboard/gasto-del-mes${consulta(delMes(args.mes))}`));
    const movimientos = lista(detalle.movimientos ?? []);
    const { pagina: pedazo, aviso } = paginar(movimientos, args.pagina, args.por_pagina);
    const texto = renglones(
      `Gasto de ${detalle.etiqueta_periodo}: ${pesos(detalle.total_centavos)} en ${movimientos.length} movimientos.`,
      aviso,
      listado(
        pedazo,
        (m) =>
          `Sale el ${fechaVisible(m.fecha_pago)} · ${m.descripcion}${m.detalle ? ` (${m.detalle})` : ""} · ` +
          `${pesos(m.monto_centavos)} · ${ORIGENES[m.origen] ?? m.origen}` +
          (m.fecha !== m.fecha_pago ? `, del ${fechaVisible(m.fecha)}` : ""),
        "Sin movimientos.",
      ),
    );
    return { texto, datos: { ...tomar(detalle, ["anio", "mes", "etiqueta_periodo", "total_centavos"]), movimientos: pedazo } };
  },
});

const ingresosDelMes = definir({
  nombre: "ingresos_del_mes",
  tipo: "lectura",
  descripcion: "Los ingresos que componen la cifra de un mes, con su fecha y monto. Sin mes, el mes en curso.",
  esquema: z.object({ mes: mes.optional(), pagina, por_pagina: porPagina }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const detalle = objeto(await leer(ctx, `/api/dashboard/ingresos-del-mes${consulta(delMes(args.mes))}`));
    const movimientos = lista(detalle.movimientos ?? []);
    const { pagina: pedazo, aviso } = paginar(movimientos, args.pagina, args.por_pagina);
    const texto = renglones(
      `Ingresos de ${detalle.etiqueta_periodo}: ${pesos(detalle.total_centavos)} en ${movimientos.length} movimientos.`,
      aviso,
      listado(
        pedazo,
        (m) => `${fechaVisible(m.fecha)} · ${m.descripcion}${m.detalle ? ` (${m.detalle})` : ""} · ${pesos(m.monto_centavos)}`,
        "Sin ingresos.",
      ),
    );
    return { texto, datos: { ...tomar(detalle, ["anio", "mes", "etiqueta_periodo", "total_centavos"]), movimientos: pedazo } };
  },
});

const lineaGasto = (g: Objeto) => {
  const etiquetas = lista(g.etiquetas ?? []).map((e) => e.nombre);
  const metodo = g.metodo_pago === "credito" ? `crédito ${g.tarjeta_alias ?? `tarjeta ${g.tarjeta_id}`}` : g.metodo_pago;
  return (
    `id ${g.id} · ${fechaVisible(g.fecha)} · ${g.descripcion} · ${pesos(g.monto_centavos)} · ${metodo}` +
    (etiquetas.length ? ` · ${etiquetas.join(", ")}` : "")
  );
};

/** Renglón de encabezado de una página de la app (`total`, `pagina`, `por_pagina`, `total_centavos`). */
const encabezadoDePagina = (p: Objeto, cosa: string) => {
  const paginas = Math.max(1, Math.ceil(p.total / p.por_pagina));
  return `${p.total} ${cosa} por ${pesos(p.total_centavos)} en total. Página ${p.pagina} de ${paginas}.`;
};

const buscarGastos = definir({
  nombre: "buscar_gastos",
  tipo: "lectura",
  descripcion:
    "Busca gastos (compras) por periodo, texto, etiquetas, método de pago, tarjeta y rango de monto; " +
    "responde la página pedida y el total de todo el filtro. Con id, el detalle de un gasto. Tarjeta y " +
    "etiquetas por id o nombre; montos en pesos.",
  esquema: z.object({
    id: z.number().int().positive().optional().describe("Id de un gasto: responde solo ese"),
    desde: fecha.optional(),
    hasta: fecha.optional(),
    texto: z.string().max(100).optional().describe("Texto en la descripción"),
    etiquetas: z.array(idONombre).max(20).optional().describe("Etiquetas por id o nombre"),
    metodo_pago: z.enum(METODOS).optional(),
    tarjeta: idONombre.optional().describe("Tarjeta de crédito por id o alias"),
    monto_min: monto.optional(),
    monto_max: monto.optional(),
    orden: ORDEN,
    direccion: DIRECCION,
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    if (args.id !== undefined) {
      const gasto = objeto(await leer(ctx, `/api/gastos/${args.id}`));
      return { texto: lineaGasto(gasto), datos: gasto };
    }
    const montoMin = args.monto_min === undefined ? undefined : aCentavos(args.monto_min);
    const montoMax = args.monto_max === undefined ? undefined : aCentavos(args.monto_max);
    const tarjeta = args.tarjeta === undefined ? undefined : await ctx.resolver("tarjeta", args.tarjeta);
    const etiquetas: number[] = [];
    for (const e of args.etiquetas ?? []) etiquetas.push(await ctx.resolver("etiqueta", e));
    const ruta = `/api/gastos${consulta([
      ["desde", args.desde],
      ["hasta", args.hasta],
      ["metodo_pago", args.metodo_pago],
      ["tarjeta_id", tarjeta],
      ["etiquetas", etiquetas],
      ["monto_min_centavos", montoMin],
      ["monto_max_centavos", montoMax],
      ["texto", args.texto],
      ["orden", args.orden],
      ["direccion", args.direccion],
      ["pagina", args.pagina],
      ["por_pagina", args.por_pagina],
    ])}`;
    const resultado = objeto(await leer(ctx, ruta));
    const elementos = lista(resultado.elementos ?? []);
    return {
      texto: renglones(encabezadoDePagina(resultado, "gastos"), listado(elementos, lineaGasto, "Sin gastos con ese filtro.")),
      datos: resultado,
    };
  },
});

const buscarIngresos = definir({
  nombre: "buscar_ingresos",
  tipo: "lectura",
  descripcion:
    "Busca ingresos por tipo, periodo y texto; responde la página pedida y el total de todo el filtro.",
  esquema: z.object({
    tipo: z.enum(TIPOS_INGRESO).optional(),
    desde: fecha.optional(),
    hasta: fecha.optional(),
    texto: z.string().max(100).optional().describe("Texto en la descripción"),
    orden: ORDEN,
    direccion: DIRECCION,
    pagina,
    por_pagina: porPagina,
  }),
  anotaciones: ANOTACIONES_LECTURA,
  async ejecutar(ctx, args) {
    const ruta = `/api/ingresos${consulta([
      ["tipo", args.tipo],
      ["desde", args.desde],
      ["hasta", args.hasta],
      ["texto", args.texto],
      ["orden", args.orden],
      ["direccion", args.direccion],
      ["pagina", args.pagina],
      ["por_pagina", args.por_pagina],
    ])}`;
    const resultado = objeto(await leer(ctx, ruta));
    const elementos = lista(resultado.elementos ?? []);
    return {
      texto: renglones(
        encabezadoDePagina(resultado, "ingresos"),
        listado(
          elementos,
          (i) => `id ${i.id} · ${fechaVisible(i.fecha)} · ${i.descripcion || i.tipo} · ${pesos(i.monto_centavos)} · ${i.tipo}`,
          "Sin ingresos con ese filtro.",
        ),
      ),
      datos: resultado,
    };
  },
});

export const HERRAMIENTAS_MOVIMIENTOS = [resumenDelMes, gastoDelMes, ingresosDelMes, buscarGastos, buscarIngresos];
