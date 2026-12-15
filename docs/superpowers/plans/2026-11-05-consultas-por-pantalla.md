# Consultas fijas por pantalla — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que las pantallas pesadas (Panel, tarjetas, presupuestos y simulador) hagan un número fijo y pequeño de consultas, sin cambiar un solo centavo de lo que muestran, para que el Panel baje de 1 s en Cloudflare.

**Architecture:** Cada ruta pesada lee lo que necesita en pocas consultas de columnas (no objetos del ORM), para todas las tarjetas a la vez, y calcula en memoria. Las sumas por corte y por periodo se mueven a funciones puras nuevas de `app/dominio/`, que reutilizan `periodos.py`. `salidas_de_dinero()` se calcula una vez por petición, y de esa lista salen todos los totales. Unas respuestas de referencia guardadas antes del cambio garantizan que el resultado es idéntico.

**Tech Stack:** FastAPI, SQLAlchemy 2, psycopg 3, pytest contra Supabase local.

**Spec:** `docs/superpowers/specs/2026-11-05-consultas-por-pantalla-design.md`

## Global Constraints

- Todo en español; dinero en enteros de centavos; fechas `date`/ISO; `hoy` inyectado (CLAUDE.md).
- Las reglas de negocio existentes de `app/dominio/` no cambian de comportamiento. Las funciones nuevas de `app/dominio/` no importan fastapi, sqlalchemy ni `app.modelos`.
- `salidas_de_dinero()` sigue siendo la única fuente del gasto del mes.
- El periodo de un gasto no se almacena; sin cambios de esquema ni migraciones.
- Las respuestas de las rutas no cambian, campo por campo: los archivos de referencia de la tarea 1 son la prueba. Las pruebas existentes no se editan para que pasen.
- Topes de consultas (iguales con 6 y con 24 meses): `/api/dashboard` 15; `/api/tarjetas/resumen` 8; `/api/tarjetas/{id}/resumen` 8; `/api/presupuestos/historico` 6; `/api/simulador` 12; `/api/presupuestos` 6.
- El orden de las etiquetas de un gasto o compra MSI es por `Etiqueta.nombre`, como en la relación del modelo. El residuo del reparto entre etiquetas depende de ese orden.
- Suite del backend: `cd backend && .venv\Scripts\python.exe -m pytest -q` con las variables de `docs/desarrollo-local.md`.

## Review Focus

1. **Tarjeta cuyo día de corte cambió:** las mensualidades MSI cuentan en un corte solo si su `fecha_corte` coincide exactamente con él, igual que el `==` de hoy. Agruparlas «por cercanía» cambiaría el saldo. Prueba en la tarea 2.
2. **Gasto a crédito justo el día del corte o el día siguiente** (regla inclusiva) y **corte del día 31 en febrero**: cada uno cae en el mismo corte que con la suma SQL. Prueba en la tarea 2.
3. **Gasto con dos o más etiquetas:** el reparto del monto y el residuo de centavos coinciden con hoy (etiquetas ordenadas por nombre). Prueba en la tarea 4.
4. **Usuario sin tarjetas o sin movimientos:** las rutas responden lo mismo que hoy, sin errores por listas vacías, y siguen dentro del tope. Prueba en la tarea 3.
5. **Tarjeta inactiva con movimientos:** no aparece en `/api/tarjetas/resumen` (que lista solo activas), pero sus movimientos siguen contando en el gasto del mes (`salidas_de_dinero`). Prueba en la tarea 3.

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `backend/pruebas/escenario_referencia.py` | Escenario ficticio fijo, de 6 o 24 meses, creado por la API para el usuario A |
| `backend/pruebas/referencia/*.json` | Respuestas actuales de las rutas pesadas (se generan una vez) |
| `backend/pruebas/consultas_util.py` | `contar_consultas(cliente, ruta) -> int` |
| `backend/pruebas/test_respuestas_de_referencia.py` | Respuestas idénticas a los archivos |
| `backend/pruebas/test_consultas_por_pantalla.py` | Topes y constancia del número de consultas |
| `backend/app/dominio/movimientos_tarjeta.py` | Datos simples de una tarjeta y sumas por periodo y corte, puras |
| `backend/app/servicios/servicio_tarjetas.py` | Lee los movimientos en consultas fijas y resume con el dominio |
| `backend/app/servicios/consultas.py` | `salidas_de_dinero()` por columnas y totales derivados de una lista |
| `backend/app/servicios/servicio_dashboard.py`, `servicio_presupuestos.py`, `servicio_simulador.py` | Una sola lectura de salidas e ingresos por petición |

---

### Task 1: Escenario y respuestas de referencia

**Files:**
- Create: `backend/pruebas/escenario_referencia.py`, `backend/pruebas/consultas_util.py`, `backend/pruebas/test_respuestas_de_referencia.py`, `backend/pruebas/referencia/` (JSON)
- Create: `backend/pruebas/generar_referencia.py` (script que escribe los JSON; se corre una vez)

**Interfaces:**
- Produces:
  - `HOY_REFERENCIA = date(2026, 11, 5)`;
  - `sembrar(cliente: TestClient, meses: int) -> dict[str, int]`, que crea el escenario y devuelve los ids útiles (`tarjeta_id` de cada tarjeta);
  - `RUTAS_DE_REFERENCIA: list[str]` con la consulta incluida;
  - `contar_consultas(cliente: TestClient, ruta: str) -> int`, que cuenta con `before_cursor_execute` sobre el motor de `app.base_datos` y no cuenta la primera llamada de calentamiento.
- `RUTAS_DE_REFERENCIA` (todas con `hoy=2026-11-05` o `anio=2026&mes=11` según la ruta):
  - `/api/dashboard?hoy=…`
  - `/api/dashboard/gasto-del-mes?hoy=…`
  - `/api/tarjetas/resumen?hoy=…`
  - `/api/tarjetas/{cada tarjeta}/resumen?hoy=…`
  - `/api/presupuestos?anio=2026&mes=11`
  - `/api/presupuestos/historico?anio=2026&mes=11`
  - `/api/simulador?hoy=…`
  - más cualquier otra ruta que la lectura del código muestre que usa `salidas_de_dinero()`, o los resúmenes de tarjeta.
- El escenario se crea solo por la API, con datos ficticios («Supermercado Ejemplo», «Banco Ficticio») y deterministas, sin azar ni reloj. Lleva:
  - 3 tarjetas con días de corte 5, 20 y 31 y días de pago distintos;
  - una tarjeta inactiva con gastos;
  - unos 40 gastos al mes repartidos en efectivo, débito y crédito, algunos con 0, 1 y 2 etiquetas;
  - gastos a crédito en el día del corte y en el día siguiente;
  - pagos de tarjeta, que dejen cortes vencidos, al corriente y pagados;
  - 3 compras MSI, una con residuo de centavos;
  - créditos: uno con tasa, uno sin tasa y uno con `forma_pago = 'descuento_nomina'`;
  - ingresos mensuales;
  - un ingreso y un gasto recurrente;
  - presupuestos de 3 etiquetas en los últimos 12 meses;
  - una caja de ahorro.
  
  Con `meses=6` se crea lo mismo, pero solo los últimos 6 meses.

- [ ] **Step 1:** Escribe `escenario_referencia.py` y `consultas_util.py`. Escribe `generar_referencia.py`: siembra 24 meses con el usuario A (`cliente` de `conftest.py`) y guarda cada respuesta en `referencia/<nombre>.json` con `json.dumps(…, ensure_ascii=False, indent=2, sort_keys=True)`.
- [ ] **Step 2:** Genera los JSON **con el código actual** y revisa que ninguno esté vacío ni sea un error (todas deben responder 200).
- [ ] **Step 3:** Escribe `test_respuestas_de_referencia.py`, parametrizado por ruta: siembra 24 meses, pide la ruta y compara su JSON con el archivo (`==` sobre los objetos ya cargados). Corre la prueba. Expected: PASS con el código actual.
- [ ] **Step 4:** Commit aparte, solo con los archivos de referencia y su prueba: `git commit -m "Respuestas de referencia de las pantallas pesadas antes de optimizar"`. A partir de aquí **nadie regenera los JSON**. Si una tarea no logra igualarlos, se detiene y lo reporta.

### Task 2: Sumas de tarjeta en el dominio

**Files:**
- Create: `backend/app/dominio/movimientos_tarjeta.py`
- Test: `backend/pruebas/test_movimientos_tarjeta.py` (puro) y `backend/pruebas/test_movimientos_tarjeta_equivalencia.py` (contra la base)

**Interfaces:**
- Produces, en `movimientos_tarjeta.py`:
  ```python
  @dataclass(frozen=True)
  class MovimientosDeTarjeta:
      gastos: tuple[tuple[date, int], ...]            # (fecha, monto) de cada gasto con tarjeta_id = la tarjeta
      mensualidades: tuple[tuple[date, int, bool], ...]  # (fecha_corte, monto, cubierta_por_pago)
      pagos: tuple[tuple[date, int], ...]             # (fecha, monto) de cada pago de tarjeta
  def total_gastos_periodo(m, inicio: date, fin: date) -> int
  def total_mensualidades_corte(m, fecha_corte: date) -> int
  def total_gastos_a_credito(m) -> int
  def pagos_aplicados_a_gastos(m) -> int
  def cargos_facturados_hasta(m, corte: date) -> int
  def primer_movimiento(m) -> date | None
  def cargos_por_corte_cerrado(m, dia_corte: int, hasta_corte: date) -> list[tuple[date, int]]
  def total_pagos(m) -> int
  def total_pagos_periodo(m, inicio: date, fin: date) -> int
  def saldo_msi_pendiente(m) -> int
  ```
  Cada función reproduce **exactamente** el filtro de su homónima en `servicio_tarjetas.py` (líneas 63-207 hoy). Léelas una por una antes de escribir: qué columnas filtran, si usan `<=` o `==`, y qué mensualidades cuenta `saldo_msi_pendiente`. Si una necesita un dato que la tupla no trae, agrega el campo a la tupla y anótalo en el reporte.
- `cargos_por_corte_cerrado`, en una sola pasada:
  1. agrupa los gastos por `corte_que_cubre(fecha, dia_corte)` y las mensualidades por su `fecha_corte` exacta;
  2. recorre `cortes_en_rango(corte_que_cubre(primero, dia_corte), hasta_corte, dia_corte)`;
  3. devuelve solo los cortes con total > 0, del más viejo al más nuevo.
  
  Las mensualidades cuya `fecha_corte` no está en esa lista no cuentan, igual que hoy.

- [ ] **Step 1: Pruebas puras.** Casos:
  - corte el día 31 en febrero de 2027 y en febrero bisiesto de 2028;
  - gasto en el día del corte (entra en ese corte) y en el día siguiente (entra en el siguiente);
  - cruce de año (corte el 20 de diciembre → periodo hasta el 20 de enero);
  - tarjeta sin movimientos: totales en 0, `primer_movimiento` en `None` y `cargos_por_corte_cerrado` vacío;
  - mensualidad con una `fecha_corte` que no coincide con ningún corte calculado: no cuenta (foco 1);
  - mensualidades cubiertas por un pago frente a no cubiertas en `pagos_aplicados_a_gastos` y `saldo_msi_pendiente`.
- [ ] **Step 2: Prueba de equivalencia.** Con el escenario de 24 meses de la tarea 1:
  - para cada tarjeta, carga sus movimientos con una consulta de prueba y compara cada función nueva con su homónima de `servicio_tarjetas` todavía existente;
  - usa al menos 30 fechas de corte y rangos distintos, incluido cada corte desde el primer movimiento;
  - deben salir iguales.
- [ ] **Step 3:** Corre las dos pruebas. Expected: FAIL (el módulo no existe).
- [ ] **Step 4:** Implementa `movimientos_tarjeta.py`.
- [ ] **Step 5:** Corre las dos pruebas y la suite completa. Expected: PASS.
- [ ] **Step 6:** Commit: `git commit -m "Dominio: sumas de tarjeta por periodo y corte sobre movimientos en memoria"`

### Task 3: Resúmenes de tarjeta con consultas fijas

**Files:**
- Modify: `backend/app/servicios/servicio_tarjetas.py`
- Test: `backend/pruebas/test_consultas_por_pantalla.py` (se crea aquí; las tareas 5 y 6 le agregan casos)

**Interfaces:**
- Consumes: `MovimientosDeTarjeta` y sus funciones (tarea 2); `sembrar` y `contar_consultas` (tarea 1).
- Produces:
  - `cargar_movimientos(sesion: Session, tarjeta_ids: list[int]) -> dict[int, MovimientosDeTarjeta]`, con exactamente 3 consultas de columnas (gastos, mensualidades unidas a su compra, pagos), cualquiera que sea el número de tarjetas;
  - `resumen_de_modelo(sesion, tarjeta, hoy=None, *, movimientos: MovimientosDeTarjeta | None = None, umbrales: UmbralesConfigurados | None = None) -> ResumenTarjeta`;
  - `resumen_de_todas(sesion, hoy=None, *, umbrales: UmbralesConfigurados | None = None) -> list[ResumenTarjeta]`, que carga los movimientos de todas las tarjetas activas una vez y la configuración una vez.
- Las funciones SQL de suma que queden sin uso en `servicio_tarjetas.py` se borran. Antes, la prueba de equivalencia de la tarea 2 pasa a comparar contra los valores esperados de la referencia, o se elimina si ya no tiene contra qué comparar (anótalo). Las que sigan usándose en escrituras, como `registrar_pago`, se conservan.

- [ ] **Step 1: Pruebas que fallan**, en `test_consultas_por_pantalla.py`:
  - `test_tope_de_consultas[ruta]` para `/api/tarjetas/resumen` y `/api/tarjetas/{id}/resumen`: con 24 meses, consultas ≤ 8;
  - `test_consultas_constantes[ruta]`: el mismo número con 6 que con 24 meses;
  - `test_sin_tarjetas_dentro_del_tope`: un usuario recién creado, sin tarjetas, también queda ≤ 8 y responde 200 (foco 4);
  - `test_tarjeta_inactiva_fuera_del_resumen_y_dentro_del_gasto`: en el escenario, la tarjeta inactiva no sale en `/api/tarjetas/resumen` y su gasto sí aparece en `/api/dashboard/gasto-del-mes` (foco 5).
- [ ] **Step 2:** Corre las pruebas. Expected: FAIL en los topes (180 y 62 hoy).
- [ ] **Step 3:** Implementa con la regla del dominio y las interfaces de arriba.
- [ ] **Step 4:** Corre `test_consultas_por_pantalla.py`, `test_respuestas_de_referencia.py` y la suite completa. Expected: PASS, con las referencias idénticas.
- [ ] **Step 5:** Commit: `git commit -m "Resúmenes de tarjeta con consultas fijas"`

### Task 4: `salidas_de_dinero()` por columnas

**Files:**
- Modify: `backend/app/servicios/consultas.py`
- Test: `backend/pruebas/test_salidas_por_columnas.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class EtiquetaSimple: id: int; nombre: str; color: str`;
  - `SalidaDeDinero.etiquetas: list[EtiquetaSimple]` (hoy son `Etiqueta` del ORM). `repartir_por_etiqueta` acepta `EtiquetaSimple`, o cualquier objeto con `id`, `nombre` y `color`.
- `salidas_de_dinero(sesion, desde, hasta)`:
  - misma firma y mismo orden de salida;
  - lee en un número fijo de consultas de columnas:
    - las tarjetas (días);
    - los gastos del rango de captura con el alias de su tarjeta;
    - las etiquetas de esos gastos, en una sola consulta sobre `gasto_etiqueta` unida a `etiquetas` y ordenada por `Etiqueta.nombre`;
    - las mensualidades con su compra, la tarjeta de la compra y sus etiquetas;
    - los pagos de crédito con su crédito y su etiqueta;
  - no instancia objetos del ORM.

- [ ] **Step 1: Pruebas que fallan:**
  - `test_salidas_no_crecen_con_los_gastos`: con el escenario de 6 y de 24 meses, el número de consultas de `salidas_de_dinero(sesion, desde, hasta)` sobre todo el rango es el mismo y ≤ 7;
  - `test_reparto_de_un_gasto_con_dos_etiquetas`: un gasto de 1001 centavos con las etiquetas «Transporte» y «Despensa» reparte en orden por nombre («Despensa» y luego «Transporte») exactamente como `repartir_entre_etiquetas(1001, 2)`, igual que hoy; la prueba se escribe y pasa contra el código actual antes de cambiarlo (foco 3).
- [ ] **Step 2:** Corre las pruebas. Expected: FAIL la de consultas.
- [ ] **Step 3:** Implementa.
- [ ] **Step 4:** Corre las pruebas, las referencias y la suite. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Salidas de dinero por columnas, sin objetos del ORM"`

### Task 5: Panel con una sola lectura de salidas e ingresos

**Files:**
- Modify: `backend/app/servicios/consultas.py`, `backend/app/servicios/servicio_dashboard.py`
- Test: `backend/pruebas/test_consultas_por_pantalla.py` (agrega casos), `backend/pruebas/test_totales_de_salidas.py`

**Interfaces:**
- Consumes: `salidas_de_dinero` (tarea 4); `resumen_de_todas(…, umbrales=…)` (tarea 3).
- Produces, en `consultas.py` (puras sobre una lista ya calculada; no consultan la base):
  ```python
  def salidas_del_mes_de(salidas: list[SalidaDeDinero], anio: int, mes: int) -> list[SalidaDeDinero]
  def sumar_salidas(salidas: list[SalidaDeDinero], origen: str | None = None) -> int
  def gastos_por_mes_de(salidas: list[SalidaDeDinero]) -> dict[tuple[int, int], int]
  def por_etiqueta_de(salidas: list[SalidaDeDinero]) -> list[TotalPorEtiqueta]
  def ingresos_por_mes(sesion: Session, desde: date, hasta: date) -> dict[tuple[int, int], int]  # una consulta
  ```
  Las funciones de hoy (`total_gastos_del_mes`, `total_*_del_mes`, `gastos_por_etiqueta_del_mes`, `gastado_por_etiqueta`, `totales_por_mes`, `detalle_gastos_del_mes`) se conservan con su firma, implementadas sobre estas.
- `servicio_dashboard.construir`:
  - calcula **una** lista con `salidas_de_dinero(sesion, desde, hasta)`, desde el primer día del primer mes de la evolución (`MESES_EVOLUCION`) hasta el último día del mes pedido, que cubre el mes anterior;
  - pide **una** vez `ingresos_por_mes` para el mismo rango;
  - pide **una** vez la configuración;
  - de ahí salen el resumen del mes, la comparación con el anterior, la evolución y el desglose por etiqueta.
  
  Lo demás del Panel (créditos, MSI, recurrentes, pagos próximos) se revisa con `contar_consultas`. Si algo hace una consulta por elemento, se carga una vez.

- [ ] **Step 1: Pruebas que fallan:**
  - `test_tope_de_consultas[/api/dashboard]`: ≤ 15;
  - `test_consultas_constantes[/api/dashboard]`: igual con 6 que con 24 meses;
  - en `test_totales_de_salidas.py`: `sumar_salidas` por origen, `salidas_del_mes_de` con una salida el último día del mes y otra el primero del siguiente, y `gastos_por_mes_de` con un cruce de año.
- [ ] **Step 2:** Corre las pruebas. Expected: FAIL (252 consultas hoy).
- [ ] **Step 3:** Implementa.
- [ ] **Step 4:** Corre las pruebas, las referencias y la suite. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Panel con una sola lectura de salidas, ingresos y configuración"`

### Task 6: Presupuestos y simulador

**Files:**
- Modify: `backend/app/servicios/servicio_presupuestos.py`, `backend/app/servicios/servicio_simulador.py`
- Test: `backend/pruebas/test_consultas_por_pantalla.py` (agrega casos)

**Interfaces:**
- Consumes: las funciones de la tarea 5.
- `historico`:
  - **una** lista de salidas para los 12 meses;
  - **una** consulta de todos los presupuestos del rango;
  - el gastado por etiqueta de cada mes sale de `por_etiqueta_de(salidas_del_mes_de(…))`.
- `obtener_mes`: mismo patrón, para un mes.
- `simular`: **una** lista de salidas y **un** `ingresos_por_mes` para todos los meses simulados, en lugar de una llamada por mes. Las proyecciones no cambian.

- [ ] **Step 1: Pruebas que fallan:** `test_tope_de_consultas` y `test_consultas_constantes` para `/api/presupuestos/historico` (≤ 6), `/api/presupuestos` (≤ 6) y `/api/simulador` (≤ 12).
- [ ] **Step 2:** Corre las pruebas. Expected: FAIL (132, 12 y 58 hoy).
- [ ] **Step 3:** Implementa.
- [ ] **Step 4:** Corre las pruebas, las referencias y la suite. Expected: PASS.
- [ ] **Step 5:** Commit: `git commit -m "Presupuestos y simulador con una sola lectura por petición"`

### Task 7: Aislamiento y medición local

**Files:**
- Test: `backend/pruebas/test_aislamiento.py` (agrega casos)
- Create: `scripts/medir_consultas.py`; Modify: `docs/desarrollo-local.md` (una sección corta sobre cómo correrlo)

**Interfaces:**
- `scripts/medir_consultas.py` reproduce la tabla del punto 1 del spec: consultas, tiempo total, espera a la base y tiempo de Python para cada ruta GET de `/api`. Se niega a correr contra una base que no sea local (como `preparar_base_local.py`). Crea un usuario temporal `@pruebas.invalid`, siembra el escenario de referencia de 24 meses y lo borra al terminar.

- [ ] **Step 1: Prueba que falla o pasa por aislamiento.** `test_pantallas_optimizadas_no_muestran_datos_de_otro`:
  1. siembra el escenario para A;
  2. B crea una tarjeta y un gasto «Ficticio de B»;
  3. las 7 rutas de referencia de A no contienen ese texto ni el id de la tarjeta de B;
  4. las de B no contienen nada de A.
- [ ] **Step 2:** Corre la prueba. Expected: PASS. Si falla, es un defecto de las tareas 3 a 6: se corrige con su propia prueba.
- [ ] **Step 3:** Escribe `scripts/medir_consultas.py` y córrelo. Pega la tabla en el reporte.
  Expected: todas las rutas de la tabla del spec dentro de su tope, y `/api/dashboard` con menos de 150 ms en local (referencia, no prueba).
- [ ] **Step 4:** Commit: `git commit -m "Aislamiento de las pantallas optimizadas y medición local de consultas"`

### Task 8: Medición en Cloudflare (controlador con el dueño)

No es tarea de implementador: publicar cuesta dinero y la medición usa la cuenta del dueño.

- [ ] **Step 1:** Con la suite en verde, publica en el ensayo (`lite`): `npx wrangler deploy --var FINANZAS_SUPABASE_URL:<URL>` desde `nube/`. Antes, la interfaz se compila igual que en la fase 3, porque no cambió. Esto **requiere el visto bueno del dueño**.
- [ ] **Step 2 (dueño):** `node scripts\medir.ts` tras 4 minutos sin uso, con la cuenta del ensayo, que ya tiene los 24 meses sembrados. También registra un gasto en la app y anota cuánto tarda.
- [ ] **Step 3:** Si el p95 del Panel ≥ 1 s, cambia `instance_type` a `basic`, publica con visto bueno y mide otra vez. Si sigue ≥ 1 s, prueba `standard-1`.
- [ ] **Step 4:** Escribe el informe `docs/superpowers/informes/2026-11-05-consultas-por-pantalla.md`, con las cifras de antes y después (local y Cloudflare), el tamaño medido y su costo estimado. Con eso se retoma la tarea 8 de la fase 3.
