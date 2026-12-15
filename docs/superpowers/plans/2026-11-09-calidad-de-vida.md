# Mejoras de calidad de vida — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar las 24 mejoras de la especificación, en el orden de sus cuatro rondas.

**Architecture:**
- Casi todo es frontend, en React con TanStack Query, sobre las pantallas de `frontend/src/paginas/`.
- Lo reutilizable va en `frontend/src/utilidades/` (lógica pura) y en `frontend/src/componentes/comunes/`.
- El backend cambia en dos puntos:
  - un endpoint de lectura, `GET /gastos/descripciones-recientes`;
  - los abonos a capital: dominio, tabla nueva con RLS, servicio, rutas y una rama nueva en `salidas_de_dinero()`.

**Tech Stack:** React 19 + TypeScript + Vite + Tailwind 4 + TanStack Query, Vitest con Testing Library. FastAPI + SQLAlchemy 2 + Alembic + Postgres de Supabase local con pytest.

**Spec:** `docs/superpowers/specs/2026-11-09-calidad-de-vida-design.md`. Cada tarea dice qué puntos de la especificación implementa; el texto exacto de la interfaz está ahí y se copia literal.

## Global Constraints

- **Reglas.** Todo lo de `CLAUDE.md`:
  - Montos en `*_centavos` enteros. Solo `utilidades/moneda.ts` divide entre 100.
  - Fechas como texto ISO; prohibido `new Date("AAAA-MM-DD")`, y la aritmética de fechas va en `utilidades/fechas.ts`.
  - Español en código, interfaz y commits.
  - Colores solo desde tokens; cada pantalla se revisa en claro y en oscuro (`data-esquema`).
- **Regla 8 (costo).** Ninguna consulta periódica, ningún `refetchInterval` y ningún refetch al enfocar. Los temporizadores locales (avisos, «Despertando el servidor…») sí se permiten.
- **`localStorage`.** Todo acceso va dentro de `try/catch` y la pantalla funciona igual si falla o está vacío.
  - Usa un solo módulo nuevo: `frontend/src/utilidades/memoria.ts`, que crea la Tarea 2.
  - Las claves llevan el prefijo `gastos:`.
- **Alertas.** Se distinguen por color y por texto (`Insignia` con texto).
- **Pruebas de componente.**
  - Llevan `// @vitest-environment jsdom` en la primera línea y el nombre termina en `.prueba.tsx`.
  - Deben fallar contra el código anterior. Compruébalo revirtiendo la corrección antes de darla por buena.
- **Pruebas del backend.**
  - Corren con las tres variables de Supabase local de `CLAUDE.md`, nunca contra la nube.
  - Nunca dos suites a la vez.
- **Commits.** En español y terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Comandos.**
  - Frontend: desde `frontend/`, `npx vitest run <archivo>` para una prueba, `npm run pruebas` para la suite y `npm run build` para la compilación.
  - Backend: desde `backend/`, `.venv\Scripts\python.exe -m pytest -q <archivo>`.

## Review Focus

1. **Doble guardado.** Enter más un clic, o dos Enter rápidos, guardan dos gastos. El botón de envío se deshabilita mientras la mutación está pendiente, y lo cubre una prueba de la Tarea 1.
2. **«Guardar y agregar otro» con error.** Si el guardado falla, no se vacía nada y el error se muestra. Prueba en la Tarea 2.
3. **Filtros de la URL inválidos.** Una URL editada a mano (`?desde=abc`, `pagina=-3`) no rompe la pantalla: se ignora lo inválido y se usa el valor por omisión. Prueba en la Tarea 13.
4. **Abono con pagos atrasados sin marcar.** El abono sobre un calendario con pagos vencidos sin registrar se rechaza en español. Prueba en la Tarea 18.
5. **Renovar con varias 401 a la vez.** Una ráfaga de 401 hace **una** sola renovación compartida, no una por petición. Prueba en la Tarea 17.

---

## Ronda 1 — Captura diaria

### Task 1: Enter guarda, cursor en Monto, «Hoy» y «Ayer» (spec 1 y 2)

**Files:**
- Modify: `frontend/src/paginas/Gastos.tsx`, `frontend/src/paginas/Ingresos.tsx`, `frontend/src/paginas/Recurrentes.tsx` (formularios de plantilla y de confirmación)
- Modify: `frontend/src/utilidades/fechas.ts`
- Create: `frontend/src/componentes/comunes/CampoFecha.tsx`
- Test: `frontend/src/utilidades/fechas.prueba.ts`, `frontend/src/componentes/comunes/CampoFecha.prueba.tsx`, `frontend/src/paginas/Gastos.prueba.tsx`, `frontend/src/paginas/Ingresos.prueba.tsx` (nuevo)

**Interfaces:**
- Produces:
  - `diaAnteriorISO(iso: string): string` en `fechas.ts`. Es la contraparte de `diaSiguienteISO`, y `diaAnteriorISO("2026-03-01") === "2026-02-28"`.
  - `CampoFecha({ etiqueta, valor, alCambiar, conAtajos?: boolean })`. Envuelve el `<input type="date">` actual y, con `conAtajos`, agrega los botones «Hoy» y «Ayer».
  - El botón cuya fecha coincide con `valor` lleva `aria-pressed="true"`.

- [ ] **Step 1: Pruebas que fallan.**
  - `diaAnteriorISO`: casos `2026-03-01`→`2026-02-28`, `2024-03-01`→`2024-02-29` y `2026-01-01`→`2025-12-31`.
  - `CampoFecha`: «Ayer» escribe `diaAnteriorISO(hoyISO())`, y el botón marcado sigue al valor.
  - Gastos e Ingresos:
    - en un gasto nuevo, `document.activeElement` es el campo Monto;
    - escribir un monto y una descripción y pulsar Enter en Descripción llama a `gastosApi.crear` **una vez**;
    - un segundo Enter mientras la mutación está pendiente no vuelve a llamar.
  - Recurrentes: Enter en el monto del diálogo de confirmación registra.
- [ ] **Step 2: Correr** `npx vitest run src/utilidades/fechas.prueba.ts src/componentes/comunes/CampoFecha.prueba.tsx src/paginas/Gastos.prueba.tsx src/paginas/Ingresos.prueba.tsx src/paginas/Recurrentes.prueba.tsx`. Expected: FAIL en las nuevas.
- [ ] **Step 3: Implementar.**
  - Cada formulario pasa a `<form onSubmit={(e) => { e.preventDefault(); guardar(); }}>`.
  - El botón principal es `type="submit"` y queda deshabilitado mientras `isPending`. Los demás botones son `type="button"`.
  - En un alta, Monto lleva `autoFocus`; en una edición, no.
  - El campo de fecha de Gastos e Ingresos usa `CampoFecha conAtajos`.
- [ ] **Step 4: Correr las mismas pruebas.** Expected: PASS. Después corre `npm run pruebas`.
- [ ] **Step 5: Commit** «Enter guarda, el cursor empieza en Monto y la fecha tiene Hoy y Ayer».

### Task 2: «Guardar y agregar otro», lo último usado y «Repetir» (spec 3 y 4)

**Files:**
- Create: `frontend/src/utilidades/memoria.ts`, `frontend/src/utilidades/memoria.prueba.ts`
- Modify: `frontend/src/paginas/Gastos.tsx`, `frontend/src/paginas/Ingresos.tsx`
- Test: `Gastos.prueba.tsx`, `Ingresos.prueba.tsx`

**Interfaces:**
- Consumes: el `<form>` de la Tarea 1.
- Produces:
  - `leerMemoria<T>(clave: string, valida: (v: unknown) => v is T): T | null`. Nunca lanza.
  - `guardarMemoria(clave: string, valor: unknown): void`. Nunca lanza.
  - La clave `gastos:ultimo-gasto` guarda `{ metodo_pago: string; tarjeta_id: number | null; etiquetas: number[] }`.

- [ ] **Step 1: Pruebas que fallan.**
  - **`memoria`:**
    - devuelve `null` si `localStorage.getItem` lanza o si el JSON no pasa `valida`;
    - `guardarMemoria` no lanza si `setItem` lanza.
  - **Gastos, «Guardar y agregar otro»:**
    - tras el éxito, el modal sigue abierto;
    - fecha, método, tarjeta y etiquetas se conservan;
    - descripción y monto quedan vacíos;
    - el foco está en Monto;
    - se ve «Gasto guardado: Supermercado Ejemplo · $123.45».
  - **Con error:** si `crear` rechaza, los campos no se vacían y el error se muestra.
  - **Ctrl+Enter** dispara «Guardar y agregar otro».
  - **Al editar,** el botón no aparece.
  - **Lo último usado:**
    - tras guardar con tarjeta 2 y etiquetas [1, 3], el siguiente «Nuevo gasto» abre con ellas y con la fecha de hoy;
    - si la tarjeta 2 ya no viene en `tarjetasApi` o la etiqueta 3 está inactiva, se omiten.
  - **«Repetir»:**
    - abre un alta (con `enEdicion` nulo, el guardado llama a `crear`, no a `actualizar`);
    - copia los datos con la fecha de hoy;
    - en un gasto con `gasto_recurrente_id: 7`, el cuerpo enviado no lleva `gasto_recurrente_id`.
  - **Ingresos:** las mismas pruebas de «Guardar y agregar otro» y «Repetir», sin la parte de lo último usado (la especificación lo pide solo para gastos).
- [ ] **Step 2: Correr** las pruebas de memoria, Gastos e Ingresos. Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - El botón secundario dice «Guardar y agregar otro». El mensaje dentro del modal usa `AvisoGuardado` y `useTemporal`.
  - «Repetir» es un botón de texto por fila, junto a «Editar».
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas`.
- [ ] **Step 5: Commit** «Guardar y agregar otro, lo último usado y Repetir».

### Task 3: botón flotante, «Reintentar» y errores de red, Ingresos sin parpadeo (spec 5, 6 y 7)

**Files:**
- Modify: `frontend/src/App.tsx` (marco), `frontend/src/componentes/comunes/Basicos.tsx` (`EstadoCarga`, `EstadoConsulta`), `frontend/src/api/cliente.ts:106-108`, `frontend/src/paginas/Ingresos.tsx:75-78`, `frontend/src/paginas/Gastos.tsx`
- Modify: `frontend/src/componentes/comunes/Modal.tsx`, solo si hace falta para saber si hay un modal abierto
- Test: `frontend/src/componentes/comunes/EstadoConsulta.prueba.tsx`, `frontend/src/App.prueba.tsx`, `Ingresos.prueba.tsx`

**Interfaces:**
- Produces:
  - `EstadoConsulta` acepta `consulta.refetch?: () => unknown`. Con error y con `refetch`, muestra `Boton` «Reintentar».
  - `EstadoCarga` agrega «Despertando el servidor…» a los 4000 ms. La constante es `RETRASO_DESPERTAR = 4000`.
  - El mensaje de red exacto es «No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.»

- [ ] **Step 1: Pruebas que fallan.**
  - **«Reintentar»:** al pulsarlo se llama a `refetch`.
  - **Temporizador:** con temporizadores falsos, el texto aparece a los 4000 ms y no antes.
  - **`pedir`:** cuando `fetch` lanza, el `ErrorApi` lleva el mensaje nuevo.
  - **Botón flotante:**
    - en el marco, a 375 px de ancho, existe un enlace «Nuevo gasto» a `/gastos?nuevo`, con clase `md:hidden`;
    - no se renderiza mientras hay un `role="dialog"` abierto.
  - **Ingresos:** al cambiar de página, la tabla anterior sigue en el DOM mientras carga la siguiente.
- [ ] **Step 2: Correr esas pruebas.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - **Botón flotante:** `fixed` abajo a la derecha, con `bottom: calc(1rem + env(safe-area-inset-bottom))`, `bg-acento-relleno` y `aria-label="Nuevo gasto"`.
  - **Dentro de Gastos,** el botón abre el formulario sin navegar.
  - **Relleno:** `main` gana `pb-24 md:pb-*`, sin cambiar el relleno actual de escritorio.
  - **Modal abierto:** para saberlo hay dos caminos. Uno es un contexto mínimo en `Modal.tsx` (un contador de modales montados). El otro es observar `[role=dialog]`. Elige el contexto si el observador obliga a usar un `MutationObserver`.
  - **Consultas existentes:** pasa `refetch` desde las que ya usan `EstadoConsulta`. Pasar la consulta completa ya lo incluye.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas` y `npm run build`.
- [ ] **Step 5: Commit** «Botón flotante en el celular, Reintentar en los errores e Ingresos sin parpadeo».

## Ronda 2 — Deudas y pagos

### Task 4: copiar el monto y «Vence en N días» (spec 8 y 9)

**Files:**
- Modify: `frontend/src/utilidades/moneda.ts`, `frontend/src/utilidades/fechas.ts`
- Create: `frontend/src/componentes/comunes/BotonCopiar.tsx`
- Modify: `frontend/src/componentes/comunes/ResumenTarjetaCredito.tsx`, `frontend/src/paginas/DetalleTarjeta.tsx`, `frontend/src/paginas/Panel.tsx` (renglón de tarjetas)
- Test: `moneda.prueba.ts`, `fechas.prueba.ts`, `BotonCopiar.prueba.tsx`, `DetalleTarjeta.prueba.tsx`, `Tarjetas.prueba.tsx`, `Panel.prueba.tsx`

**Interfaces:**
- Produces:
  - `montoParaCopiar(centavos: number): string`. Da `123456`→`"1234.56"`, `5`→`"0.05"` y `100000`→`"1000.00"`.
  - `textoVencimientoProximo(dias: number): string | null`. Da `0`→«Vence hoy», `1`→«Vence mañana», `2..5`→«Vence en N días», y `<0` o `>5`→`null`. La constante es `DIAS_AVISO_VENCIMIENTO = 5`.
  - `BotonCopiar({ texto, etiqueta = "Copiar el monto" })`. Muestra «Copiado» durante 2000 ms, o «No se pudo copiar» si `navigator.clipboard.writeText` rechaza.

- [ ] **Step 1: Pruebas que fallan.**
  - Los valores de arriba.
  - `BotonCopiar`: copia `"1234.56"` y muestra «Copiado»; con un portapapeles que rechaza, muestra el aviso.
  - **Tarjetas:** con `proximo_pago_dias: 3` y nada registrado, la ficha muestra la insignia «Vence en 3 días»; con 6, no.
  - **Detalle:** la insignia aparece y cada corte con saldo tiene su botón de copiar.
  - **Panel:** su renglón de tarjeta muestra la insignia.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** La insignia es `Insignia tono="atencion"` y va junto a la de uso del encabezado de la ficha. No aparece si ese pago ya cuenta como «sin registrar».
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas`.
- [ ] **Step 5: Commit** «Copiar el monto a pagar y aviso de vencimiento próximo».

### Task 5: pagar desde la lista, MSI desde la tarjeta, última tarjeta en MSI (spec 10 y 12)

**Files:**
- Modify: `frontend/src/paginas/Tarjetas.tsx`, `frontend/src/componentes/comunes/ResumenTarjetaCredito.tsx`, `frontend/src/paginas/DetalleTarjeta.tsx`, `frontend/src/paginas/Msi.tsx:275-279`
- Test: `Tarjetas.prueba.tsx`, `DetalleTarjeta.prueba.tsx`, `Msi.prueba.tsx`

**Interfaces:**
- Consumes: `leerMemoria` y `guardarMemoria` de la Tarea 2. La clave es `gastos:ultima-tarjeta-msi` y guarda un `number`.
- Produces:
  - `/tarjetas/:id?pagar` abre el diálogo de pago del detalle.
  - `/msi?nueva=<tarjetaId>` abre el alta de MSI con esa tarjeta.
  - `/msi?tarjeta=<id>` fija el filtro; lo implementa la Tarea 7.

- [ ] **Step 1: Pruebas que fallan.**
  - **Lista:** la ficha con algo por pagar muestra «Registrar pago» y enlaza a `/tarjetas/1?pagar`; sin nada por pagar, no lo muestra.
  - **Detalle con `?pagar`:**
    - el diálogo abre solo;
    - el monto prellenado es el saldo del corte cerrado más antiguo que aún no vence, el mismo `proximo_pago_centavos` de la ficha;
    - el parámetro `pagar` desaparece de la URL y los demás se quedan.
  - **MSI desde la tarjeta:** el detalle tiene «Nueva compra a MSI» que enlaza a `/msi?nueva=1`. `Msi` con `?nueva=2` abre el formulario con la tarjeta 2.
  - **Sin parámetro:** `Msi` propone la tarjeta guardada en memoria si sigue existiendo, o la primera si no.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Para quitar solo una clave: `setParametros((p) => { const n = new URLSearchParams(p); n.delete("pagar"); return n; }, { replace: true })`.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Registrar el pago desde la lista y compra a MSI desde la tarjeta».

### Task 6: fecha al marcar un pago de crédito o MSI (spec 11)

**Files:**
- Create: `frontend/src/componentes/comunes/DialogoFechaDePago.tsx`
- Modify: `frontend/src/paginas/Creditos.tsx:254-261`, `frontend/src/paginas/Msi.tsx:190-197`
- Test: `Creditos.prueba.tsx`, `Msi.prueba.tsx`

**Interfaces:**
- Produces: `DialogoFechaDePago({ abierto, fechaProgramada, alConfirmar: (fecha: string) => void, alCancelar, pendiente })`. Tiene los atajos «Hoy» y «En su fecha programada», y la fecha arranca en `hoyISO()`.

- [ ] **Step 1: Pruebas que fallan.**
  - **«Marcar pagado»** abre el diálogo.
  - **«En su fecha programada»** y luego confirmar llama a `creditosApi.pagar(id, "<fecha programada>")`. En MSI, a `msiApi.pagarMensualidad`.
  - **«Desmarcar»** sigue llamando a `despagar` sin diálogo.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** El diálogo usa `Modal` y `CampoFecha` (de la Tarea 1).
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Elegir la fecha al marcar un pago de crédito o MSI».

### Task 7: listas de MSI y créditos (spec 13)

**Files:**
- Create: `frontend/src/utilidades/ordenDeudas.ts`, `frontend/src/utilidades/ordenDeudas.prueba.ts`
- Modify: `frontend/src/paginas/Msi.tsx`, `frontend/src/paginas/Creditos.tsx`
- Test: `Msi.prueba.tsx`, `Creditos.prueba.tsx`

**Interfaces:**
- Consumes: `leerMemoria` y `guardarMemoria`. Las claves son `gastos:orden-msi` y `gastos:orden-creditos`.
- Produces:
  - `type OrdenDeuda = "termina" | "saldo" | "mensualidad"`.
  - `ordenarDeudas<T>(lista: T[], orden: OrdenDeuda, campos: { termina: (x: T) => string | null; saldo: (x: T) => number; mensualidad: (x: T) => number }): T[]`.
  - La función es estable. Con `termina`, los que no tienen fecha van al final.

- [ ] **Step 1: Pruebas que fallan.**
  - `ordenarDeudas` en los tres órdenes, incluido un empate y uno sin fecha.
  - **Créditos:**
    - el activo muestra «Próximo pago: $X el dd/mm/aaaa», con `proximo_pago_centavos` y `proximo_pago_fecha`, que ya vienen del backend;
    - el panel de liquidados arranca plegado y dice «Mostrar 2 liquidados»; al pulsarlo se despliega.
  - **MSI:**
    - el selector de tarjeta con «Todas» filtra;
    - `/msi?tarjeta=2` arranca filtrado;
    - el orden elegido sobrevive a desmontar y volver a montar.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - El orden es un `ControlSegmentado` con «Termina primero», «Mayor saldo» y «Mayor mensualidad».
  - El filtro de tarjeta es un `<select>` con las tarjetas que tienen compras activas.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Orden, filtro y próximo pago en MSI y créditos; liquidados plegados».

## Ronda 3 — Planear y ahorro

### Task 8: confirmar varios fijos de una vez (spec 14)

**Files:**
- Create: `frontend/src/utilidades/confirmacionEnLote.ts`, `frontend/src/utilidades/confirmacionEnLote.prueba.ts`
- Modify: `frontend/src/paginas/Recurrentes.tsx`
- Test: `Recurrentes.prueba.tsx`

**Interfaces:**
- Produces:
  - `ordenarParaConfirmar<T extends { plantillaId: number; fecha: string }>(ocurrencias: T[]): T[][]`. Agrupa por plantilla y ordena de la más antigua a la más reciente.
  - `confirmarEnLote<T>(grupos: T[][], confirmar: (o: T) => Promise<unknown>): Promise<{ registradas: T[]; omitidas: T[] }>`. Recorre los grupos en orden. Si falla una ocurrencia, el resto de **su** grupo pasa a `omitidas` y los demás grupos siguen.

- [ ] **Step 1: Pruebas que fallan.**
  - **`confirmarEnLote`:** con un fallo en la segunda de la plantilla A, la tercera de A queda omitida y B se registra completa.
  - **Orden de llamadas:** por plantilla, la fecha es ascendente.
  - **Componente:**
    - con dos o más pendientes aparece «Confirmar todos»;
    - el diálogo tiene casillas, todas marcadas salvo la que trae `parecido`, y muestra el total;
    - al confirmar, se llama a la API de confirmación con el monto sugerido;
    - el resumen nombra cuáles se registraron y cuáles no;
    - con una sola pendiente, el botón no aparece.
  - **Ingresos y gastos fijos:** cubre las dos clases, porque Fijos y nómina confirma las dos.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - Usa las mismas funciones de API que el «Confirmar» individual.
  - Las ocurrencias que se pueden atender en lote son todas las pendientes, no solo la más antigua de cada plantilla. El lote recorre la cola en orden.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Confirmar varios fijos de una vez, de la más antigua a la más reciente».

### Task 9: presupuestos (spec 15)

**Files:**
- Modify: `frontend/src/paginas/Presupuestos.tsx`
- Test: `Presupuestos.prueba.tsx`

**Interfaces:**
- Consumes:
  - el endpoint existente `presupuestosApi` de gasto por etiqueta, con la clave `["presupuestos","gasto_por_etiqueta",{anio,mes}]`;
  - el listado de presupuestos del mes anterior.

- [ ] **Step 1: Pruebas que fallan.**
  - **Editor del mes mostrado:**
    - cada etiqueta muestra «Este mes llevas $Z» y «El mes pasado: $X»;
    - la consulta del mes actual se pide solo con el editor abierto.
  - **«Completar con el mes anterior»:**
    - rellena **solo** las etiquetas vacías: una que ya tenía $500 escrita conserva $500;
    - no llama a ninguna API de guardado;
    - sin presupuestos del mes anterior, el botón no aparece.
  - **Avance:** muestra al final «Sin presupuesto: $W», con las etiquetas que gastaron sin presupuesto; sin gasto así, el renglón no aparece.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Ninguna cifra se calcula en el cliente a partir de movimientos: todas salen de `gasto-por-etiqueta`.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Presupuestos: lo que llevas este mes, completar con el anterior y gasto sin presupuesto».

### Task 10: metas (spec 16 y el aviso de metas de 17)

**Files:**
- Create: `frontend/src/utilidades/ritmoMeta.ts`, `frontend/src/utilidades/ritmoMeta.prueba.ts`
- Modify: `frontend/src/paginas/Metas.tsx`
- Test: `frontend/src/paginas/Metas.prueba.tsx` (nuevo)

**Interfaces:**
- Produces:

  ```ts
  type EstimacionMeta =
    | { tipo: "insuficiente" }
    | { tipo: "alcanza"; ritmoCentavos: number; anio: number; mes: number }
    | { tipo: "atrasado"; ritmoCentavos: number; necesarioCentavos: number };
  ```

  `estimarMeta(aportaciones: { fecha: string; monto_centavos: number }[], objetivoCentavos: number, ahorradoCentavos: number, fechaObjetivo: string | null, hoy: string, necesarioCentavos: number | null): EstimacionMeta`.
- **Ritmo:** es `suma // meses`, con meses contados de `(año, mes)` de la primera aportación a `(año, mes)` de hoy, ambos incluidos.
  - Con menos de 2 meses, la estimación es `insuficiente`.
  - **Mes estimado:** hoy más `ceil(faltante / ritmo)` meses, en aritmética de `(año, mes)`.
  - **Atrasado:** cuando hay fecha objetivo y el mes estimado es posterior a ella.

- [ ] **Step 1: Pruebas que fallan.**
  - **`estimarMeta`:**
    - insuficiente con un solo mes;
    - alcanza en un cruce de año (ritmo $1,000, faltan $2,500, hoy 2026-11-09, resultado 2027-02);
    - atrasado.
  - **Meta ya cumplida** (faltante ≤ 0): la estimación es `alcanza` en el mes actual.
  - **Componente:**
    - el chip «Usar sugerido $X» rellena el monto;
    - se muestran los textos exactos de la especificación para los tres casos;
    - tras aportar, «Aportación de $500.00 registrada en “Fondo Ejemplo”».
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** «Vas atrasado» usa `Insignia tono="atencion"`. El mes se nombra con `nombrePeriodo`.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Metas: usar el ritmo sugerido y estimar cuándo se alcanza».

### Task 11: avisos de guardado y exportación (lo restante de spec 17 y spec 18)

**Files:**
- Modify: `frontend/src/paginas/Ahorro.tsx`, `frontend/src/paginas/Presupuestos.tsx`, `frontend/src/paginas/Ajustes.tsx:810-870`
- Modify: `frontend/src/utilidades/fechas.ts`
- Test: `Ahorro.prueba.tsx`, `Presupuestos.prueba.tsx`, `Ajustes.prueba.tsx`, `fechas.prueba.ts`

**Interfaces:**
- Produces: `rangoRapido(tipo: "este_mes" | "mes_pasado" | "este_anio", hoy: string): { desde: string; hasta: string }`, en `fechas.ts`.

- [ ] **Step 1: Pruebas que fallan.**
  - **`rangoRapido`:** `mes_pasado` con hoy 2026-01-15 da `2025-12-01..2025-12-31`; `este_mes` en febrero bisiesto termina el 29.
  - **Avisos:**
    - Cajas: «Movimiento de $X registrado en {caja}»;
    - Presupuestos: «Presupuestos de noviembre 2026 guardados», con el formato de `nombrePeriodo`;
    - Exportar: «Archivo descargado» tras la descarga.
  - **Exportar:**
    - con desde > hasta se muestra «La fecha inicial es posterior a la final» y CSV y Excel quedan deshabilitados;
    - durante la descarga, el botón activo dice «Preparando…».
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Los atajos «Este mes», «Mes pasado» y «Este año» van junto a las fechas.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas` y `npm run build`.
- [ ] **Step 5: Commit** «Avisos de guardado en Cajas y Presupuestos, y atajos de rango al exportar».

## Ronda 4 — Las más grandes

### Task 12: deshacer tras eliminar (spec 19)

**Files:**
- Create: `frontend/src/componentes/comunes/AvisoDeshacer.tsx`
- Modify: `frontend/src/paginas/Gastos.tsx`, `frontend/src/paginas/Ingresos.tsx`
- Test: `AvisoDeshacer.prueba.tsx`, `Gastos.prueba.tsx`, `Ingresos.prueba.tsx`

**Interfaces:**
- Produces: `AvisoDeshacer({ mensaje, alDeshacer?: () => void, duracion = 10000 })`. Va en una región `role="status"`. Sin `alDeshacer`, no muestra el botón.

- [ ] **Step 1: Pruebas que fallan.**
  - **Gastos:**
    - tras confirmar la eliminación aparece «Gasto eliminado» con «Deshacer»;
    - pulsarlo llama a `gastosApi.crear` con fecha, descripción, monto, método, tarjeta y etiquetas del gasto borrado;
    - a los 10000 ms el aviso desaparece;
    - en un gasto con `gasto_recurrente_id` no hay botón;
    - la confirmación previa sigue apareciendo.
  - **Ingresos:** lo mismo, con «Ingreso eliminado».
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Al deshacer, se invalidan las mismas consultas que al guardar.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Deshacer tras eliminar un gasto o un ingreso».

### Task 13: filtros en la URL (spec 20)

**Files:**
- Create: `frontend/src/utilidades/filtrosEnUrl.ts`, `frontend/src/utilidades/filtrosEnUrl.prueba.ts`
- Modify: `frontend/src/paginas/Gastos.tsx`, `frontend/src/paginas/Ingresos.tsx`, `frontend/src/utilidades/busqueda.ts` (si el texto vive ahí)
- Test: `Gastos.prueba.tsx`, `Ingresos.prueba.tsx`

**Interfaces:**
- Produces:
  - `filtrosDesdeUrl<F>(parametros: URLSearchParams, porOmision: F, esquema: EsquemaFiltros<F>): F`. Descarta en silencio los valores inválidos: una fecha ISO mal formada, una página menor que 1, un número no entero.
  - `filtrosAUrl<F>(filtros: F, porOmision: F, esquema): URLSearchParams`. Omite lo que es igual al valor por omisión.
  - Claves: `desde`, `hasta`, `etiquetas` (separadas por coma), `metodo`, `tarjeta`, `min`, `max`, `texto`, `orden`, `dir`, `pagina`.

- [ ] **Step 1: Pruebas que fallan.**
  - **Ida y vuelta:** con todos los campos, sale lo mismo que entró.
  - **Valores inválidos:** `?desde=abc&pagina=-3` da el valor por omisión.
  - **Gastos:**
    - montado con `?texto=gasolina&desde=2026-03-01&hasta=2026-03-31` arranca filtrado;
    - cambiar un filtro reemplaza la URL (`replace`) sin apilar historial;
    - sin parámetros abre en el mes actual;
    - quitar `nuevo` deja los demás parámetros.
  - **Ingresos:** lo equivalente.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** La URL es la fuente del estado de filtros. El texto de búsqueda conserva su retardo actual antes de escribir en la URL.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas`.
- [ ] **Step 5: Commit** «Los filtros de Gastos e Ingresos viven en la URL».

### Task 14: endpoint de descripciones recientes (backend de spec 21)

**Files:**
- Modify: `backend/app/servicios/servicio_gastos.py`, `backend/app/rutas/gastos.py`, `backend/app/esquemas/movimientos.py`
- Test: `backend/pruebas/test_api_gastos.py`, `backend/pruebas/test_aislamiento.py` (o la prueba de aislamiento existente que cubre las rutas)

**Interfaces:**
- Produces:
  - `GET /api/gastos/descripciones-recientes` responde `list[DescripcionReciente]`.
  - `DescripcionReciente` tiene `descripcion: str`, `metodo_pago: str`, `tarjeta_id: int | None`, `etiquetas: list[int]` y `monto_centavos: int`.
  - Cada descripción es la del gasto más reciente con esa descripción, ordenando por `fecha desc, id desc`. La comparación no distingue mayúsculas ni espacios de los extremos.
  - Límite: `LIMITE_DESCRIPCIONES = 200`.
  - La ruta va **antes** de `/{gasto_id}` para que no la capture.

- [ ] **Step 1: Pruebas que fallan.**
  - **Unicidad:** dos gastos «Supermercado Ejemplo» devuelven uno solo, con los datos del más reciente.
  - **Límite:** con 201 descripciones distintas devuelve 200, las más recientes.
  - **Etiquetas:** vienen en la respuesta.
  - **Aislamiento:** otro usuario no ve las descripciones del primero.
  - **Consultas:** como máximo 2. Usa el contador de `test_viajes_a_la_base.py` o `consultas_util.py`.
- [ ] **Step 2: Correr** `.venv\Scripts\python.exe -m pytest -q pruebas/test_api_gastos.py -k descripciones`. Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - En Postgres usa `DISTINCT ON (lower(trim(descripcion)))` sobre una subconsulta ordenada, y luego un orden final por fecha. Las etiquetas se traen en una segunda consulta.
  - El filtro por dueño del ORM se aplica igual que en `listar`.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después la suite completa del backend.
- [ ] **Step 5: Commit** «Endpoint de descripciones recientes de gastos».

### Task 15: autocompletar la descripción (frontend de spec 21)

**Files:**
- Modify: `frontend/src/api/recursos.ts` (`gastosApi.descripcionesRecientes`), `frontend/src/tipos/index.ts`, `frontend/src/paginas/Gastos.tsx`
- Test: `Gastos.prueba.tsx`

**Interfaces:**
- Consumes: el endpoint de la Tarea 14.
- Produces: la clave de consulta `["gastos","descripciones_recientes"]`, con `enabled` solo con el formulario de alta abierto. Se invalida en el `onSuccess` de guardar.

- [ ] **Step 1: Pruebas que fallan.**
  - **Datalist:** el input de descripción tiene un `<datalist>` con las descripciones.
  - **Rellenar:**
    - elegir «Supermercado Ejemplo» en un alta, sin haber tocado método, tarjeta ni etiquetas, los rellena con los de esa descripción;
    - si el usuario ya cambió el método, no se pisa;
    - el monto nunca se rellena;
    - al editar un gasto, elegir una descripción no rellena nada.
  - **Consulta:** no se pide con el formulario cerrado.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Lleva un registro de qué campos tocó el usuario en este formulario.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Autocompletar la descripción del gasto».

### Task 16: Gastos e Ingresos como renglones en el celular (spec 22)

**Files:**
- Create: `frontend/src/componentes/comunes/RenglonMovimiento.tsx`, `frontend/src/componentes/comunes/MenuAcciones.tsx`
- Modify: `frontend/src/paginas/Gastos.tsx`, `frontend/src/paginas/Ingresos.tsx`
- Test: `RenglonMovimiento.prueba.tsx`, `Gastos.prueba.tsx`

**Interfaces:**
- Produces:
  - `RenglonMovimiento({ descripcion, montoCentavos, fecha, detalle: ReactNode, alAbrir, acciones: { etiqueta: string; alElegir: () => void; peligrosa?: boolean }[] })`.
  - `MenuAcciones({ etiqueta = "Más acciones", acciones })`. Se abre con clic, Enter o Espacio; Esc lo cierra y el foco vuelve al botón.

- [ ] **Step 1: Pruebas que fallan.**
  - **Renglón:** tocarlo llama a `alAbrir`.
  - **Menú:** «Más acciones» abre un menú con «Repetir» y «Eliminar»; Esc lo cierra y devuelve el foco.
  - **Gastos:** la lista móvil existe con clase `sm:hidden` y la tabla con `hidden sm:block`. Las dos se alimentan de los mismos datos.
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - El renglón es un `<button>` de ancho completo para abrir. El menú es un botón aparte, no anidado.
  - Primera línea: descripción y monto. Segunda: fecha (`formatearFecha`), forma de pago y etiquetas.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Revisión manual.** Revisa a 375 px en claro y en oscuro, con datos ficticios y en local.
- [ ] **Step 6: Commit** «Gastos e Ingresos como renglones en el celular».

### Task 17: renovar la sesión antes de expulsar (spec 23)

**Files:**
- Modify: `frontend/src/api/cliente.ts:87-118`, `frontend/src/componentes/comunes/Modal.tsx`, `frontend/src/App.tsx:137-160`
- Test: `frontend/src/api/cliente.prueba.ts` (crear si no existe), `Modal.prueba.tsx`, `App.prueba.tsx`

**Interfaces:**
- Produces:
  - `establecerRenovarSesion(fuente: () => Promise<string | null>)`. Por omisión llama a `clienteSupabase.auth.refreshSession()` y devuelve el token nuevo, o `null`.
  - Una sola promesa de renovación compartida mientras está en curso.
  - Un modal con cambios sin guardar recibe el aviso de expiración y muestra «Tu sesión venció y estos datos no se guardaron. Entra de nuevo para continuar.» con el botón «Entrar de nuevo».

- [ ] **Step 1: Pruebas que fallan.**
  - **Reenvío:** una 401 con token renueva una vez y reenvía. Si el reenvío da 200, no se avisa expiración.
  - **Fallo de renovación:** si la renovación devuelve `null` o el mismo token, se avisa expiración.
  - **Ráfaga:** tres 401 simultáneas hacen **una** renovación.
  - **Segundo paso:** una 401 cuyo cuerpo trae el código `sin_segundo_paso` no renueva.
  - **Modal con cambios:** al expirar, muestra el texto y no navega hasta pulsar «Entrar de nuevo».
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - El cuerpo de la petición original se reenvía tal cual. Todas las peticiones de la app tienen cuerpo de texto JSON, así que reenviar es seguro; confírmalo leyendo `api`.
  - Para la espera del modal, App consulta el contexto de modales de la Tarea 3: si hay uno con cambios, en lugar de navegar emite el aviso al modal.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas` y `npm run build`.
- [ ] **Step 5: Commit** «Renovar la sesión antes de expulsar y no perder un formulario a medio llenar».

### Task 18: abonos a capital — dominio (dominio de spec 24)

**Files:**
- Modify: `backend/app/dominio/creditos.py`
- Test: `backend/pruebas/test_creditos.py`

**Interfaces:**
- Produces:
  - `MODOS_ABONO = ("reducir_plazo", "reducir_mensualidad")`.
  - `recalcular_tras_abono(calendario: list[PagoCalculado], abono_centavos: int, modo: str, fecha_abono: date, tasa_anual_bps: int, periodicidad: str) -> list[PagoCalculado]`. Devuelve el calendario completo: los pagados intactos y los no pagados regenerados.
  - `simular_abono(...) -> ResultadoAbono`, con los mismos parámetros. `ResultadoAbono(calendario, num_pagos, pago_centavos, fecha_liquidacion, interes_ahorrado_centavos)`.
- **Algoritmo:**
  - **Capital base.** Es el `saldo_despues_centavos` del último pago pagado, o el `monto_original` si no hay ninguno. Se le resta el abono.
  - **Fechas.** Los pagos no pagados conservan sus fechas programadas.
  - **Reducir plazo:**
    - mismo `pago_centavos`;
    - se amortiza hasta que el saldo llegue a cero, y el último pago absorbe el ajuste;
    - se usan las primeras fechas no pagadas.
  - **Reducir mensualidad:**
    - mismo número de pagos restantes;
    - el pago nuevo es `pago_sugerido(capital, restantes, tasa, periodicidad)`;
    - el último pago absorbe el ajuste.
  - **Interés del primer periodo** tras el abono: se calcula sobre el saldo ya reducido.
  - **Interés ahorrado.** Es la suma del interés de los no pagados antes menos la de después.
- **Validaciones** (`ValueError` en español):
  - el abono es mayor que cero y menor que el capital pendiente, con el mensaje: «El abono debe ser menor que el capital pendiente; para pagar todo usa Liquidar anticipadamente.»;
  - hay tasa;
  - el modo es válido;
  - no hay pagos no pagados con `fecha_programada <= fecha_abono`: «Registra primero los pagos con fecha hasta el dd/mm/aaaa.»;
  - el calendario resultante tiene al menos 2 pagos en total.

- [ ] **Step 1: Pruebas que fallan** (`arquitecto-finanzas` las revisa).
  - **Los dos modos, en un crédito de 12 pagos con 3 pagados:**
    - reducir plazo: queda con menos pagos y el mismo pago;
    - reducir mensualidad: queda con 9 restantes y un pago menor.
  - **Invariante:** `sum(capital) + abono == monto_original`, y el último `saldo_despues == 0`.
  - **Un solo pago restante:** el abono que deja un solo pago restante funciona.
  - **Abono en la fecha de un pago no pagado:** se rechaza.
  - **Abono ≥ capital:** se rechaza.
  - **Sin tasa:** se rechaza.
  - **Interés ahorrado:** es mayor que 0.
  - **Quincenal:** cubre la periodicidad quincenal.
- [ ] **Step 2: Correr** `.venv\Scripts\python.exe -m pytest -q pruebas/test_creditos.py -k abono`. Expected: FAIL.
- [ ] **Step 3: Implementar.** Usa `Decimal` solo como intermedio y redondea con `_centavos`.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS.
- [ ] **Step 5: Commit** «Dominio de abonos a capital en créditos».

### Task 19: abonos a capital — esquema, servicio, rutas y gasto del mes (backend de spec 24)

**Files:**
- Modify: `backend/app/modelos/prestamo.py` (modelo `AbonoCredito`, relación `Credito.abonos`)
- Create: la migración de Alembic «abonos a capital de créditos», con tabla, RLS y política `dueno` como en `20261105_a813324534d3`, más los permisos para `api_finanzas` y para el rol de respaldo como en las migraciones existentes
- Modify: `backend/app/servicios/servicio_creditos.py`, `backend/app/rutas/creditos.py`, `backend/app/esquemas/` (los de créditos), `backend/app/servicios/consultas.py` (rama nueva)
- Test: `backend/pruebas/test_api_creditos.py`, `backend/pruebas/test_aislamiento.py`, `backend/pruebas/test_totales_de_salidas.py`, `backend/pruebas/test_esquema.py`

**Interfaces:**
- Consumes: `recalcular_tras_abono` y `simular_abono` de la Tarea 18.
- Produces:
  - **Tabla `finanzas.abonos_credito`.** Columnas:
    - `id`, `usuario_id`, `credito_id`, `fecha`, `monto_centavos > 0`;
    - `modo`, con un `CHECK` sobre los dos valores;
    - `num_pagos_antes`, `pago_centavos_antes` y `capital_antes_centavos`, que guardan el estado previo para deshacer exacto;
    - `creada_en`.
    - Referencia con dueño a `creditos`, con borrado en cascada.
  - **Rutas:**
    - `GET /api/creditos/{id}/simular-abono?monto_centavos=&modo=&fecha=` responde `SimulacionAbono { num_pagos_restantes, pago_centavos, fecha_liquidacion, interes_ahorrado_centavos }`;
    - `POST /api/creditos/{id}/abonos` con `{ monto_centavos, modo, fecha }` responde `CreditoLeer`;
    - `DELETE /api/creditos/{id}/abonos/ultimo` responde `CreditoLeer`.
  - **`CreditoLeer`** gana `abonos: list[AbonoLeer]`, con `id`, `fecha`, `monto_centavos` y `modo`, ordenados por fecha.
  - **Al registrar:**
    - se reemplazan las filas `PagoCredito` no pagadas por las regeneradas, renumeradas a partir del último pagado;
    - se actualizan `num_pagos` y `pago_centavos`;
    - el abono se guarda con el estado previo.
  - **Al borrar el último abono:** solo si ningún pago tiene `fecha_pago` posterior a la fecha del abono (si no, 409 con «Desmarca primero los pagos registrados después del abono.»). Se regenera desde el estado previo guardado.
  - **Gasto del mes.** Hay una rama nueva en `_ramas_de_salidas` con origen `ORIGEN_ABONO_CREDITO = "abono_credito"`:
    - fecha = `fecha` del abono;
    - descripción = «Abono a capital: {descripción del crédito}»;
    - etiqueta del crédito;
    - **sin** excluir `descuento_nomina`.
    - `_salidas_de_filas` acepta el origen nuevo.
  - **Validación de fecha:** `fecha` ≤ hoy (`hoy_local()` inyectado).
  - **Errores:** los `ValueError` del dominio salen como 400 con su texto.

- [ ] **Step 1: Pruebas que fallan.**
  - **Ida y vuelta por la API, en los dos modos:** registrar cambia `fecha_liquidacion` o `pago_centavos`; borrar el último restaura el calendario idéntico al de antes (compara la lista de pagos).
  - **Bloqueo al borrar:** con un pago marcado después del abono, el borrado da 409.
  - **Fecha futura:** da 400.
  - **Aislamiento:** otro usuario recibe 404 en las tres rutas.
  - **Gasto del mes:**
    - el abono suma en el total del mes de su fecha;
    - en un crédito `descuento_nomina` también suma;
    - sus pagos programados, en cambio, siguen sin sumar.
  - **Esquema:** `test_esquema` confirma que la tabla tiene RLS y la política.
- [ ] **Step 2: Correr** las pruebas nuevas. Expected: FAIL.
- [ ] **Step 3: Generar la migración** con `.venv\Scripts\python.exe -m alembic revision --autogenerate -m "abonos a capital de créditos"`, con `FINANZAS_URL_MIGRACIONES` apuntando al Supabase local. Después agrega a mano RLS, política y permisos. Aplícala solo en local (`alembic upgrade head`).
- [ ] **Step 4: Implementar** servicio, rutas y la rama de consultas.
- [ ] **Step 5: Correr la suite completa del backend.** Expected: todo en verde, incluidas `test_respuestas_de_referencia.py` y `test_viajes_a_la_base.py`. Si una de referencia falla solo porque aparece la clave `abonos: []`, es un cambio esperado de forma. Repórtalo en vez de regenerar los JSON, que la prueba prohíbe regenerar: el controlador decide.
- [ ] **Step 6: Commit** «Abonos a capital: tabla, servicio, rutas y gasto del mes».

### Task 20: abonos a capital — interfaz (frontend de spec 24)

**Files:**
- Modify: `frontend/src/api/recursos.ts` (`creditosApi.simularAbono`, `abonar`, `borrarUltimoAbono`), `frontend/src/tipos/index.ts` (`Credito.abonos`, `"abono_credito"` en `OrigenDelGasto`), `frontend/src/paginas/Creditos.tsx`, `frontend/src/componentes/comunes/DesgloseDelGasto.tsx`
- Test: `Creditos.prueba.tsx`, `DesgloseDelGasto.prueba.tsx`

**Interfaces:**
- Consumes: las rutas de la Tarea 19.

- [ ] **Step 1: Pruebas que fallan.**
  - **Con tasa:** el detalle de un crédito con tasa muestra «Abonar a capital».
  - **Sin tasa:** no muestra el botón y sí «Sin tasa no se puede recalcular el calendario».
  - **Diálogo:**
    - pide monto, fecha y modo («Reducir plazo» o «Reducir mensualidad»);
    - al tener monto y modo pide `simularAbono` y muestra la nueva fecha de liquidación o la nueva mensualidad, y el «interés que te ahorras»;
    - confirmar llama a `abonar`.
  - **Lista de abonos:** el detalle la muestra, y el último tiene «Eliminar abono», con la confirmación que describe qué se elimina.
  - **Desglose:** `DesgloseDelGasto` nombra el origen nuevo «Abonos a capital».
- [ ] **Step 2: Correr.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - La simulación es una consulta con clave `["creditos","simular_abono",{id,monto,modo,fecha}]` y `enabled` solo con los datos completos.
  - Al abonar o borrar se invalidan `["creditos"]`, `["presupuestos"]` y las consultas del Panel, como al marcar pagos.
- [ ] **Step 4: Correr de nuevo.** Expected: PASS. Después `npm run pruebas` y `npm run build`.
- [ ] **Step 5: Commit** «Abonar a capital desde el detalle del crédito».

---

## Cierre

- **Suites completas en verde:** backend, `frontend npm run pruebas`, `nube npm run pruebas` y `npm run build`.
- **Revisión manual en local** con datos ficticios: claro, oscuro y 375 px, en las pantallas tocadas.
- **Revisión final de la rama** en el modelo más capaz. Luego `finishing-a-development-branch`; fusionar y publicar requieren la aprobación del dueño en ese momento.
