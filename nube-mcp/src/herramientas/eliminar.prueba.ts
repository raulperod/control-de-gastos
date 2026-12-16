// `eliminar` contra una app falsa: el permiso `gastos:borrar`, la lectura antes del borrado, un solo
// DELETE por llamada y la respuesta que dice qué se borró. Todos los datos son ficticios.
import { describe, expect, it } from "vitest";
import { TODOS, entornoMcp, json, llamar, type Rutas } from "../../pruebas/mcp";
import type { PropsMcp } from "../tipos";

const vacio = () => new Response(null, { status: 204 });

const CATALOGOS: Rutas = {
  "GET /api/cuentas": json([
    { id: 7, nombre: "Cuenta Ejemplo", tipo: "debito", activa: true },
    { id: 8, nombre: "Ahorro Ficticio", tipo: "ahorro", activa: true },
  ]),
  "GET /api/creditos": json([{ id: 11, descripcion: "Crédito Ficticio" }]),
  "GET /api/metas": json([
    {
      id: 12,
      nombre: "Viaje Ejemplo",
      monto_objetivo_centavos: 2000000,
      aportaciones: [{ id: 61, fecha: "2026-08-20", monto_centavos: 50000, nota: "" }],
    },
  ]),
  "GET /api/msi": json([{ id: 13, descripcion: "Televisor Ejemplo" }]),
  "GET /api/gastos-recurrentes": json([{ id: 3, descripcion: "Internet Ejemplo", monto_centavos: 59900, activa: true }]),
  "GET /api/ingresos-recurrentes": json([{ id: 9, descripcion: "Nómina Ficticia", monto_centavos: 2000000, activa: true }]),
};

const entorno = (rutas: Rutas) => entornoMcp({ ...CATALOGOS, ...rutas });
const borrados = (llamadas: string[]) => llamadas.filter((l) => l.startsWith("DELETE"));

const GASTO = {
  id: 21,
  fecha: "2026-08-14",
  descripcion: "Supermercado Ejemplo",
  monto_centavos: 35000,
  metodo_pago: "efectivo",
};

describe("eliminar", () => {
  it("sin gastos:borrar → «no tiene permiso para borrar» sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({ "GET /api/gastos/21": json(GASTO), "DELETE /api/gastos/21": vacio });
    const sinBorrar: PropsMcp = { ...TODOS, permisos: ["gastos:leer", "gastos:escribir"] };
    const r = await llamar(env, "eliminar", { tipo: "gasto", id: 21 }, sinBorrar);
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esta conexión no tiene permiso para borrar.");
    expect(llamadas).toEqual([]);
  });

  it("gasto: GET y luego exactamente un DELETE; dice qué se borró", async () => {
    const { env, llamadas } = await entorno({ "GET /api/gastos/21": json(GASTO), "DELETE /api/gastos/21": vacio });
    const r = await llamar(env, "eliminar", { tipo: "gasto", id: 21 });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["GET /api/gastos/21", "DELETE /api/gastos/21"]);
    expect(r.texto).toBe("Se borró el gasto «Supermercado Ejemplo» del 14/08/2026 por $350.00.");
    expect(r.estructurado).toMatchObject({ tipo: "gasto", id: 21, registro: { monto_centavos: 35000 } });
  });

  it("si la lectura falla (404), no borra", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/gastos/21": vacio });
    const r = await llamar(env, "eliminar", { tipo: "gasto", id: 21 });
    expect(r.esError).toBe(true);
    expect(borrados(llamadas)).toEqual([]);
  });

  it("un tipo desconocido → error de esquema sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "eliminar", { tipo: "tarjeta", id: 4 });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("un gasto por nombre → error que pide el id, sin llamar a la app", async () => {
    const { env, llamadas } = await entorno({});
    const r = await llamar(env, "eliminar", { tipo: "gasto", id: "Supermercado Ejemplo" });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain("id");
    expect(llamadas).toEqual([]);
  });

  it("ingreso (sin lectura por id en la app) → un DELETE y lo dice por id", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/ingresos/51": vacio });
    const r = await llamar(env, "eliminar", { tipo: "ingreso", id: 51 });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["DELETE /api/ingresos/51"]);
    expect(r.texto).toBe("Se borró el ingreso con id 51.");
  });

  it("compra a meses por nombre → lee la compra y la borra", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/msi/13": json({ id: 13, descripcion: "Televisor Ejemplo", monto_total_centavos: 1200000, fecha_compra: "2026-08-14" }),
      "DELETE /api/msi/13": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo: "compra_msi", id: "televisor" });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/msi/13"]);
    expect(r.texto).toBe("Se borró la compra a meses «Televisor Ejemplo» del 14/08/2026 por $12,000.00.");
  });

  it("crédito → lee el crédito y lo borra", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/creditos/11": json({ id: 11, descripcion: "Crédito Ficticio", monto_original_centavos: 6000000 }),
      "DELETE /api/creditos/11": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo: "credito", id: 11 });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["GET /api/creditos/11", "DELETE /api/creditos/11"]);
    expect(r.texto).toBe("Se borró el crédito «Crédito Ficticio» de $60,000.00 con su calendario.");
  });

  it("cuenta con movimientos → consulta /eliminacion y dice que se desactivó", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/cuentas/7/eliminacion": json({ accion: "desactivar" }),
      "DELETE /api/cuentas/7": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo: "cuenta", id: "cuenta ejemplo" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas.indexOf("GET /api/cuentas/7/eliminacion")).toBeLessThan(llamadas.indexOf("DELETE /api/cuentas/7"));
    expect(borrados(llamadas)).toEqual(["DELETE /api/cuentas/7"]);
    expect(r.texto).toContain("«Cuenta Ejemplo»");
    expect(r.texto).toContain("se desactivó");
  });

  it("cuenta sin movimientos → se borró", async () => {
    const { env } = await entorno({
      "GET /api/cuentas/8/eliminacion": json({ accion: "borrar" }),
      "DELETE /api/cuentas/8": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo: "cuenta", id: 8 });
    expect(r.esError, r.texto).toBe(false);
    expect(r.texto).toBe("Se borró la cuenta «Ahorro Ficticio».");
  });

  it("meta → lee la meta y la borra con sus aportaciones", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/metas/12": json({ id: 12, nombre: "Viaje Ejemplo", monto_objetivo_centavos: 2000000 }),
      "DELETE /api/metas/12": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo: "meta", id: "viaje ejemplo" });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/metas/12"]);
    expect(r.texto).toContain("Se borró la meta «Viaje Ejemplo» de $20,000.00");
  });

  it("aportación → la busca en las metas y la borra", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/metas/aportaciones/61": json({ id: 12 }) });
    const r = await llamar(env, "eliminar", { tipo: "aportacion", id: 61 });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/metas/aportaciones/61"]);
    expect(r.texto).toBe("Se borró la aportación a la meta «Viaje Ejemplo» del 20/08/2026 por $500.00.");
  });

  it("plantilla de gasto por nombre → DELETE de gastos-recurrentes", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/gastos-recurrentes/3": vacio });
    const r = await llamar(env, "eliminar", { tipo: "plantilla_gasto", id: "internet" });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/gastos-recurrentes/3"]);
    expect(r.texto).toContain("Se borró el gasto recurrente «Internet Ejemplo» de $599.00");
  });

  it("plantilla de ingreso → DELETE de ingresos-recurrentes", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/ingresos-recurrentes/9": vacio });
    const r = await llamar(env, "eliminar", { tipo: "plantilla_ingreso", id: 9 });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/ingresos-recurrentes/9"]);
    expect(r.texto).toContain("«Nómina Ficticia»");
  });

  it("movimiento de ahorro → lo busca en las cajas y lo borra", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/ahorro": json({
        cajas: [
          {
            id: 8,
            nombre: "Ahorro Ficticio",
            movimientos: [{ id: 71, fecha: "2026-08-31", tipo: "rendimiento", monto_centavos: 12345, nota: "" }],
          },
        ],
      }),
      "DELETE /api/ahorro/movimientos/71": json({ id: 8 }),
    });
    const r = await llamar(env, "eliminar", { tipo: "movimiento_ahorro", id: 71 });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/ahorro/movimientos/71"]);
    expect(r.texto).toBe("Se borró el movimiento (rendimiento) de «Ahorro Ficticio» del 31/08/2026 por $123.45.");
  });

  it("último abono de un crédito → lee el crédito y deshace el último abono", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/creditos/11": json({
        id: 11,
        descripcion: "Crédito Ficticio",
        abonos: [
          { id: 81, fecha: "2026-07-01", monto_centavos: 100000 },
          { id: 82, fecha: "2026-08-01", monto_centavos: 500000 },
        ],
      }),
      "DELETE /api/creditos/11/abonos/ultimo": json({ id: 11 }),
    });
    const r = await llamar(env, "eliminar", { tipo: "ultimo_abono_credito", id: "crédito ficticio" });
    expect(r.esError, r.texto).toBe(false);
    expect(borrados(llamadas)).toEqual(["DELETE /api/creditos/11/abonos/ultimo"]);
    expect(r.texto).toBe("Se borró el último abono del crédito «Crédito Ficticio» del 01/08/2026 por $5,000.00.");
  });

  it("último abono de un crédito sin abonos → error sin borrar", async () => {
    const { env, llamadas } = await entorno({
      "GET /api/creditos/11": json({ id: 11, descripcion: "Crédito Ficticio", abonos: [] }),
    });
    const r = await llamar(env, "eliminar", { tipo: "ultimo_abono_credito", id: 11 });
    expect(r.esError).toBe(true);
    expect(borrados(llamadas)).toEqual([]);
  });

  it("transferencia por su clave de texto → un DELETE", async () => {
    const { env, llamadas } = await entorno({ "DELETE /api/cuentas/transferencias/tr-ejemplo-1": vacio });
    const r = await llamar(env, "eliminar", { tipo: "transferencia", id: "tr-ejemplo-1" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual(["DELETE /api/cuentas/transferencias/tr-ejemplo-1"]);
    expect(r.texto).toContain("transferencia");
  });

  it.each([
    ["plantilla_gasto", 99, "No encontré el gasto recurrente con id 99"],
    ["plantilla_ingreso", 99, "No encontré el ingreso recurrente con id 99"],
    ["aportacion", 999, "No encontré la aportación con id 999"],
    ["movimiento_ahorro", 999, "No encontré el movimiento de ahorro con id 999"],
  ] as const)("%s que no aparece en la lectura → error sin borrar", async (tipo, id, mensaje) => {
    const { env, llamadas } = await entorno({
      "GET /api/ahorro": json({ cajas: [{ id: 8, nombre: "Ahorro Ficticio", movimientos: [] }] }),
      "DELETE /api/gastos-recurrentes/99": vacio,
      "DELETE /api/ingresos-recurrentes/99": vacio,
      "DELETE /api/metas/aportaciones/999": vacio,
      "DELETE /api/ahorro/movimientos/999": vacio,
    });
    const r = await llamar(env, "eliminar", { tipo, id });
    expect(r.esError).toBe(true);
    expect(r.texto).toContain(mensaje);
    expect(borrados(llamadas)).toEqual([]);
  });

  it("una plantilla inactiva se busca entre las inactivas, por id y por nombre (M1)", async () => {
    const inactiva = json([{ id: 5, descripcion: "Gimnasio Ejemplo", monto_centavos: 49900, activa: false }]);
    const { env, llamadas } = await entorno({ "GET /api/gastos-recurrentes": inactiva, "DELETE /api/gastos-recurrentes/5": vacio });
    const r = await llamar(env, "eliminar", { tipo: "plantilla_gasto", id: "gimnasio" });
    expect(r.esError, r.texto).toBe(false);
    expect(llamadas).toEqual([
      "GET /api/gastos-recurrentes?incluir_inactivas=true",
      "GET /api/gastos-recurrentes?incluir_inactivas=true",
      "DELETE /api/gastos-recurrentes/5",
    ]);
    expect(r.texto).toContain("«Gimnasio Ejemplo»");
  });

  it("pago a tarjeta y movimiento de cuenta → un DELETE cada uno", async () => {
    const { env, llamadas } = await entorno({
      "DELETE /api/tarjetas/pagos/91": vacio,
      "DELETE /api/cuentas/movimientos/92": vacio,
    });
    expect((await llamar(env, "eliminar", { tipo: "pago_tarjeta", id: 91 })).texto).toBe("Se borró el pago a tarjeta con id 91.");
    expect((await llamar(env, "eliminar", { tipo: "movimiento_cuenta", id: 92 })).texto).toBe(
      "Se borró el movimiento de cuenta con id 92.",
    );
    expect(llamadas).toEqual(["DELETE /api/tarjetas/pagos/91", "DELETE /api/cuentas/movimientos/92"]);
  });
});
