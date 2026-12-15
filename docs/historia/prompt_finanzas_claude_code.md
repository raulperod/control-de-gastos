# Prompt para Claude Code — Sistema de Control de Gastos Personales

Copia y pega todo el contenido siguiente en Claude Code desde una carpeta vacía del proyecto.

---

## CONTEXTO Y OBJETIVO

Quiero desarrollar una aplicación web local (uso personal, solo en mi PC con Windows, sin exposición a internet) para llevar el control de mis finanzas personales: gastos, ingresos, tarjetas de crédito con compras a meses sin intereses (MSI), presupuestos y metas de ahorro. Actualmente llevo este control en Excel y quiero migrar a un sistema más robusto. Soy licenciado en ciencias de la computación con experiencia en Python (FastAPI, Flask), React/TypeScript, SQLite y Node.js.

Todo el código, nombres de variables, tablas, comentarios, mensajes de la interfaz y documentación deben estar **en español**. Los montos se manejan en **pesos mexicanos (MXN)**.

## ALCANCE FUNCIONAL

### 1. Registro de gastos con etiquetas
- Registro de compras/gastos con: fecha, descripción, monto, método de pago (efectivo, débito o una tarjeta de crédito específica) y una o varias **etiquetas por tema** (ej. despensa, gasolina, salud, entretenimiento, hogar, educación).
- Catálogo de etiquetas editable: crear, renombrar, asignar color y desactivar etiquetas sin perder el historial.
- Búsqueda y filtrado de gastos por fecha, etiqueta, método de pago y rango de monto.
- Edición y eliminación de registros con confirmación.

### 2. Registro de ingresos
- Tipos de ingreso: **nómina**, **bonos** y **trabajos extra**, con fecha, monto, descripción y tipo.
- La nómina debe poder configurarse como ingreso recurrente (ej. quincenal) que se sugiera automáticamente en cada periodo, con opción de confirmar o ajustar el monto antes de registrarlo.
- Historial de ingresos filtrable por tipo y periodo.

### 3. Tarjetas de crédito
- Alta de tarjetas con: nombre/alias, banco, **día de corte**, **día límite de pago**, **límite de crédito** y color identificador.
- Por cada tarjeta mostrar: saldo actual del periodo, **% de utilización del límite** (con alerta visual si supera un umbral configurable, ej. 30% y 70%), próxima fecha de corte y próxima fecha límite de pago.
- Cálculo del "pago para no generar intereses" del periodo: gastos del periodo + mensualidades MSI que corresponden a ese corte.
- Registro de pagos realizados a la tarjeta.

### 4. Compras a Meses Sin Intereses (MSI) — funcionalidad clave
- Registrar una compra a MSI con: tarjeta, descripción, monto total, número de meses (3, 6, 9, 12, 18, 24 u otro), fecha de compra y etiquetas.
- **Permitir registrar compras a MSI que ya están en curso** (migración desde mi Excel actual): al dar de alta, poder indicar cuántas mensualidades ya llevo pagadas y cuántas quedan pendientes; el sistema calcula el saldo restante.
- Por cada compra MSI mostrar: mensualidad, meses pagados / meses totales, saldo pendiente y fecha estimada de liquidación.
- Vista consolidada de todas las compras MSI activas (todas las tarjetas): total de mensualidades comprometidas por mes hacia adelante, para ver cuánto de mi ingreso futuro ya está comprometido.
- Marcar mensualidades como pagadas (individualmente o al registrar el pago del corte) y opción de liquidación anticipada.

### 5. Gastos recurrentes / fijos
- Registro de suscripciones y servicios (luz, agua, internet, streaming, etc.) con monto, periodicidad (mensual, bimestral, anual), método de pago y etiqueta.
- Al llegar el periodo, el sistema los sugiere como pendientes por confirmar (con opción de ajustar el monto real, útil para servicios variables como luz).
- Vista del total mensual comprometido en gastos fijos.

### 6. Presupuestos por categoría con alertas
- Definir presupuesto mensual por etiqueta (ej. despensa: $6,000, entretenimiento: $1,500).
- Barra de progreso por etiqueta: gastado vs. presupuesto, con alerta visual al llegar al 80% y al superar el 100%.
- Histórico de cumplimiento de presupuestos por mes.

### 7. Metas de ahorro
- Crear metas con: nombre, monto objetivo, fecha objetivo opcional y aportaciones registradas manualmente.
- Progreso visual por meta (% avanzado, cuánto falta, ritmo sugerido mensual para llegar a la fecha objetivo).

### 8. Dashboard (pantalla principal)
- Resumen del mes actual: total de ingresos, total de gastos, balance y comparativa contra el mes anterior.
- Gráfica de gastos por etiqueta del mes (dona o barras) y gráfica de evolución mensual de ingresos vs. gastos (últimos 12 meses).
- Tarjetas de crédito: saldo, % de utilización y días restantes para el corte y para la fecha límite de pago de cada una, ordenadas por urgencia.
- Compromisos próximos: mensualidades MSI del periodo, gastos fijos por confirmar y pagos de tarjeta próximos a vencer.
- Estado de presupuestos (los 3 más cercanos a agotarse) y avance de metas de ahorro.

## REQUISITOS TÉCNICOS

- **Stack:** propón tú el stack óptimo para este caso (app local monousuario en Windows, con gráficas y cálculos de fechas de corte). Considera que domino FastAPI, Flask, React/TypeScript y SQLite. Presenta al menos 2 alternativas con pros y contras y **espera mi elección antes de escribir código**.
- Base de datos local en un solo archivo (SQLite o equivalente), con nombres de tablas y columnas en español.
- La app debe correr con un solo comando desde Windows (documentar el comando exacto).
- Sin dependencias de servicios externos ni llamadas a internet en tiempo de ejecución.
- Montos almacenados con precisión decimal correcta (nunca flotantes binarios para dinero: usar tipo decimal o enteros en centavos).
- Función de **respaldo**: exportar/restaurar la base de datos con un clic, y exportación de movimientos a Excel/CSV para cualquier periodo.

## LÓGICA DE FECHAS DE CORTE (IMPORTANTE)

- Cada gasto con tarjeta de crédito debe asignarse al periodo de corte correcto según la fecha de compra y el día de corte de la tarjeta.
- Las mensualidades MSI se cargan al periodo de corte que corresponde cada mes.
- Manejar correctamente cortes en meses de distinta longitud (ej. corte el día 31 en meses de 30 días o febrero).
- Incluir pruebas unitarias específicas para esta lógica de periodos y para el cálculo de mensualidades MSI (incluyendo compras registradas a medio plazo).

## FLUJO DE TRABAJO OBLIGATORIO (POR FASES CON CONFIRMACIÓN)

Trabaja por fases. **Al final de cada fase detente, muestra un resumen de lo hecho y lo que sigue, y espera mi confirmación explícita antes de continuar.** Nunca avances a la siguiente fase sin mi autorización.

- **FASE 0 — Propuesta y plan:** propuesta de stack (con alternativas y justificación), estructura de carpetas, modelo de datos completo (tablas, campos, relaciones) y plan de fases. **No escribas código en esta fase.**
- **FASE 1 — Base de datos y lógica de negocio:** modelos, lógica de periodos de corte, cálculo de MSI (incluyendo alta de compras en curso), con pruebas unitarias.
- **FASE 2 — API / backend:** rutas para gastos, ingresos, tarjetas, MSI, recurrentes, presupuestos y metas.
- **FASE 3 — Interfaz principal:** registro de gastos e ingresos, gestión de tarjetas y compras MSI, gestión de etiquetas.
- **FASE 4 — Dashboard y módulos complementarios:** dashboard completo con gráficas, presupuestos con alertas, gastos recurrentes y metas de ahorro.
- **FASE 5 — Respaldos, QA y documentación:** exportación/respaldo, casos límite (cortes en fin de mes, MSI liquidados anticipadamente, etiquetas desactivadas), README en español con instrucciones para Windows y generación de un archivo CLAUDE.md con las convenciones del proyecto.

## CONVENCIONES Y RESTRICCIONES

1. Código, comentarios, commits e interfaz **siempre en español**; formato de moneda mexicano ($1,234.56) y fechas dd/mm/aaaa.
2. Cambios mínimos y enfocados; no refactorices nada que no te haya pedido.
3. Antes de cualquier cambio complejo o destructivo (migraciones, borrado de datos), resume lo que vas a hacer y pide mi confirmación.
4. No uses datos financieros reales en ejemplos, semillas ni pruebas; usa montos y comercios ficticios.
5. Valida siempre las entradas (montos positivos, fechas válidas, meses MSI dentro de rangos razonables).
6. Cualquier duda de alcance, pregúntame antes de asumir.

Comienza con la FASE 0.
