# Fase 1: backend sobre Postgres para varios usuarios — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el FastAPI actual funcione sobre Postgres (Supabase local) con los datos de cada usuario aislados por `usuario_id`, RLS y un rol sin privilegios de salto, y que toda la suite pase ahí.

**Architecture:** Los modelos ganan un dueño (`usuario_id`) con claves foráneas compuestas, y el esquema `finanzas` nace en una sola migración base que también crea el rol `api_finanzas`, las políticas RLS y el disparador de cuentas nuevas. Cada sesión de SQLAlchemy lleva su `usuario_id`: al empezar cada transacción fija la identidad para RLS, y el ORM agrega el filtro por dueño a toda consulta. La sesión (fase 2) todavía no existe: la identidad llega por una dependencia que las pruebas sustituyen.

**Tech Stack:** Python 3.14, FastAPI, SQLAlchemy 2, Alembic, psycopg 3, Supabase CLI 3 (Postgres local en Docker), pytest.

**Spec:** `docs/superpowers/specs/2026-11-04-despliegue-cloudflare-supabase-design.md` (revisión 2: secciones 3, 5 y 8).

## Global Constraints

- Todo en español: código, mensajes, pruebas, commits.
- Dinero en enteros de centavos; nunca `float` ni `Decimal` en valores devueltos o guardados. Montos en `bigint`.
- Fechas en `date`; marcas de auditoría en `timestamptz` con `datetime` con zona (UTC).
- `app/dominio/` no se modifica.
- `hoy` se inyecta; el único reloj es `hoy_local()`, en `America/Mexico_City`.
- Datos de prueba ficticios; los usuarios de prueba usan correos `@pruebas.invalid`.
- **El trabajo vive en la rama `nube`, en el worktree `F:/CLAUDE/CONTROL_GASTOS-nube`.** `master` sigue funcionando con SQLite porque el dueño usa la app a diario; nada de esta fase se fusiona antes de la fase 4.
- La base real `datos/finanzas.db` no se lee ni se toca en esta fase.
- Docker: el ejecutable está en `%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin`, que no está en el `PATH`; anteponerlo en cada terminal.
- Antes de cerrar la fase: `pytest -q` en verde contra Supabase local, `npm run pruebas` y `npm run build` en verde.

## Review Focus

1. **Sumas que vuelven como `Decimal`.** En Postgres, `sum()` sobre `bigint` devuelve `numeric` y psycopg lo entrega como `Decimal`, que rompe la regla del dinero y se serializa como texto o flotante. Todo total debe salir como `int`. Prueba: `test_totales_son_enteros` (Task 7).
2. **`ON DELETE SET NULL` con clave compuesta.** Si una clave foránea `(x_id, usuario_id)` pone a nulo las dos columnas, se viola `usuario_id not null` al borrar el padre. Debe ponerse a nulo solo `x_id`. Prueba: `test_set_null_conserva_al_dueno` (Task 4).
3. **Identidad perdida tras un commit.** `set_config(..., true)` dura una transacción: si no se fija al empezar cada una, después del primer commit RLS devuelve cero filas y la app «pierde» los datos sin error. Prueba: `test_identidad_sobrevive_al_commit` (Task 3).
4. **Fechas y horas sin zona.** `creada_en` en `timestamptz` regresa con zona; comparar con un `datetime.now()` sin zona lanza `TypeError` (la deduplicación de altas de créditos y MSI lo hace). Prueba: las de deduplicación existentes más `test_alta_duplicada_se_detecta_en_postgres` (Task 7).
5. **Una sesión sin dueño que consulta.** Un script o una ruta nueva que abra sesión sin `usuario_id` no debe ver nada ni escribir filas huérfanas; debe fallar en voz alta. Prueba: `test_sesion_sin_usuario_no_consulta` (Task 5).

---

## Estructura de archivos

```
supabase/config.toml                      Supabase local (npx supabase init)
backend/requirements.txt                  + psycopg[binary], tzdata
backend/app/config.py                     URLs por variable de entorno; sin SQLite
backend/app/base_datos.py                 motor Postgres; sesión con identidad; filtro por dueño
backend/app/modelos/base.py               MetaData(schema="finanzas"); mezcla ConDueno
backend/app/modelos/*.py                  usuario_id, claves compuestas, bigint
backend/migraciones/env.py                Postgres, esquema finanzas
backend/migraciones/versions/20261105_*_esquema_multiusuario_en_postgres.py   (única)
backend/app/rutas/dependencias.py         usuario_actual, sesión por usuario
backend/app/servicios/comunes.py          hoy_local en America/Mexico_City; ahora()
backend/pruebas/conftest.py               Supabase local, usuarios A y B, limpieza por prueba
backend/pruebas/test_zona_horaria.py
backend/pruebas/test_conexion.py
backend/pruebas/test_esquema.py
backend/pruebas/test_filtro_por_dueno.py
backend/pruebas/test_aislamiento.py
```

---

### Task 1: Rama, entorno y Supabase local

**Files:**
- Create: `supabase/config.toml` (con `npx supabase init`), `backend/pruebas/test_conexion.py`
- Modify: `backend/requirements.txt`, `.gitignore`

**Interfaces:**
- Produces: Supabase local escuchando con Postgres en `postgresql://postgres:postgres@127.0.0.1:54322/postgres`; el entorno `backend/.venv` del worktree.

- [ ] **Step 1:** Crear el worktree: `git worktree add -b nube ../CONTROL_GASTOS-nube master`. Todo lo que sigue ocurre ahí.
- [ ] **Step 2:** En `backend/requirements.txt` agregar `psycopg[binary]>=3.2,<4.0` y `tzdata>=2025.1`, en la sección «Base de datos». Crear el entorno: `py -3.14 -m venv backend\.venv` y `backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt`.
- [ ] **Step 3:** En la raíz, ejecutar `npx supabase init` (sin plantillas de VS Code) y `npx supabase start`, con Docker en el `PATH`. Agregar a `.gitignore`: `supabase/.branches/` y `supabase/.temp/`.
- [ ] **Step 4:** Escribir `pruebas/test_conexion.py::test_supabase_local_responde`. Se conecta con `psycopg` a `os.environ.get("FINANZAS_URL_MIGRACIONES", "postgresql://postgres:postgres@127.0.0.1:54322/postgres")`, comprueba que `select to_regprocedure('auth.uid()')` no es nulo y que `select current_setting('server_version_num')::int >= 150000`. Si no hay conexión, falla con el mensaje `"Supabase local no responde: ejecuta «npx supabase start» con Docker encendido."`.
- [ ] **Step 5:** Ejecutar `backend\.venv\Scripts\python.exe -m pytest pruebas/test_conexion.py -q` desde `backend/`. Debe pasar.
- [ ] **Step 6:** Hacer commit: `"Entorno de la nube: Supabase local y driver de Postgres"`.

### Task 2: «Hoy» en la zona horaria de México

**Files:**
- Modify: `backend/app/servicios/comunes.py`
- Test: `backend/pruebas/test_zona_horaria.py`

**Interfaces:**
- Produces:
  - `ZONA_HORARIA = ZoneInfo("America/Mexico_City")`
  - `hoy_local(ahora: datetime | None = None) -> date`
  - `ahora() -> datetime`, aware en UTC, para las marcas de auditoría

- [ ] **Step 1:** Escribir las pruebas que fallan. Ninguna toca la base de datos.
  - `test_a_las_11_de_la_noche_en_mexico_sigue_siendo_hoy`: `hoy_local(datetime(2026, 11, 5, 5, 0, tzinfo=UTC)) == date(2026, 11, 4)`.
  - `test_despues_de_medianoche_en_mexico_cambia_el_dia`: `hoy_local(datetime(2026, 11, 5, 6, 30, tzinfo=UTC)) == date(2026, 11, 5)`.
  - `test_ahora_tiene_zona`: `ahora().tzinfo is not None`.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_zona_horaria.py -q`. Debe fallar.
- [ ] **Step 3:** Implementar `hoy_local` (convierte `ahora` o el reloj a `ZONA_HORARIA` y toma `.date()`) y `ahora`. Reemplazar cada `datetime.now()` de `app/` (marcas `creada_en` y `actualizada_en`, ventanas de deduplicación) por `ahora()`; `grep -rn "datetime.now()" app` debe quedar vacío.
- [ ] **Step 4:** Ejecutar `pytest pruebas/test_zona_horaria.py -q`. Debe pasar.
- [ ] **Step 5:** Hacer commit: `"Hoy en la zona horaria de México y marcas de tiempo con zona"`.

### Task 3: Conexión a Postgres y sesión con identidad

**Files:**
- Modify: `backend/app/config.py`, `backend/app/base_datos.py`
- Test: `backend/pruebas/test_conexion.py`

**Interfaces:**
- Produces:
  - `config.URL_BASE_DATOS: str`, de `FINANZAS_URL_BASE_DATOS`, obligatoria. Si falta, se lanza `RuntimeError("Falta FINANZAS_URL_BASE_DATOS: la cadena de conexión a Postgres.")` al crear el motor, no al importar.
  - `config.URL_MIGRACIONES: str`, de `FINANZAS_URL_MIGRACIONES`.
  - `crear_motor(url: str | None = None) -> Engine`: `postgresql+psycopg`, `pool_size=2`, `max_overflow=2`, `pool_pre_ping=True`.
  - `sesion_de(usuario_id: UUID) -> Session`: una `SesionLocal()` con `info["usuario_id"] = usuario_id`.
  - Evento `after_begin` de `Session`: si `info["usuario_id"]` existe, ejecuta `select set_config('request.jwt.claims', :claims, true)` con `{"sub": "<uuid>", "role": "authenticated"}`.
- Se eliminan: `url_base_datos`, `RUTA_BASE_DATOS`, `NOMBRE_BASE_DATOS`, `DIRECTORIO_RESPALDOS`, `asegurar_directorios` y los `PRAGMA`.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_conexion.py`. En esta tarea `FINANZAS_URL_BASE_DATOS` apunta al usuario `postgres` de Supabase local, porque el rol `api_finanzas` nace en la Task 4; la Task 5 la cambia.
  - `test_la_sesion_fija_la_identidad`: con `sesion_de(UUID_A)`, `scalar(text("select auth.uid()")) == UUID_A`.
  - `test_identidad_sobrevive_al_commit`: igual, después de `commit()` y de una consulta nueva.
  - `test_sin_usuario_no_hay_identidad`: con `SesionLocal()` simple, `auth.uid()` es `None`.

  `UUID_A = UUID("00000000-0000-4000-8000-00000000000a")`.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_conexion.py -q`. Deben fallar.
- [ ] **Step 3:** Implementar los cambios en `config.py` y `base_datos.py`.
- [ ] **Step 4:** Ejecutar `pytest pruebas/test_conexion.py -q`. Deben pasar.
- [ ] **Step 5:** Hacer commit: `"Conexión a Postgres y sesión con identidad por transacción"`.

### Task 4: Modelos con dueño y migración base

**Files:**
- Modify: `backend/app/modelos/base.py`, `catalogos.py`, `movimientos.py`, `credito.py`, `prestamo.py`, `planeacion.py`, `ahorro.py`, `backend/migraciones/env.py`
- Delete: las 6 migraciones de `backend/migraciones/versions/`
- Create: `backend/migraciones/versions/20261105_<rev>_esquema_multiusuario_en_postgres.py`
- Test: `backend/pruebas/test_esquema.py`

**Interfaces:**
- Produces:
  - `Base.metadata` con `schema="finanzas"`, conservando `CONVENCION_NOMBRES`.
  - Mezcla `ConDueno` con `usuario_id: Mapped[UUID] = mapped_column(Uuid, nullable=False, server_default=text("auth.uid()"), index=True)`. La usan **todas** las clases mapeadas. Las tablas de asociación `gasto_etiqueta` y `compra_msi_etiqueta` llevan la misma columna.
  - En cada tabla: `UniqueConstraint("id", "usuario_id")` y claves foráneas compuestas hacia `(id, usuario_id)`. Con `ondelete="SET NULL"`, el SQL es `ON DELETE SET NULL (<columna>)`, nunca sobre `usuario_id`.
  - Unicidad por usuario: `etiquetas(usuario_id, nombre)`, `tarjetas(usuario_id, alias)`, `cajas_ahorro(usuario_id, nombre)`, `presupuestos(usuario_id, etiqueta_id, anio, mes)`. `configuracion` con clave primaria `(usuario_id, clave)`.
  - Todo `*_centavos` en `BigInteger`; `creada_en` y `actualizada_en` en `DateTime(timezone=True)`.
  - La migración también crea:
    - el rol `api_finanzas` (`NOLOGIN NOBYPASSRLS NOSUPERUSER`);
    - `grant usage on schema finanzas` y permisos de `select, insert, update, delete` sobre las tablas, y `usage` sobre las secuencias;
    - `grant usage on schema auth` y `execute on function auth.uid()`;
    - RLS activado en toda tabla, con una política `dueno` por tabla, `for all to api_finanzas using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()))`;
    - `revoke all on schema finanzas from anon, authenticated, public`;
    - `finanzas.preparar_cuenta(p_usuario uuid)`, `security definer`, `set search_path = ''`, que inserta las 10 etiquetas de `ETIQUETAS_INICIALES` y las claves de `CONFIGURACION_POR_OMISION` con `on conflict do nothing`;
    - el disparador `al_crear_usuario` `after insert on auth.users` que la llama.

    `downgrade()` borra el disparador, la función, el esquema (`cascade`) y el rol.
  - `env.py`: usa `config.URL_MIGRACIONES`, `include_schemas=True` y `version_table_schema="finanzas"`; sin `render_as_batch`. Crea el esquema `finanzas` antes de la tabla de versiones.
  - Ruling ya tomado: `configuracion` es una tabla clave/valor. La especificación decía «una fila por usuario», pero lo correcto es una fila por `(usuario, clave)`.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_esquema.py`, conectado como `postgres` tras `alembic upgrade head`:
  - `test_toda_tabla_de_finanzas_tiene_rls`: en `pg_class` con `relnamespace = 'finanzas'::regnamespace` y `relkind = 'r'`, sin contar `alembic_version`, todas con `relrowsecurity`.
  - `test_toda_tabla_tiene_la_politica_del_dueno`: cada una aparece en `pg_policies` con `policyname = 'dueno'`.
  - `test_api_finanzas_no_salta_rls`: en `pg_roles`, `rolbypassrls` y `rolsuper` son falsos.
  - `test_anon_no_alcanza_el_esquema`: `has_schema_privilege('anon', 'finanzas', 'usage')` y `has_schema_privilege('authenticated', 'finanzas', 'usage')` son falsos.
  - `test_los_montos_son_bigint`: toda columna `*_centavos` de `information_schema.columns` en `finanzas` tiene `data_type = 'bigint'`.
  - `test_cuenta_nueva_recibe_etiquetas_y_configuracion`: al insertar en `auth.users` un usuario con `email = 'nuevo@pruebas.invalid'`, quedan 10 etiquetas con los nombres de `ETIQUETAS_INICIALES` y las claves y valores de `CONFIGURACION_POR_OMISION`.
  - `test_referencia_cruzada_rechazada`: insertar un gasto de A con el `tarjeta_id` de una tarjeta de B lanza `IntegrityError`.
  - `test_set_null_conserva_al_dueno`: al borrar un `gasto_recurrente` de A, sus gastos quedan con `gasto_recurrente_id` nulo y el mismo `usuario_id`.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_esquema.py -q`. Debe fallar.
- [ ] **Step 3:** Modificar los modelos. Generar la migración con `alembic revision --autogenerate -m "esquema multiusuario en postgres"` y completarla a mano con el SQL del rol, los permisos, RLS, la función y el disparador.
- [ ] **Step 4:** Ejecutar `alembic upgrade head`, `alembic downgrade base` y `alembic upgrade head` sin errores. Después, `pytest pruebas/test_esquema.py -q` debe pasar.
- [ ] **Step 5:** Hacer commit: `"Esquema multiusuario en Postgres con RLS y cuentas que nacen listas"`.

### Task 5: Filtro por dueño en el ORM, dependencias y pruebas sobre Postgres

**Files:**
- Modify: `backend/app/base_datos.py`, `backend/app/rutas/dependencias.py`, `backend/app/config.py`, `backend/pruebas/conftest.py`
- Test: `backend/pruebas/test_filtro_por_dueno.py`

**Interfaces:**
- Produces:
  - **Capa 1 de aislamiento, centralizada.** Evento `do_orm_execute`: si `info["usuario_id"]` existe, agrega `with_loader_criteria(ConDueno, lambda c: c.usuario_id == usuario, include_aliases=True)` a toda consulta, `update` o `delete` del ORM. Si no existe y la sentencia toca una clase `ConDueno`, lanza `RuntimeError("Consulta sin usuario: abre la sesión con sesion_de(usuario_id).")`, salvo que `info["sin_dueno"]` sea verdadero (solo para scripts de administración).
  - Evento `before_flush`: a todo objeto nuevo `ConDueno` sin `usuario_id` le asigna el de la sesión.
  - `config.USUARIO_DESARROLLO: UUID | None`, de `FINANZAS_USUARIO_DESARROLLO`; solo se usa con `MODO_DESARROLLO`.
  - `usuario_actual(peticion: Request) -> UUID` en `dependencias.py`. En esta fase devuelve `USUARIO_DESARROLLO` en modo desarrollo y, en otro caso, lanza `HTTPException(401, "Inicia sesión para continuar.")`. La fase 2 la reemplaza con la verificación del token.
  - `obtener_sesion(usuario: UUID = Depends(usuario_actual)) -> Iterator[Session]` usa `sesion_de(usuario)`. `SesionBD` no cambia, así que las rutas no se tocan.
  - En `conftest.py`:
    - `UUID_A`, `UUID_B`;
    - al iniciar la sesión de pruebas: `alembic upgrade head`, `alter role api_finanzas login password 'pruebas-locales'`, borrar los usuarios `@pruebas.invalid` y crear A (`a@pruebas.invalid`) y B en `auth.users`;
    - fixture `base_limpia`: `truncate` de todas las tablas de `finanzas` salvo `alembic_version`, con `restart identity cascade`, y `preparar_cuenta` para A y B;
    - fixtures `sesion` (`sesion_de(UUID_A)`), `cliente` (A) y `cliente_b` (B). Los clientes son `TestClient` con el encabezado `X-Usuario-Prueba`, y `dependency_overrides[usuario_actual]` lee ese encabezado (sin él, 401);
    - la app se conecta como `api_finanzas` con `FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:54322/postgres`.

  Ruling ya tomado: la especificación decía que los servicios reciben `usuario_id` como parámetro. Se aplica el mismo filtro de forma central en el ORM, sin tocar unas 130 funciones de servicio. La capa sigue siendo código de la app (no RLS) y tiene sus propias pruebas.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_filtro_por_dueno.py`. Siembran una tarjeta y dos gastos para A y para B por servicio, cada uno con su sesión.
  - `test_cada_quien_lista_lo_suyo`: `select(Gasto)` con la sesión de A devuelve solo los de A.
  - `test_get_de_otro_usuario_es_none`: `sesion_a.get(Tarjeta, id_de_b) is None`.
  - `test_la_suma_solo_cuenta_lo_propio`: `select(func.sum(Gasto.monto_centavos))` con A da el total de A.
  - `test_update_y_delete_no_alcanzan_lo_ajeno`: un `update(Gasto)` y un `delete(Gasto)` del ORM con A no modifican las filas de B.
  - `test_lo_nuevo_queda_a_nombre_de_la_sesion`: un `Etiqueta(...)` creado con A queda con `usuario_id == UUID_A`.
  - `test_sesion_sin_usuario_no_consulta`: `SesionLocal().scalars(select(Gasto))` lanza `RuntimeError` con «Consulta sin usuario».
  - `test_rls_respalda_al_orm`: con la sesión de A, `text("select count(*) from finanzas.gastos")`, que se salta el ORM, cuenta solo los de A.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_filtro_por_dueno.py -q`. Debe fallar.
- [ ] **Step 3:** Implementar los eventos, las dependencias y el nuevo `conftest.py`.
- [ ] **Step 4:** Ejecutar `pytest pruebas/test_filtro_por_dueno.py pruebas/test_esquema.py pruebas/test_conexion.py -q`. Deben pasar.
- [ ] **Step 5:** Hacer commit: `"Filtro por dueño en el ORM y pruebas sobre Supabase local"`.

### Task 6: Retirar lo que solo servía en local

**Files:**
- Delete: `backend/app/servicios/servicio_respaldo.py`, `backend/pruebas/test_api_respaldo.py`
- Modify:
  - `backend/app/rutas/sistema.py`, para quitar las rutas `/respaldo/*`;
  - los esquemas de respaldo, donde estén;
  - `backend/app/main.py`, para que `ciclo_de_vida` ya no aplique migraciones ni siembre: queda vacío o se elimina;
  - `backend/app/servicios/servicio_configuracion.py`, para quitar `sembrar_datos_iniciales`, que ahora hace la base;
  - `backend/app/__main__.py`: `host` de `FINANZAS_HOST`, por omisión `127.0.0.1`, y `timeout_graceful_shutdown=5`;
  - `backend/pruebas/test_api_robustez.py`, para quitar las pruebas de archivos `.db`;
  - `frontend/src/paginas/Ajustes.tsx` y `frontend/src/api/recursos.ts`, para quitar la sección «Respaldo de la base de datos» y sus llamadas;
  - `frontend/src/tipos/index.ts`, para quitar sus tipos.

**Interfaces:**
- Consumes: el `conftest.py` de la Task 5.
- Produces: la app arranca sin tocar el esquema.

- [ ] **Step 1:** Escribir la prueba que falla `test_api_estado.py::test_el_arranque_no_migra`. Con `TestClient(aplicacion)` como gestor de contexto, que dispara el ciclo de vida, `alembic.command.upgrade` no se llama: se comprueba con `monkeypatch` sobre `alembic.command.upgrade`. Agregar también `test_respaldo_ya_no_existe`: `cliente.get("/api/respaldo/lista").status_code == 404`.
- [ ] **Step 2:** Ejecutar las dos pruebas. Deben fallar.
- [ ] **Step 3:** Hacer las eliminaciones y los cambios.
- [ ] **Step 4:** Ejecutar las dos pruebas (deben pasar). Desde `frontend/`, `npm run pruebas` y `npm run build` deben quedar en verde. `grep -rni "respaldo" frontend/src backend/app` solo debe encontrar comentarios ajenos o nada.
- [ ] **Step 5:** Hacer commit: `"Sin respaldo de archivo ni migraciones al arrancar"`.

### Task 7: Toda la suite en verde sobre Postgres

**Files:**
- Modify: `backend/app/servicios/consultas.py` y los servicios que aparezcan, más las pruebas que dependan de SQLite.
- Test: `backend/pruebas/test_postgres.py`

**Interfaces:**
- Produces: `suma_centavos(columna) -> ColumnElement[int]` en `consultas.py`, que equivale a `cast(func.coalesce(func.sum(columna), 0), BigInteger)`. Todo `func.sum` de montos pasa por aquí; hoy hay cinco, en `consultas.py`, `servicio_gastos.py`, `servicio_ingresos.py` y `servicio_tarjetas.py`.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_postgres.py`:
  - `test_totales_son_enteros`: tras dar de alta un gasto y un ingreso por API, en `GET /api/dashboard` los campos `ingresos_centavos`, `gastos_centavos` y `balance_centavos` del resumen y el `total_centavos` de `GET /api/gastos` son de tipo `int` en Python. No vale `float` ni texto.
  - `test_evolucion_agrupa_por_mes_en_postgres`: con ingresos el 31 de agosto y el 1 de septiembre de 2026, la evolución los separa en dos meses. Es la consulta que usaba `strftime`.
  - `test_alta_duplicada_se_detecta_en_postgres`: dos altas idénticas de crédito seguidas responden igual que hoy en SQLite.
- [ ] **Step 2:** Ejecutar `pytest -q` completo y guardar la salida en un archivo. Anotar cuántas fallan.
- [ ] **Step 3:** Corregir:
  - `func.strftime("%Y-%m", …)` pasa a `func.to_char(…, "YYYY-MM")`;
  - las sumas pasan a `suma_centavos`;
  - los SQL crudos de SQLite en las pruebas pasan a Postgres;
  - todo lo demás que salga en el Step 2, sin cambiar el comportamiento esperado.

  Si una prueba esperaba un orden de texto que Postgres da distinto, se corrige el orden en la consulta (`order_by` explícito), no la prueba.
- [ ] **Step 4:** Ejecutar `pytest -q`. Debe quedar todo en verde. Anotar el total y cuántas pruebas se eliminaron en la Task 6.
- [ ] **Step 5:** Hacer commit: `"La suite completa pasa sobre Postgres"`.

### Task 8: Pruebas de aislamiento por la API

**Files:**
- Test: `backend/pruebas/test_aislamiento.py`

**Interfaces:**
- Consumes: `cliente` (A), `cliente_b` (B) y un `TestClient` sin encabezado.

- [ ] **Step 1:** Escribir las pruebas. Con B se dan de alta una tarjeta, un gasto, un ingreso, una compra MSI, un crédito, una meta con aportación, una caja con un movimiento, un gasto fijo, una nómina y un presupuesto.
  - `test_a_no_ve_nada_de_b`: para cada listado (`/api/tarjetas`, `/api/gastos`, `/api/ingresos`, `/api/msi`, `/api/creditos`, `/api/metas`, `/api/ahorro`, `/api/gastos-recurrentes`, `/api/ingresos-recurrentes`, `/api/presupuestos?anio=…&mes=…`), A no ve ninguno de los identificadores de B.
  - `test_a_no_lee_ni_cambia_ni_borra_lo_de_b`: `GET`, `PUT` y `DELETE` de A sobre cada identificador de B responden 404, y después B sigue viendo sus datos intactos.
  - `test_a_no_liga_lo_suyo_a_lo_de_b`: un `POST /api/gastos` de A con la `tarjeta_id` de B responde 400 o 404 con mensaje en español, nunca 500, y no crea nada.
  - `test_el_panel_y_la_exportacion_de_a_no_incluyen_a_b`: el `/api/dashboard` y la exportación CSV de A no contienen montos ni descripciones de B.
  - `test_las_etiquetas_son_de_cada_quien`: A y B tienen cada uno sus 10 etiquetas iniciales, y si A renombra «Despensa», B no ve el cambio.
  - `test_sin_sesion_todo_es_401`: sin encabezado, cada ruta de `/api` salvo `/api/estado` responde 401 con `"Inicia sesión para continuar."`.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_aislamiento.py -q`. Si alguna falla, es un defecto de aislamiento: se corrige en el código de la app, no en la prueba.
- [ ] **Step 3:** Ejecutar `pytest -q` (todo en verde), `npm run pruebas` y `npm run build`.
- [ ] **Step 4:** Hacer commit: `"Pruebas de aislamiento entre usuarios por la API"`.
