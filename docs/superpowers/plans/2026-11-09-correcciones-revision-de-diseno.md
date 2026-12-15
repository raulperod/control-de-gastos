# Correcciones de la revisión de diseño — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corregir los hallazgos de la revisión página por página. Lo «vencido» se presenta como pago «sin registrar», se agrupa, tiene tope y se puede registrar de una vez.

**Architecture:**
- Dos cambios pequeños en el backend: marcar MSI de varios cortes en un solo pago, y marcar los pagos atrasados de un crédito.
- El resto es frontend: textos, agrupación, avisos, navegación y filtros.
- Los cálculos de gasto no cambian.

**Tech Stack:** FastAPI + SQLAlchemy + Pydantic; React 19 + TypeScript + React Query + Tailwind (tokens de `@theme`); Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-09-correcciones-revision-de-diseno-design.md`

## Global Constraints

- Todo en español, sin anglicismos en la interfaz (`CLAUDE.md`, regla 1).
- El dinero se maneja en centavos enteros. Se convierte a pesos solo en `moneda.py` / `moneda.ts`.
- Las fechas son texto ISO. En el frontend, nada de `new Date("AAAA-MM-DD")`; se usa `utilidades/fechas.ts`.
- `hoy` se inyecta en los servicios. Solo `hoy_local()` consulta el reloj.
- Toda consulta filtra por `usuario_id`, y las pruebas de aislamiento siguen en verde.
- Los colores salen solo de los tokens de `@theme`. Lo sin registrar usa `text-atencion` / `bg-atencion-suave` y lleva texto.
- Textos fijos:
  - bloque: «Pagos sin registrar»;
  - renglón: «Pasó la fecha de pago el dd/mm/aaaa»;
  - insignia: «Sin registrar».
- Tarjetas:
  - botón: «Registrar pagos atrasados»;
  - nota: «Pagos atrasados hasta el corte del dd/mm/aaaa».
- Créditos: «Marcar pagados los atrasados».
- Panel:
  - tope de 5 grupos y «Ver los N restantes»;
  - en el detalle de tarjeta, tope de 6 cortes y «Ver los N anteriores».
- Toda acción irreversible pide confirmación y describe qué hace.
- Las pruebas de componentes llevan `// @vitest-environment jsdom` y deben fallar contra el código anterior.
- Las pruebas del backend corren solo contra Supabase local, nunca dos suites a la vez.

## Review Focus

1. **Monto editado a la baja en «Registrar pagos atrasados».** Si no alcanza para las mensualidades MSI marcadas, el error llega en español y no se guarda nada. Prueba en la Tarea 1.
2. **Crédito sin pagos atrasados.** El botón no aparece, y el endpoint responde con cero marcados, sin error. Pruebas en las Tareas 1 y 3.
3. **Pago de crédito programado hoy.** Cuenta como atrasado (`<=` hoy), igual que `pagos_vencidos`. Prueba en la Tarea 1.
4. **Panel con exactamente 5 grupos.** No muestra «Ver los 0 restantes». Prueba en la Tarea 2.
5. **Gastos con un filtro manual de fechas y luego «Limpiar filtros».** Vuelve al mes actual, no a todo el historial. Prueba en la Tarea 6.

---

### Tarea 1: backend — registro en bloque

**Files:**
- Modify: `backend/app/esquemas/credito.py` (`PagoTarjetaCrear`)
- Modify: `backend/app/servicios/servicio_tarjetas.py` (`registrar_pago`, ~533-626)
- Modify: `backend/app/servicios/servicio_creditos.py`
- Modify: `backend/app/rutas/creditos.py`
- Test: `backend/pruebas/test_api_cortes_y_pagos.py`, `backend/pruebas/test_api_creditos.py`, `backend/pruebas/test_aislamiento.py`

**Interfaces:**
- **Produces, tarjetas.** `PagoTarjetaCrear` gana `marcar_mensualidades_hasta: date | None = None`. Si viene:
  - marca, con este pago, las mensualidades MSI no marcadas de **todos** los cortes con `fecha_corte <= marcar_mensualidades_hasta`;
  - es excluyente con `fecha_corte` y `marcar_mensualidades_del_corte`. Si vienen juntos, responde 422 en español: «Elige un corte o una fecha límite, no ambos.»
- **Produces, créditos.** `POST /creditos/{id}/pagos-atrasados`, con `?fecha=` opcional que por omisión es `hoy_local()`:
  - marca `pagado=True` y `fecha_pago=fecha_programada` en todo pago no pagado con `fecha_programada <= fecha`;
  - responde `{ "marcados": int, "total_centavos": int }`;
  - con un crédito ajeno o inexistente, responde 404 como las demás rutas.
- **Produces, servicio.** `servicio_creditos.marcar_pagos_atrasados(sesion, usuario_id, credito_id, *, hoy: date | None = None) -> tuple[int, int]`.

- [ ] **Paso 1: pruebas que fallan.**
  - Tarjeta:
    - dos cortes con mensualidades MSI y un pago con `marcar_mensualidades_hasta` = segundo corte dejan las mensualidades de los dos cortes con ese `pago_tarjeta_id`;
    - un monto menor que la suma de esas mensualidades → 422 en español, sin guardar nada;
    - `fecha_corte` junto con `marcar_mensualidades_hasta` → 422.
  - Crédito:
    - con pagos el 2026-09-15, 2026-10-15 y 2026-11-15 y `fecha=2026-11-15`, se marcan 3, cada uno con `fecha_pago` igual a su `fecha_programada`, y `total_centavos` es la suma;
    - con `fecha=2026-11-14` se marcan 2;
    - un segundo llamado marca 0.
  - Aislamiento: la ruta de crédito con el crédito de otra persona → 404 y nada cambia.
- [ ] **Paso 2:** correr las pruebas enfocadas. Fallan.
- [ ] **Paso 3:** implementar.
  - La lógica va en los servicios y la ruta solo delega (regla 5).
  - El servicio de créditos recibe `hoy` inyectado.
- [ ] **Paso 4:** las enfocadas pasan; después, la suite completa del backend.
- [ ] **Paso 5:** commit «Registro en bloque de pagos atrasados en el backend».

### Tarea 2: «sin registrar», agrupado y con tope

**Files:**
- Modify: `frontend/src/paginas/Panel.tsx` (frase ~227-234; `unirPagos` ~476-505; `PagosPorVenir` ~515-545; renglón ~606)
- Modify: `frontend/src/componentes/comunes/ResumenTarjetaCredito.tsx` (~96-113; ~42, ~179, ~183)
- Modify: `frontend/src/paginas/DetalleTarjeta.tsx` (quitar ~240; «Cortes por pagar» ~246-292)
- Modify: `frontend/src/paginas/Creditos.tsx` (~397, ~587)
- Create: `frontend/src/utilidades/sinRegistrar.ts`
- Test: `frontend/src/utilidades/sinRegistrar.prueba.ts`, `frontend/src/paginas/Panel.prueba.tsx` (crear si no existe), `frontend/src/paginas/DetalleTarjeta.prueba.tsx` (crear si no existe)

**Interfaces:**
- Produces: `agruparSinRegistrar(pagos: PagoPorVenir[]): GrupoSinRegistrar[]`, con `GrupoSinRegistrar = { clave: string; nombre: string; ruta: string; cantidad: number; total_centavos: int; mas_antiguo: string }`.
  - Los grupos se ordenan por `mas_antiguo` ascendente.
  - Los créditos por nómina se excluyen.
  - `PagoPorVenir` es el tipo que ya produce `unirPagos`. Si no está exportado, se exporta.

- [ ] **Paso 1: pruebas que fallan.**
  - `agruparSinRegistrar`:
    - 23 cortes de «Tarjeta Dos» y 2 de un crédito forman 2 grupos con sus cantidades y totales;
    - un crédito por nómina queda fuera.
  - Panel:
    - con 7 grupos se ven 5 y «Ver los 2 restantes»; al pulsarlo se ven 7;
    - con 5 grupos no hay botón (Review Focus 4);
    - un renglón dice «Tarjeta Dos · 23 cortes sin registrar» y enlaza a `/tarjetas/{id}`;
    - el resumen dice «Además, hay $X en pagos sin registrar.» y no dice «vencidos».
  - Detalle de tarjeta:
    - no se repite la lista;
    - con 9 cortes se ven 6 y «Ver los 3 anteriores»;
    - la insignia dice «Sin registrar».
  - Créditos: la insignia y el resumen usan «sin registrar».
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar.
  - El color de lo sin registrar es de atención; el rojo desaparece de estos bloques.
  - El rojo de `ResumenTarjetaCredito` para el corte en curso (`pagoVencido`, ~42) también pasa a «Sin registrar» con color de atención.
- [ ] **Paso 4:** en verde. Revertir el tope y ver que falle. `npm run pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Lo vencido se presenta como pago sin registrar, agrupado y con tope».

### Tarea 3: registrar lo atrasado de una vez

**Files:**
- Modify: `frontend/src/api/recursos.ts` (créditos ~159; pagos de tarjeta)
- Modify: `frontend/src/tipos/` (el archivo donde vive `PagoTarjetaCrear` en el frontend)
- Modify: `frontend/src/paginas/DetalleTarjeta.tsx` (mutación ~164-181, `abrirPago` ~195-210, modal ~424)
- Modify: `frontend/src/paginas/Creditos.tsx` (~255)
- Test: `frontend/src/paginas/DetalleTarjeta.prueba.tsx`, `frontend/src/paginas/Creditos.prueba.tsx` (crear si no existe)

**Interfaces:**
- Consumes:
  - `marcar_mensualidades_hasta` y `POST /creditos/{id}/pagos-atrasados` de la Tarea 1;
  - el bloque «Cortes por pagar» de la Tarea 2.
- Produces:
  - `creditosApi.marcarAtrasados(id: number, fecha?: string): Promise<{ marcados: number; total_centavos: number }>`;
  - `abrirPagoAtrasado()` en `DetalleTarjeta`.

- [ ] **Paso 1: pruebas que fallan.**
  - Tarjeta, con 3 cortes sin registrar:
    - aparece «Registrar pagos atrasados»;
    - abre el diálogo con monto = suma de los saldos, fecha = hoy (simulada) y nota «Pagos atrasados hasta el corte del dd/mm/aaaa»;
    - al guardar se envía `marcar_mensualidades_hasta` = fecha del último corte sin registrar, sin `fecha_corte`.
  - Tarjeta sin cortes sin registrar: no hay botón.
  - Crédito, con 2 pagos atrasados:
    - «Marcar pagados los atrasados» abre una confirmación con «2 pagos» y el total;
    - la confirmación lista las fechas en dd/mm/aaaa;
    - confirmar llama `marcarAtrasados` e invalida las consultas de créditos y del panel.
  - Crédito sin atrasados: no hay botón (Review Focus 2).
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar con `Modal` y `DialogoConfirmacion` existentes. Los errores del backend se muestran tal cual, porque ya vienen en español.
- [ ] **Paso 4:** en verde. Revertir el envío de `marcar_mensualidades_hasta` y ver que falle. `npm run pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Registrar de una vez los pagos atrasados».

### Tarea 4: Proyección y Fijos y nómina con datos incompletos

**Files:**
- Modify: `frontend/src/paginas/Simulador.tsx` (avisos ~96-109; títulos ~141, ~270). Se renombra a `Proyeccion.tsx`, y se actualizan los imports y su prueba si existe.
- Modify: `frontend/src/App.tsx` (rutas)
- Modify: `frontend/src/utilidades/secciones.ts`
- Modify: `frontend/src/paginas/Recurrentes.tsx` (~349-370)
- Test: `frontend/src/paginas/Proyeccion.prueba.tsx`, `frontend/src/paginas/Recurrentes.prueba.tsx`

**Interfaces:**
- Produces: ruta `/proyeccion`; `/simulador` → `<Navigate to="/proyeccion" replace />`; sección «Proyección».
- Para saber si hay ingresos recurrentes activos, se usa la consulta de recurrentes que ya existe, si la Proyección puede leerla sin consultas extra. Si no, se agrega `tiene_ingresos_recurrentes: bool` a la respuesta del simulador en el backend, con su prueba.

- [ ] **Paso 1: pruebas que fallan.**
  - Proyección sin ingresos recurrentes:
    - aviso de atención con «No tienes nómina ni ingresos fijos: la proyección no incluye ingresos futuros.»;
    - enlace «Configurar en Fijos y nómina» a `/recurrentes`;
    - la alerta de negativos termina en «…si no entra ningún ingreso».
  - Con ingresos recurrentes, nada de eso aparece.
  - `/simulador` lleva a `/proyeccion`.
  - Fijos y nómina sin recurrentes:
    - el panel «Por confirmar» muestra «Agrega tu nómina y tus gastos fijos para que la app te recuerde confirmarlos.» y no «Todo al día»;
    - con recurrentes y sin pendientes, sí dice «Todo al día».
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** en verde. `npm run pruebas` y `npm run build`, y pruebas del backend si se tocó.
- [ ] **Paso 5:** commit «La proyección avisa cuando faltan ingresos».

### Tarea 5: navegación agrupada

**Files:**
- Modify: `frontend/src/utilidades/secciones.ts` (~32-53)
- Modify: `frontend/src/App.tsx` (barra lateral ~253-308; menú compacto ~312-344)
- Test: `frontend/src/utilidades/secciones.prueba.ts` y una prueba de componente de la barra lateral

**Interfaces:**
- Produces: `GRUPOS_DE_SECCIONES: { titulo: string | null; secciones: Seccion[] }[]` en el orden de la spec §5. `SECCIONES` sigue existiendo como lista plana derivada, en el mismo orden.

- [ ] **Paso 1: pruebas que fallan.**
  - Los grupos y su orden coinciden con la spec §5.
  - Toda sección aparece exactamente una vez.
  - La barra lateral muestra los títulos «Día a día», «Deudas», «Planear» y «Ahorro». Son encabezados de lista accesibles: `role="group"` con `aria-label`, o `<h2>` visualmente pequeño.
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar.
  - Títulos en `text-xs text-suave font-medium`, con espacio arriba, sin mayúsculas forzadas.
  - El menú compacto conserva una fila en el orden nuevo.
- [ ] **Paso 4:** en verde. `npm run pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Navegación agrupada».

### Tarea 6: Gastos abre en el mes actual

**Files:**
- Modify: `frontend/src/paginas/Gastos.tsx` (`FILTROS_INICIALES` ~49-54; filtros ~244-284; conteo ~408)
- Test: `frontend/src/paginas/Gastos.prueba.tsx` (crear si no existe)

**Interfaces:**
- Produces: `filtrosDelMes(hoyISO: string): Filtros`, que pone `desde` y `hasta` en el primer y el último día del mes, con `utilidades/fechas.ts`.
- El selector de mes reutiliza el control de flechas del Panel si está exportado; si no, lo extrae a `componentes/comunes`.

- [ ] **Paso 1: pruebas que fallan.**
  - Con hoy simulado en 2026-11-09, la primera petición lleva `desde=2026-11-01` y `hasta=2026-11-30`.
  - La flecha anterior pide octubre.
  - «Todo el historial» quita `desde` y `hasta`.
  - Con fechas manuales, «Limpiar filtros» vuelve a noviembre (Review Focus 5).
  - Con hoy en 2028-02-10, `hasta` es 2028-02-29.
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** en verde. `npm run pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Gastos abre en el mes actual».

### Tarea 7: «El mes pasado» en el editor de presupuestos

**Files:**
- Modify: `frontend/src/paginas/Presupuestos.tsx`
- Modify, si hace falta: el backend de presupuestos, solo si el dato no se puede pedir con una consulta existente del mes anterior
- Test: `frontend/src/paginas/Presupuestos.prueba.tsx` (crear si no existe)

**Interfaces:**
- El gasto por etiqueta del mes anterior sale de una consulta que ya use `salidas_de_dinero()`, por ejemplo la de presupuestos o el desglose del Panel con `mes` anterior. Si se necesita backend, va en el servicio y no en la ruta.

- [ ] **Paso 1: prueba que falla.** En el editor, debajo de «Despensa», se ve «El mes pasado: $1,234.56», con el formato de moneda. Una etiqueta sin gasto muestra «El mes pasado: $0.00».
- [ ] **Paso 2:** falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** en verde. Correr las suites que correspondan.
- [ ] **Paso 5:** commit «El editor de presupuestos muestra el gasto del mes pasado».

### Tarea 8: detalles de sistema visual y textos

**Files:**
- Modify: `frontend/src/paginas/Ingresos.tsx` (~46-51, ~301)
- Modify: `frontend/src/paginas/Ajustes.tsx` (variantes de botón ~149, ~744; ISR ~597, ~713-731; orden de secciones ~39-60)
- Modify: `frontend/src/paginas/Recurrentes.tsx` (~335)
- Modify: `frontend/src/paginas/Panel.tsx` (~338)
- Modify: `frontend/src/utilidades/texto.ts` (~14-19)
- Modify: `frontend/src/paginas/Tarjetas.tsx` (~169-173)
- Modify: `frontend/src/paginas/Msi.tsx` (~462-466)
- Modify: `frontend/src/paginas/RecuperarContrasena.tsx` (~54)
- Modify: `frontend/src/paginas/Ahorro.tsx` (~629, y «Una vez al mes»)
- Modify: `frontend/src/estilos.css` (`--color-segmento` oscuro)
- Test: `frontend/src/utilidades/texto.prueba.ts` y las pruebas de página que ya existen

- [ ] **Paso 1: pruebas que fallan.**
  - `plural(2880, "gasto encontrado", "gastos encontrados")` da `"2,880 gastos encontrados"`, y `plural(1, …)` da `"1 gasto encontrado"`.
  - El botón de Tarjetas tiene el nombre accesible «Editar la tarjeta Tarjeta Uno».
  - Ajustes:
    - tiene un solo `variante="principal"` fuera de diálogos;
    - el orden de los paneles es el de la spec §7;
    - «Retención de ISR del ahorro» vive en el panel «Cajas de ahorro».
  - Fijos y nómina dice «Ver archivados».
  - El Panel vacío de presupuestos dice «Editar presupuestos».
  - MSI dice «mensualidades cobradas · 0 registradas como pagadas».
  - Recuperar dice «Te mandaremos un enlace para que definas una nueva.».
- [ ] **Paso 2:** fallan.
- [ ] **Paso 3:** implementar.
  - Ingresos: nómina con `acento`, el resto con el tono neutro de `Insignia` (revisa `Basicos.tsx` ~212). El monto en `text-texto`.
  - `--color-segmento` oscuro: aclararlo hasta un contraste de al menos 3:1 contra el valor oscuro de `--color-control`. Documentar los dos valores y la razón medida en un comentario de una línea.
- [ ] **Paso 4:** en verde. `npm run pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Detalles de sistema visual y textos de la revisión».

### Tarea 9: verificación manual (controlador)

- [ ] Con el escenario de carga en local, revisar en claro, oscuro y 375 px:
  - Panel, Tarjetas y su detalle, Créditos, Proyección, Fijos y nómina, Gastos, Presupuestos y Ajustes;
  - registrar pagos atrasados en una tarjeta y en un crédito;
  - comprobar que el Panel deja de mostrarlos.
