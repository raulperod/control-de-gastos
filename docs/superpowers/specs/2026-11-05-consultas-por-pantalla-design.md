# Consultas por pantalla — diseño

Fecha: 5 de noviembre de 2026. Estado: **pendiente de revisión**.
Rama `nube`. Interrumpe la tarea 8 de la fase 3 (elección de tamaño), que se retoma al
terminar.

## 1. Problema

En Cloudflare, con el contenedor `lite` y la cuenta de ensayo con 24 meses de datos
ficticios, el Panel tarda **21.4 s de mediana y 26.8 s en el peor caso**. Fijar el
contenedor cerca de Montreal, donde está la base, solo le quitó unos 3 s.

La causa es el número de consultas. Medido en local con el mismo escenario (cada consulta
cuesta unos 85 ms en Cloudflare: un viaje a la base más el trabajo de Python a 1/16 de
CPU):

| Ruta (pantalla) | Consultas | Local total | Esperando a la BD | Python |
|---|---|---|---|---|
| `/api/dashboard` (Panel) | 252 | 695 ms | 507 ms | 187 ms |
| `/api/tarjetas/resumen` (Tarjetas) | 180 | 154 ms | 75 ms | 79 ms |
| `/api/presupuestos/historico` | 132 | 500 ms | 347 ms | 153 ms |
| `/api/tarjetas/{id}/resumen` | 62 | 58 ms | — | — |
| `/api/simulador` | 58 | 148 ms | 95 ms | 53 ms |
| `/api/presupuestos` | 12 | 225 ms | — | — |
| Las demás 24 rutas GET | 2 a 9 | < 75 ms | — | — |

Los patrones que lo provocan:

1. **Una suma por cada corte cerrado.** `cargos_por_corte_cerrado`
   (`servicio_tarjetas.py`) recorre todos los cortes desde el primer movimiento de la
   tarjeta y hace dos consultas por corte. Con 3 tarjetas y 24 meses son 144 consultas.
   El resumen de cada tarjeta además repite sumas sueltas (`total_pagos` dos veces,
   `pagos_aplicados_a_gastos`, `saldo_msi_pendiente`…) y lee la configuración una vez por
   tarjeta.
2. **`salidas_de_dinero()` se recalcula una vez por cada mes y por cada total.** El Panel
   la llama para los gastos directos, las mensualidades, los pagos de crédito, el mes
   anterior, la evolución y el desglose por etiqueta. El histórico de presupuestos la
   llama 12 veces, una por mes, y el simulador una por mes simulado. Cada llamada lee tres
   meses de gastos y construye objetos del ORM con sus etiquetas.
3. **Objetos completos donde bastan columnas.** Armar 2,880 objetos `Gasto` con sus
   etiquetas es la mayor parte del tiempo de Python, que a 1/16 de CPU se multiplica.

## 2. Objetivo y criterios de éxito

- **Meta del dueño:** el Panel en **menos de 1 s (p95)** en Cloudflare, con el tamaño de
  contenedor que haga falta. El tamaño se elige después, con cifras medidas.
- **Ni un centavo distinto.** Cada pantalla devuelve exactamente lo mismo que hoy, campo
  por campo. Las pruebas actuales pasan sin cambiarlas.
- **Consultas fijas.** Cada ruta pesada hace un número de consultas que **no crece** con
  los meses ni con el número de tarjetas, y queda por debajo de su tope:

  | Ruta | Tope de consultas |
  |---|---|
  | `/api/dashboard` | 19 |
  | `/api/tarjetas/resumen` | 8 |
  | `/api/tarjetas/{id}/resumen` | 8 |
  | `/api/presupuestos/historico` | 6 |
  | `/api/simulador` | 12 |
  | `/api/presupuestos` | 7 |

  Revisado durante la implementación: el Panel necesita 19 lecturas fijas y Presupuestos 7; ninguna crece con los datos.

- **Referencia local**, no prueba automática porque los tiempos varían: el Panel con 24
  meses en menos de 150 ms (hoy 695 ms).

## 3. Enfoque: cargar una vez y calcular en memoria

Se eligió sobre sumar en SQL con `GROUP BY` (que duplicaría en SQL el corte efectivo, la
regla inclusiva y el desplazamiento al límite de pago) y sobre guardar totales por corte
(que contradice «el periodo de un gasto no se almacena: se calcula»).

Cada ruta pesada sigue tres pasos:

1. **Lee en un número fijo de consultas** todo lo que su cálculo necesita, para todas las
   tarjetas a la vez, seleccionando solo las columnas que usa (no objetos del ORM).
2. **Calcula en memoria** con funciones puras de `app/dominio/`, que reciben datos
   simples (tuplas o *dataclasses* de fecha, monto, tarjeta e identificadores de
   etiqueta) y no importan el ORM.
3. **Arma la respuesta** igual que hoy.

### Piezas

**Movimientos de tarjetas** (`app/servicios/` + `app/dominio/`):
- Una función de servicio lee, en consultas fijas y para todas las tarjetas activas:
  gastos a crédito (`tarjeta_id`, `fecha`, `monto`), mensualidades MSI con su tarjeta
  (`fecha_corte`, `monto`, `pagada`/`pago_tarjeta_id`) y pagos de tarjeta (`fecha`,
  `monto`).
- Las sumas que hoy hace cada función de `servicio_tarjetas.py` (periodo, corte,
  facturado hasta, total de pagos, saldo MSI, pagos aplicados a gastos, primer
  movimiento, cargos por corte cerrado) pasan a calcularse sobre esos datos en memoria,
  con funciones puras nuevas en `app/dominio/` que usan las de `periodos.py` para
  asignar cada movimiento a su corte.
- `resumen_de_modelo` y `resumen_de_todas` usan esos movimientos ya cargados; el resumen
  de una sola tarjeta carga solo los de esa tarjeta, con las mismas consultas fijas.
- Las funciones sueltas que hoy usan otras partes (por ejemplo `registrar_pago`) se
  conservan con su firma, o se reemplazan en sus llamadas, sin cambiar lo que devuelven.

**Salidas de dinero una sola vez por petición** (`app/servicios/consultas.py`):
- `salidas_de_dinero()` sigue siendo la única fuente del gasto. Cambia por dentro:
  - lee columnas en lugar de objetos del ORM (gastos, mensualidades con su compra y
    tarjeta, pagos de crédito y las etiquetas de cada uno), en consultas fijas;
  - devuelve los mismos `SalidaDeDinero`, con las mismas etiquetas.
- Se agregan funciones puras que, a partir de una lista de salidas ya calculada, sacan
  el total de un mes, el total por origen, el desglose por etiqueta y los totales por
  mes.
- El Panel, el histórico de presupuestos y el simulador piden `salidas_de_dinero()`
  **una vez** para todo el rango que necesitan, y derivan de esa lista cada total.
- Las funciones actuales (`total_gastos_del_mes`, `gastos_por_etiqueta_del_mes`,
  `gastado_por_etiqueta`, `totales_por_mes`…) se conservan para las rutas que piden un
  solo mes, implementadas sobre las mismas funciones puras.
- Los ingresos se agrupan como hoy, pero una vez por rango, no una vez por mes.

**Configuración una vez por petición:**
- `obtener_umbrales` (y lo que lea `configuracion`) se lee una vez por petición y se pasa
  a quien lo necesite, en lugar de consultarse una vez por tarjeta.

**Lo que no cambia:**
- Las reglas de negocio de `app/dominio/` existentes y su comportamiento: día de corte
  efectivo, regla inclusiva, periodos sin huecos, reparto MSI, créditos, descuento de
  nómina fuera del gasto, `MESES_MAXIMOS_HASTA_EL_COBRO`.
- El aislamiento por usuario: el filtro por dueño del ORM (`app/base_datos.py`) también
  aplica a los `select` de columnas de entidades mapeadas, y RLS sigue igual. Una prueba
  lo confirma para las consultas nuevas.
- Los esquemas de respuesta y las rutas.
- Las rutas que ya hacen de 2 a 9 consultas, salvo que el cambio les llegue solo (por
  compartir `salidas_de_dinero()` o la configuración).

## 4. Pruebas

1. **Respuestas de referencia («golden»), antes de tocar el código.**
   - Un escenario ficticio fijo de pruebas (`hoy` fijo), con 24 meses, 3 tarjetas con
     días de corte distintos (incluido uno el día 31), pagos de tarjeta, cortes vencidos
     y al corriente, compras MSI, créditos con y sin tasa, uno por descuento de nómina,
     presupuestos, ingresos y recurrentes.
   - Se guardan como archivos JSON las respuestas actuales de las rutas de la tabla del
     punto 2 (y de `/api/dashboard/gasto-del-mes`).
   - Después de optimizar, cada respuesta debe salir **idéntica** al archivo.
   - Los archivos de referencia se generan una sola vez con el código actual, en un
     commit propio, y no se regeneran durante la optimización.
2. **Consultas fijas.** Una prueba cuenta las consultas de cada ruta de la tabla con el
   escenario recortado a 6 meses y completo a 24. Exige que el número sea **igual** en
   los dos y que no pase del tope.
3. **Dominio.** Las funciones puras nuevas llevan sus propias pruebas de casos límite,
   como pide `CLAUDE.md`:
   - meses cortos y el corte del día 31;
   - febrero bisiesto;
   - cruce de año;
   - un movimiento justo el día del corte (regla inclusiva);
   - tarjeta sin movimientos.
4. **Aislamiento.** Con los usuarios A y B de las pruebas actuales, las rutas optimizadas
   de A no incluyen nada de B.
5. Las suites completas en verde: backend, frontend y Worker.

Revisión adicional: `arquitecto-finanzas` sobre los cambios en `app/dominio/` y en el
reparto por cortes, `revisor-backend` sobre los servicios.

## 5. Medición final

1. Local: la misma medición por ruta del punto 1, con los nuevos números de consultas y
   tiempos.
2. Cloudflare: publicar en el ensayo (`lite`) y correr `medir.ts` con la cuenta del
   ensayo. Si el Panel no baja de 1 s de p95, publicar con `basic` y medir otra vez; si
   tampoco, con `standard-1`.
3. Medir también una escritura (registrar un gasto) para saber si los 0.76 s actuales
   eran consultas o CPU.
4. Con esas cifras el dueño elige el tamaño, y se retoma la tarea 8 de la fase 3.

## 6. Fuera de alcance

- Optimizar las escrituras, salvo lo que mejore solo.
- Caché entre peticiones o en Cloudflare (los datos son de cada usuario; un error
  mostraría datos ajenos).
- Cambiar el esquema de la base o agregar índices, salvo que la medición muestre una
  consulta lenta por sí sola; en ese caso se agrega su migración.
- Cambios en el frontend.

## 7. Riesgos

| Riesgo | Mitigación |
|---|---|
| Cambiar un centavo al mover las sumas de SQL a Python | Respuestas de referencia idénticas y las pruebas actuales sin cambios |
| Duplicar una regla de periodos fuera del dominio | Las funciones nuevas viven en `app/dominio/` y reutilizan `periodos.py`; revisión de `arquitecto-finanzas` |
| Una consulta de columnas que escape del filtro por dueño | Prueba de aislamiento sobre las rutas optimizadas; RLS como segunda capa |
| Más memoria por cargar todo el historial de una tarjeta | Son unos cientos de KB con 24 meses; la medición de memoria en Cloudflare lo confirma |
| Que aun así no baje de 1 s en `lite` | Esperado; se decide el tamaño con la medición del punto 5 |
