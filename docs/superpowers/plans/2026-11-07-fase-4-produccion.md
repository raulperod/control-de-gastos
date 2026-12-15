# Fase 4: producción — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Poner Control de Gastos en línea en un subdominio propio, con los datos del dueño
migrados desde `datos/finanzas.db` y verificados al centavo, correo en español por
Resend y respaldos diarios cifrados.

**Architecture:** Se suman a la rama `nube` un módulo de copia de datos por usuario (usado
por la migración desde SQLite y por la restauración desde un respaldo), una comparación
por HTTP entre la app vieja y la nueva, «Descargar mis datos», un trabajo diario de
GitHub Actions y una configuración de Wrangler para producción. Las tareas 9 a 11 son
operación: las hace el dueño en sus paneles y su terminal, con el controlador guiando y
verificando.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy, psycopg 3, sqlite3, pytest; React +
TypeScript, Vitest; Cloudflare Workers + Containers, Wrangler; Supabase (Postgres 17,
Auth); Resend (SMTP); GitHub Actions, `pg_dump`, `age`.

**Spec:** `docs/superpowers/specs/2026-11-04-despliegue-cloudflare-supabase-design.md`
(secciones 6, 7, 8 —fila de la fase 4—, 9 y 10). Entregas de fases anteriores que este plan
consume: `docs/superpowers/informes/2026-11-05-fase-2-cierre.md` («Lo que la fase 4 debe
replicar») y `docs/superpowers/informes/2026-11-05-fase-3-cierre.md` («Pendientes para la
fase 4»).

## Global Constraints

- Todo en español: archivos, funciones, variables, mensajes, interfaz, documentación y commits.
- Dinero en enteros de centavos (`*_centavos`, `bigint`); nada de `float` ni `round()` sobre montos.
- Fechas `AAAA-MM-DD` como texto o `date`; las marcas de auditoría son `timestamptz`.
- **`datos/finanzas.db` se abre solo con `file:…?mode=ro`**. Ningún paso lo escribe, lo mueve ni lo borra; se trabaja sobre una copia hecha con la API de respaldo de sqlite3.
- Datos de pruebas siempre ficticios («Supermercado Ejemplo», «Banco Ficticio»).
- Las cadenas de conexión, contraseñas, llaves de API y la llave privada `age` las escribe el dueño en su terminal o en su panel. Nunca pasan por el repositorio, por el frontend ni por el controlador.
- Publicar en Cloudflare, cambiar un panel externo, correr la migración, borrar filas, fusionar a `master` o hacer *push*: cada uno lleva la aprobación explícita del dueño en ese momento.
- Las suites del backend nunca corren en paralelo. La suite del backend corre contra Supabase local (`127.0.0.1:55322`) con `ENTORNO_PRUEBAS_LOCAL` de `scripts/desplegar_ensayo.py`, y jamás contra una base en la nube.
- No tocar procesos ni contenedores de otros proyectos (`*_tessera`, puertos 543xx).
- Reglas de control del gasto de la sección 2 de la especificación: `standard-1`, `max_instances = 1`, `sleepAfter = "3m"`, `cpu_ms = 50`, observabilidad apagada.
- Antes de cerrar cada tarea de código: `pytest -q` del backend, `npm run pruebas` del frontend y de `nube`, y `npm run build` del frontend, todo en verde.

## Review Focus

1. **Marcas de auditoría ingenuas de SQLite.** `creada_en` se guardó con `datetime.now()` en hora local de México y sin zona. Debe llegar a `timestamptz` como hora de `America/Mexico_City`, no como UTC; si no, cada registro se corre 6 horas. Prueba en la tarea 3.
2. **Secuencias tras insertar con id explícito.** Si no se avanzan, el primer gasto que el dueño registre en línea falla por clave duplicada. Prueba en la tarea 3: después de migrar, un alta por el servicio normal funciona.
3. **Migración repetida o a medias.** Una segunda corrida tiene que negarse sin escribir nada, y un fallo a la mitad no deja filas. Pruebas en la tarea 3.
4. **Restaurar a un usuario toca a otro.** La restauración borra y reinserta solo las filas de ese `usuario_id`. Prueba en la tarea 6 con dos usuarios ficticios.
5. **«Descargar mis datos» con filas ajenas.** El JSON de A no contiene nada de B, aun con RLS. Prueba en la tarea 5.

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `scripts/copia_de_datos.py` (nuevo) | Copiar las filas de un usuario a Postgres: orden de tablas, conversión de tipos, secuencias. Lo usan la migración y la restauración. |
| `scripts/migrar_datos.py` (nuevo) | Migración única desde `datos/finanzas.db`, con `--ensayar` y confirmación. |
| `scripts/comparar_migracion.py` (nuevo) | Compara por HTTP la app vieja (SQLite) y la nueva, endpoint por endpoint. |
| `scripts/restaurar_usuario.py` (nuevo) | Restaura a un usuario desde un respaldo ya descifrado y cargado en Supabase local. |
| `backend/pruebas/datos/esquema_sqlite_216e917fa812.sql` (nuevo) | DDL del esquema SQLite final, sin datos, para las pruebas de migración. |
| `backend/migraciones/versions/…_rol_de_respaldo.py` (nuevo) | Rol `respaldo_finanzas` de solo lectura con su política por tabla. |
| `backend/app/servicios/servicio_exportacion.py`, `app/rutas/sistema.py` | `GET /api/exportar/mis-datos`. |
| `frontend/src/paginas/Ajustes.tsx` | Botón «Descargar mis datos». |
| `.github/workflows/respaldo.yml` (nuevo) | Respaldo diario cifrado. |
| `nube/wrangler.produccion.jsonc` (nuevo) | Worker de producción en el subdominio. |
| `scripts/desplegar.py` (renombrado desde `desplegar_ensayo.py`) | Publicar `--entorno ensayo` o `--entorno produccion`. |
| `nube/scripts/verificarProyecto.ts` (nuevo) | Revisa la configuración pública del proyecto de Supabase. |
| `CLAUDE.md`, `README.md`, `docs/despliegue.md`, `docs/desarrollo-local.md` | Documentación de la versión en línea. |

---

### Task 1: Medir desde el contenedor qué región de Supabase queda más cerca

Es un *spike*: el código vive en una rama desechable y nunca se fusiona. El resultado es
una decisión, que se anota en el registro del plan y en el informe de cierre. Hay que
tenerla **antes** de la tarea 10, porque la región de un proyecto de Supabase no se
cambia después.

**Files (rama `prueba/region-de-la-base`, worktree `F:/CLAUDE/CONTROL_GASTOS-region`, a partir de `nube`):**
- Create: `backend/app/rutas/diagnostico.py`, registrado en `app/main.py`
- Create: `nube/scripts/medirRegiones.ts`

**Interfaces:**
- Produces: la región elegida (`us-east-1`, `us-east-2` o `ca-central-1`) para la tarea 10.

- [ ] **Step 1: Crear la rama y el worktree.** `git worktree add -b prueba/region-de-la-base F:/CLAUDE/CONTROL_GASTOS-region nube`.
- [ ] **Step 2: Escribir `GET /api/diagnostico/regiones`.** Con la dependencia `usuario_actual` y sin tocar la base. Para cada anfitrión `aws-0-<región>.pooler.supabase.com` y `aws-1-<región>.pooler.supabase.com`, con las regiones `us-east-1`, `us-east-2` y `ca-central-1`, más el anfitrión de `FINANZAS_URL_BASE_DATOS` como línea base: 7 conexiones TCP al puerto 5432 con `socket.create_connection(timeout=3)`, cronometradas con `time.perf_counter`. Devuelve la mediana y el mínimo en ms, o `null` si no resuelve. Pide además `https://www.cloudflare.com/cdn-cgi/trace` y devuelve sus campos `colo` y `loc`.
- [ ] **Step 3: Escribir `nube/scripts/medirRegiones.ts`.** Reutiliza `iniciarSesion` y `leerEntornoDeEnsayo` de `sesionDePrueba.ts`. Calienta con `/api/estado`, llama al diagnóstico 3 veces e imprime una tabla: anfitrión, mediana y mínimo.
- [ ] **Step 4 (dueño aprueba): Publicar el ensayo desde el worktree de la prueba.** Con `scripts/desplegar_ensayo.py`. El dueño corre `node scripts\medirRegiones.ts` en su terminal y pega la salida.
- [ ] **Step 5: Decidir.** Gana la región con la menor mediana. Si la línea base (Montreal) mide unos 47 ms y otra región mide menos de 20, el contenedor no está cerca de Montreal: se elige esa región. Si ninguna baja 10 ms de la línea base, se queda `ca-central-1`. Anotar en el registro: `Ruling: región <x> — medianas <…>, colo <…>`. Si cambia la región, la tarea 7 cambia también el comentario de `constraints` en las dos configuraciones de Wrangler.
- [ ] **Step 6 (dueño aprueba): Volver a publicar el ensayo desde `nube`** y borrar el worktree y la rama: `git worktree remove`, `git branch -D prueba/region-de-la-base`.

### Task 2: Rol de respaldo de solo lectura

**Files:**
- Create: `backend/migraciones/versions/20261107_<rev>_rol_de_respaldo_de_solo_lectura.py`
- Modify: `backend/pruebas/test_esquema.py`

**Interfaces:**
- Consumes: la migración base `a813324534d3`, con su `ESQUEMA`, su lista de tablas y la política `dueno`.
- Produces: el rol `respaldo_finanzas`, `nologin nobypassrls`. Lee todas las tablas de `finanzas` mediante la política `respaldo_lectura` (`for select to respaldo_finanzas using (true)`). El dueño le pone contraseña y `login` a mano en producción (tarea 10), igual que a `api_finanzas`.

- [ ] **Step 1: Escribir las pruebas que fallan** en `test_esquema.py`:
  - `test_el_rol_de_respaldo_solo_puede_leer`: para cada tabla de `finanzas`, `has_table_privilege('respaldo_finanzas', t, 'SELECT')` es verdadero y `INSERT`, `UPDATE`, `DELETE` y `TRUNCATE` son falsos. El rol no es `rolsuper` ni `rolbypassrls`.
  - `test_cada_tabla_tiene_la_politica_de_respaldo`: en `pg_policies`, cada tabla tiene `respaldo_lectura` con `cmd = 'SELECT'` y `roles = {respaldo_finanzas}`.
  - `test_el_respaldo_ve_todas_las_filas`: con dos usuarios ficticios con gastos, `set local role respaldo_finanzas` y `select count(*) from finanzas.gastos` devuelve los de los dos.
  - `test_api_finanzas_sigue_sin_ver_filas_ajenas`: la política nueva no amplía a `api_finanzas`. Usar la fixture de aislamiento existente.
- [ ] **Step 2: Correrlas y verlas fallar.** Run: `cd backend && .venv\Scripts\python.exe -m pytest pruebas/test_esquema.py -q`. Expected: las 4 nuevas fallan, porque el rol no existe.
- [ ] **Step 3: Escribir la migración.** Crea el rol solo si no existe, como `api_finanzas`; da `grant usage on schema finanzas` y `grant select on all tables in schema finanzas`, y crea la política en cada tabla de la lista de la migración base. `downgrade` quita las políticas, los permisos y el rol.
- [ ] **Step 4: Correr la suite completa del backend.** Expected: todo en verde. Si la prueba de esquema que cuenta políticas esperaba solo `dueno`, se ajusta para aceptar exactamente `{dueno, respaldo_lectura}`.
- [ ] **Step 5: Commit** — `git commit -m "Rol de respaldo de solo lectura con su política por tabla"`.

### Task 3: Copia de datos por usuario y migración desde SQLite

**Files:**
- Create: `scripts/copia_de_datos.py`, `scripts/migrar_datos.py`
- Create: `backend/pruebas/datos/esquema_sqlite_216e917fa812.sql`
- Create: `backend/pruebas/test_migrar_datos.py`. Carga los scripts con `importlib`, como `test_desplegar_ensayo.py`.

**Interfaces:**
- Produces, en `copia_de_datos.py`:
  - `TABLAS_EN_ORDEN: tuple[str, ...]`: las 19 tablas, primero las padres y después las hijas.
  - `copiar_en_solo_lectura(origen: Path, destino: Path) -> None`: abre el origen con `file:…?mode=ro` y usa `sqlite3.Connection.backup`.
  - `Lector`: protocolo con `columnas(tabla) -> list[str]` y `filas(tabla) -> Iterator[dict]`. Lo implementan `LectorSqlite(ruta)` y `LectorPostgres(conexion, usuario_id)`; este último lo usa la tarea 6.
  - `copiar_usuario(lector: Lector, conexion: psycopg.Connection, usuario_id: UUID) -> dict[str, int]`: inserta las filas con sus ids, fija `usuario_id`, convierte tipos, avanza las secuencias y devuelve las filas copiadas por tabla. No hace `commit`: la transacción es del llamador.
  - `ZONA_DE_LAS_MARCAS = ZoneInfo("America/Mexico_City")`.
- Produces, en `migrar_datos.py`: `REVISION_SQLITE_ESPERADA = "216e917fa812"` y `main(argv) -> int`, con `--origen RUTA`, `--correo CORREO` y `--ensayar`. La conexión sale de la variable `FINANZAS_URL_MIGRACION`, con un rol que se salta RLS (`postgres`).

- [ ] **Step 1: Guardar el DDL del esquema SQLite.** Leer `select sql from sqlite_master where sql is not null` de `datos/finanzas.db`, abierto con `mode=ro`, y guardarlo en `esquema_sqlite_216e917fa812.sql`. Es solo estructura, sin filas. Comprobar que `216e917fa812` es la cabeza de `master`: `git show master:backend/migraciones/versions/ | …`, o `alembic heads` en el worktree de `master`.
- [ ] **Step 2: Escribir las pruebas que fallan.** Cada una crea un SQLite temporal a partir del DDL, con filas ficticias en las 19 tablas, y un usuario ficticio en Supabase local, al que el disparador ya le dio etiquetas y configuración:
  - `test_copia_todas_las_tablas_con_sus_ids`: el conteo por tabla de Postgres, filtrado por el usuario, es igual al de SQLite, y los ids se conservan.
  - `test_las_marcas_se_leen_en_hora_de_mexico`: `creada_en = '2026-08-14 23:30:00'` llega como `2026-08-15 05:30:00+00`.
  - `test_fechas_booleanos_y_montos_grandes`: un texto `'2026-02-29'` llega como `date(2026, 2, 29)`; `1` y `0` llegan como booleanos; `monto_centavos = 3_000_000_000` llega igual.
  - `test_despues_de_migrar_un_alta_normal_funciona`: tras migrar, `servicio_gastos.crear(...)` para el usuario no choca con un id existente.
  - `test_reemplaza_las_etiquetas_y_la_configuracion_del_disparador`: al final, el usuario tiene exactamente las etiquetas del SQLite.
  - `test_se_niega_si_el_usuario_ya_tiene_datos`: con un gasto previo del usuario, `main` devuelve 1 y no escribe nada.
  - `test_se_niega_con_otra_revision_de_sqlite`.
  - `test_ensayar_no_escribe`: `--ensayar` imprime los conteos y deja la base igual.
  - `test_un_fallo_a_la_mitad_no_deja_filas`: un `Lector` que falla en la tabla 10 deja la base como estaba.
  - `test_el_origen_no_cambia`: el `mtime` y el SHA-256 del SQLite de origen son iguales antes y después.
  - `test_una_columna_sin_destino_detiene_la_migracion`: una columna de SQLite que no existe en Postgres es un error con el nombre de la tabla y la columna.
- [ ] **Step 3: Verlas fallar.** Run: `.venv\Scripts\python.exe -m pytest pruebas/test_migrar_datos.py -q`. Expected: fallan al importar.
- [ ] **Step 4: Implementar `copia_de_datos.py`.**
  - Las columnas de destino salen de `information_schema.columns`. Error si una columna de origen no tiene destino, o si una de destino `not null` sin valor por omisión no tiene origen (salvo `usuario_id`).
  - Los ids se insertan con `overriding system value` si la columna es `generated always`.
  - Al final, `setval(pg_get_serial_sequence(...), max(id))` en cada tabla con id.
  - Las tablas de unión no tienen id.
- [ ] **Step 5: Implementar `migrar_datos.py`.** Pasos de `main`:
  1. Copia el origen a un directorio temporal con `copiar_en_solo_lectura`.
  2. Comprueba la revisión.
  3. Busca el `usuario_id` en `auth.users` por correo.
  4. Se niega si el usuario ya tiene filas en alguna tabla, aparte de las etiquetas y la configuración del disparador, o si otra cuenta tiene filas: los ids conservados chocarían.
  5. Sin `--ensayar`, pide escribir `MIGRAR`.
  6. En una sola transacción, borra las etiquetas y la configuración del disparador de ese usuario, corre `copiar_usuario` y compara los conteos con el origen. Si no cuadran, hace `rollback`; si cuadran, `commit`, salvo con `--ensayar`, que siempre hace `rollback`.

  Imprime los conteos por tabla. Nunca imprime la cadena de conexión.
- [ ] **Step 6: Correr las pruebas nuevas y la suite completa.** Expected: todo en verde.
- [ ] **Step 7: Commit** — `git commit -m "Migración única de los datos de SQLite a la cuenta del dueño"`.

### Task 4: Comparación por HTTP de la app vieja y la nueva

**Files:**
- Create: `scripts/comparar_migracion.py`
- Create: `backend/pruebas/test_comparar_migracion.py`

**Interfaces:**
- Produces:
  - `CLAVES_IGNORADAS = frozenset({"creada_en", "actualizada_en"})`.
  - `rutas_a_comparar(obtener_vieja: Callable[[str], Any], desde: str, hasta: str, hoy: str) -> list[str]`: arma la lista de rutas a partir de los catálogos que devuelve la app vieja.
  - `diferencias(a: Any, b: Any, ruta: str = "") -> list[str]`: devuelve rutas JSON tipo `tarjetas[2].saldo_centavos: 120000 ≠ 119999`.
  - `main(argv) -> int`, con `--vieja URL`, `--nueva URL`, `--desde AAAA-MM`, `--hasta AAAA-MM` y `--hoy AAAA-MM-DD`. Para la app nueva inicia sesión con la *password grant* de Supabase (`/auth/v1/token?grant_type=password`). Lee la URL y la llave pública de `frontend/.env.produccion.local`, y el correo y la contraseña de `FINANZAS_CORREO` y `FINANZAS_CONTRASENA`, que el dueño fija en su terminal.
- Rutas que debe cubrir; el implementador confirma en `app/rutas/` los nombres exactos de los parámetros:
  - **Por mes:** `/api/dashboard?anio&mes&hoy`, `/api/dashboard/gasto-del-mes`, `/api/dashboard/ingresos-del-mes` y `/api/presupuestos`.
  - **Catálogos:** etiquetas, tarjetas, créditos, MSI, cajas de ahorro, metas, gastos e ingresos recurrentes, y `/api/recurrentes/pendientes?hoy`.
  - **Detalles:** `/api/tarjetas/{id}/resumen` y `/pagos`, `/api/creditos/{id}`, `/api/msi/{id}` y `/api/ahorro/{id}/generado`.
  - **Exportación:** `/api/exportar/movimientos?desde&hasta&formato=csv` sobre todo el rango, comparada byte por byte.

- [ ] **Step 1: Escribir las pruebas que fallan**, con `obtener` falsos y sin red:
  - `test_iguales_no_dan_diferencias`.
  - `test_un_centavo_de_diferencia_se_reporta_con_su_ruta`.
  - `test_las_marcas_de_auditoria_se_ignoran`.
  - `test_una_clave_que_falta_se_reporta`.
  - `test_las_rutas_incluyen_cada_mes_y_cada_tarjeta`: con dos tarjetas y el rango `2026-01..2026-03`, aparecen 3 Paneles y los dos resúmenes.
  - `test_main_devuelve_1_si_hay_diferencias_y_0_si_no`.
  - `test_nunca_imprime_la_contrasena`: con `capsys`.
- [ ] **Step 2: Verlas fallar.** Expected: fallan al importar.
- [ ] **Step 3: Implementar.** `urllib.request` sin dependencias nuevas, con un tiempo límite de 30 s por petición y las peticiones en serie. Al final imprime cuántas rutas comparó y cuántas difieren.
- [ ] **Step 4: Correr la suite completa.** Expected: todo en verde.
- [ ] **Step 5: Commit** — `git commit -m "Comparación por HTTP entre la app local y la de producción"`.

### Task 5: «Descargar mis datos»

**Files:**
- Modify: `backend/app/servicios/servicio_exportacion.py`, `backend/app/rutas/sistema.py`
- Test: `backend/pruebas/test_api_exportacion.py`
- Modify: `frontend/src/paginas/Ajustes.tsx`
- Test: `frontend/src/paginas/Ajustes.prueba.tsx` (crear si no existe, con `// @vitest-environment jsdom`)

**Interfaces:**
- Produces:
  - `servicio_exportacion.exportar_todo(sesion, usuario_id: UUID, hoy: date | None = None) -> dict`, con `{"version": 1, "generado_el": "AAAA-MM-DD", "tablas": {<tabla>: [<fila sin usuario_id>]}}` y las 19 tablas siempre presentes.
  - `GET /api/exportar/mis-datos`: responde `application/json` con `Content-Disposition: attachment; filename="control-gastos-AAAA-MM-DD.json"`.

- [ ] **Step 1: Pruebas del backend que fallan**:
  - `test_mis_datos_trae_las_19_tablas`.
  - `test_mis_datos_no_trae_filas_de_otro_usuario`: A y B con un gasto «Supermercado Ejemplo» cada uno; el JSON de A tiene solo el suyo y ningún `usuario_id`.
  - `test_mis_datos_montos_enteros_y_fechas_iso`.
  - `test_mis_datos_sin_sesion_401`.
- [ ] **Step 2: Verlas fallar, implementar y verlas pasar.** El servicio recorre los modelos con `ConDueno` y serializa `date` como ISO, `datetime` como ISO con zona y `UUID` como texto. La ruta es delgada: valida y delega.
- [ ] **Step 3: Prueba del frontend que falla**: `muestra «Descargar mis datos» y llama a descargar("/exportar/mis-datos")`, con `descargar` simulado. Debe fallar contra el código actual.
- [ ] **Step 4: Implementar el botón** en la sección de Ajustes donde estaba el respaldo, con la explicación «Un archivo JSON con todo lo que has registrado.». Usa `descargar` de `api/cliente`. Revisar los modos claro y oscuro.
- [ ] **Step 5: Las cuatro verificaciones de la sección Global Constraints.** Commit — `git commit -m "Descargar mis datos en Ajustes"`.

### Task 6: Respaldo diario y restauración por usuario

**Files:**
- Create: `.github/workflows/respaldo.yml`
- Create: `scripts/restaurar_usuario.py`
- Test: `backend/pruebas/test_respaldo.py`

**Interfaces:**
- Consumes: el rol `respaldo_finanzas` (tarea 2); `copiar_usuario` y `LectorPostgres` (tarea 3).
- Produces:
  - **El trabajo:** cron `17 9 * * *` (09:17 UTC, 3:17 am en México) y `workflow_dispatch`, con `permissions: contents: read`.
  - **Los pasos:** instala `postgresql-client-17` y `age`; corre `pg_dump --schema=finanzas --enable-row-security --no-owner --no-privileges -Fc "$FINANZAS_URL_RESPALDO" | age -r "$LLAVE_PUBLICA_AGE" > respaldo-$(date -u +%F).dump.age`.
  - **El artefacto:** `actions/upload-artifact` con `retention-days: 30`.
  - **Las credenciales:** el secreto se llama `FINANZAS_URL_RESPALDO`; la variable `LLAVE_PUBLICA_AGE` es pública por diseño.
  - **La restauración:** `restaurar_usuario.py` recibe `--origen URL_LOCAL --correo CORREO`. El origen es Supabase local con el respaldo ya cargado; el destino es la variable `FINANZAS_URL_MIGRACION`. Borra las filas del usuario en el destino, en orden inverso de `TABLAS_EN_ORDEN`, y copia las del origen con `copiar_usuario`, en una sola transacción y tras escribir `RESTAURAR <correo>`.

- [ ] **Step 0: Verificar en la documentación de Supabase qué cuenta como actividad para no pausar un proyecto gratuito.** Es un pendiente de la sección 1 de la especificación. Si una conexión a la base no cuenta, se agrega al trabajo una petición a la API pública con la llave pública, como `GET /rest/v1/` o `/auth/v1/health`. Anotar la fuente y la fecha en el registro.
- [ ] **Step 1: Pruebas que fallan**:
  - `test_el_flujo_cifra_antes_de_subir`: lee el YAML; el paso que sube el artefacto solo toma `*.age`, y el `pg_dump` va entubado a `age -r`.
  - `test_el_flujo_usa_row_security_y_retiene_30_dias`.
  - `test_el_flujo_no_imprime_secretos`: ningún `echo` ni `run` menciona `secrets.`, salvo para pasarlos como `env:`.
  - `test_restaurar_no_toca_a_otro_usuario`: A y B en el destino; restaurar A desde un origen con otros datos de A deja intactas, fila por fila, las de B.
  - `test_restaurar_pide_confirmacion`: con una respuesta distinta de `RESTAURAR <correo>`, no escribe nada.
- [ ] **Step 2: Verlas fallar, implementar y verlas pasar.** Para leer YAML basta `pyyaml`, si ya es dependencia de pruebas; si no, se agrega a `requirements-pruebas.txt`.
- [ ] **Step 3: Suite completa y commit** — `git commit -m "Respaldo diario cifrado y restauración por usuario"`.

### Task 7: Configuración de producción y publicación por entorno

**Files:**
- Create: `nube/wrangler.produccion.jsonc`
- Rename: `scripts/desplegar_ensayo.py` → `scripts/desplegar.py`
- Rename: `backend/pruebas/test_desplegar_ensayo.py` → `test_desplegar.py`
- Modify: `nube/pruebas/configuracion.prueba.ts`
- Create: `nube/scripts/verificarProyecto.ts`, `nube/pruebas/verificarProyecto.prueba.ts`

**Interfaces:**
- Produces:
  - **`wrangler.produccion.jsonc`:** igual al del ensayo salvo en `name: "control-gastos"`, `workers_dev: false` y `routes: [{ "pattern": "<subdominio>.<dominio>", "custom_domain": true }]`. El dueño da el nombre en el paso 1 y no es secreto. Si la tarea 1 cambió la región, se ajusta el comentario de `constraints`.
  - **`desplegar.py --entorno {ensayo,produccion}`:** cada entorno define la variable de migraciones (`FINANZAS_URL_MIGRACIONES_ENSAYO` o `_PRODUCCION`), el archivo `frontend/.env.<entorno>.local`, el modo de Vite y la configuración de Wrangler (`-c`).
  - **Candados de producción:** `produccion` se niega si `git status --porcelain` no está vacío o si la rama no es `nube` ni `master`.
  - **`verificarProyecto.ts <url> <llave pública>`:** revisa la configuración pública del proyecto y sale con 1 si algo no cumple. La lista de qué revisa está en el paso 4.

- [ ] **Step 1: Preguntar al dueño el subdominio**, por ejemplo `gastos.<su dominio>`.
- [ ] **Step 2: Pruebas que fallan**:
  - En `configuracion.prueba.ts`, las reglas de control del gasto se comprueban en un `describe.each` sobre los dos archivos. Aparte, `producción no publica en workers.dev y usa un dominio propio`.
  - En `test_desplegar.py`, las pruebas actuales se parametrizan por entorno. Se agregan `test_produccion_se_niega_con_cambios_sin_commit`, `test_produccion_usa_su_archivo_de_wrangler_y_su_env` y `test_sin_entorno_es_error`.
  - `verificarProyecto.prueba.ts`, con `fetch` falso: pasa con una configuración correcta y reporta cada falla por nombre.
- [ ] **Step 3: Verlas fallar.**
- [ ] **Step 4: Implementar.**
  - `verificarProyecto.ts` lee `GET <url>/auth/v1/settings` (encabezado `apikey`) y `GET <url>/auth/v1/.well-known/jwks.json`, y comprueba `disable_signup === true`, `external.anonymous_users !== true` y que haya una llave `ES256`.
  - Se actualizan las referencias a `desplegar_ensayo.py` en la documentación.
- [ ] **Step 5: Las cuatro verificaciones y commit** — `git commit -m "Configuración de producción y publicación por entorno"`.

### Task 8: Documentación y retiro de lo que ya no aplica

**Files:**
- Delete: `scripts/sembrar_datos_ejemplo.py`. No funciona con varios usuarios; lo reemplaza `nube/scripts/sembrar.ts`. Es un *Ruling* anotado en el registro.
- Modify: `CLAUDE.md`, `README.md`, `docs/despliegue.md`, `docs/desarrollo-local.md`

- [ ] **Step 1: `CLAUDE.md`, según la sección 9 de la especificación.**
  - Salen «local, SQLite, 127.0.0.1» y «nada de servicios externos».
  - Entran Cloudflare Containers + Supabase, varios usuarios, el aislamiento por `usuario_id` y RLS como regla no negociable, `America/Mexico_City`, las 9 reglas de control del gasto y la publicación con `scripts/desplegar.py`.
  - Se conservan las demás reglas sin cambios.
  - Se corrige la frase de jsdom y Node 20.10 con la versión que dé `node --version`.
  - Los comandos de prueba llevan las variables de Supabase local.
- [ ] **Step 2: `README.md`.** Qué es, cómo se usa en línea, cómo se desarrolla en local (con enlace a `docs/desarrollo-local.md`) y cómo se publica. Sin `run.bat` como camino principal: se retira después, según la sección 9.
- [ ] **Step 3: `docs/despliegue.md`, sección «Producción», en pasos numerados para el dueño.**
  - El proyecto de Supabase en la región de la tarea 1.
  - La lista de «Lo que la fase 4 debe replicar» del informe de la fase 2: ES256, registro cerrado, contraseña mínima de 8, `site_url`, `additional_redirect_urls`, plantillas y asuntos exactos, el flujo implícito y `FINANZAS_SUPABASE_URL` sin `/` final.
  - Contraseña y `login` para `api_finanzas` y `respaldo_finanzas`.
  - Resend: cuenta, dominio con el DNS en Cloudflare, SMTP `smtp.resend.com:465`, usuario `resend` y remitente `Control de Gastos <no-responder@<dominio>>`.
  - Los secretos de Wrangler y de GitHub, y la llave `age` (`age-keygen` en el equipo del dueño; solo la pública sale de ahí).
  - Cómo descargar, descifrar y restaurar un respaldo.
  - La revisión mensual del uso.
- [ ] **Step 4: Comprobar que nada apunte a `sembrar_datos_ejemplo.py` ni a `desplegar_ensayo.py`.** Run: `git grep -n "sembrar_datos_ejemplo\|desplegar_ensayo"`. Expected: sin resultados fuera del historial de informes y planes.
- [ ] **Step 5: Commit** — `git commit -m "Documentación de la versión en línea"`.

### Task 9 (operación): Resend y plantillas, probados en el ensayo

Cada paso en un panel externo lo hace el dueño; el controlador da las instrucciones exactas y verifica.

- [ ] **Step 1: Verificar los límites actuales del plan gratuito de Resend** en su página oficial: correos al día y al mes, y dominios. Es un pendiente de la sección 1 de la especificación. Anotarlos con la fecha.
- [ ] **Step 2 (dueño):** crear la cuenta de Resend y agregar el dominio; Resend escribe los registros DNS en Cloudflare. Esperar a que diga «Verified».
- [ ] **Step 3 (dueño):** crear una llave de API de Resend con permiso solo de envío y pegarla como contraseña SMTP en el proyecto de **ensayo** (Authentication → SMTP).
- [ ] **Step 4 (dueño):** copiar `supabase/plantillas/invitacion.html` y `recuperacion.html` en el ensayo, con los asuntos «Te invitaron a Control de Gastos» y «Restablece tu contraseña de Control de Gastos».
- [ ] **Step 5: Probar.** El dueño se invita a sí mismo a un correo secundario (paso 14 de `docs/despliegue.md`) y pide una recuperación. Los dos correos llegan en español y sus enlaces llevan a «Define tu contraseña». El controlador revisa el recorrido en el navegador integrado.

### Task 10 (operación): proyecto de producción, publicación y respaldo

- [ ] **Step 1: Revisar el cambio de tarifa de registros de Cloudflare del 1 de diciembre de 2026** antes de publicar, y anotar si afecta `observability.enabled = false`.
- [ ] **Step 2 (dueño):** crear el proyecto de producción en la región de la tarea 1 y aplicar la sección «Producción» de `docs/despliegue.md`, incluido el SMTP de Resend.
- [ ] **Step 3: Verificar el proyecto.** Run: `node nube\scripts\verificarProyecto.ts <url> <llave pública>`. Expected: sale con 0.
- [ ] **Step 4 (dueño aprueba): Migraciones y publicación.** El dueño fija `FINANZAS_URL_MIGRACIONES_PRODUCCION`, el secreto `FINANZAS_URL_BASE_DATOS` de Wrangler y `frontend/.env.produccion.local`. Luego, `scripts\desplegar.py --entorno produccion`.
- [ ] **Step 5: Revisión rápida en el subdominio.**
  - Sin sesión: `/api/dashboard` responde 401 y la página de inicio carga.
  - Los encabezados traen CSP, `X-Frame-Options: DENY` y `Referrer-Policy`.
  - `/docs` no sirve Swagger.
  - `*.workers.dev` no responde.
- [ ] **Step 6 (dueño):**
  - Generar la llave con `age-keygen -o <ruta fuera del repo>`.
  - Guardar en GitHub el secreto `FINANZAS_URL_RESPALDO` (con `respaldo_finanzas` y el pooler en modo sesión) y la variable `LLAVE_PUBLICA_AGE`.
  - Lanzar el trabajo a mano desde Actions.
- [ ] **Step 7: Simulacro de restauración.**
  - El dueño descarga el artefacto y lo descifra con su llave.
  - Se carga con `pg_restore` en Supabase local.
  - `restaurar_usuario.py` corre contra una base **local** de destino, nunca contra producción.
  - Los conteos cuadran. El proyecto aún no tiene datos, así que con un usuario ficticio basta; el simulacro se repite en la tarea 11 con los datos reales.

### Task 11 (operación): migración, verificación al centavo y cierre

- [ ] **Step 1 (dueño):** invitarse en producción y definir su contraseña. Luego cerrar `run.bat` y **dejar de capturar en la versión local** desde este momento.
- [ ] **Step 2: Marcar la versión local.** `git tag local-final master`; queda en `737d081`, salvo que `master` haya cambiado.
- [ ] **Step 3: Ensayo de la migración.** `scripts\migrar_datos.py --origen datos\finanzas.db --correo <correo> --ensayar`. El dueño fija `FINANZAS_URL_MIGRACION`. Expected: conteos por tabla y la base sin cambios.
- [ ] **Step 4 (dueño confirma escribiendo `MIGRAR`):** la misma orden sin `--ensayar`.
- [ ] **Step 5: Levantar la app vieja.** Desde `F:/CLAUDE/CONTROL_GASTOS`, que es `master` en `local-final`, con `FINANZAS_BASE_DATOS` apuntando a una **copia** hecha con `copiar_en_solo_lectura` en el directorio temporal y `FINANZAS_PUERTO=8799`.
- [ ] **Step 6: Comparar.** `scripts\comparar_migracion.py --vieja http://127.0.0.1:8799 --nueva https://<subdominio> --desde <primer mes> --hasta <último mes> --hoy <hoy>`. Expected: 0 diferencias. Una diferencia detiene el cierre y se investiga con superpowers:systematic-debugging.
- [ ] **Step 7: Respaldo con datos reales.** Lanzar el respaldo a mano y repetir el simulacro de la tarea 10 contra una base local, comparando conteos.
- [ ] **Step 8: Informe de cierre.** `docs/superpowers/informes/2026-11-07-fase-4-cierre.md`, con:
  - la región elegida y sus mediciones;
  - los límites de Resend;
  - qué cuenta como actividad en Supabase;
  - el resultado de la comparación;
  - el simulacro de restauración;
  - los pendientes que pasan al retiro de lo local (sección 9).
- [ ] **Step 9 (dueño aprueba): Fusionar y subir.** Fusionar `nube` en `master` y hacer *push* de `master` y de la etiqueta. `run.bat` y el soporte de SQLite se retiran después, cuando el dueño haya usado la versión en línea unos días (sección 9), con su propia confirmación.
