// Las quince herramientas de lectura contra una app falsa: la ruta y el método que piden, y una
// línea clave del texto. Todos los datos son ficticios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { entornoMcp, json, llamar } from "../../pruebas/mcp";

const TARJETAS = [
  { id: 4, alias: "Banco Ficticio", banco: "Banco Ficticio", activa: true },
  { id: 5, alias: "Tarjeta Ejemplo", banco: "Otro Banco", activa: true },
];

const TARJETA = {
  id: 4,
  alias: "Banco Ficticio",
  banco: "Banco Ficticio",
  dia_corte: 14,
  dia_limite_pago: 4,
  limite_credito_centavos: 5000000,
  color: "#007aff",
  activa: true,
};

const RESUMEN_TARJETA = {
  tarjeta: TARJETA,
  fecha_corte_actual: "2026-12-14",
  fecha_corte_anterior: "2026-11-14",
  inicio_periodo: "2026-11-15",
  fecha_limite_pago: "2027-01-04",
  dias_para_corte: 0,
  dias_para_limite_pago: 20,
  gastos_periodo_centavos: 100000,
  mensualidades_periodo_centavos: 20000,
  pagos_periodo_centavos: 0,
  pago_para_no_generar_intereses_centavos: 120000,
  saldo_msi_pendiente_centavos: 60000,
  saldo_corte_anterior_centavos: 0,
  fecha_limite_pago_anterior: "2026-12-04",
  saldo_anterior_vencido: false,
  cortes_pendientes: [],
  saldo_vencido_centavos: 0,
  proximo_pago_centavos: 120000,
  proximo_pago_fecha: "2027-01-04",
  proximo_pago_dias: 20,
  proximo_pago_es_corte_en_curso: true,
  deuda_utilizada_centavos: 180000,
  credito_disponible_centavos: 4820000,
  porcentaje_utilizacion: 3.6,
  nivel_alerta: "normal",
};

const DASHBOARD = {
  hoy: "2026-12-15",
  cuentas: [{ id: 1, nombre: "Cuenta Ejemplo", tipo: "debito", color: "#000", saldo_centavos: 500000 }],
  dinero_disponible_centavos: 500000,
  resumen: {
    anio: 2026,
    mes: 12,
    etiqueta_periodo: "dic 2026",
    ingresos_centavos: 2000000,
    gastos_centavos: 123456,
    gastos_directos_centavos: 100000,
    mensualidades_msi_centavos: 23456,
    pagos_credito_centavos: 0,
    abonos_credito_centavos: 0,
    balance_centavos: 1876544,
    ingresos_mes_anterior_centavos: 0,
    gastos_mes_anterior_centavos: 0,
  },
  gastos_por_etiqueta: [{ etiqueta_id: 1, nombre: "Despensa", color: "#000", total_centavos: 100000, porcentaje: 81 }],
  pagos_proximos: [
    {
      tarjeta_id: 4,
      tarjeta_alias: "Banco Ficticio",
      color: "#000",
      fecha_limite_pago: "2027-01-04",
      dias_restantes: 20,
      monto_centavos: 120000,
      vencido: false,
    },
  ],
  pagos_creditos_proximos: [],
  ingresos_pendientes: [],
  gastos_pendientes: [],
  presupuestos_criticos: [],
  metas: [],
};

describe("resumen_del_mes", () => {
  it("sin mes → GET /api/dashboard y el gasto en pesos", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/dashboard": json(DASHBOARD) });
    const r = await llamar(env, "resumen_del_mes");
    expect(llamadas).toEqual(["GET /api/dashboard"]);
    expect(r.esError).toBe(false);
    expect(r.texto).toContain("$1,234.56");
    expect(r.texto).toContain("15/12/2026");
    expect(r.texto).toContain("Banco Ficticio");
    expect(r.estructurado.resumen.gastos_centavos).toBe(123456);
  });

  it("con mes → anio y mes en la consulta", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/dashboard": json(DASHBOARD) });
    await llamar(env, "resumen_del_mes", { mes: "2026-08" });
    expect(llamadas).toEqual(["GET /api/dashboard?anio=2026&mes=8"]);
  });

  it("un mes mal escrito es error de validación, sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "resumen_del_mes", { mes: "2026-13" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("gasto_del_mes", () => {
  const DETALLE = {
    anio: 2026,
    mes: 8,
    etiqueta_periodo: "ago 2026",
    total_centavos: 35000,
    movimientos: [
      {
        origen: "gasto",
        fecha: "2026-07-20",
        fecha_pago: "2026-08-14",
        descripcion: "Supermercado Ejemplo",
        detalle: "Banco Ficticio",
        monto_centavos: 35000,
      },
    ],
  };

  it("detalle → GET /api/dashboard/gasto-del-mes con la fecha en que sale el dinero", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/dashboard/gasto-del-mes": json(DETALLE) });
    const r = await llamar(env, "gasto_del_mes", { mes: "2026-08" });
    expect(llamadas).toEqual(["GET /api/dashboard/gasto-del-mes?anio=2026&mes=8"]);
    expect(r.texto).toContain("$350.00");
    expect(r.texto).toContain("14/08/2026");
    expect(r.texto).toContain("Supermercado Ejemplo");
  });

  it("por_etiqueta → GET /api/presupuestos/gasto-por-etiqueta", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/presupuestos/gasto-por-etiqueta": json([
        { etiqueta_id: 1, nombre: "Despensa", color: "#000", total_centavos: 35000, porcentaje: 100 },
      ]),
    });
    const r = await llamar(env, "gasto_del_mes", { mes: "2026-08", vista: "por_etiqueta" });
    expect(llamadas).toEqual(["GET /api/presupuestos/gasto-por-etiqueta?anio=2026&mes=8"]);
    expect(r.texto).toContain("Despensa: $350.00");
  });
});

describe("ingresos_del_mes", () => {
  it("GET /api/dashboard/ingresos-del-mes", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/dashboard/ingresos-del-mes": json({
        anio: 2026,
        mes: 8,
        etiqueta_periodo: "ago 2026",
        total_centavos: 1500000,
        movimientos: [{ fecha: "2026-08-15", descripcion: "Nómina Ejemplo", detalle: "", monto_centavos: 1500000 }],
      }),
    });
    const r = await llamar(env, "ingresos_del_mes", { mes: "2026-08" });
    expect(llamadas).toEqual(["GET /api/dashboard/ingresos-del-mes?anio=2026&mes=8"]);
    expect(r.texto).toContain("$15,000.00");
    expect(r.texto).toContain("15/08/2026");
  });
});

const GASTO = {
  id: 31,
  fecha: "2026-08-14",
  descripcion: "Supermercado Ejemplo",
  monto_centavos: 35000,
  metodo_pago: "credito",
  tarjeta_id: 4,
  tarjeta_alias: "Banco Ficticio",
  etiquetas: [{ id: 1, nombre: "Despensa", color: "#000", activa: true }],
};

describe("buscar_gastos", () => {
  it("resuelve la tarjeta por nombre y pasa los filtros con montos en centavos", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/tarjetas": json(TARJETAS),
      "GET /api/etiquetas": json([{ id: 1, nombre: "Despensa", activa: true }]),
      "GET /api/gastos": json({ total: 1, pagina: 1, por_pagina: 20, elementos: [GASTO], total_centavos: 35000 }),
    });
    const r = await llamar(env, "buscar_gastos", {
      tarjeta: "banco ficticio",
      etiquetas: ["despensa", 7],
      monto_min: "100",
      texto: "super",
    });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual([
      "GET /api/tarjetas",
      "GET /api/etiquetas",
      "GET /api/gastos?tarjeta_id=4&etiquetas=1&etiquetas=7&monto_min_centavos=10000&texto=super&pagina=1&por_pagina=20",
    ]);
    expect(r.texto).toContain("14/08/2026");
    expect(r.texto).toContain("$350.00");
    expect(r.texto).toContain("Despensa");
  });

  it("con id → GET /api/gastos/{id}", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/gastos/31": json(GASTO) });
    const r = await llamar(env, "buscar_gastos", { id: 31 });
    expect(llamadas).toEqual(["GET /api/gastos/31"]);
    expect(r.texto).toContain("Supermercado Ejemplo");
  });

  it("por_pagina mayor que 50 es error de validación", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "buscar_gastos", { por_pagina: 51 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("un monto con coma decimal se rechaza con el formato esperado", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "buscar_gastos", { monto_max: "350,5" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("1234.56");
    expect(llamadas).toEqual([]);
  });
});

describe("buscar_ingresos", () => {
  it("GET /api/ingresos con filtros", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/ingresos": json({
        total: 1,
        pagina: 1,
        por_pagina: 20,
        total_centavos: 1500000,
        elementos: [{ id: 2, fecha: "2026-08-15", tipo: "nomina", monto_centavos: 1500000, descripcion: "Nómina Ejemplo" }],
      }),
    });
    const r = await llamar(env, "buscar_ingresos", { tipo: "nomina", desde: "2026-08-01" });
    expect(llamadas).toEqual(["GET /api/ingresos?tipo=nomina&desde=2026-08-01&pagina=1&por_pagina=20"]);
    expect(r.texto).toContain("$15,000.00");
  });
});

describe("ver_tarjetas", () => {
  it("sin tarjeta → GET /api/tarjetas/resumen", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/tarjetas/resumen": json([RESUMEN_TARJETA]) });
    const r = await llamar(env, "ver_tarjetas");
    expect(llamadas).toEqual(["GET /api/tarjetas/resumen"]);
    expect(r.texto).toContain("$1,200.00");
    expect(r.texto).toContain("04/01/2027");
  });

  it("con tarjeta → GET /api/tarjetas/{id}/resumen", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/tarjetas/4/resumen": json(RESUMEN_TARJETA) });
    const r = await llamar(env, "ver_tarjetas", { tarjeta: 4 });
    expect(llamadas).toEqual(["GET /api/tarjetas/4/resumen"]);
    expect(r.texto).toContain("Banco Ficticio");
  });

  it("catalogo → GET /api/tarjetas", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/tarjetas": json([TARJETA]) });
    const r = await llamar(env, "ver_tarjetas", { vista: "catalogo" });
    expect(llamadas).toEqual(["GET /api/tarjetas"]);
    expect(r.texto).toContain("corte día 14");
  });

  it("catalogo con incluir_inactivas → GET /api/tarjetas?incluir_inactivas=true", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/tarjetas": json([{ ...TARJETA, activa: false }]) });
    const r = await llamar(env, "ver_tarjetas", { vista: "catalogo", incluir_inactivas: true });
    expect(llamadas).toEqual(["GET /api/tarjetas?incluir_inactivas=true"]);
    expect(r.texto).toContain("inactiva");
  });

  it("resumen con incluir_inactivas → error que lo explica, sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "ver_tarjetas", { incluir_inactivas: true });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("catalogo");
    expect(llamadas).toEqual([]);
  });

  it("catalogo con tarjeta → error que lo explica, sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "ver_tarjetas", { vista: "catalogo", tarjeta: 4 });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("resumen");
    expect(llamadas).toEqual([]);
  });
});

describe("estado_de_cuenta", () => {
  it("periodo → GET /api/tarjetas/{id}/periodos/{fecha_corte}", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/tarjetas": json(TARJETAS),
      "GET /api/tarjetas/4/periodos/2026-08-14": json({
        tarjeta_id: 4,
        fecha_corte: "2026-08-14",
        inicio_periodo: "2026-07-15",
        fecha_limite_pago: "2026-09-04",
        gastos: [{ tipo: "gasto", fecha: "2026-08-01", descripcion: "Supermercado Ejemplo", monto_centavos: 35000, referencia_id: 31 }],
        mensualidades: [],
        pagos: [],
        total_gastos_centavos: 35000,
        total_mensualidades_centavos: 0,
        total_pagos_centavos: 0,
        total_cargado_centavos: 35000,
        por_etiqueta: [],
      }),
    });
    const r = await llamar(env, "estado_de_cuenta", { tarjeta: "Banco Ficticio", fecha_corte: "2026-08-14" });
    expect(llamadas).toEqual(["GET /api/tarjetas", "GET /api/tarjetas/4/periodos/2026-08-14"]);
    expect(r.texto).toContain("04/09/2026");
    expect(r.texto).toContain("$350.00");
  });

  it("periodo sin fecha_corte → error que la pide, sin llamar a la app", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "estado_de_cuenta", { tarjeta: 4 });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("fecha_corte");
    expect(llamadas).toEqual([]);
  });

  it("pagos → GET /api/tarjetas/{id}/pagos", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/tarjetas/4/pagos": json([
        { id: 8, tarjeta_id: 4, fecha: "2026-09-03", monto_centavos: 35000, nota: "", mensualidades_cubiertas: 0 },
      ]),
    });
    const r = await llamar(env, "estado_de_cuenta", { tarjeta: 4, vista: "pagos" });
    expect(llamadas).toEqual(["GET /api/tarjetas/4/pagos"]);
    expect(r.texto).toContain("03/09/2026");
  });
});

const COMPRA = {
  id: 12,
  tarjeta_id: 4,
  tarjeta_alias: "Banco Ficticio",
  descripcion: "Pantalla Ejemplo",
  monto_total_centavos: 1200000,
  num_meses: 12,
  fecha_compra: "2026-08-10",
  estado: "activa",
  mensualidad_centavos: 100000,
  mensualidades_pagadas: 3,
  saldo_pendiente_centavos: 900000,
  total_pagado_centavos: 300000,
  mensualidades: [{ id: 1, numero: 1, monto_centavos: 100000, fecha_corte: "2026-08-14", pagada: true }],
};

describe("ver_msi", () => {
  it("lista → GET /api/msi", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/msi": json([COMPRA]) });
    const r = await llamar(env, "ver_msi", { solo_activas: true });
    expect(llamadas).toEqual(["GET /api/msi?solo_activas=true"]);
    expect(r.texto).toContain("$9,000.00");
  });

  it("detalle → GET /api/msi/{id}", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/msi/12": json(COMPRA) });
    const r = await llamar(env, "ver_msi", { vista: "detalle", compra: 12 });
    expect(llamadas).toEqual(["GET /api/msi/12"]);
    expect(r.texto).toContain("14/08/2026");
  });

  it("proyeccion → GET /api/msi/proyeccion", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/msi/proyeccion": json({
        meses: [{ anio: 2026, mes: 9, etiqueta_periodo: "sep 2026", total_centavos: 100000, cantidad_mensualidades: 1 }],
        total_comprometido_centavos: 100000,
        saldo_pendiente_total_centavos: 900000,
      }),
    });
    const r = await llamar(env, "ver_msi", { vista: "proyeccion", meses: 6 });
    expect(llamadas).toEqual(["GET /api/msi/proyeccion?meses=6"]);
    expect(r.texto).toContain("sep 2026: $1,000.00");
  });
});

const CREDITO = {
  id: 3,
  descripcion: "Crédito Ejemplo",
  tipo: "personal",
  institucion: "Banco Ficticio",
  monto_original_centavos: 5000000,
  num_pagos: 24,
  pago_centavos: 250000,
  tasa_anual_bps: 1250,
  periodicidad: "mensual",
  fecha_primer_pago: "2026-01-15",
  forma_pago: "debito",
  estado: "activo",
  pagos_realizados: 11,
  saldo_pendiente_centavos: 3250000,
  total_pagado_centavos: 2750000,
  total_a_pagar_centavos: 6000000,
  interes_total_centavos: 1000000,
  porcentaje_avance: 45.8,
  proximo_pago_fecha: "2026-12-15",
  proximo_pago_centavos: 250000,
  pagos_vencidos: 0,
  descuenta_de_nomina: false,
  pagos: [],
  abonos: [],
};

describe("ver_creditos", () => {
  it("lista → GET /api/creditos", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/creditos": json([CREDITO]) });
    const r = await llamar(env, "ver_creditos");
    expect(llamadas).toEqual(["GET /api/creditos"]);
    expect(r.texto).toContain("$32,500.00");
    expect(r.texto).toContain("12.50 %");
  });

  it("detalle por nombre → GET /api/creditos/{id}", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/creditos": json([CREDITO]),
      "GET /api/creditos/3": json(CREDITO),
    });
    const r = await llamar(env, "ver_creditos", { vista: "detalle", credito: "credito ejemplo" });
    expect(llamadas).toEqual(["GET /api/creditos", "GET /api/creditos/3"]);
    expect(r.texto).toContain("15/12/2026");
  });

  it("proyeccion → GET /api/creditos/proyeccion", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/creditos/proyeccion": json({
        meses: [{ anio: 2027, mes: 1, etiqueta_periodo: "ene 2027", total_centavos: 250000, cantidad_pagos: 1 }],
        total_comprometido_centavos: 250000,
        saldo_pendiente_total_centavos: 3250000,
        capital_pendiente_total_centavos: 3000000,
      }),
    });
    const r = await llamar(env, "ver_creditos", { vista: "proyeccion" });
    expect(llamadas).toEqual(["GET /api/creditos/proyeccion"]);
    expect(r.texto).toContain("ene 2027: $2,500.00");
  });
});

describe("ver_cuentas", () => {
  it("cuentas → GET /api/cuentas", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/cuentas": json([
        { id: 1, nombre: "Cuenta Ejemplo", banco: "Banco Ficticio", tipo: "debito", activa: true, principal: true, saldo_centavos: 500000 },
      ]),
    });
    const r = await llamar(env, "ver_cuentas");
    expect(llamadas).toEqual(["GET /api/cuentas"]);
    expect(r.texto).toContain("Cuenta Ejemplo");
    expect(r.texto).toContain("$5,000.00");
  });

  it("movimientos → GET /api/cuentas/{id}/movimientos", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/cuentas/1/movimientos": json([
        { id: 1, origen: "gasto", fecha: "2026-08-14", descripcion: "Supermercado Ejemplo", sentido: "salida", monto_centavos: 35000 },
      ]),
    });
    const r = await llamar(env, "ver_cuentas", { vista: "movimientos", cuenta: 1, hasta: "2026-08-31" });
    expect(llamadas).toEqual(["GET /api/cuentas/1/movimientos?hasta=2026-08-31"]);
    expect(r.texto).toContain("-$350.00");
  });

  it("ahorro → GET /api/ahorro", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/ahorro": json({
        cajas: [{ id: 6, nombre: "Ahorro Ejemplo", banco: "Banco Ficticio", tasa_anual_bps: 1000, saldo_centavos: 1000000, rendimiento_mensual_estimado_centavos: 8333 }],
        saldo_total_centavos: 1000000,
        rendimiento_mensual_estimado_centavos: 8333,
        pendientes: [],
        tasa_isr_bps: 50,
      }),
    });
    const r = await llamar(env, "ver_cuentas", { vista: "ahorro" });
    expect(llamadas).toEqual(["GET /api/ahorro"]);
    expect(r.texto).toContain("$83.33");
  });

  it("rendimiento → GET /api/ahorro/{id}/generado", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/ahorro/6/generado": json({
        caja_ahorro_id: 6,
        caja_nombre: "Ahorro Ejemplo",
        fecha: "2026-08-31",
        saldo_base_centavos: 1000000,
        bruto_centavos: 8333,
        isr_centavos: 42,
        neto_centavos: 8291,
      }),
    });
    const r = await llamar(env, "ver_cuentas", { vista: "rendimiento", cuenta: 6 });
    expect(llamadas).toEqual(["GET /api/ahorro/6/generado"]);
    expect(r.texto).toContain("$82.91");
  });
});

describe("ver_presupuestos", () => {
  it("mes → GET /api/presupuestos?anio&mes", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/presupuestos": json({
        anio: 2026,
        mes: 8,
        presupuestos: [
          {
            etiqueta_id: 1,
            etiqueta_nombre: "Despensa",
            monto_centavos: 400000,
            gastado_centavos: 350000,
            disponible_centavos: 50000,
            porcentaje: 87.5,
            nivel_alerta: "alerta",
          },
        ],
        total_presupuestado_centavos: 400000,
        total_gastado_centavos: 350000,
        porcentaje_total: 87.5,
        nivel_alerta: "alerta",
      }),
    });
    const r = await llamar(env, "ver_presupuestos", { mes: "2026-08" });
    expect(llamadas).toEqual(["GET /api/presupuestos?anio=2026&mes=8"]);
    expect(r.texto).toContain("Despensa: $3,500.00 de $4,000.00");
    expect(r.texto).toContain("alerta");
  });

  it("historico → GET /api/presupuestos/historico", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/presupuestos/historico": json([
        { anio: 2026, mes: 7, etiqueta_periodo: "jul 2026", presupuestado_centavos: 400000, gastado_centavos: 380000, cumplido: true },
      ]),
    });
    const r = await llamar(env, "ver_presupuestos", { vista: "historico", mes: "2026-08", meses: 6 });
    expect(llamadas).toEqual(["GET /api/presupuestos/historico?anio=2026&mes=8&meses=6"]);
    expect(r.texto).toContain("jul 2026");
    expect(r.texto).toContain("cumplido");
  });
});

describe("ver_metas", () => {
  const META = {
    id: 2,
    nombre: "Viaje Ejemplo",
    monto_objetivo_centavos: 2000000,
    fecha_objetivo: "2027-06-30",
    estado: "activa",
    total_aportado_centavos: 500000,
    restante_centavos: 1500000,
    porcentaje: 25,
    aportaciones: [{ id: 1, fecha: "2026-08-01", monto_centavos: 500000, nota: "" }],
  };

  it("lista → GET /api/metas", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/metas": json([META]) });
    const r = await llamar(env, "ver_metas");
    expect(llamadas).toEqual(["GET /api/metas"]);
    expect(r.texto).toContain("$5,000.00 de $20,000.00");
  });

  it("con meta → GET /api/metas/{id}", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/metas": json([META]), "GET /api/metas/2": json(META) });
    const r = await llamar(env, "ver_metas", { meta: "viaje ejemplo" });
    expect(llamadas).toEqual(["GET /api/metas", "GET /api/metas/2"]);
    expect(r.texto).toContain("01/08/2026");
  });
});

describe("ver_recurrentes", () => {
  it("pendientes → GET /api/recurrentes/pendientes, de la más antigua a la más reciente", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/recurrentes/pendientes": json({
        ingresos: [],
        gastos: [
          { recurrente_id: 5, descripcion: "Internet Ejemplo", fecha: "2026-11-05", monto_sugerido_centavos: 59900, dias_de_retraso: 40 },
          { recurrente_id: 5, descripcion: "Internet Ejemplo", fecha: "2026-12-05", monto_sugerido_centavos: 59900, dias_de_retraso: 10 },
        ],
        total_ingresos_centavos: 0,
        total_gastos_centavos: 119800,
      }),
    });
    const r = await llamar(env, "ver_recurrentes");
    expect(llamadas).toEqual(["GET /api/recurrentes/pendientes"]);
    expect(r.texto.indexOf("05/11/2026")).toBeLessThan(r.texto.indexOf("05/12/2026"));
    expect(r.texto).toContain("$599.00");
  });

  it("gastos → GET /api/gastos-recurrentes", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/gastos-recurrentes": json([
        { id: 5, descripcion: "Internet Ejemplo", monto_centavos: 59900, periodicidad: "mensual", dia_cobro: 5, metodo_pago: "debito", activa: true, proxima_ocurrencia: "2027-01-05" },
      ]),
    });
    const r = await llamar(env, "ver_recurrentes", { vista: "gastos" });
    expect(llamadas).toEqual(["GET /api/gastos-recurrentes"]);
    expect(r.texto).toContain("05/01/2027");
  });

  it("ingresos → GET /api/ingresos-recurrentes", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/ingresos-recurrentes": json([
        { id: 2, descripcion: "Nómina Ejemplo", tipo: "nomina", monto_centavos: 1500000, periodicidad: "quincenal", activa: true },
      ]),
    });
    const r = await llamar(env, "ver_recurrentes", { vista: "ingresos", incluir_inactivas: true });
    expect(llamadas).toEqual(["GET /api/ingresos-recurrentes?incluir_inactivas=true"]);
    expect(r.texto).toContain("$15,000.00");
  });

  it("comprometido → GET /api/recurrentes/comprometido", async () => {
    const { env, llamadas } = await entornoMcp({ "GET /api/recurrentes/comprometido": json({ total_centavos: 119800 }) });
    const r = await llamar(env, "ver_recurrentes", { vista: "comprometido", mes: "2026-08" });
    expect(llamadas).toEqual(["GET /api/recurrentes/comprometido?anio=2026&mes=8"]);
    expect(r.texto).toContain("$1,198.00");
  });
});

describe("ver_etiquetas_y_preferencias", () => {
  it("GET /api/etiquetas y /api/configuracion", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/etiquetas": json([{ id: 1, nombre: "Despensa", color: "#000", activa: true }]),
      "GET /api/configuracion": json({
        umbral_utilizacion_medio: 30,
        umbral_utilizacion_alto: 70,
        umbral_presupuesto_alerta: 80,
        umbral_presupuesto_excedido: 100,
        tasa_isr_ahorro_bps: 50,
      }),
    });
    const r = await llamar(env, "ver_etiquetas_y_preferencias");
    expect(llamadas.sort()).toEqual(["GET /api/configuracion", "GET /api/etiquetas"]);
    expect(r.texto).toContain("Despensa");
    expect(r.texto).toContain("0.50 %");
  });
});

describe("simular", () => {
  it("msi → GET /api/msi/simular con el monto en centavos", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/msi/simular": json({ primera_mensualidad_centavos: 33334, demas_mensualidades_centavos: 33333, num_meses: 3 }),
    });
    const r = await llamar(env, "simular", { tipo: "msi", monto: "1000", num_meses: 3 });
    expect(llamadas).toEqual(["GET /api/msi/simular?monto_total_centavos=100000&num_meses=3"]);
    expect(r.texto).toContain("$333.34");
  });

  it("msi sin num_meses → error que lo pide", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "simular", { tipo: "msi", monto: "1000" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("num_meses");
    expect(llamadas).toEqual([]);
  });

  it("credito → GET /api/creditos/simular", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/creditos/simular": json({ pago_sugerido_centavos: 236000, total_a_pagar_centavos: 5664000, interes_total_centavos: 664000 }),
    });
    const r = await llamar(env, "simular", { tipo: "credito", monto: "50,000", num_pagos: 24, tasa_anual_bps: 1250 });
    expect(llamadas).toEqual([
      "GET /api/creditos/simular?monto_original_centavos=5000000&num_pagos=24&tasa_anual_bps=1250&periodicidad=mensual",
    ]);
    expect(r.texto).toContain("$2,360.00");
  });

  it("abono → GET /api/creditos/{id}/simular-abono", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/creditos/3/simular-abono": json({
        num_pagos_restantes: 10,
        pago_centavos: 250000,
        fecha_liquidacion: "2027-10-15",
        interes_ahorrado_centavos: 120000,
      }),
    });
    const r = await llamar(env, "simular", {
      tipo: "abono",
      credito: 3,
      monto: "5000",
      modo: "reducir_plazo",
      fecha: "2026-12-15",
    });
    expect(llamadas).toEqual([
      "GET /api/creditos/3/simular-abono?modo=reducir_plazo&fecha=2026-12-15&monto_centavos=500000",
    ]);
    expect(r.texto).toContain("15/10/2027");
    expect(r.texto).toContain("$1,200.00");
  });

  it("disponible → GET /api/simulador", async () => {
    const { env, llamadas } = await entornoMcp({
      "GET /api/simulador": json({
        hoy: "2026-12-15",
        meses: [
          {
            anio: 2027,
            mes: 1,
            etiqueta_periodo: "ene 2027",
            total_entra_centavos: 3000000,
            total_sale_centavos: 2000000,
            disponible_centavos: 1000000,
            acumulado_centavos: 1000000,
          },
        ],
        saldo_en_ahorro_centavos: 0,
        peor_mes: "ene 2027",
        meses_en_negativo: 0,
        tasa_isr_bps: 50,
        tiene_ingresos_recurrentes: true,
      }),
    });
    const r = await llamar(env, "simular", { tipo: "disponible", meses: 3 });
    expect(llamadas).toEqual(["GET /api/simulador?meses=3"]);
    expect(r.texto).toContain("ene 2027");
    expect(r.texto).toContain("$10,000.00");
  });
});

describe("sin mes", () => {
  afterEach(() => vi.useRealTimers());

  it("ver_presupuestos sin mes pide el mes en curso de America/Mexico_City", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2027-01-01 05:30 UTC: todavía 31 de diciembre en la Ciudad de México.
    vi.setSystemTime(new Date(Date.UTC(2027, 0, 1, 5, 30)));
    const { env, llamadas } = await entornoMcp({
      "GET /api/presupuestos": json({
        anio: 2026,
        mes: 12,
        presupuestos: [],
        total_presupuestado_centavos: 0,
        total_gastado_centavos: 0,
        porcentaje_total: 0,
        nivel_alerta: "normal",
      }),
    });
    const r = await llamar(env, "ver_presupuestos");
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["GET /api/presupuestos?anio=2026&mes=12"]);
  });
});

describe("paginación en el Worker", () => {
  const varias = <T extends object>(base: T, n: number, cambiar: (i: number) => Partial<T>) =>
    Array.from({ length: n }, (_, i) => ({ ...base, ...cambiar(i + 1) }));

  it("ver_msi lista: página 2 de 2", async () => {
    const compras = varias(COMPRA, 3, (i) => ({ id: i, descripcion: `Compra Ejemplo ${i}` }));
    const { env } = await entornoMcp({ "GET /api/msi": json(compras) });
    const r = await llamar(env, "ver_msi", { pagina: 2, por_pagina: 2 });
    expect(r.texto).toContain("Página 2 de 2");
    expect(r.texto).toContain("Compra Ejemplo 3");
    expect(r.texto).not.toContain("Compra Ejemplo 1");
    expect(r.estructurado.compras).toHaveLength(1);
  });

  it("ver_creditos lista: página 1 de 2", async () => {
    const creditos = varias(CREDITO, 3, (i) => ({ id: i, descripcion: `Crédito Ejemplo ${i}` }));
    const { env } = await entornoMcp({ "GET /api/creditos": json(creditos) });
    const r = await llamar(env, "ver_creditos", { por_pagina: 2 });
    expect(r.texto).toContain("Página 1 de 2");
    expect(r.texto).toContain("Crédito Ejemplo 2");
    expect(r.texto).not.toContain("Crédito Ejemplo 3");
  });

  it("ver_metas lista: por_pagina mayor que 50 es error", async () => {
    const { env, llamadas } = await entornoMcp({});
    const r = await llamar(env, "ver_metas", { por_pagina: 51 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("ver_metas lista: página 2 de 3", async () => {
    const metas = Array.from({ length: 3 }, (_, i) => ({
      id: i + 1,
      nombre: `Meta Ejemplo ${i + 1}`,
      monto_objetivo_centavos: 100000,
      estado: "activa",
      total_aportado_centavos: 0,
      restante_centavos: 100000,
      porcentaje: 0,
    }));
    const { env } = await entornoMcp({ "GET /api/metas": json(metas) });
    const r = await llamar(env, "ver_metas", { pagina: 2, por_pagina: 1 });
    expect(r.texto).toContain("Página 2 de 3");
    expect(r.texto).toContain("Meta Ejemplo 2");
    expect(r.texto).not.toContain("Meta Ejemplo 3");
  });

  it("ver_recurrentes plantillas: página 2 de 2", async () => {
    const plantillas = Array.from({ length: 3 }, (_, i) => ({
      id: i + 1,
      descripcion: `Servicio Ejemplo ${i + 1}`,
      monto_centavos: 10000,
      periodicidad: "mensual",
      activa: true,
    }));
    const { env } = await entornoMcp({ "GET /api/gastos-recurrentes": json(plantillas) });
    const r = await llamar(env, "ver_recurrentes", { vista: "gastos", pagina: 2, por_pagina: 2 });
    expect(r.texto).toContain("Página 2 de 2");
    expect(r.texto).toContain("Servicio Ejemplo 3");
    expect(r.texto).not.toContain("Servicio Ejemplo 1");
  });

  it("ver_recurrentes pendientes: la página 1 trae las más antiguas", async () => {
    const pendiente = (fecha: string) => ({
      recurrente_id: 5,
      descripcion: "Internet Ejemplo",
      fecha,
      monto_sugerido_centavos: 59900,
      dias_de_retraso: 1,
    });
    const { env } = await entornoMcp({
      "GET /api/recurrentes/pendientes": json({
        ingresos: [],
        gastos: [pendiente("2026-12-05"), pendiente("2026-10-05"), pendiente("2026-11-05")],
        total_ingresos_centavos: 0,
        total_gastos_centavos: 179700,
      }),
    });
    const r = await llamar(env, "ver_recurrentes", { por_pagina: 2 });
    expect(r.texto).toContain("Página 1 de 2");
    expect(r.texto.indexOf("05/10/2026")).toBeLessThan(r.texto.indexOf("05/11/2026"));
    expect(r.texto).not.toContain("05/12/2026");
  });
});
