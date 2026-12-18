# CLAUDE.md — Convenciones del proyecto

Sistema de control de gastos personales, en línea y para varias personas. Antes de tocar código, lee este archivo:
las reglas de aquí tienen prioridad sobre los hábitos por omisión.

## Qué es esto

Aplicación web **en línea, para varias personas**, cada una con sus finanzas separadas.
Un Worker de Cloudflare sirve el frontend (React + TypeScript compilado) y deja pasar
`/api/*` al backend FastAPI, que corre en un contenedor de Cloudflare Containers.
Identidad y datos viven en Supabase: Auth con altas solo por invitación y Postgres con
RLS. Producción vive en un dominio propio, que se fija en `frontend/.env.produccion.local`
(`FINANZAS_DOMINIO_APP` y `FINANZAS_DOMINIO_MCP`; git lo ignora) y nunca se escribe en un
archivo versionado: el repositorio es público. Se publica con
`scripts/desplegar.py`; los pasos y la operación están en `docs/despliegue.md`, y el
desarrollo en tu equipo en `docs/desarrollo-local.md`.

`scripts\run.bat`, `scripts\instalar.bat` y la base SQLite son de la versión local anterior y siguen en
el repositorio solo hasta su retiro, que se hace tras usar la versión en línea unos días.
No son el camino de trabajo.

## Reglas no negociables

### 1. Todo en español
Nombres de archivos, módulos, clases, funciones, variables, tablas, columnas,
comentarios, docstrings, mensajes de error, textos de interfaz, documentación y
mensajes de commit. Sin anglicismos en la interfaz: «Guardar», no «Save»; «Etiquetas»,
no «Tags»; «Panel», no «Dashboard» en texto visible.

### 2. El dinero son enteros de centavos
Nunca `float`, nunca `Decimal` en el almacenamiento, nunca `round()` sobre montos.
Los campos se llaman `*_centavos`. La conversión a pesos ocurre **solo al presentar**:

- Backend: `app/dominio/moneda.py`
- Frontend: `src/utilidades/moneda.ts`

Si ves una división entre 100 fuera de esos dos archivos, es un defecto.

### 3. Las fechas son texto ISO sin zona horaria
`AAAA-MM-DD`. La fecha que captura el usuario **es** la fecha: prohibido
`datetime.utcnow()` para fechas de movimientos. En el frontend, prohibido
`new Date("2026-08-14")` porque JavaScript lo interpreta como UTC y muestra el día
anterior; las fechas se manipulan como texto en `src/utilidades/fechas.ts`.

Los timestamps de auditoría (`creada_en`, `actualizada_en`) sí usan `datetime.now()`.

### 4. `hoy` se inyecta, no se consulta
Los servicios reciben `hoy: date | None = None`. El único lugar que consulta el reloj
es `app/servicios/comunes.py::hoy_local()`, que devuelve la fecha de
`America/Mexico_City`, no la del servidor. Esto hace que «el paso del tiempo» sea
probable.

El Worker MCP (`nube-mcp`) no llega al backend para saber la fecha: cuando una herramienta
no recibe fecha, la calcula `hoyDeLaApp()` de `nube-mcp/src/compacto.ts` con el mismo criterio,
el «hoy» de `America/Mexico_City`.

### 5. Arquitectura por capas

```
app/dominio/     Lógica pura. NO importa fastapi, sqlalchemy ni app.modelos.
app/servicios/   Orquesta dominio + base de datos. Dueño de las transacciones.
app/rutas/       Routers delgados: validan con Pydantic y delegan.
```

Si una ruta contiene reglas de negocio o consultas SQL, está mal ubicada.

### 6. Cada persona ve solo lo suyo
Toda tabla de `finanzas` lleva `usuario_id`, tiene RLS activo y se consulta con el
`usuario_id` de la sesión. El backend se conecta con el rol `api_finanzas`, que cumple
RLS (no la salta) y no puede cambiar el esquema. Una consulta sin filtrar por dueño es
un defecto de seguridad, no de estilo. Las pruebas de aislamiento
(`backend/pruebas/`) deben seguir en verde.

La interfaz no depende de CDNs ni de fuentes remotas. La única conexión de la interfaz
a un servicio externo es Supabase Auth. Los secretos (cadenas de conexión, contraseñas,
llaves) no se escriben en archivos versionados, en el frontend ni en un chat.

Con el desbloqueo (Face ID o huella) activo, la sesión de Supabase se guarda cifrada en el equipo; ese almacén (`src/sesion/desbloqueo/`) es la excepción a `memoria.ts`.

### 7. Datos de ejemplo siempre ficticios
En pruebas, semillas y documentación: «Supermercado Ejemplo», «Banco Ficticio», montos
inventados. Nunca información financiera real.

### 8. Control del gasto en Cloudflare
Cloudflare no ofrece un tope de gasto para Workers ni para Containers. Estas reglas son
obligatorias, y quien las cambie debe revisar `docs/despliegue.md`:

1. Contenedor `standard-1` (1/2 vCPU, 4 GiB). Es el único tamaño que dejó el Panel con
   p95 bajo 1 s; su costo es por horas encendido.
2. `sleepAfter = "3m"`: se apaga a los 3 minutos sin peticiones.
3. Nada despierta al contenedor sin necesidad: la interfaz son archivos estáticos; el
   Worker responde solo el 401 sin sesión, `/api/estado`, las rutas `/api/conexiones*`
   (salvo la actividad, que lee la bitácora) y los 401/403 del token interno del MCP, sin
   despertar al contenedor; entrar, salir, renovar el
   token y recuperar la contraseña van directo a Supabase; no hay monitores externos
   contra la app y el respaldo se hace desde la propia app; el
   frontend conserva `refetchOnWindowFocus: false`, `staleTime` de 30 s y ninguna
   consulta periódica.
4. Arranque rápido: las migraciones corren al publicar, no al arrancar; la imagen es
   `python:3.12-slim` sin dependencias de pruebas; un solo proceso de uvicorn sin
   recarga; `openpyxl` se importa solo al exportar.
5. `max_instances = 1` y una instancia con nombre fijo. uvicorn cierra en cuanto recibe
   SIGTERM para que una publicación no deje dos contenedores encendidos.
6. Registros mínimos: el contenedor registra solo advertencias y errores, sin registro
   de accesos, y `observability.enabled = false`. El cambio de tarifa de registros de
   Cloudflare del 1 de diciembre de 2026 se revisa antes de publicar en producción.
7. Las pruebas no consumen cuota: se corren contra Supabase local y Docker local. Un
   despliegue de ensayo se borra al terminar de validar.
8. `limits.cpu_ms = 50` en el Worker.
9. Revisión mensual del uso en los paneles de Cloudflare y de Supabase.
10. `gastos-mcp` (el servidor MCP, `nube-mcp/`) no tiene contenedor: `limits.cpu_ms = 50`,
    `observability.enabled = false`, `workers_dev = false` y `preview_urls = false`. Solo las
    llamadas a herramientas despiertan el contenedor de la app; conectar, autorizar y renovar no.
    Sin consultas periódicas ni caché de respuestas. Pasos del dueño en `docs/despliegue.md`.

No se guardan respuestas de la API en la caché de Cloudflare: son datos de cada persona.

## Reglas de negocio centrales

Están implementadas y probadas en `app/dominio/`. Si necesitas cambiarlas, actualiza
primero las pruebas.

- **Día de corte efectivo**: `min(dia_corte, último día del mes)`.
- **Regla inclusiva**: una compra hecha el día del corte pertenece a ese corte.
- **Periodo**: del día siguiente al corte anterior hasta el corte actual, inclusive.
  Sin huecos ni traslapes, incluso en la secuencia 31-ene → 28-feb → 31-mar.
- **Aritmética de meses**: siempre sobre `(año, mes)`, nunca `timedelta(days=30)`.
- **Reparto MSI**: `base = total // meses`; el residuo se suma a la **primera**
  mensualidad. Invariante: `suma(mensualidades) == monto_total`.
- **El periodo de un gasto no se almacena**: se calcula. Editar la fecha de un gasto
  nunca deja datos desincronizados.
- **Recurrentes**: no hay tareas en segundo plano. Las ocurrencias vencidas se
  calculan al vuelo contra `ultima_confirmacion` y no escriben nada hasta que el
  usuario confirma. El cálculo debe ser idempotente. Se confirman **de la más antigua
  a la más reciente**: `ultima_confirmacion` es una sola marca de agua y saltarse una
  haría desaparecer las anteriores.
- **Créditos** (`app/dominio/creditos.py`): pagos fijos que **no** cuelgan de una
  tarjeta. La tasa se guarda en **puntos base** enteros (`1250` = 12.50 %), nunca
  como flotante; `Decimal` solo se usa de forma intermedia y el resultado se redondea
  a centavos. Con tasa se amortiza sobre saldos insolutos y el **último pago absorbe
  el ajuste**, de modo que `suma(capital) == monto_original` y el saldo cierra en
  cero. Sin tasa no se desglosa capital ni interés: los campos quedan nulos, porque
  inventar el reparto sería mentir.
- **Descuento de nómina**: un crédito con `forma_pago = 'descuento_nomina'` **no
  cuenta como gasto del mes**. El sueldo ya llega neto y sumarlo duplicaría la cifra.
  La excepción vive en `app/servicios/consultas.py` y aplica a totales, gráficas y
  presupuestos por igual.
  Un abono a capital sí cuenta como gasto en su fecha, aun en un crédito con
  descuento de nómina: ese dinero no sale del sueldo.
- **Cuentas** (`app/dominio/cuentas.py`, `app/servicios/servicio_cuentas.py`): débito,
  ahorro y efectivo. El saldo **no se almacena**: es el saldo inicial (al final de su
  fecha) más las entradas menos las salidas posteriores, hasta hoy. No cuentan los
  gastos con crédito (sale el pago a la tarjeta, no la compra), los pagos de crédito con
  descuento de nómina, los ingresos de rendimiento (ya cuentan por su movimiento), los
  movimientos sin cuenta ni las fechas futuras. Las transferencias y los ajustes nunca
  son gasto ni ingreso. Solo el débito admite saldo negativo (sobregiro); en ahorro y
  efectivo no puede salir dinero que no está.
- **El gasto de un mes es el dinero que sale ese mes**, no lo que se compró en él.
  Una compra a crédito no cuesta nada el día que se hace: entra a un corte y se
  liquida en la fecha límite de ese corte, hasta dos meses después
  (`salida_de_compra_a_credito` en `app/dominio/periodos.py`). Lo mismo vale para las
  mensualidades MSI, que cuentan en el mes del **límite de pago de su corte**, no en
  el del corte. Efectivo y débito cuentan el día de su fecha, y los pagos de crédito
  ya se guardan con la fecha en que toca pagarlos.

  Todo pasa por `salidas_de_dinero()` en `app/servicios/consultas.py`: el total del
  mes, el desglose por etiqueta, la evolución, el detalle y los presupuestos. Si una
  pantalla calculara el gasto por su cuenta, volvería a discrepar de las demás, que
  es el defecto que originó la regla.

  El desplazamiento **no se almacena**: se calcula contra los días de corte y de pago
  de la tarjeta. Cambiar esos días recoloca los movimientos solo.

  `MESES_MAXIMOS_HASTA_EL_COBRO` fija cuántos meses hay que mirar hacia atrás al
  buscar lo que se paga en un mes. Si se supera, los movimientos desaparecen del
  total sin que nada avise; hay una prueba exhaustiva que lo defiende.

## Antes de dar por terminado un cambio

Antes de las pruebas del backend: Docker abierto, `npx supabase start` y
`scripts\preparar_base_local.py` (ver `docs/desarrollo-local.md`). Esas pruebas corren
contra Supabase local, nunca contra una base de la nube, y **vacían las tablas** de
`finanzas`.

1. Pruebas del backend, con las variables de Supabase local fijadas:

   ```bat
   set FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres
   set FINANZAS_URL_MIGRACIONES=postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres
   set FINANZAS_SUPABASE_URL=http://127.0.0.1:55321
   cd backend && .venv\Scripts\python.exe -m pytest -q
   ```

   Nunca dos suites del backend a la vez: comparten la base y se vacían entre sí.
2. `cd frontend && npm run pruebas` y `cd nube && npm run pruebas` en verde.
3. `cd frontend && npm run build` sin errores de TypeScript.
4. Si tocaste `app/dominio/`, agrega o ajusta pruebas de casos límite (meses cortos,
   febrero bisiesto, cruce de año, residuo de centavos).
5. Si tocaste el esquema de base de datos, genera la migración:
   `cd backend && .venv\Scripts\python.exe -m alembic revision --autogenerate -m "descripción en español"`,
   con `FINANZAS_URL_MIGRACIONES` apuntando al Supabase local (la de arriba).
   Toda tabla nueva lleva `usuario_id`, RLS y sus políticas.
6. Publicar es `backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno produccion`
   (ver `docs/despliegue.md`). Corre las pruebas, aplica las migraciones y despliega;
   se niega con el árbol sucio. No se publica sin que el dueño lo pida en ese momento.

### Pruebas del frontend

Las de lógica pura corren en `node`. Las de componentes piden `jsdom` con el
comentario `// @vitest-environment jsdom` en su primera línea, y usan
`@testing-library/react`. El nombre de archivo termina en `.prueba.ts` o `.prueba.tsx`.

Una prueba de componente que no falle contra el código anterior no sirve: compruébalo
revirtiendo la corrección antes de darla por buena.

`jsdom` está fijado en la versión 25. La suite corre con el Node de este equipo,
v26.13.0 (`node --version`). Si cambias de Node o subes `jsdom`, corre la suite completa
antes de dar nada por bueno.

## Subagentes disponibles

En `.claude/agents/`. Úsalos según lo que tocaste:

| Agente | Cuándo |
|---|---|
| `arquitecto-finanzas` | Cambios en `app/dominio/`, en el cálculo de MSI o en la amortización de créditos |
| `revisor-backend` | Cambios en `app/servicios/` o `app/rutas/` |
| `revisor-frontend` | Cambios en `frontend/src/` |
| `revisor-ui-ux` | Pantallas nuevas o modificadas |
| `revisor-seguridad` | Respaldo, restauración, exportación o configuración del servidor |
| `ingeniero-qa` | Antes de cerrar cualquier cambio significativo |

## Estilo

- Cambios mínimos y enfocados. No refactorizar lo que no se pidió.
- Antes de una operación destructiva (migración, borrado masivo), resumir y confirmar.
- Validar siempre las entradas: montos positivos, fechas válidas, meses MSI entre 2 y 60.
- Los mensajes de error que llegan al usuario van en español, sin trazas ni rutas
  absolutas del sistema de archivos.
- Comentarios solo para explicar restricciones que el código no puede mostrar por sí
  mismo, nunca para narrar lo que hace la línea siguiente.

## Convenciones de la interfaz

- Moneda: `$1,234.56` vía `Intl.NumberFormat("es-MX")`.
- Fechas visibles: `dd/mm/aaaa`. Los `<input type="date">` intercambian ISO con la API.
- Toda acción irreversible pide confirmación describiendo **qué** se va a eliminar.
- Las alertas se distinguen por color **y** por texto: nadie debe depender solo del color.
- Los estados vacíos explican qué hacer, no se quedan en blanco.
- Colores desde los tokens de `@theme` en `src/estilos.css` (`bg-fondo`, `bg-superficie`,
  `bg-elevada`, `bg-control`, `border-borde`, `text-suave`, `text-acento`,
  `bg-acento-relleno`, `text-positivo`, `text-negativo`, `text-atencion` y sus variantes
  `-suave`). Cada token tiene valor claro y oscuro. Por omisión la aplicación sigue
  el modo de Windows y en Ajustes se puede fijar claro u oscuro, así que toda
  pantalla se revisa en los dos. El modo lo dice `data-esquema` en `<html>`, nunca
  `prefers-color-scheme`.
- El sistema visual completo —paleta medida, controles, enlaces, movimiento— está en
  `.interface-design/system.md`.
