/** Qué cuenta se propone al capturar un movimiento. */

import type { Cuenta } from "../tipos";

export type OrigenDeCuenta =
  | "gasto_debito"
  | "gasto_efectivo"
  | "ingreso"
  | "pago_tarjeta"
  | "pago_credito"
  | "plantilla";

/**
 * La cuenta que conviene proponer, o `null` si ninguna. Solo mira las activas:
 * una cuenta desactivada no recibe movimientos nuevos.
 *
 * `habitual` es la cuenta de pago de la tarjeta o del crédito, o la de la plantilla.
 */
export function cuentaPorOmision(
  origen: OrigenDeCuenta,
  cuentas: Cuenta[],
  habitual?: number | null,
): number | null {
  const activas = cuentas.filter((cuenta) => cuenta.activa);
  const principal = activas.find((cuenta) => cuenta.principal)?.id ?? null;

  switch (origen) {
    case "gasto_debito":
    case "ingreso": {
      if (principal !== null) return principal;
      const debito = activas.filter((cuenta) => cuenta.tipo === "debito");
      return debito.length === 1 ? debito[0].id : null;
    }
    case "gasto_efectivo":
      return activas.find((cuenta) => cuenta.tipo === "efectivo")?.id ?? null;
    case "pago_tarjeta":
    case "pago_credito":
    case "plantilla":
      return habitual != null && activas.some((cuenta) => cuenta.id === habitual)
        ? habitual
        : principal;
  }
}
