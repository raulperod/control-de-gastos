// Las dieciséis herramientas de captura, confirmación y pago contra una app falsa: la ruta, el cuerpo
// exacto que reciben los esquemas de `backend/app/esquemas/` (rechazan campos de más) y una línea clave
// de la respuesta. Todos los datos son ficticios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TODOS, entornoMcp, json, llamar, type Rutas } from "../../pruebas/mcp";
import type { PropsMcp } from "../tipos";

const CATALOGOS: Rutas = {
  "GET /api/tarjetas": json([
    { id: 4, alias: "Banco Ficticio", activa: true },
    { id: 5, alias: "Tarjeta Ejemplo", activa: true },
  ]),
  "GET /api/etiquetas": json([
    { id: 1, nombre: "Despensa", activa: true },
    { id: 2, nombre: "Servicios", activa: true },
  ]),
  "GET /api/cuentas": json([
    { id: 7, nombre: "Cuenta Ejemplo", activa: true },
    { id: 8, nombre: "Ahorro Ficticio", activa: true },
  ]),
  "GET /api/gastos-recurrentes": json([{ id: 3, descripcion: "Internet Ejemplo", activa: true }]),
  "GET /api/ingresos-recurrentes": json([{ id: 9, descripcion: "Nómina Ficticia", activa: true }]),
  "GET /api/creditos": json([{ id: 11, descripcion: "Crédito Ficticio" }]),
  "GET /api/metas": json([{ id: 12, nombre: "Viaje Ejemplo" }]),
  "GET /api/msi": json([{ id: 13, descripcion: "Televisor Ejemplo" }]),
};

const entorno = (rutas: Rutas) => entornoMcp({ ...CATALOGOS, ...rutas });

const GASTO = {
  id: 21,
  fecha: "2026-08-14",
  descripcion: "Supermercado Ejemplo",
  monto_centavos: 35000,
  metodo_pago: "credito",
  tarjeta_id: 4,
  tarjeta_alias: "Banco Ficticio",
  cuenta_id: null,
  gasto_recurrente_id: null,
  etiquetas: [{ id: 1, nombre: "Despensa", color: "#000000", activa: true }],
};

const COMPRA = {
  id: 13,
  tarjeta_id: 4,
  tarjeta_alias: "Banco Ficticio",
  descripcion: "Televisor Ejemplo",
  monto_total_centavos: 1200000,
  num_meses: 12,
  fecha_compra: "2026-08-14",
  estado: "activa",
  etiquetas: [],
  mensualidad_centavos: 100000,
  mensualidades_pagadas: 1,
  saldo_pendiente_centavos: 1100000,
  total_pagado_centavos: 100000,
  fecha_liquidacion: null,
  mensualidades: [
    { id: 31, numero: 1, monto_centavos: 100000, fecha_corte: "2026-09-14", pagada: true },
    { id: 32, numero: 2, monto_centavos: 100000, fecha_corte: "2026-10-14", pagada: false },
  ],
};

const CREDITO = {
  id: 11,
  descripcion: "Crédito Ficticio",
  num_pagos: 24,
  pago_centavos: 250000,
  pagos_realizados: 3,
  saldo_pendiente_centavos: 5250000,
  estado: "activo",
  fecha_liquidacion: null,
  proximo_pago_fecha: "2026-09-01",
  proximo_pago_centavos: 250000,
  pagos: [{ id: 41, numero: 3, monto_centavos: 250000, fecha_programada: "2026-08-01", pagado: true }],
};

afterEach(() => {
  vi.useRealTimers();
});

describe("registrar_gasto", () => {
  it("monto, etiqueta y tarjeta por nombre → cuerpo exacto de GastoCrear", async () => {
    const { env, llamadas, cuerpo } = await entorno({ "POST /api/gastos": json(GASTO, 201) });
    const r = await llamar(env, "registrar_gasto", {
      monto: "350",
      descripcion: "Supermercado Ejemplo",
      fecha: "2026-08-14",
      etiquetas: ["despensa"],
      tarjeta: "Banco Ficticio",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toContain("POST /api/gastos");
    expect(cuerpo("POST /api/gastos")).toEqual({
      fecha: "2026-08-14",
      descripcion: "Supermercado Ejemplo",
      monto_centavos: 35000,
      metodo_pago: "credito",
      tarjeta_id: 4,
      etiquetas: [1],
    });
    expect(r.texto).toContain("«Supermercado Ejemplo»");
    expect(r.texto).toContain("14/08/2026");
    expect(r.texto).toContain("$350.00");
    expect(r.texto).toContain("Banco Ficticio");
    expect(r.estructurado.monto_centavos).toBe(35000);
  });

  it("efectivo con cuenta → tarjeta_id nulo y cuenta_id", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/gastos": json({ ...GASTO, metodo_pago: "efectivo", tarjeta_id: null, cuenta_id: 7 }, 201),
    });
    const r = await llamar(env, "registrar_gasto", {
      monto: "1,234.56",
      descripcion: "Papelería Ejemplo",
      fecha: "2026-08-14",
      metodo_pago: "efectivo",
      cuenta: "cuenta ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/gastos")).toEqual({
      fecha: "2026-08-14",
      descripcion: "Papelería Ejemplo",
      monto_centavos: 123456,
      metodo_pago: "efectivo",
      tarjeta_id: null,
      cuenta_id: 7,
      etiquetas: [],
    });
  });

  it("sin fecha → el hoy de America/Mexico_City, no el de UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T05:30:00Z"));
    const { env, cuerpo } = await entorno({ "POST /api/gastos": json(GASTO, 201) });
    await llamar(env, "registrar_gasto", { monto: "350", descripcion: "Supermercado Ejemplo", metodo_pago: "debito" });
    expect((cuerpo("POST /api/gastos") as Record<string, unknown>).fecha).toBe("2026-12-15");
  });

  it("sin método ni tarjeta → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "registrar_gasto", { monto: "350", descripcion: "Supermercado Ejemplo" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("metodo_pago");
    expect(llamadas).toEqual([]);
  });

  it("crédito sin tarjeta, o débito con tarjeta → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const a = await llamar(env, "registrar_gasto", { monto: "350", descripcion: "X", metodo_pago: "credito" });
    const b = await llamar(env, "registrar_gasto", {
      monto: "350",
      descripcion: "X",
      metodo_pago: "debito",
      tarjeta: "Banco Ficticio",
    });
    expect(a.esError && b.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("monto con coma decimal → error con el formato, sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "registrar_gasto", { monto: "350,5", descripcion: "X", metodo_pago: "efectivo" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Escribe el monto en pesos, por ejemplo 1234.56");
    expect(llamadas).toEqual([]);
  });

  it("un campo de la API en vez del de la herramienta (monto_centavos) → error de esquema", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "registrar_gasto", { monto_centavos: 35000, descripcion: "X", metodo_pago: "efectivo" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("un 400 de la app con detail → isError con ese texto", async () => {
    const { env } = await entorno({
      "POST /api/gastos": json({ detail: "La tarjeta «Banco Ficticio» está desactivada." }, 400),
    });
    const r = await llamar(env, "registrar_gasto", {
      monto: "350",
      descripcion: "Supermercado Ejemplo",
      fecha: "2026-08-14",
      tarjeta: 4,
    });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("La tarjeta «Banco Ficticio» está desactivada.");
  });
});

describe("editar_gasto", () => {
  it("sin id → error de esquema sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "editar_gasto", { monto: "400" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("lee el gasto y manda el registro completo con el cambio; sin cuenta, no manda cuenta_id", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "GET /api/gastos/21": json(GASTO),
      "PUT /api/gastos/21": json({ ...GASTO, monto_centavos: 40000 }),
    });
    const r = await llamar(env, "editar_gasto", { id: 21, monto: "400" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["GET /api/gastos/21", "PUT /api/gastos/21"]);
    expect(cuerpo("PUT /api/gastos/21")).toEqual({
      fecha: "2026-08-14",
      descripcion: "Supermercado Ejemplo",
      monto_centavos: 40000,
      metodo_pago: "credito",
      tarjeta_id: 4,
      etiquetas: [1],
    });
    expect(r.texto).toContain("$400.00");
  });

  it("pasar a débito quita la tarjeta; cuenta nula quita la cuenta", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/gastos/21": json(GASTO),
      "PUT /api/gastos/21": json({ ...GASTO, metodo_pago: "debito", tarjeta_id: null }),
    });
    const r = await llamar(env, "editar_gasto", { id: 21, metodo_pago: "debito", cuenta: null, etiquetas: [] });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/gastos/21")).toEqual({
      fecha: "2026-08-14",
      descripcion: "Supermercado Ejemplo",
      monto_centavos: 35000,
      metodo_pago: "debito",
      tarjeta_id: null,
      cuenta_id: null,
      etiquetas: [],
    });
  });

  it("una cuenta con método crédito → el mismo error que registrar_gasto, sin escribir", async () => {
    const { env, llamadas } = await entorno({ "GET /api/gastos/21": json(GASTO) });
    const r = await llamar(env, "editar_gasto", { id: 21, cuenta: "Cuenta Ejemplo" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Un gasto a crédito no sale de una cuenta: sale el pago a la tarjeta. Quita la cuenta.");
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);

    const otro = await entorno({ "GET /api/gastos/21": json({ ...GASTO, metodo_pago: "debito", tarjeta_id: null }) });
    const r2 = await llamar(otro.env, "editar_gasto", { id: 21, metodo_pago: "credito", tarjeta: 4, cuenta: 7 });
    expect(r2.texto).toBe("Un gasto a crédito no sale de una cuenta: sale el pago a la tarjeta. Quita la cuenta.");
    expect(otro.llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("solo el id → error: no hay nada que cambiar", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "editar_gasto", { id: 21 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("registrar_ingreso y editar_ingreso", () => {
  const INGRESO = {
    id: 51,
    fecha: "2026-08-15",
    tipo: "nomina",
    monto_centavos: 2000000,
    descripcion: "Quincena Ejemplo",
    cuenta_id: 7,
    ingreso_recurrente_id: null,
  };

  it("registrar → cuerpo de IngresoCrear con la cuenta por nombre", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/ingresos": json(INGRESO, 201) });
    const r = await llamar(env, "registrar_ingreso", {
      monto: "20000",
      tipo: "nomina",
      fecha: "2026-08-15",
      descripcion: "Quincena Ejemplo",
      cuenta: "Cuenta Ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/ingresos")).toEqual({
      fecha: "2026-08-15",
      tipo: "nomina",
      monto_centavos: 2000000,
      descripcion: "Quincena Ejemplo",
      cuenta_id: 7,
    });
    expect(r.texto).toContain("$20,000.00");
    expect(r.texto).toContain("15/08/2026");
  });

  it("un rendimiento con cuenta → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "registrar_ingreso", { monto: "10", tipo: "rendimiento", cuenta: 8 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("editar → PUT con el registro completo; sin cuenta no manda cuenta_id", async () => {
    const { env, llamadas, cuerpo } = await entorno({ "PUT /api/ingresos/51": json({ ...INGRESO, monto_centavos: 2100000 }) });
    const r = await llamar(env, "editar_ingreso", {
      id: 51,
      fecha: "2026-08-15",
      tipo: "nomina",
      monto: "21000",
      descripcion: "Quincena Ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["PUT /api/ingresos/51"]);
    expect(cuerpo("PUT /api/ingresos/51")).toEqual({
      fecha: "2026-08-15",
      tipo: "nomina",
      monto_centavos: 2100000,
      descripcion: "Quincena Ejemplo",
    });
  });

  it("editar sin todos los campos → error de esquema (la app no ofrece leer un ingreso por id)", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "editar_ingreso", { id: 51, monto: "21000" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("guardar_compra_msi", () => {
  it("sin compra → POST con el cuerpo de CompraMSICrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/msi": json(COMPRA, 201) });
    const r = await llamar(env, "guardar_compra_msi", {
      tarjeta: "banco ficticio",
      descripcion: "Televisor Ejemplo",
      monto_total: "12,000",
      num_meses: 12,
      fecha_compra: "2026-08-14",
      meses_pagados: 1,
      etiquetas: [2],
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/msi")).toEqual({
      tarjeta_id: 4,
      descripcion: "Televisor Ejemplo",
      monto_total_centavos: 1200000,
      num_meses: 12,
      fecha_compra: "2026-08-14",
      meses_pagados: 1,
      etiquetas: [2],
    });
    expect(r.texto).toContain("$12,000.00");
    expect(r.texto).toContain("12 meses");
  });

  it("con compra → PUT solo con lo que cambia", async () => {
    const { env, cuerpo } = await entorno({ "PUT /api/msi/13": json(COMPRA) });
    const r = await llamar(env, "guardar_compra_msi", { compra: "televisor", descripcion: "Televisor Ejemplo" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("PUT /api/msi/13")).toEqual({ descripcion: "Televisor Ejemplo" });
  });

  it("alta sin los campos obligatorios, o meses_pagados al editar → error sin escribir", async () => {
    const { env, llamadas } = await entorno({});
    const a = await llamar(env, "guardar_compra_msi", { tarjeta: 4, descripcion: "X" });
    const b = await llamar(env, "guardar_compra_msi", { compra: 13, meses_pagados: 2 });
    expect(a.esError && b.esError).toBe(true);
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("num_meses fuera de 2 a 60 → error de esquema", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "guardar_compra_msi", {
      tarjeta: 4,
      descripcion: "X",
      monto_total: "100",
      num_meses: 61,
    });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("confirmar_recurrente y omitir_recurrente (Foco de revisión 3)", () => {
  const PENDIENTES = {
    gastos: [
      { recurrente_id: 3, descripcion: "Internet Ejemplo", fecha: "2026-09-14", monto_sugerido_centavos: 59900, dias_de_retraso: 1 },
      { recurrente_id: 99, descripcion: "Otro Ejemplo", fecha: "2026-07-01", monto_sugerido_centavos: 100, dias_de_retraso: 70 },
      { recurrente_id: 3, descripcion: "Internet Ejemplo", fecha: "2026-08-14", monto_sugerido_centavos: 59900, dias_de_retraso: 32 },
    ],
    ingresos: [],
    total_gastos_centavos: 119900,
    total_ingresos_centavos: 0,
  };
  const CONFIRMADO = { ...GASTO, id: 22, fecha: "2026-08-14", descripcion: "Internet Ejemplo", monto_centavos: 59900 };

  it("con pendientes del 14/09 y del 14/08 confirma la del 14/08 y dice cuántas quedan", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(PENDIENTES),
      "POST /api/gastos-recurrentes/3/confirmar": json(CONFIRMADO, 201),
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: "internet", tipo: "gasto" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual([
      "GET /api/gastos-recurrentes",
      "GET /api/recurrentes/pendientes",
      "POST /api/gastos-recurrentes/3/confirmar",
    ]);
    expect(cuerpo("POST /api/gastos-recurrentes/3/confirmar")).toEqual({ fecha: "2026-08-14", monto_centavos: 59900 });
    expect(r.texto).toContain("Confirmé la de 14/08/2026");
    expect(r.texto).toContain("queda 1 pendiente");
    expect(r.texto).toContain("$599.00");
  });

  it("no acepta fecha: pedir «la de este mes» es error de esquema y no escribe", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto", fecha: "2026-09-14" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("monto real y cuenta → monto_centavos y cuenta_id de ConfirmarOcurrencia", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json({
        gastos: [],
        ingresos: [
          { recurrente_id: 9, descripcion: "Nómina Ficticia", fecha: "2026-08-15", monto_sugerido_centavos: 2000000, dias_de_retraso: 0 },
        ],
      }),
      "POST /api/ingresos-recurrentes/9/confirmar": json(
        { id: 52, fecha: "2026-08-15", tipo: "nomina", monto_centavos: 2050000, descripcion: "Nómina Ficticia", cuenta_id: 7 },
        201,
      ),
    });
    const r = await llamar(env, "confirmar_recurrente", {
      plantilla: "nomina ficticia",
      tipo: "ingreso",
      monto: "20500",
      cuenta: "Cuenta Ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/ingresos-recurrentes/9/confirmar")).toEqual({
      fecha: "2026-08-15",
      monto_centavos: 2050000,
      cuenta_id: 7,
    });
    expect(r.texto).toContain("$20,500.00");
    expect(r.texto).toContain("no quedan pendientes");
  });

  it("si la más antigua se parece a un movimiento ya capturado, no confirma sin aunque_haya_parecido", async () => {
    const conParecido = {
      ...PENDIENTES,
      gastos: [
        {
          ...PENDIENTES.gastos[2],
          parecido: { id: 70, fecha: "2026-08-13", descripcion: "Internet Ejemplo", monto_centavos: 59900 },
        },
      ],
    };
    const { env, llamadas, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(conParecido),
      "POST /api/gastos-recurrentes/3/confirmar": json(CONFIRMADO, 201),
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("omitir_recurrente");
    expect(llamadas).not.toContain("POST /api/gastos-recurrentes/3/confirmar");

    const r2 = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto", aunque_haya_parecido: true });
    expect(r2.esError, r2.texto).toBe(false);
    expect(cuerpo("POST /api/gastos-recurrentes/3/confirmar")).toEqual({ fecha: "2026-08-14", monto_centavos: 59900 });
  });

  it("sin pendientes de esa plantilla → error sin escribir", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/recurrentes/pendientes": json({ gastos: [], ingresos: [] }),
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("no tiene");
    expect(llamadas.filter((l) => l.startsWith("POST"))).toEqual([]);
  });

  it("omitir → la más antigua, cuerpo {fecha} de OmitirOcurrencia", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(PENDIENTES),
      "POST /api/gastos-recurrentes/3/omitir": () => new Response(null, { status: 204 }),
    });
    const r = await llamar(env, "omitir_recurrente", { plantilla: "Internet Ejemplo", tipo: "gasto" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/gastos-recurrentes/3/omitir")).toEqual({ fecha: "2026-08-14" });
    expect(r.texto).toContain("Omití la de 14/08/2026");
    expect(r.texto).toContain("queda 1 pendiente");
  });
});

describe("recurrentes con cruce de año y en desorden", () => {
  const ocurrencia = (fecha: string) => ({
    recurrente_id: 3,
    descripcion: "Internet Ejemplo",
    fecha,
    monto_sugerido_centavos: 59900,
    dias_de_retraso: 0,
  });
  const pendientes = (...fechas: string[]) => ({ gastos: fechas.map(ocurrencia), ingresos: [] });
  const confirmado = (fecha: string) => ({ ...GASTO, id: 22, fecha, descripcion: "Internet Ejemplo", monto_centavos: 59900 });

  it("pendientes 2027-01-15 y 2026-12-15 → confirma la de 2026-12-15", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(pendientes("2027-01-15", "2026-12-15")),
      "POST /api/gastos-recurrentes/3/confirmar": json(confirmado("2026-12-15"), 201),
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/gastos-recurrentes/3/confirmar")).toEqual({ fecha: "2026-12-15", monto_centavos: 59900 });
    expect(r.texto).toContain("Confirmé la de 15/12/2026");
    expect(r.texto).toContain("queda 1 pendiente");
  });

  it("tres en desorden → confirma la más antigua y dice «quedan 2»", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(pendientes("2027-01-15", "2026-11-15", "2026-12-15")),
      "POST /api/gastos-recurrentes/3/confirmar": json(confirmado("2026-11-15"), 201),
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(cuerpo("POST /api/gastos-recurrentes/3/confirmar")).toEqual({ fecha: "2026-11-15", monto_centavos: 59900 });
    expect(r.texto).toContain("quedan 2 pendientes");
    expect(r.estructurado.pendientes_restantes).toBe(2);
  });

  it("omitir con cruce de año → omite la de 2026-12-15", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(pendientes("2027-01-15", "2026-12-15")),
      "POST /api/gastos-recurrentes/3/omitir": () => new Response(null, { status: 204 }),
    });
    const r = await llamar(env, "omitir_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(cuerpo("POST /api/gastos-recurrentes/3/omitir")).toEqual({ fecha: "2026-12-15" });
    expect(r.texto).toContain("Omití la de 15/12/2026");
    expect(r.texto).toContain("queda 1 pendiente");
  });

  it("omitir tres en desorden → la más antigua y «quedan 2»", async () => {
    const { env, cuerpo } = await entorno({
      "GET /api/recurrentes/pendientes": json(pendientes("2027-01-15", "2026-11-15", "2026-12-15")),
      "POST /api/gastos-recurrentes/3/omitir": () => new Response(null, { status: 204 }),
    });
    const r = await llamar(env, "omitir_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(cuerpo("POST /api/gastos-recurrentes/3/omitir")).toEqual({ fecha: "2026-11-15" });
    expect(r.texto).toContain("quedan 2 pendientes");
  });

  it("confirmar con una excepción de red en el POST → «no se pudo confirmar» y un solo POST", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/recurrentes/pendientes": json(pendientes("2026-12-15")),
      "POST /api/gastos-recurrentes/3/confirmar": () => {
        throw new TypeError("Network connection lost.");
      },
    });
    const r = await llamar(env, "confirmar_recurrente", { plantilla: 3, tipo: "gasto" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("No se pudo confirmar si se guardó. Revisa antes de repetirlo.");
    expect(llamadas.filter((l) => l.startsWith("POST"))).toEqual(["POST /api/gastos-recurrentes/3/confirmar"]);
  });
});

describe("pagar_tarjeta", () => {
  const PAGO = { id: 61, tarjeta_id: 4, fecha: "2026-09-04", monto_centavos: 123456, nota: "", cuenta_id: 7, mensualidades_cubiertas: 2 };

  it("monto «1,234.56» → 123456, con las opciones de PagoTarjetaCrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/tarjetas/4/pagos": json(PAGO, 201) });
    const r = await llamar(env, "pagar_tarjeta", {
      tarjeta: "Banco Ficticio",
      monto: "1,234.56",
      fecha: "2026-09-04",
      cuenta: "Cuenta Ejemplo",
      marcar_mensualidades_del_corte: true,
      fecha_corte: "2026-08-14",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/tarjetas/4/pagos")).toEqual({
      fecha: "2026-09-04",
      monto_centavos: 123456,
      cuenta_id: 7,
      marcar_mensualidades_del_corte: true,
      fecha_corte: "2026-08-14",
    });
    expect(r.texto).toContain("$1,234.56");
    expect(r.texto).toContain("04/09/2026");
    expect(r.texto).toContain("2 mensualidades");
  });

  it("cuenta nula → cuenta_id nulo (ninguna); sin cuenta no se manda (la habitual)", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/tarjetas/4/pagos": json(PAGO, 201) });
    await llamar(env, "pagar_tarjeta", { tarjeta: 4, monto: "100", fecha: "2026-09-04", cuenta: null, nota: "Pago Ejemplo" });
    expect(cuerpo("POST /api/tarjetas/4/pagos")).toEqual({
      fecha: "2026-09-04",
      monto_centavos: 10000,
      nota: "Pago Ejemplo",
      cuenta_id: null,
    });
  });

  it("un corte y una fecha límite a la vez → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "pagar_tarjeta", {
      tarjeta: 4,
      monto: "100",
      fecha_corte: "2026-08-14",
      marcar_mensualidades_hasta: "2026-09-14",
    });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("marcar_mensualidad_msi", () => {
  it("pagada → POST …/pagar con fecha en la consulta y sin cuerpo", async () => {
    const { env, llamadas, cuerpo } = await entorno({ "POST /api/msi/mensualidades/32/pagar": json(COMPRA) });
    const r = await llamar(env, "marcar_mensualidad_msi", { mensualidad_id: 32, pagada: true, fecha: "2026-11-04" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["POST /api/msi/mensualidades/32/pagar?fecha=2026-11-04"]);
    expect(cuerpo("POST /api/msi/mensualidades/32/pagar?fecha=2026-11-04")).toBeUndefined();
    expect(r.texto).toContain("2/12");
    expect(r.texto).toContain("«Televisor Ejemplo»");
  });

  it("no pagada → POST …/despagar; con fecha es error", async () => {
    const { env, llamadas } = await entorno({ "POST /api/msi/mensualidades/31/despagar": json(COMPRA) });
    const r = await llamar(env, "marcar_mensualidad_msi", { mensualidad_id: 31, pagada: false });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["POST /api/msi/mensualidades/31/despagar"]);
    const e = await llamar(env, "marcar_mensualidad_msi", { mensualidad_id: 31, pagada: false, fecha: "2026-11-04" });
    expect(e.esError).toBe(true);
  });
});

describe("marcar_pago_credito", () => {
  it("pago pagado con cuenta → consulta fecha y cuenta_id, sin cuerpo", async () => {
    const { env, llamadas } = await entorno({ "POST /api/creditos/pagos/41/pagar": json(CREDITO) });
    const r = await llamar(env, "marcar_pago_credito", {
      pago_id: 41,
      pagada: true,
      fecha: "2026-08-01",
      cuenta: "Cuenta Ejemplo",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toContain("POST /api/creditos/pagos/41/pagar?fecha=2026-08-01&cuenta_id=7");
    expect(r.texto).toContain("«Crédito Ficticio»");
    expect(r.texto).toContain("$52,500.00");
  });

  it("cuenta nula → sin_cuenta=true; no pagada → despagar", async () => {
    const { env, llamadas } = await entorno({
      "POST /api/creditos/pagos/41/pagar": json(CREDITO),
      "POST /api/creditos/pagos/41/despagar": json(CREDITO),
    });
    await llamar(env, "marcar_pago_credito", { pago_id: 41, pagada: true, cuenta: null });
    await llamar(env, "marcar_pago_credito", { pago_id: 41, pagada: false });
    expect(llamadas).toEqual(["POST /api/creditos/pagos/41/pagar?sin_cuenta=true", "POST /api/creditos/pagos/41/despagar"]);
  });

  it("pagos_atrasados → POST /api/creditos/{id}/pagos-atrasados", async () => {
    const { env, llamadas } = await entorno({
      "POST /api/creditos/11/pagos-atrasados": json({ marcados: 3, total_centavos: 750000 }),
    });
    const r = await llamar(env, "marcar_pago_credito", { credito: "credito ficticio", pagos_atrasados: true });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["GET /api/creditos", "POST /api/creditos/11/pagos-atrasados"]);
    expect(r.texto).toContain("3 pagos");
    expect(r.texto).toContain("$7,500.00");
  });

  it("mezclar las dos formas, o no dar ninguna → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const a = await llamar(env, "marcar_pago_credito", { pago_id: 41, pagada: true, credito: 11, pagos_atrasados: true });
    const b = await llamar(env, "marcar_pago_credito", {});
    const c = await llamar(env, "marcar_pago_credito", { pago_id: 41 });
    expect(a.esError && b.esError && c.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("abonar_a_credito y liquidar", () => {
  it("abono → cuerpo de AbonoCrear", async () => {
    const { env, cuerpo } = await entorno({ "POST /api/creditos/11/abonos": json(CREDITO) });
    const r = await llamar(env, "abonar_a_credito", {
      credito: "Crédito Ficticio",
      monto: "5000",
      modo: "reducir_plazo",
      fecha: "2026-08-20",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/creditos/11/abonos")).toEqual({
      monto_centavos: 500000,
      modo: "reducir_plazo",
      fecha: "2026-08-20",
    });
    expect(r.texto).toContain("$5,000.00");
  });

  it("liquidar msi → POST /api/msi/{id}/liquidar {fecha}", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/msi/13/liquidar": json({ ...COMPRA, estado: "liquidada", fecha_liquidacion: "2026-09-01" }),
    });
    const r = await llamar(env, "liquidar", { tipo: "msi", id: "Televisor Ejemplo", fecha: "2026-09-01" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/msi/13/liquidar")).toEqual({ fecha: "2026-09-01" });
    expect(r.texto).toContain("01/09/2026");
  });

  it("liquidar crédito por id → POST /api/creditos/{id}/liquidar", async () => {
    const { env, llamadas, cuerpo } = await entorno({
      "POST /api/creditos/11/liquidar": json({ ...CREDITO, estado: "liquidado", fecha_liquidacion: "2026-09-01" }),
    });
    const r = await llamar(env, "liquidar", { tipo: "credito", id: 11, fecha: "2026-09-01" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["POST /api/creditos/11/liquidar"]);
    expect(cuerpo("POST /api/creditos/11/liquidar")).toEqual({ fecha: "2026-09-01" });
  });
});

describe("aportar_a_meta, transferir_entre_cuentas, ajustar_saldo y registrar_rendimiento", () => {
  it("aportación → cuerpo de AportacionCrear", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/metas/12/aportaciones": json(
        {
          id: 12,
          nombre: "Viaje Ejemplo",
          monto_objetivo_centavos: 3000000,
          total_aportado_centavos: 150000,
          restante_centavos: 2850000,
          porcentaje: 5,
          estado: "activa",
        },
        201,
      ),
    });
    const r = await llamar(env, "aportar_a_meta", { meta: "viaje", monto: "1500", fecha: "2026-08-20", nota: "Ahorro Ejemplo" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/metas/12/aportaciones")).toEqual({
      fecha: "2026-08-20",
      monto_centavos: 150000,
      nota: "Ahorro Ejemplo",
    });
    expect(r.texto).toContain("$1,500.00");
    expect(r.texto).toContain("$28,500.00");
  });

  it("transferencia → cuerpo de TransferenciaCrear; destino omitido es «fuera de mis cuentas»", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/cuentas/transferencias": () => new Response(null, { status: 204 }),
    });
    const r = await llamar(env, "transferir_entre_cuentas", {
      origen: "Cuenta Ejemplo",
      monto: "250",
      fecha: "2026-08-20",
    });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/cuentas/transferencias")).toEqual({
      origen_id: 7,
      destino_id: null,
      fecha: "2026-08-20",
      monto_centavos: 25000,
    });
    expect(r.texto).toContain("fuera de tus cuentas");
  });

  it("transferencia sin origen ni destino → error sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "transferir_entre_cuentas", { monto: "250" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("ajuste → saldo_banco_centavos (admite cero y negativo); sin fecha no se manda", async () => {
    const CUENTA = { id: 7, nombre: "Cuenta Ejemplo", tipo: "debito", saldo_centavos: -25050 };
    const { env, cuerpo } = await entorno({ "POST /api/cuentas/7/ajustes": json(CUENTA) });
    const r = await llamar(env, "ajustar_saldo", { cuenta: 7, saldo_banco: "-250.50" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/cuentas/7/ajustes")).toEqual({ saldo_banco_centavos: -25050 });
    expect(r.texto).toContain("-$250.50");
    await llamar(env, "ajustar_saldo", { cuenta: 7, saldo_banco: "0", fecha: "2026-08-20" });
    expect(cuerpo("POST /api/cuentas/7/ajustes")).toEqual({ saldo_banco_centavos: 0, fecha: "2026-08-20" });
  });

  it("rendimiento → cuerpo de ConfirmacionRendimiento en la caja (cuenta de ahorro)", async () => {
    const { env, cuerpo } = await entorno({
      "POST /api/ahorro/8/rendimientos": json({ id: 8, nombre: "Ahorro Ficticio", saldo_centavos: 1012345 }, 201),
    });
    const r = await llamar(env, "registrar_rendimiento", { cuenta: "ahorro ficticio", monto: "123.45", fecha: "2026-08-31" });
    expect(r.esError, r.texto).toBe(false);
    expect(cuerpo("POST /api/ahorro/8/rendimientos")).toEqual({ fecha: "2026-08-31", monto_centavos: 12345 });
    expect(r.texto).toContain("$123.45");
    expect(r.texto).toContain("$10,123.45");
  });
});

/** Argumentos válidos de cada herramienta del grupo, para las pruebas de permiso. */
const VALIDOS: Record<string, Record<string, unknown>> = {
  registrar_gasto: { monto: "350", descripcion: "Supermercado Ejemplo", metodo_pago: "efectivo" },
  editar_gasto: { id: 21, monto: "400" },
  registrar_ingreso: { monto: "100", tipo: "bono" },
  editar_ingreso: { id: 51, fecha: "2026-08-15", tipo: "bono", monto: "100", descripcion: "" },
  guardar_compra_msi: { tarjeta: 4, descripcion: "Televisor Ejemplo", monto_total: "1200", num_meses: 12 },
  confirmar_recurrente: { plantilla: 3, tipo: "gasto" },
  omitir_recurrente: { plantilla: 3, tipo: "gasto" },
  pagar_tarjeta: { tarjeta: 4, monto: "100" },
  marcar_mensualidad_msi: { mensualidad_id: 32, pagada: true },
  marcar_pago_credito: { pago_id: 41, pagada: true },
  abonar_a_credito: { credito: 11, monto: "100", modo: "reducir_plazo" },
  liquidar: { tipo: "msi", id: 13 },
  aportar_a_meta: { meta: 12, monto: "100" },
  transferir_entre_cuentas: { origen: 7, destino: 8, monto: "100" },
  ajustar_saldo: { cuenta: 7, saldo_banco: "100" },
  registrar_rendimiento: { cuenta: 8, monto: "10" },
};

describe("permiso gastos:escribir", () => {
  it("las dieciséis existen y ninguna corre con solo gastos:leer", async () => {
    expect(Object.keys(VALIDOS)).toHaveLength(16);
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
