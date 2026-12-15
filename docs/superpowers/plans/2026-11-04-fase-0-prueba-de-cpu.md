# Fase 0: prueba de CPU del Panel — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Medir en un Worker real de Cloudflare, plan gratuito, si el cálculo del Panel cabe en 10 ms de CPU por petición, y dejar por escrito la decisión de seguir o replantear.

**Architecture:** Un Worker desechable en la carpeta `prueba-cpu/`, en la rama `prueba/fase-0-cpu`, que **nunca se fusiona**. Porta a TypeScript el dominio de calendario y periodos (fiel a Python, con sus pruebas) y una versión mínima, pero con el mismo volumen de trabajo, del cálculo del Panel. Lo ejecuta sobre datos ficticios generados de forma determinista y decodificados desde texto, como los entregaría el driver de Postgres. Se mide primero en Node como referencia barata y luego en Cloudflare con las métricas de CPU del panel de Workers. Lo único que llega a `master` es el informe.

**Tech Stack:** TypeScript 5, Wrangler 4, Vitest, Node 20.10 (el del equipo).

**Spec:** `docs/superpowers/specs/2026-11-04-despliegue-cloudflare-supabase-design.md` (secciones 5, «Presupuesto de CPU», y 8, fase 0).

## Global Constraints

- Plan gratuito de Workers: **10 ms de CPU por petición HTTP**. El tiempo de espera de E/S no cuenta.
- El código de esta fase es desechable: vive solo en la rama `prueba/fase-0-cpu` y no se fusiona. Solo el informe va a `master`.
- Dinero en enteros de centavos (`number`); nunca flotantes en montos.
- Prohibido `new Date("AAAA-MM-DD")` y cualquier `Date` en el dominio. Las fechas entran y salen como texto ISO; por dentro son **números de día** (días desde 1970-01-01) calculados con aritmética civil pura.
- Datos de ejemplo siempre ficticios («Supermercado Ejemplo», «Banco Ficticio»).
- Nombres, comentarios, mensajes y commits en español.
- Dentro de un Worker, `performance.now()` no sirve para medir CPU. La medición real sale de las métricas de Cloudflare, no de temporizadores en el código.

## Review Focus

1. **Datos que no representan a un usuario real.** Si el volumen es pequeño, la prueba pasa sin decir nada. El escenario `pesada` (Task 4) debe tener los tamaños exactos que fija el plan; la prueba `genera el volumen pesado declarado` lo comprueba.
2. **Optimizar antes de tiempo.** Un Panel con menos trabajo que el real mide algo que no existe. `construirPanel` recorre **todo** el historial, sin ventanas, como peor caso; la prueba `recorre todos los gastos del escenario` lo comprueba.
3. **Costo de decodificar.** Convertir los `bigint` y las fechas que llegan como texto cuesta CPU y en producción ocurre en cada petición. La ruta decodifica en cada llamada; solo el escenario crudo se reutiliza; la prueba `decodifica en cada petición` lo comprueba.
4. **El caché de una ejecución anterior.** Si el Worker guardara el resultado en una variable global, las peticiones siguientes medirían cero. La prueba `dos peticiones seguidas recalculan` lo comprueba con un contador de cálculos.
5. **Fechas límite mal portadas.** Si `salidaDeCompraACredito` difiere de Python, el reparto por mes cambia y la medición deja de ser representativa. Las pruebas de la Task 2 copian los casos de `backend/pruebas/test_periodos.py` con sus valores exactos.

---

## Estructura de archivos (todo en la rama `prueba/fase-0-cpu`)

```
prueba-cpu/
  package.json            scripts: pruebas, medir, dev, desplegar
  tsconfig.json
  wrangler.toml           name = "prueba-cpu-control-gastos", observability activado
  src/
    dominio/fechas.ts     número de día <-> ISO, sumarMeses, último día del mes
    dominio/periodos.ts   puerto fiel de backend/app/dominio/periodos.py
    datos/escenario.ts    generador determinista de datos ficticios
    datos/filas.ts        filas como texto (forma del driver) y su decodificación
    panel.ts              construirPanel: el trabajo del Panel, sin base de datos
    worker.ts             fetch: /salud y /panel?escala=normal|pesada
  pruebas/
    fechas.prueba.ts
    periodos.prueba.ts
    escenario.prueba.ts
    panel.prueba.ts
    worker.prueba.ts
  scripts/medir-en-node.ts
  scripts/disparar.ts     manda N peticiones al Worker desplegado
docs/superpowers/informes/2026-11-04-fase-0-cpu.md   (este sí va a master)
```

---

### Task 1: Rama, andamio y Worker que responde

**Files:**
- Create: `prueba-cpu/package.json`, `prueba-cpu/tsconfig.json`, `prueba-cpu/wrangler.toml`, `prueba-cpu/src/worker.ts`, `prueba-cpu/pruebas/worker.prueba.ts`

**Interfaces:**
- Produces: `export default { fetch(request: Request): Promise<Response> }` en `src/worker.ts`; `GET /salud` responde `200` con `{"estado":"ok"}`.

- [ ] **Step 1:** Crear la rama `prueba/fase-0-cpu` desde `master` (`git switch -c prueba/fase-0-cpu`).
- [ ] **Step 2:** Crear el `package.json` con `wrangler@^4`, `typescript@^5`, `vitest@^2`, `tsx` y `@cloudflare/workers-types`. Scripts: `"pruebas": "vitest run"`, `"medir": "tsx scripts/medir-en-node.ts"`, `"dev": "wrangler dev"`, `"desplegar": "wrangler deploy"`. En `wrangler.toml`: `name = "prueba-cpu-control-gastos"`, `main = "src/worker.ts"`, `compatibility_date = "2026-11-01"` y el bloque `[observability] enabled = true, head_sampling_rate = 1`.
- [ ] **Step 3:** Escribir la prueba que falla, `pruebas/worker.prueba.ts`: `responde /salud con estado ok`. Importa el `default` de `src/worker.ts`, llama a `fetch(new Request("http://x/salud"))` y espera `status === 200` y el cuerpo `{ estado: "ok" }`. Para cualquier otra ruta espera `404`.
- [ ] **Step 4:** Ejecutar `npm run pruebas` dentro de `prueba-cpu/`. Debe fallar porque `src/worker.ts` no existe.
- [ ] **Step 5:** Implementar el `fetch` mínimo.
- [ ] **Step 6:** Ejecutar `npm run pruebas` (debe pasar) y `npx wrangler dev`. Con `curl http://127.0.0.1:8787/salud` debe salir `{"estado":"ok"}`.
- [ ] **Step 7:** Hacer commit: `git add prueba-cpu && git commit -m "Prueba de CPU: andamio del Worker"`.

### Task 2: Calendario y periodos fieles a Python

**Files:**
- Create: `prueba-cpu/src/dominio/fechas.ts`, `prueba-cpu/src/dominio/periodos.ts`
- Test: `prueba-cpu/pruebas/fechas.prueba.ts`, `prueba-cpu/pruebas/periodos.prueba.ts`

**Interfaces:**
- Produces, en `fechas.ts` (`Dia` = `number`, días desde 1970-01-01):
  - `diaDeISO(iso: string): Dia`
  - `isoDeDia(dia: Dia): string`
  - `partesDeDia(dia: Dia): { anio: number; mes: number; dia: number }`
  - `diaDe(anio: number, mes: number, dia: number): Dia`
  - `ultimoDiaDelMes(anio: number, mes: number): number`
  - `sumarMeses(anio: number, mes: number, meses: number): [number, number]`
  - `fechaConDiaRecortado(anio: number, mes: number, dia: number): Dia`
- Produces, en `periodos.ts` (mismos nombres que Python, en camelCase):
  - `diaCorteEfectivo`, `corteQueCubre`, `corteAnterior`, `corteSiguiente`, `rangoDelPeriodo`, `proximoCorte`, `ultimoCorte`, `cortesEnRango`, `fechaLimitePago`, `salidaDeCompraACredito`
  - `MESES_MAXIMOS_HASTA_EL_COBRO = 2`
  - Todas reciben y devuelven `Dia`. Un día fuera de 1–31 lanza `Error` con un mensaje en español.

- [ ] **Step 1:** Escribir `fechas.prueba.ts`:
  - `diaDeISO("1970-01-01") === 0`
  - ida y vuelta ISO → `Dia` → ISO, día por día, de `2024-01-01` a `2030-12-31`, sin un solo error
  - `ultimoDiaDelMes(2028, 2) === 29`, `ultimoDiaDelMes(2026, 2) === 28`, `ultimoDiaDelMes(2100, 2) === 28`
  - `sumarMeses(2026, 11, 3)` da `[2027, 2]` y `sumarMeses(2026, 1, -1)` da `[2025, 12]`
- [ ] **Step 2:** Escribir `periodos.prueba.ts` con los casos de `backend/pruebas/test_periodos.py`, líneas 29 a 170, con sus valores exactos. Entre ellos:
  - `diaCorteEfectivo(31, 2028, 2)` es `2028-02-29`
  - `corteQueCubre("2026-03-15", 15)` es `2026-03-15` (regla inclusiva)
  - `corteQueCubre("2026-01-31", 30)` es `2026-02-28`
  - `corteQueCubre("2026-12-20", 15)` es `2027-01-15`
  - los rangos 31-ene → 28-feb → 31-mar son contiguos
  - todo día de 2026 cae dentro de su propio periodo
  - `fechaLimitePago("2026-03-15", 15)` es `2026-04-15`
  - `fechaLimitePago("2026-12-28", 15)` es `2027-01-15`
  - `fechaLimitePago("2026-01-31", 31)` es `2026-02-28`

  Las fechas se escriben en ISO en la prueba y se convierten con `diaDeISO`.
- [ ] **Step 3:** Ejecutar `npm run pruebas`. Debe fallar porque los módulos no existen.
- [ ] **Step 4:** Implementar `fechas.ts` con la conversión civil de días (algoritmo `days_from_civil` / `civil_from_days` de Howard Hinnant), sin `Date`.
- [ ] **Step 5:** Implementar `periodos.ts` traduciendo línea por línea `backend/app/dominio/periodos.py` y `calendario.py`.
- [ ] **Step 6:** Ejecutar `npm run pruebas`. Todo debe pasar.
- [ ] **Step 7:** Hacer commit: `git add prueba-cpu && git commit -m "Prueba de CPU: calendario y periodos portados con sus casos de Python"`.

### Task 3: Filas como texto y su decodificación

**Files:**
- Create: `prueba-cpu/src/datos/filas.ts`
- Test: dentro de `prueba-cpu/pruebas/escenario.prueba.ts`

**Interfaces:**
- Produces:
  - Tipos de fila **cruda**, como las entrega `postgres.js` con `bigint` y `date` en texto: `FilaGastoCruda { id: string; fecha: string; monto_centavos: string; metodo_pago: "efectivo" | "debito" | "credito"; tarjeta_id: string | null; etiqueta_ids: string }` (las etiquetas separadas por comas, como un `array_agg` convertido a texto).
  - Formas análogas para `FilaTarjetaCruda` (`id`, `dia_corte`, `dia_limite_pago`, `limite_credito_centavos`), `FilaPagoTarjetaCruda` (`tarjeta_id`, `fecha`, `monto_centavos`), `FilaMensualidadCruda` (`tarjeta_id`, `fecha_corte`, `monto_centavos`, `pagada: "t" | "f"`) `FilaPagoCreditoCruda` (`fecha_programada`, `monto_centavos`, `descuento_nomina: "t" | "f"`, `pagado: "t" | "f"`) y `FilaIngresoCruda` (`fecha`, `monto_centavos`).
  - Tipos decodificados con `Dia` y `number`.
  - `decodificar(crudas: EscenarioCrudo): Escenario`, con `EscenarioCrudo` y `Escenario` como objetos con un arreglo por tipo de fila: `gastos`, `ingresos`, `tarjetas`, `pagosTarjeta`, `mensualidades`, `pagosCredito`.

- [ ] **Step 1:** Escribir la prueba que falla, `decodifica una fila de gasto`. La fila cruda `{ id: "7", fecha: "2026-03-15", monto_centavos: "123456", metodo_pago: "credito", tarjeta_id: "2", etiqueta_ids: "1,4" }` debe dar `id === 7`, `fecha === diaDeISO("2026-03-15")`, `montoCentavos === 123456`, `tarjetaId === 2` y `etiquetaIds` igual a `[1, 4]`. Un `monto_centavos` mayor que `Number.MAX_SAFE_INTEGER` lanza un error.
- [ ] **Step 2:** Ejecutar la prueba. Debe fallar.
- [ ] **Step 3:** Implementar `decodificar`.
- [ ] **Step 4:** Ejecutar la prueba. Debe pasar.
- [ ] **Step 5:** Hacer commit: `"Prueba de CPU: decodificación de filas"`.

### Task 4: Escenarios ficticios deterministas

**Files:**
- Create: `prueba-cpu/src/datos/escenario.ts`
- Test: `prueba-cpu/pruebas/escenario.prueba.ts`

**Interfaces:**
- Consumes: los tipos crudos de la Task 3 y `fechas.ts`.
- Produces: `generarEscenario(escala: "normal" | "pesada", hoy: string): EscenarioCrudo`. Es determinista: usa un generador congruencial con semilla fija y no llama a `Math.random`.

Tamaños exactos, contados hacia atrás desde `hoy`:

| | normal | pesada |
|---|---|---|
| Historial | 24 meses | 60 meses |
| Gastos por mes | 120 | 300 |
| Ingresos por mes | 2 (quincenas) | 4 |
| Tarjetas | 3 | 6 |
| Pagos a tarjeta | 1 por tarjeta por mes | 1 por tarjeta por mes |
| Compras MSI | 6, de 12 meses | 20, de 18 meses |
| Créditos | 2, de 48 pagos mensuales | 4: tres de 48 y uno de 360 |

Reparto de método: un tercio efectivo, un tercio débito y un tercio crédito, este último repartido entre las tarjetas. De 1 a 3 etiquetas por gasto, de 10 etiquetas. Montos entre 2,000 y 500,000 centavos. Días de corte y de límite variados, incluidos 31 y un límite menor que el corte.

- [ ] **Step 1:** Escribir las pruebas que fallan:
  - `genera el volumen pesado declarado`: con `hoy = "2026-11-04"` hay `60 * 300 = 18000` gastos, 6 tarjetas y `3 * 48 + 360 = 504` pagos de crédito.
  - `es determinista`: dos llamadas con los mismos argumentos dan `JSON.stringify` idénticos.
  - `todas las cifras son centavos enteros positivos`.
- [ ] **Step 2:** Ejecutar las pruebas. Deben fallar.
- [ ] **Step 3:** Implementar `generarEscenario`.
- [ ] **Step 4:** Ejecutar las pruebas. Deben pasar.
- [ ] **Step 5:** Hacer commit: `"Prueba de CPU: escenarios ficticios normal y pesado"`.

### Task 5: El trabajo del Panel y la ruta `/panel`

**Files:**
- Create: `prueba-cpu/src/panel.ts`, `prueba-cpu/scripts/medir-en-node.ts`
- Modify: `prueba-cpu/src/worker.ts`
- Test: `prueba-cpu/pruebas/panel.prueba.ts`, `prueba-cpu/pruebas/worker.prueba.ts`

**Interfaces:**
- Consumes: `periodos.ts`, `decodificar` y `generarEscenario`.
- Produces: `construirPanel(escenario: Escenario, hoy: Dia): Panel`, que replica el trabajo de `backend/app/servicios/servicio_dashboard.py::construir`:
  - **Salidas de dinero:** cada gasto a crédito se coloca en el mes de `salidaDeCompraACredito`; efectivo y débito, en su fecha; cada mensualidad, en `fechaLimitePago(fecha_corte, dia_limite)`; los pagos de crédito con `descuento_nomina = "t"` no cuentan.
  - **Evolución:** ingresos y gastos de los 12 meses que terminan en el mes de `hoy`.
  - **Gasto del mes por etiqueta:** cada gasto se suma completo a cada una de sus etiquetas, igual que el reparto actual.
  - **Por tarjeta:**
    - el saldo de cada corte cerrado: lo facturado en `rangoDelPeriodo` menos los pagos aplicados del más antiguo al más reciente;
    - cuáles cortes están vencidos respecto de `hoy`;
    - el saldo del corte en curso;
    - la deuda total.
  - **Pagos próximos:** hasta el fin del mes siguiente, ordenados por fecha.
  - **Compromisos de MSI y créditos** de los próximos 6 meses.

  `Panel` es un objeto plano serializable con esas listas.
- `GET /panel?escala=normal|pesada&hoy=AAAA-MM-DD` (por omisión `hoy = 2026-11-04`). El escenario **crudo** (texto, lo que en producción llegaría de la base) se genera una vez por escala y por aislamiento, y se guarda en una variable de módulo: generarlo no es trabajo del Panel y sí inflaría la medición. En **cada** petición se **decodifica** y se construye el Panel. El resultado decodificado y el Panel no se guardan entre peticiones. Responde con el JSON del Panel. Una escala desconocida devuelve `400` con `{"error":"Escala no válida: usa normal o pesada."}`.
- Exporta `contadorDeCalculos(): number`, solo para las pruebas.

- [ ] **Step 1:** Escribir las pruebas que fallan en `panel.prueba.ts`:
  - `coloca una compra a crédito en el mes de su fecha límite`. Con una tarjeta de corte 15 y límite 5, y un gasto de 10,000 centavos a crédito el `2026-03-16`, el total de mayo de 2026 incluye esos 10,000 y el de marzo no. La cuenta: corte el 15 de abril, límite el 5 de mayo.
  - `no cuenta los pagos de crédito por descuento de nómina`.
  - `recorre todos los gastos del escenario`. Con el escenario `pesada`, la suma de los totales de todas las etiquetas de todos los meses calculados es igual a la suma de `montoCentavos × número de etiquetas` de los gastos que caen en esos meses.
- [ ] **Step 2:** Escribir las pruebas que fallan en `worker.prueba.ts`:
  - `decodifica en cada petición`
  - `dos peticiones seguidas recalculan`: `contadorDeCalculos()` sube de 0 a 2.
  - `rechaza una escala desconocida con 400`
- [ ] **Step 3:** Ejecutar `npm run pruebas`. Las nuevas deben fallar.
- [ ] **Step 4:** Implementar `construirPanel` y la ruta.
- [ ] **Step 5:** Ejecutar `npm run pruebas`. Todo debe pasar.
- [ ] **Step 6:** Implementar `scripts/medir-en-node.ts`. Genera el escenario crudo una vez y mide la secuencia de cada petición (decodificar y construir), con 20 vueltas de calentamiento y 200 medidas por escala, con `performance.now()` (válido en Node, no en el Worker). Imprime mediana, p95 y p99 en milisegundos.
- [ ] **Step 7:** Ejecutar `npm run medir` y guardar la salida para el informe. Si la mediana de `pesada` en Node pasa de 10 ms, se anota como alarma temprana y se sigue a la Task 6 de todos modos: la cifra de Cloudflare es la que decide.
- [ ] **Step 8:** Hacer commit: `"Prueba de CPU: cálculo del Panel y medición en Node"`.

### Task 6: Medir en Cloudflare y escribir el informe

**Files:**
- Create: `prueba-cpu/scripts/disparar.ts`; en `master`, `docs/superpowers/informes/2026-11-04-fase-0-cpu.md`

**Interfaces:**
- Consumes: el Worker de la Task 5.
- `scripts/disparar.ts <url> <escala> <n>` manda `n` peticiones `GET` en serie y cuenta las respuestas por código de estado. Un `1102` o un `503` cuentan como «CPU excedida».

- [ ] **Step 1 (lo hace el dueño, con instrucciones paso a paso en el chat):**
  - Crear una cuenta gratuita de Cloudflare, si no la tiene.
  - Ejecutar `npx wrangler login` dentro de `prueba-cpu/`. El inicio de sesión se hace en el navegador, por el dueño.
  - Este paso **no** necesita dominio: el Worker se publica en `*.workers.dev`.
- [ ] **Step 2:** Ejecutar `npm run desplegar`. Debe imprimir la URL `https://prueba-cpu-control-gastos.<subdominio>.workers.dev`.
- [ ] **Step 3:** Ejecutar `npx tsx scripts/disparar.ts <url>/panel normal 300` y después con `pesada`. Anotar los conteos por código.
- [ ] **Step 4:** En el panel de Cloudflare, en Workers, `prueba-cpu-control-gastos`, Metrics, leer la gráfica «CPU Time per execution» con sus cuantiles y el conteo de «Exceeded Resources» de la última hora. Tomar captura de pantalla.
- [ ] **Step 5:** Aplicar la regla de decisión al p99 de CPU de `pesada` en Cloudflare:
  - **≤ 5 ms:** seguir con la fase 1 sin cambios.
  - **De 5 a 10 ms:** seguir, pero en la fase 3 el Panel carga solo las ventanas que necesita: 14 meses de gastos (12 meses de evolución más `MESES_MAXIMOS_HASTA_EL_COBRO` hacia atrás) y los cortes abiertos de cada tarjeta. La prueba de presupuesto de CPU se vuelve obligatoria en cada pantalla.
  - **Más de 10 ms, o algún «CPU excedida» en `pesada`:** detenerse y replantear con el dueño antes de la fase 1, por ejemplo calcular el Panel en el navegador o cambiar de enfoque.
- [ ] **Step 6:** Volver a `master` (`git switch master`) y escribir el informe con:
  - fecha y versión de Wrangler;
  - los tamaños de los escenarios;
  - las cifras de Node (mediana, p95, p99);
  - las de Cloudflare (cuantiles y «Exceeded Resources»);
  - los conteos por código;
  - la decisión según la regla del Step 5;
  - una lista de lo que esta prueba **no** mide: la latencia de red a Supabase, el costo real del driver y el resto de los servicios del Panel (metas, presupuestos, recurrentes).

  Hacer commit: `"Informe de la fase 0: CPU del Panel en Workers"`.
- [ ] **Step 7:** Retirar el Worker de prueba con `npx wrangler delete prueba-cpu-control-gastos`, después de confirmarlo con el dueño. La rama `prueba/fase-0-cpu` se conserva local y no se sube a GitHub.
