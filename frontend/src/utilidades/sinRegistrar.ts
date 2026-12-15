/**
 * Lo sin registrar: pagos cuya fecha ya pasó y que la aplicación no tiene
 * registrados.
 *
 * No es deuda: casi siempre ya se pagó en el banco y falta registrarlo. Se agrupa
 * por tarjeta o crédito porque un renglón por corte llenaba el Panel con 23
 * renglones de una sola tarjeta.
 */

import { plural } from "./texto";

export type GrupoDePago = "tarjeta" | "credito";

/** Un renglón de «Qué pagar»: un corte de tarjeta o un pago de crédito. */
export interface PagoPorVenir {
  clave: string;
  nombre: string;
  /** Lo que va antes de «Vence el…»: de qué corte o qué número de pago es. */
  detalle: string;
  color: string;
  fecha: string;
  diasRestantes: number;
  montoCentavos: number;
  grupo: GrupoDePago;
  /** Sale del sueldo antes de cobrarlo: se descuenta, no se paga a mano. */
  porNomina: boolean;
  /** Adónde lleva el renglón: la pantalla donde se registra ese pago. */
  destino: string;
  /** La tarjeta o el crédito del que sale el pago. */
  origenId: number;
}

export interface GrupoSinRegistrar {
  clave: string;
  nombre: string;
  ruta: string;
  cantidad: number;
  total_centavos: number;
  /** La fecha de pago más antigua del grupo, en ISO. */
  mas_antiguo: string;
}

/**
 * Pasó su fecha y se paga a mano. Un descuento de nómina atrasado no se cuenta:
 * se descuenta de todos modos y no hay nada que registrar.
 */
export function esSinRegistrar(pago: PagoPorVenir): boolean {
  return pago.diasRestantes < 0 && !pago.porNomina;
}

const PREFIJO: Record<GrupoDePago, string> = { tarjeta: "tarjeta-", credito: "credito-" };

/** Un grupo por tarjeta o crédito, del más antiguo al más reciente. */
export function agruparSinRegistrar(pagos: PagoPorVenir[]): GrupoSinRegistrar[] {
  const grupos = new Map<string, GrupoSinRegistrar>();
  for (const pago of pagos) {
    if (!esSinRegistrar(pago)) continue;
    const clave = `${PREFIJO[pago.grupo]}${pago.origenId}`;
    const previo = grupos.get(clave);
    if (previo) {
      previo.cantidad += 1;
      previo.total_centavos += pago.montoCentavos;
      if (pago.fecha < previo.mas_antiguo) previo.mas_antiguo = pago.fecha;
    } else {
      grupos.set(clave, {
        clave,
        nombre: pago.nombre,
        ruta: pago.destino,
        cantidad: 1,
        total_centavos: pago.montoCentavos,
        mas_antiguo: pago.fecha,
      });
    }
  }
  return [...grupos.values()].sort(
    (a, b) => a.mas_antiguo.localeCompare(b.mas_antiguo) || a.nombre.localeCompare(b.nombre),
  );
}

/** «23 cortes sin registrar» en una tarjeta; «2 pagos sin registrar» en un crédito. */
export function textoDelGrupo(grupo: GrupoSinRegistrar): string {
  const unidad = grupo.clave.startsWith(PREFIJO.tarjeta) ? "corte" : "pago";
  return `${plural(grupo.cantidad, unidad)} sin registrar`;
}
