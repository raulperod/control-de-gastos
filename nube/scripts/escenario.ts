// Escenario de carga: 24 meses de movimientos ficticios, puro y determinista.
// Las fechas se manejan como texto AAAA-MM-DD, nunca con Date.

export interface AltaTarjeta {
  alias: string;
  banco: string;
  dia_corte: number;
  dia_limite_pago: number;
  limite_credito_centavos: number;
  color: string;
}

// La API asigna los identificadores; aquí las tarjetas se referencian por su posición
// en `Escenario.tarjetas` y `sembrar.ts` la traduce a `tarjeta_id`.
export interface AltaGasto {
  fecha: string;
  descripcion: string;
  monto_centavos: number;
  metodo_pago: "efectivo" | "debito" | "credito";
  tarjeta_indice: number | null;
}

export interface AltaIngreso {
  fecha: string;
  tipo: "nomina" | "bono" | "trabajo_extra";
  monto_centavos: number;
  descripcion: string;
}

export interface AltaMsi {
  tarjeta_indice: number;
  descripcion: string;
  monto_total_centavos: number;
  num_meses: number;
  fecha_compra: string;
  meses_pagados: number;
}

export interface AltaCredito {
  descripcion: string;
  tipo: "automotriz" | "personal";
  institucion: string;
  monto_original_centavos: number;
  num_pagos: number;
  pago_centavos: number;
  tasa_anual_bps: number;
  periodicidad: "mensual";
  fecha_primer_pago: string;
  dia_pago_1: number;
  forma_pago: "debito";
  pagos_realizados: number;
}

export interface Escenario {
  tarjetas: AltaTarjeta[];
  gastos: AltaGasto[];
  ingresos: AltaIngreso[];
  comprasMsi: AltaMsi[];
  creditos: AltaCredito[];
}

const MESES = 24;
const GASTOS_POR_MES = 120;
const DESCRIPCIONES = [
  "Supermercado Ejemplo",
  "Gasolinera Ejemplo",
  "Farmacia Ejemplo",
  "Restaurante Ejemplo",
  "Cafetería Ejemplo",
  "Papelería Ejemplo",
  "Tienda de Conveniencia Ejemplo",
  "Transporte Ejemplo",
  "Cine Ejemplo",
  "Ferretería Ejemplo",
];

const dos = (n: number) => String(n).padStart(2, "0");
const texto = (anio: number, mes: number, dia: number) => `${anio}-${dos(mes)}-${dos(dia)}`;

// Siempre sobre (año, mes), nunca sumando días.
function sumarMeses(anio: number, mes: number, n: number): [number, number] {
  const indice = anio * 12 + (mes - 1) + n;
  return [Math.floor(indice / 12), (indice % 12) + 1];
}

export function escenarioNormal(hoy: string): Escenario {
  const [anioHoy, mesHoy, diaHoy] = hoy.split("-").map(Number);
  const tarjetas: AltaTarjeta[] = [
    { alias: "Tarjeta Uno", banco: "Banco Ficticio", dia_corte: 5, dia_limite_pago: 25, limite_credito_centavos: 15_000_000, color: "#007aff" },
    { alias: "Tarjeta Dos", banco: "Banco Ficticio", dia_corte: 15, dia_limite_pago: 5, limite_credito_centavos: 10_000_000, color: "#34c759" },
    { alias: "Tarjeta Tres", banco: "Banco Ficticio", dia_corte: 28, dia_limite_pago: 18, limite_credito_centavos: 8_000_000, color: "#ff9500" },
  ];

  const gastos: AltaGasto[] = [];
  const ingresos: AltaIngreso[] = [];
  for (let m = 0; m < MESES; m++) {
    const [anio, mes] = sumarMeses(anioHoy, mesHoy, m - (MESES - 1));
    const topeDia = m === MESES - 1 ? diaHoy : 28;
    for (let k = 0; k < GASTOS_POR_MES; k++) {
      const i = m * GASTOS_POR_MES + k;
      const forma = i % 4;
      gastos.push({
        fecha: texto(anio, mes, 1 + ((k * 7 + m) % topeDia)),
        descripcion: DESCRIPCIONES[i % DESCRIPCIONES.length],
        monto_centavos: 5_000 + ((i * 7_919) % 150_000),
        metodo_pago: forma === 0 ? "efectivo" : forma === 1 ? "debito" : "credito",
        tarjeta_indice: forma >= 2 ? (i + forma) % tarjetas.length : null,
      });
    }
    ingresos.push({
      fecha: texto(anio, mes, 1),
      tipo: "nomina",
      monto_centavos: 2_500_000 + m * 1_000,
      descripcion: "Nómina Ejemplo",
    });
    ingresos.push({
      fecha: texto(anio, mes, Math.min(15, topeDia)),
      tipo: m % 3 === 0 ? "bono" : "trabajo_extra",
      monto_centavos: 300_000 + m * 500,
      descripcion: "Ingreso extra Ejemplo",
    });
  }

  const fechaHace = (meses: number, dia: number) => {
    const [anio, mes] = sumarMeses(anioHoy, mesHoy, -meses);
    return texto(anio, mes, dia);
  };
  const comprasMsi: AltaMsi[] = [
    { tarjeta_indice: 0, descripcion: "Pantalla Ejemplo", monto_total_centavos: 1_200_000, num_meses: 24, fecha_compra: fechaHace(3, 10), meses_pagados: 0 },
    { tarjeta_indice: 1, descripcion: "Lavadora Ejemplo", monto_total_centavos: 2_400_000, num_meses: 24, fecha_compra: fechaHace(8, 12), meses_pagados: 0 },
    { tarjeta_indice: 2, descripcion: "Laptop Ejemplo", monto_total_centavos: 3_600_000, num_meses: 24, fecha_compra: fechaHace(12, 20), meses_pagados: 0 },
  ];

  const creditos: AltaCredito[] = [
    {
      descripcion: "Auto Ejemplo", tipo: "automotriz", institucion: "Banco Ficticio",
      monto_original_centavos: 24_000_000, num_pagos: 48, pago_centavos: 637_000, tasa_anual_bps: 1250,
      periodicidad: "mensual", fecha_primer_pago: fechaHace(10, 10), dia_pago_1: 10,
      forma_pago: "debito", pagos_realizados: 0,
    },
    {
      descripcion: "Préstamo personal Ejemplo", tipo: "personal", institucion: "Banco Ficticio",
      monto_original_centavos: 6_000_000, num_pagos: 48, pago_centavos: 176_000, tasa_anual_bps: 1800,
      periodicidad: "mensual", fecha_primer_pago: fechaHace(4, 20), dia_pago_1: 20,
      forma_pago: "debito", pagos_realizados: 0,
    },
  ];

  return { tarjetas, gastos, ingresos, comprasMsi, creditos };
}
