// Las ocho herramientas de administración contra una app falsa: la ruta (POST sin registro, PUT con
// él), el cuerpo exacto que reciben los esquemas de `backend/app/esquemas/` (rechazan campos de más)
// y una línea clave de la respuesta. Todos los datos son ficticios.
import { describe, expect, it } from "vitest";
import { TODOS, entornoMcp, json, llamar, type Rutas } from "../../pruebas/mcp";
import type { PropsMcp } from "../tipos";

const CUENTAS = [
  { id: 7, nombre: "Cuenta Ejemplo", tipo: "debito", activa: true },
  { id: 8, nombre: "Ahorro Ficticio", tipo: "ahorro", activa: true },
];

const CATALOGOS: Rutas = {
  "GET /api/tarjetas": json([
    { id: 4, alias: "Banco Ficticio", activa: true },
    { id: 5, alias: "Tarjeta Ejemplo", activa: true },
  ]),
  "GET /api/etiquetas": json([
    { id: 1, nombre: "Despensa", activa: true },
    { id: 2, nombre: "Servicios", activa: true },
    { id: 3, nombre: "Transporte", activa: true },
  ]),
  "GET /api/cuentas": json(CUENTAS),
  "GET /api/gastos-recurrentes": json([{ id: 3, descripcion: "Internet Ejemplo", activa: true }]),
  "GET /api/ingresos-recurrentes": json([{ id: 9, descripcion: "Nómina Ficticia", activa: true }]),
  "GET /api/creditos": json([{ id: 11, descripcion: "Crédito Ficticio" }]),
  "GET /api/metas": json([{ id: 12, nombre: "Viaje Ejemplo" }]),
};

const entorno = (rutas: Rutas) => entornoMcp({ ...CATALOGOS, ...rutas });

const TARJETA = {
  id: 4,
  alias: "Banco Ficticio",
  banco: "Banco Ficticio S.A.",
  dia_corte: 14,
  dia_limite_pago: 4,
  limite_credito_centavos: 5000000,
  color: "#007aff",
  activa: true,
  cuenta_pago_id: 7,
};

describe("guardar_tarjeta", () => {
  it("sin tarjeta → POST /api/tarjetas con el cuerpo exacto de TarjetaCrear", async () => {
    const { env, llamadas, cuerpo } = await entorno({ "POST /api/tarjetas": json(TARJETA, 201) });
    const r = await llamar(env, "guardar_tarjeta", {
      alias: "Banco Ficticio",
      banco: "Banco Ficticio S.A.",
      dia_corte: 14,
      dia_limite_pago: 4,
      limite_credito: "50,000",
      cuenta_pago: "cuenta ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).not.toContain("PUT /api/tarjetas/4");
    expect(cuerpo("POST /api/tarjetas")).toEqual({
      alias: "Banco Ficticio",
      banco: "Banco Ficticio S.A.",
      dia_corte: 14,
      dia_limite_pago: 4,
      limite_credito_centavos: 5000000,
      cuenta_pago_id: 7,
    });
    expect(r.texto).toContain("«Banco Ficticio»");
    expect(r.texto).toContain("$50,000.00");
    expect(r.estructurado.limite_credito_centavos).toBe(5000000);
  });

  it("con tarjeta → PUT /api/tarjetas/{id} solo con lo que cambia; cuenta_pago null la quita", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "PUT /api/tarjetas/4": json({ ...TARJETA, dia_corte: 20, cuenta_pago_id: null }),
    });
    const r = await llamar(env, "guardar_tarjeta", {
      tarjeta: "banco ficticio",
      dia_corte: 20,
      reprogramar_mensualidades_pendientes: true,
      cuenta_pago: null,
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual(["PUT /api/tarjetas/4"]);
    expect(cuerpo("PUT /api/tarjetas/4")).toEqual({
      dia_corte: 20,
      reprogramar_mensualidades_pendientes: true,
      cuenta_pago_id: null,
    });
  });

  it("alta sin los campos obligatorios → error que los lista, sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_tarjeta", { alias: "Banco Ficticio" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("banco, dia_corte, dia_limite_pago, limite_credito");
    expect(llamadas).toEqual([]);
  });

  it("edición sin cambios → error, sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_tarjeta", { tarjeta: 4 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

const CREDITO = {
  id: 11,
  descripcion: "Crédito Ficticio",
  tipo: "personal",
  institucion: "Banco Ficticio",
  monto_original_centavos: 6000000,
  num_pagos: 24,
  pago_centavos: 300000,
  tasa_anual_bps: 1250,
  periodicidad: "mensual",
  fecha_primer_pago: "2026-09-01",
  forma_pago: "debito",
  pagos_realizados: 0,
  saldo_pendiente_centavos: 7200000,
};

describe("guardar_credito", () => {
  it("alta → POST /api/creditos con el cuerpo exacto de CreditoCrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/creditos": json(CREDITO, 201) });
    const r = await llamar(env, "guardar_credito", {
      descripcion: "Crédito Ficticio",
      tipo: "personal",
      institucion: "Banco Ficticio",
      monto_original: "60,000",
      num_pagos: 24,
      pago: "3000",
      tasa_anual_bps: 1250,
      periodicidad: "mensual",
      fecha_primer_pago: "2026-09-01",
      dia_pago_1: 1,
      forma_pago: "debito",
      etiqueta: "servicios",
      cuenta_pago: 7,
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/creditos")).toEqual({
      descripcion: "Crédito Ficticio",
      tipo: "personal",
      institucion: "Banco Ficticio",
      monto_original_centavos: 6000000,
      num_pagos: 24,
      pago_centavos: 300000,
      tasa_anual_bps: 1250,
      periodicidad: "mensual",
      fecha_primer_pago: "2026-09-01",
      dia_pago_1: 1,
      forma_pago: "debito",
      etiqueta_id: 2,
      cuenta_pago_id: 7,
    });
    expect(r.texto).toContain("«Crédito Ficticio»");
    expect(r.texto).toContain("$3,000.00");
  });

  it("edición → PUT /api/creditos/{id} con los campos descriptivos; etiqueta null la quita", async () => {
    const { env, cuerpo } = await entorno({ "PUT /api/creditos/11": json(CREDITO) });
    const r = await llamar(env, "guardar_credito", { credito: "crédito ficticio", institucion: "Otra Ficticia", etiqueta: null });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/creditos/11")).toEqual({ institucion: "Otra Ficticia", etiqueta_id: null });
  });

  it("edición del calendario (num_pagos) → error sin escribir", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_credito", { credito: 11, num_pagos: 12 });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("num_pagos");
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });
});

const CUENTA = { id: 7, nombre: "Cuenta Ejemplo", banco: "Banco Ficticio", tipo: "debito", saldo_centavos: -25000 };

describe("guardar_cuenta", () => {
  it("alta de débito con saldo negativo → POST /api/cuentas con CuentaCrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/cuentas": json(CUENTA, 201) });
    const r = await llamar(env, "guardar_cuenta", {
      nombre: "Cuenta Ejemplo",
      banco: "Banco Ficticio",
      tipo: "debito",
      saldo_inicial: "-250",
      fecha_saldo_inicial: "2026-08-01",
      principal: true,
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/cuentas")).toEqual({
      nombre: "Cuenta Ejemplo",
      banco: "Banco Ficticio",
      tipo: "debito",
      saldo_inicial_centavos: -25000,
      fecha_saldo_inicial: "2026-08-01",
      principal: true,
    });
    expect(r.texto).toContain("-$250.00");
  });

  it("alta de una caja de ahorro con su tasa → POST /api/cuentas", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/cuentas": json({ id: 8, nombre: "Ahorro Ficticio", tipo: "ahorro", saldo_centavos: 0 }, 201),
    });
    const r = await llamar(env, "guardar_cuenta", {
      nombre: "Ahorro Ficticio",
      banco: "Banco Ficticio",
      tipo: "ahorro",
      tasa_anual_bps: 450,
      periodicidad_abono: "diario",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/cuentas")).toEqual({
      nombre: "Ahorro Ficticio",
      banco: "Banco Ficticio",
      tipo: "ahorro",
      tasa_anual_bps: 450,
      periodicidad_abono: "diario",
    });
  });

  it("edición de débito → PUT /api/cuentas/{id} con CuentaEditar", async () => {
    const { env, llamadas, cuerpo } = await entorno({ "PUT /api/cuentas/7": json(CUENTA) });
    const r = await llamar(env, "guardar_cuenta", { cuenta: "cuenta ejemplo", banco: "Otro Banco Ficticio", fecha_saldo_inicial: null });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toContain("PUT /api/cuentas/7");
    expect(cuerpo("PUT /api/cuentas/7")).toEqual({ banco: "Otro Banco Ficticio", fecha_saldo_inicial: null });
  });

  it("edición de una caja de ahorro → PUT /api/ahorro/{id} con CajaAhorroActualizar", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "PUT /api/ahorro/8": json({ id: 8, nombre: "Ahorro Ficticio", tasa_anual_bps: 500, saldo_centavos: 100000 }),
    });
    const r = await llamar(env, "guardar_cuenta", { cuenta: 8, tasa_anual_bps: 500, activa: true });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).not.toContain("PUT /api/cuentas/8");
    expect(cuerpo("PUT /api/ahorro/8")).toEqual({ tasa_anual_bps: 500, activa: true });
  });

  it("saldo inicial en una caja de ahorro → error que remite a ajustar_saldo, sin escribir", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_cuenta", { cuenta: 8, saldo_inicial: "100" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("ajustar_saldo");
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("tasa en una cuenta de débito → error sin escribir", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_cuenta", { cuenta: 7, tasa_anual_bps: 500 });
    expect(r.esError).toBe(true);
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("cambiar el tipo → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_cuenta", { cuenta: 7, tipo: "efectivo" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("tipo");
    expect(llamadas).toEqual([]);
  });
});

describe("guardar_etiqueta", () => {
  it("alta → POST /api/etiquetas con EtiquetaCrear", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/etiquetas": json({ id: 6, nombre: "Mascotas", color: "#ff9500", activa: true }, 201),
    });
    const r = await llamar(env, "guardar_etiqueta", { nombre: "Mascotas", color: "#ff9500" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/etiquetas")).toEqual({ nombre: "Mascotas", color: "#ff9500" });
    expect(r.texto).toContain("«Mascotas»");
  });

  it("edición → PUT /api/etiquetas/{id} con EtiquetaActualizar", async () => {
    const { env, cuerpo } = await entorno({
      "PUT /api/etiquetas/1": json({ id: 1, nombre: "Súper", color: "#000000", activa: false }),
    });
    const r = await llamar(env, "guardar_etiqueta", { etiqueta: "despensa", nombre: "Súper", activa: false });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/etiquetas/1")).toEqual({ nombre: "Súper", activa: false });
  });
});

const PRESUPUESTOS_AGOSTO = {
  anio: 2026,
  mes: 8,
  presupuestos: [
    { etiqueta_id: 1, etiqueta_nombre: "Despensa", monto_centavos: 300000, gastado_centavos: 100000 },
    { etiqueta_id: 2, etiqueta_nombre: "Servicios", monto_centavos: 150000, gastado_centavos: 0 },
  ],
  total_presupuestado_centavos: 450000,
  total_gastado_centavos: 100000,
};

describe("guardar_presupuesto", () => {
  it("lee el mes y manda la lista completa: cambia uno, quita otro (null) y agrega uno", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "GET /api/presupuestos": json(PRESUPUESTOS_AGOSTO),
      "PUT /api/presupuestos": json({
        ...PRESUPUESTOS_AGOSTO,
        presupuestos: [
          { etiqueta_id: 1, etiqueta_nombre: "Despensa", monto_centavos: 350000, gastado_centavos: 100000 },
          { etiqueta_id: 3, etiqueta_nombre: "Transporte", monto_centavos: 80000, gastado_centavos: 0 },
        ],
        total_presupuestado_centavos: 430000,
      }),
    });
    const r = await llamar(env, "guardar_presupuesto", {
      mes: "2026-08",
      presupuestos: [
        { etiqueta: "despensa", monto: "3,500" },
        { etiqueta: "Servicios", monto: null },
        { etiqueta: 3, monto: "800" },
      ],
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toContain("GET /api/presupuestos?anio=2026&mes=8");
    expect(cuerpo("PUT /api/presupuestos")).toEqual({
      anio: 2026,
      mes: 8,
      presupuestos: [
        { etiqueta_id: 1, monto_centavos: 350000 },
        { etiqueta_id: 3, monto_centavos: 80000 },
      ],
    });
    expect(r.texto).toContain("$4,300.00");
    expect(r.texto).toContain("Transporte");
  });

  it("copiar_mes_anterior → POST /api/presupuestos/copiar-mes-anterior con CopiarPresupuestos", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "POST /api/presupuestos/copiar-mes-anterior": json({ ...PRESUPUESTOS_AGOSTO, mes: 9 }, 201),
    });
    const r = await llamar(env, "guardar_presupuesto", { mes: "2026-09", copiar_mes_anterior: true });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["POST /api/presupuestos/copiar-mes-anterior"]);
    expect(cuerpo("POST /api/presupuestos/copiar-mes-anterior")).toEqual({ anio: 2026, mes: 9 });
  });

  it("copiar y presupuestos a la vez → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_presupuesto", {
      copiar_mes_anterior: true,
      presupuestos: [{ etiqueta: 1, monto: "100" }],
    });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("la misma etiqueta dos veces → error sin escribir", async () => {
    const { env, llamadas } = await entorno({ "GET /api/presupuestos": json(PRESUPUESTOS_AGOSTO) });
    const r = await llamar(env, "guardar_presupuesto", {
      mes: "2026-08",
      presupuestos: [
        { etiqueta: 1, monto: "100" },
        { etiqueta: "despensa", monto: "200" },
      ],
    });
    expect(r.esError).toBe(true);
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });
});

const META = {
  id: 12,
  nombre: "Viaje Ejemplo",
  monto_objetivo_centavos: 2000000,
  fecha_objetivo: null,
  estado: "activa",
  total_aportado_centavos: 0,
  porcentaje: 0,
};

describe("guardar_meta", () => {
  it("alta → POST /api/metas con MetaCrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/metas": json(META, 201) });
    const r = await llamar(env, "guardar_meta", { nombre: "Viaje Ejemplo", monto_objetivo: "20000", fecha_objetivo: "2027-06-30" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/metas")).toEqual({
      nombre: "Viaje Ejemplo",
      monto_objetivo_centavos: 2000000,
      fecha_objetivo: "2027-06-30",
    });
    expect(r.texto).toContain("$20,000.00");
  });

  it("edición → PUT /api/metas/{id}; fecha_objetivo null la quita", async () => {
    const { env, cuerpo } = await entorno({ "PUT /api/metas/12": json({ ...META, estado: "archivada" }) });
    const r = await llamar(env, "guardar_meta", { meta: "viaje ejemplo", estado: "archivada", fecha_objetivo: null });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/metas/12")).toEqual({ estado: "archivada", fecha_objetivo: null });
  });
});

describe("guardar_recurrente", () => {
  it("alta de gasto → POST /api/gastos-recurrentes con GastoRecurrenteCrear", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/gastos-recurrentes": json({ id: 3, descripcion: "Internet Ejemplo", monto_centavos: 59900, periodicidad: "mensual", dia_cobro: 10 }, 201),
    });
    const r = await llamar(env, "guardar_recurrente", {
      tipo: "gasto",
      descripcion: "Internet Ejemplo",
      monto: "599",
      dia_cobro: 10,
      metodo_pago: "credito",
      tarjeta: "banco ficticio",
      etiqueta: "servicios",
      fecha_inicio: "2026-08-01",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/gastos-recurrentes")).toEqual({
      descripcion: "Internet Ejemplo",
      monto_centavos: 59900,
      dia_cobro: 10,
      metodo_pago: "credito",
      tarjeta_id: 4,
      etiqueta_id: 2,
      fecha_inicio: "2026-08-01",
    });
    expect(r.texto).toContain("$599.00");
  });

  it("alta de ingreso mensual → dia_pago_2 nulo explícito (la app lo pone en 31 por omisión)", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/ingresos-recurrentes": json({ id: 9, descripcion: "Nómina Ficticia", monto_centavos: 2000000, periodicidad: "mensual" }, 201),
    });
    const r = await llamar(env, "guardar_recurrente", {
      tipo: "ingreso",
      descripcion: "Nómina Ficticia",
      tipo_ingreso: "nomina",
      monto: "20,000",
      periodicidad: "mensual",
      dia_pago_1: 30,
      fecha_inicio: "2026-08-30",
      cuenta: "cuenta ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/ingresos-recurrentes")).toEqual({
      descripcion: "Nómina Ficticia",
      tipo: "nomina",
      monto_centavos: 2000000,
      periodicidad: "mensual",
      dia_pago_1: 30,
      dia_pago_2: null,
      fecha_inicio: "2026-08-30",
      cuenta_id: 7,
    });
  });

  it("edición de gasto → PUT /api/gastos-recurrentes/{id}; cuenta null la quita", async () => {
    const { env, cuerpo } = await entorno({
      "PUT /api/gastos-recurrentes/3": json({ id: 3, descripcion: "Internet Ejemplo", monto_centavos: 64900 }),
    });
    const r = await llamar(env, "guardar_recurrente", { tipo: "gasto", plantilla: "internet", monto: "649", cuenta: null });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/gastos-recurrentes/3")).toEqual({ monto_centavos: 64900, cuenta_id: null });
  });

  it("edición de gasto con etiqueta null → etiqueta_id nulo (la quita)", async () => {
    const { env, cuerpo } = await entorno({
      "PUT /api/gastos-recurrentes/3": json({ id: 3, descripcion: "Internet Ejemplo", monto_centavos: 59900 }),
    });
    const r = await llamar(env, "guardar_recurrente", { tipo: "gasto", plantilla: 3, etiqueta: null });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/gastos-recurrentes/3")).toEqual({ etiqueta_id: null });
  });

  it("un ingreso con etiqueta null → error sin escribir (solo el gasto lleva etiqueta)", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_recurrente", { tipo: "ingreso", plantilla: 9, etiqueta: null });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("edición de ingreso → PUT /api/ingresos-recurrentes/{id}; monto_2 null iguala las quincenas", async () => {
    const { env, cuerpo } = await entorno({
      "PUT /api/ingresos-recurrentes/9": json({ id: 9, descripcion: "Nómina Ficticia", monto_centavos: 1000000 }),
    });
    const r = await llamar(env, "guardar_recurrente", { tipo: "ingreso", plantilla: 9, monto: "10000", monto_2: null, activa: true });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/ingresos-recurrentes/9")).toEqual({ monto_centavos: 1000000, monto_centavos_2: null, activa: true });
  });

  it("editar el día de cobro → error que dice qué se puede editar, sin escribir", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_recurrente", { tipo: "gasto", plantilla: 3, dia_cobro: 15 });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("dia_cobro");
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("campos de ingreso en un gasto → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_recurrente", {
      tipo: "gasto",
      descripcion: "Internet Ejemplo",
      monto: "599",
      dia_cobro: 10,
      dia_pago_1: 15,
      fecha_inicio: "2026-08-01",
    });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("dia_pago_1");
    expect(llamadas).toEqual([]);
  });
});

describe("guardar_preferencias", () => {
  it("umbrales → PUT /api/configuracion con ConfiguracionActualizar", async () => {
    const { env, cuerpo } = await entorno({
      "PUT /api/configuracion": json({
        umbral_utilizacion_medio: 25,
        umbral_utilizacion_alto: 70,
        umbral_presupuesto_alerta: 75,
        umbral_presupuesto_excedido: 100,
        tasa_isr_ahorro_bps: 50,
      }),
    });
    const r = await llamar(env, "guardar_preferencias", { umbral_utilizacion_medio: 25, umbral_presupuesto_alerta: 75 });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/configuracion")).toEqual({ umbral_utilizacion_medio: 25, umbral_presupuesto_alerta: 75 });
    expect(r.texto).toContain("25 %");
  });

  it("una clave respaldo_* → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_preferencias", { respaldo_aviso_activo: "0" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("Solo se cambian los umbrales de alerta");
    expect(llamadas).toEqual([]);
  });

  it("la tasa de ISR del ahorro no se expone → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_preferencias", { tasa_isr_ahorro_bps: 0 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("sin ningún umbral → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_preferencias", {});
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

/** Argumentos válidos de cada herramienta del grupo, para las pruebas de permiso. */
const VALIDOS: Record<string, Record<string, unknown>> = {
  guardar_tarjeta: { tarjeta: 4, dia_corte: 20 },
  guardar_credito: { credito: 11, institucion: "Otra Ficticia" },
  guardar_cuenta: { cuenta: 7, banco: "Otro Banco Ficticio" },
  guardar_etiqueta: { nombre: "Mascotas" },
  guardar_presupuesto: { copiar_mes_anterior: true },
  guardar_meta: { meta: 12, estado: "archivada" },
  guardar_recurrente: { tipo: "gasto", plantilla: 3, monto: "649" },
  guardar_preferencias: { umbral_utilizacion_medio: 25 },
};

describe("permiso gastos:escribir", () => {
  it("las ocho existen y ninguna corre con solo gastos:leer", async () => {
    expect(Object.keys(VALIDOS)).toHaveLength(8);
    const soloLeer: PropsMcp = { ...TODOS, permisos: ["gastos:leer"] };
    for (const [nombre, args] of Object.entries(VALIDOS)) {
      const { env, llamadas } = await entorno({});
      const r = await llamar(env, nombre, args, soloLeer);
      expect(r.esError, nombre).toBe(true);
      expect(r.texto, nombre).toBe("Esta conexión no tiene permiso para escribir.");
      expect(llamadas, nombre).toEqual([]);
    }
  });
});

describe("editar o reactivar por nombre un registro inactivo (M1)", () => {
  const INACTIVOS: Rutas = {
    "GET /api/tarjetas": json([{ id: 6, alias: "Tarjeta Vieja", activa: false }]),
    "GET /api/etiquetas": json([{ id: 6, nombre: "Etiqueta Vieja", activa: false }]),
    "GET /api/cuentas": json([{ id: 6, nombre: "Cuenta Vieja", tipo: "debito", activa: false }]),
    "GET /api/gastos-recurrentes": json([{ id: 6, descripcion: "Gimnasio Ejemplo", activa: false }]),
    "GET /api/metas": json([{ id: 6, nombre: "Meta Vieja", estado: "archivada" }]),
  };

  it.each([
    ["guardar_tarjeta", { tarjeta: "tarjeta vieja", activa: true }, "PUT /api/tarjetas/6", "GET /api/tarjetas?incluir_inactivas=true"],
    ["guardar_etiqueta", { etiqueta: "etiqueta vieja", activa: true }, "PUT /api/etiquetas/6", "GET /api/etiquetas?incluir_inactivas=true"],
    ["guardar_cuenta", { cuenta: "cuenta vieja", activa: true }, "PUT /api/cuentas/6", "GET /api/cuentas?incluir_inactivas=true"],
    [
      "guardar_recurrente",
      { tipo: "gasto", plantilla: "gimnasio ejemplo", activa: true },
      "PUT /api/gastos-recurrentes/6",
      "GET /api/gastos-recurrentes?incluir_inactivas=true",
    ],
    ["guardar_meta", { meta: "meta vieja", estado: "activa" }, "PUT /api/metas/6", "GET /api/metas?incluir_archivadas=true"],
  ] as const)("%s lo encuentra y escribe", async (nombre, args, escritura, lectura) => {
    const { env, llamadas, cuerpo } = await entornoMcp({ ...INACTIVOS, [escritura]: json({ id: 6 }) });
    const r = await llamar(env, nombre, args);
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas[0]).toBe(lectura);
    expect(llamadas).toContain(escritura);
    expect(cuerpo(escritura)).toMatchObject(nombre === "guardar_meta" ? { estado: "activa" } : { activa: true });
  });

  it("la cuenta de pago de una tarjeta sigue resolviéndose solo entre las activas", async () => {
    const { env, llamadas } = await entornoMcp({ ...INACTIVOS, "PUT /api/tarjetas/6": json({ id: 6 }) });
    const r = await llamar(env, "guardar_tarjeta", { tarjeta: 6, cuenta_pago: "cuenta vieja" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual(["GET /api/cuentas"]);
  });
});
