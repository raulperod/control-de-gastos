# Servidor MCP de Control de Gastos — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usa superpowers:subagent-driven-development o
> superpowers:executing-plans para implementar este plan tarea por tarea. Los pasos usan casillas
> (`- [ ]`) para el seguimiento.

**Objetivo:** un servidor MCP remoto (`https://mcp-gastos.raulperod.com/mcp`) con OAuth 2.1 que
deja a Claude u otro agente consultar, capturar, pagar, administrar y borrar en la app, con los
mismos servicios y la misma RLS que la interfaz.

**Arquitectura:** Worker nuevo `gastos-mcp` (`nube-mcp/`) con `workers-oauth-provider` y KV
propio; consentimiento en `gastos.raulperod.com/conectar`; cada herramienta firma un token interno
Ed25519 de 60 s y llama al Worker `control-gastos` por Service Binding, que lo verifica y lo pasa
al backend, que lo verifica otra vez, aplica permisos y lista cerrada y registra la bitácora.

**Tecnologías:** TypeScript (Workers, vitest), `@cloudflare/workers-oauth-provider`, `agents`,
`@modelcontextprotocol/server` v2, `zod`, `jose`; Python 3.12 (FastAPI, SQLAlchemy, PyJWT con
`cryptography`, Alembic, pytest); React + TanStack Query (vitest + jsdom 25).

**Especificación:** `docs/superpowers/specs/2026-12-15-mcp-control-de-gastos-design.md`. Léela
completa antes de empezar; este plan no la repite.

## Restricciones globales

- Todo en español: archivos, identificadores, comentarios, mensajes, interfaz, commits (`CLAUDE.md`, regla 1).
- Dinero en centavos enteros; pesos → centavos solo en `nube-mcp/src/moneda.ts`, sin flotantes.
- Fechas `AAAA-MM-DD` como texto; nunca `new Date("AAAA-MM-DD")`.
- Recurso: `https://mcp-gastos.raulperod.com/mcp`. Permisos: `gastos:leer`, `gastos:escribir`, `gastos:borrar`.
- Token de acceso 1 h; renovación 30 días con rotación; solicitud de autorización 10 min.
- Token interno: `alg: "EdDSA"`, `typ: "gastos-mcp+jwt"`, `iss: "gastos-mcp"`, `aud: "gastos-api"`, vigencia 60 s, margen de reloj 10 s, encabezado `X-Gastos-Mcp`.
- Secreto del Service Binding: encabezado `X-Gastos-Interno`, variable `MCP_INTERNO`; sin él, `/interno/*` responde 404.
- Aceptar exige `aal2` y un `amr` `totp` de los últimos 300 s.
- Límites por minuto: app 60 lectura / 20 escritura; usuario 120 / 30. 429 con `Retry-After` y «Llegaste al límite de uso; intenta de nuevo en N segundos».
- Bitácora: últimas 500 filas por usuario; la pantalla muestra 50.
- Reintento de arranque en frío del contenedor: hasta 20 s.
- Regla 8 de costos: `limits.cpu_ms = 50`, `observability.enabled = false`, `workers_dev = false`, `preview_urls = false`; nada de consultas periódicas ni caché de respuestas.
- Ningún secreto en el repositorio, el frontend ni el chat. Datos de prueba ficticios.
- Antes de fijar versiones en `nube-mcp/package.json`, verificar en npm las vigentes de `@cloudflare/workers-oauth-provider`, `agents`, `@modelcontextprotocol/server` y `zod` (Kairos usa 1.4.2, 0.36.0, 2.4.0 y 4.6.7) y anotar la verificación en el comentario de `index.ts`, como Kairos.
- Pruebas del backend solo contra Supabase local; nunca dos suites a la vez.

## Foco de revisión

1. **Monto con formato inesperado** (`"$350"`, `"350,5"`, `" 350 "`, `"350.5"`): el agente los mandará. Se espera aceptar `"$350"`, `" 350 "` y `"350.5"` (→ 35050) y rechazar `"350,5"` con un mensaje que diga el formato. Prueba en la tarea 7.
2. **Nombre con acentos o mayúsculas distintas** («banco ficticio» contra «Banco Ficticio», «despensa» contra «Despensa»): debe encontrarse. Con dos coincidencias parciales, responder las opciones. Prueba en la tarea 7.
3. **Confirmar un recurrente con varias ocurrencias vencidas**: la herramienta debe confirmar la más antigua aunque el agente pida «la de este mes», y decir cuál confirmó. Prueba en la tarea 9.
4. **Grant revocado entre dos llamadas**: la siguiente herramienta debe responder 401 y no ejecutar nada. Prueba en la tarea 6.
5. **Petición con `Authorization` de Supabase y `X-Gastos-Mcp` a la vez**: 401 en el Worker y en el backend, sin elegir uno. Pruebas en las tareas 2 y 4.

---

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `backend/app/identidad_mcp.py` (nuevo) | Verificar el token interno; tipo `IdentidadMcp` |
| `backend/app/permisos_mcp.py` (nuevo) | Lista cerrada `RUTAS_MCP` y permiso por método |
| `backend/app/rutas/dependencias.py` | `usuario_actual` acepta las dos identidades |
| `backend/app/modelos/bitacora.py` (nuevo) | Modelo `BitacoraMcp` |
| `backend/app/servicios/servicio_bitacora.py` (nuevo) | Registrar al confirmar la transacción y recortar a 500 |
| `backend/app/rutas/conexiones.py` (nuevo) | `GET /api/conexiones/actividad` |
| `backend/migraciones/versions/…_bitacora_mcp.py` (nuevo) | Tabla, RLS y políticas |
| `nube/src/identidadMcp.ts` (nuevo) | Verificar el token interno en el Worker |
| `nube/src/conexiones.ts` (nuevo) | `/api/conexiones/*` hacia `gastos-mcp` |
| `nube/src/worker.ts`, `nube/src/contenedor.ts` | Ruteo, nueva variable al contenedor |
| `nube-mcp/` (nuevo) | Worker `gastos-mcp` completo |
| `frontend/src/paginas/Conectar.tsx` (nuevo) | Pantalla de consentimiento |
| `frontend/src/componentes/AppsConectadas.tsx` (nuevo) | Sección de Ajustes |
| `frontend/src/api/conexiones.ts` (nuevo) | Llamadas a `/api/conexiones/*` |
| `scripts/desplegar.py` | Pruebas y despliegue de `nube-mcp` |
| `docs/mcp.md` (nuevo), `docs/despliegue.md`, `CLAUDE.md`, `README.md` | Documentación |

---

### Tarea 1: Verificación del token interno en el backend

**Archivos:**
- Crear: `backend/app/identidad_mcp.py`
- Modificar: `backend/app/config.py`
- Prueba: `backend/pruebas/test_identidad_mcp.py`

**Interfaces:**
- Produce:
  - `config.LLAVE_PUBLICA_MCP: str` — de `FINANZAS_LLAVE_PUBLICA_MCP`, JWK pública Ed25519 en JSON; vacía si no está.
  - `@dataclass(frozen=True) class IdentidadMcp: usuario: UUID; permisos: frozenset[str]; grant: str; cliente: str; herramienta: str`
  - `class TokenMcpInvalido(Exception)`
  - `def verificar_token_mcp(token: str, *, llave_publica: str) -> IdentidadMcp`
  - `PERMISOS_MCP = frozenset({"gastos:leer", "gastos:escribir", "gastos:borrar"})`

- [ ] **Paso 1: Pruebas que fallan.** En `test_identidad_mcp.py`, con un par Ed25519 generado en la prueba (`cryptography`) y una función auxiliar `firmar(**cambios)` que arma el cuerpo válido de la especificación §5:
  - `test_token_valido_devuelve_la_identidad`: `usuario == UUID_A`, `permisos == {"gastos:leer"}`, `grant`, `cliente`, `herramienta`.
  - `test_rechaza` parametrizada, cada caso → `TokenMcpInvalido`: vencido (`exp` hace 11 s), `iss` distinto, `aud="authenticated"`, `alg="HS256"` firmado con la llave pública como secreto, `alg="ES256"`, `typ` distinto, firmado con otra llave, `sub` no canónico (mayúsculas), permiso desconocido, `permisos` vacío, sin `grant`, llave pública vacía.
  - `test_margen_de_reloj`: `exp` hace 9 s → válido.
- [ ] **Paso 2:** `cd backend && .venv\Scripts\python.exe -m pytest pruebas/test_identidad_mcp.py -q` → falla por `ModuleNotFoundError`.
- [ ] **Paso 3: Implementar** con `jwt.decode(..., algorithms=["EdDSA"], audience="gastos-api", issuer="gastos-mcp", leeway=10, options={"require": ["exp","iat","iss","aud","sub"]})` y la llave de `jwt.PyJWK(json.loads(llave_publica))`. El `typ` se comprueba con `jwt.get_unverified_header`. Sin dependencias nuevas: PyJWT ya trae EdDSA con `cryptography`.
- [ ] **Paso 4:** misma orden → pasa.
- [ ] **Paso 5: Commit** «Backend: verificación del token interno del MCP».

### Tarea 2: Identidad, permisos y lista cerrada en las rutas

**Archivos:**
- Crear: `backend/app/permisos_mcp.py`
- Modificar: `backend/app/rutas/dependencias.py`
- Prueba: `backend/pruebas/test_api_mcp.py`, y un fixture `cliente_mcp` en `backend/pruebas/conftest.py`

**Interfaces:**
- Consume: `verificar_token_mcp`, `IdentidadMcp` (tarea 1).
- Produce:
  - `RUTAS_MCP: dict[tuple[str, str], str]` en `permisos_mcp.py`: `(método, plantilla de ruta)` → `tipo` (texto para la bitácora: `gasto`, `ingreso`, `compra_msi`, `credito`, `tarjeta`, `pago_tarjeta`, `cuenta`, `movimiento_cuenta`, `transferencia`, `movimiento_ahorro`, `etiqueta`, `presupuesto`, `meta`, `aportacion`, `recurrente`, `configuracion`, `consulta`). Exactamente las rutas de la tabla de la especificación §7, con la plantilla tal como la registra FastAPI (p. ej. `("GET", "/api/gastos/{gasto_id}")`).
  - `def permiso_para(metodo: str) -> str` (`GET`→leer, `POST`/`PUT`→escribir, `DELETE`→borrar).
  - `def identidad_mcp(peticion: Request) -> IdentidadMcp | None` — la deja en `peticion.state.identidad_mcp`.
  - `usuario_actual` conserva su firma y su nombre (las pruebas lo sustituyen); ahora atiende primero `X-Gastos-Mcp`.
  - Fixture `cliente_mcp(permisos: set[str], usuario=UUID_A) -> TestClient`, que firma tokens con una llave de prueba, fija `config.LLAVE_PUBLICA_MCP` con `monkeypatch` y quita la sustitución de `usuario_actual` mientras dura la prueba.

- [ ] **Paso 1: Pruebas que fallan** en `test_api_mcp.py`:
  - `test_lectura_con_permiso_de_leer`: `GET /api/gastos` → 200.
  - `test_escribir_sin_permiso` → 403 «Esta conexión no tiene permiso para escribir».
  - `test_borrar_sin_permiso` → 403 «… para borrar».
  - `test_ruta_fuera_de_la_lista` parametrizada: `POST /api/respaldo/restaurar`, `GET /api/exportar/mis-datos`, `GET /api/exportar/movimientos`, `GET /api/respaldo`, `GET /api/conexiones/actividad` → 403 «Esta acción no está disponible para apps conectadas».
  - `test_aislamiento`: B crea un gasto; con token de A, `GET /api/gastos/{id_de_B}` → 404 y `PUT` → 404; la lista de A no lo trae.
  - `test_los_dos_encabezados_a_la_vez` → 401.
  - `test_token_mcp_invalido` → 401 «La conexión ya no es válida.».
  - `test_la_lista_cerrada_coincide_con_la_aplicacion`: cada llave de `RUTAS_MCP` existe en `aplicacion.routes` con ese método.
- [ ] **Paso 2:** correr `test_api_mcp.py` → fallan.
- [ ] **Paso 3: Implementar.** En `usuario_actual`: con `X-Gastos-Mcp` y sin `Authorization`, verificar; tomar la plantilla de `peticion.scope["route"].path`; si `(método, plantilla)` no está en `RUTAS_MCP` → 403; si falta el permiso → 403; devolver `identidad.usuario`. Con los dos encabezados → 401. Sin `X-Gastos-Mcp`, el flujo actual sin cambios. Mensajes como constantes del módulo.
- [ ] **Paso 4:** `test_api_mcp.py` y `test_aislamiento*.py` → pasan.
- [ ] **Paso 5: Commit** «Backend: identidad del MCP con permisos y lista cerrada».

### Tarea 3: Bitácora del MCP

**Archivos:**
- Crear: `backend/app/modelos/bitacora.py`, `backend/app/servicios/servicio_bitacora.py`, `backend/app/rutas/conexiones.py`, la migración (con `alembic revision --autogenerate -m "bitácora del MCP"` y después completada a mano)
- Modificar: `backend/app/modelos/__init__.py`, `backend/app/rutas/dependencias.py` (`obtener_sesion`), `backend/app/main.py` (registrar el router), `backend/pruebas/test_esquema.py`, `backend/pruebas/test_respuestas_de_referencia.py` si lo exige
- Prueba: `backend/pruebas/test_bitacora_mcp.py`

**Interfaces:**
- Consume: `peticion.state.identidad_mcp`, `RUTAS_MCP` (tarea 2).
- Produce:
  - Tabla `finanzas.bitacora_mcp` con las columnas de la especificación §10; RLS activo; política del dueño para `api_finanzas` (select, insert, delete) y la de lectura de `respaldo_finanzas`, igual que las demás tablas.
  - `def registrar_al_confirmar(sesion: Session, identidad: IdentidadMcp, metodo: str, tipo: str, registro_id: int | None) -> None` — agrega un listener `before_commit` de un solo uso.
  - `FILAS_POR_USUARIO = 500`.
  - `GET /api/conexiones/actividad` → `list[{creada_en, cliente, herramienta, metodo, tipo, registro_id}]`, las 50 más recientes, solo con sesión de Supabase.

- [ ] **Paso 1: Pruebas que fallan:**
  - `test_escribir_registra_una_fila`: con `cliente_mcp`, `POST /api/gastos` → una fila con `metodo="POST"`, `tipo="gasto"`, `registro_id` nulo, `herramienta` y `cliente` del token.
  - `test_borrar_registra_el_id`: `DELETE /api/gastos/{id}` → `registro_id == id`.
  - `test_leer_no_registra`.
  - `test_si_la_escritura_falla_no_queda_fila`: un `POST` inválido (400) → 0 filas.
  - `test_sin_contenidos`: ninguna columna contiene la descripción ni el monto del gasto.
  - `test_se_conservan_500`: con 500 filas previas, una escritura más deja 500 y borra la más antigua.
  - `test_actividad_solo_las_mias` (con `cliente` y `cliente_b`) y `test_actividad_limita_a_50`.
  - En `test_esquema.py`, la tabla entra a las comprobaciones de RLS, políticas y permisos existentes.
- [ ] **Paso 2:** correrlas → fallan.
- [ ] **Paso 3: Implementar.** En `obtener_sesion`, si hay identidad MCP y el método no es `GET`, `registrar_al_confirmar` con el `tipo` de `RUTAS_MCP` y `registro_id` = el primer parámetro entero de `peticion.path_params`. El listener inserta y recorta con `delete … where id not in (select id … order by id desc limit 500)` filtrando por `usuario_id`. La migración se escribe con `op.execute` para RLS y políticas, siguiendo `20261110_b22ae4d63853_abonos_a_capital_de_creditos.py`.
- [ ] **Paso 4:** `test_bitacora_mcp.py`, `test_esquema.py`, `test_api_respaldo.py` y `test_exportacion*.py` → pasan (la tabla entra sola en `tablas_con_dueno`; la restauración debe aceptarla).
- [ ] **Paso 5: Commit** «Backend: bitácora de lo que escriben las apps conectadas».

### Tarea 4: El Worker de la app acepta el token interno

**Archivos:**
- Crear: `nube/src/identidadMcp.ts`
- Modificar: `nube/src/worker.ts`, `nube/src/contenedor.ts`, `nube/wrangler.jsonc`, `nube/wrangler.produccion.jsonc`
- Prueba: `nube/pruebas/identidadMcp.prueba.ts`, `nube/pruebas/worker.prueba.ts`

**Interfaces:**
- Produce:
  - `Entorno.FINANZAS_LLAVE_PUBLICA_MCP?: string` (variable `vars`, JWK pública) y su paso al contenedor en `VariablesDelContenedor`.
  - `verificarTokenMcp(token: string, llavePublica: string): Promise<{ tipo: "valida"; usuario: string } | { tipo: "invalida" }>` con `jose.jwtVerify`, `algorithms: ["EdDSA"]`, `issuer`, `audience`, `typ`, `clockTolerance: 10`.
  - En `atender`: con `X-Gastos-Mcp` sin `Authorization` → verificar el interno y reenviar; con los dos → 401; sin ninguno → flujo actual.

- [ ] **Paso 1: Pruebas que fallan** en `identidadMcp.prueba.ts` (par Ed25519 con `jose.generateKeyPair("EdDSA")`): válido; vencido; otro `iss`; `aud: "authenticated"`; otra llave; `alg` distinto; llave vacía. En `worker.prueba.ts`: interno válido llega al contenedor falso con el encabezado intacto; interno inválido → 401 sin tocar el contenedor; los dos encabezados → 401; el contenedor recibe `FINANZAS_LLAVE_PUBLICA_MCP`.
- [ ] **Paso 2:** `cd nube && npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `npm run pruebas` y `npm run verificar-tipos` → pasan.
- [ ] **Paso 5: Commit** «Worker: acepta el token interno del MCP».

### Tarea 5: Rutas `/api/conexiones/*` en el Worker de la app

**Archivos:**
- Crear: `nube/src/conexiones.ts`
- Modificar: `nube/src/worker.ts`, `nube/src/sesion.ts` (devolver también `amr`), ambos `wrangler*.jsonc` (Service Binding `MCP` → `gastos-mcp`; secreto `MCP_INTERNO`)
- Prueba: `nube/pruebas/conexiones.prueba.ts`

**Interfaces:**
- Consume: `verificarSesion` (ahora `{ tipo: "valida"; usuario; amr: Array<{method: string; timestamp: number}> }`).
- Produce:
  - `atenderConexiones(peticion, entorno, sesion, ahora = Date.now()): Promise<Response | null>` — `null` si la ruta no es suya (`/api/conexiones/actividad` sigue al contenedor).
  - Rutas y contratos hacia `gastos-mcp` (tarea 6): `GET /api/conexiones/solicitudes/{id}` → `GET /interno/solicitud?id=`; `POST …/{id}/aceptar` con `{permisos: string[]}` → `POST /interno/decidir {solicitud, usuario_id, permisos, aceptar: true}` → `{redireccion}`; `POST …/{id}/rechazar` → `aceptar: false`; `GET /api/conexiones` → `GET /interno/conexiones?usuario_id=`; `DELETE /api/conexiones/{grant}` → `POST /interno/revocar {grant_id, usuario_id}`.
  - `TOTP_RECIENTE_S = 300`.

- [ ] **Paso 1: Pruebas que fallan:** sin sesión → 401; aceptar con `amr` sin `totp` → 403 «Vuelve a escribir tu código»; con `totp` de hace 301 s → 403; de hace 299 s → llama a `decidir` con el `usuario_id` de la sesión (nunca del cuerpo) y el encabezado `X-Gastos-Interno`; `permisos` desconocidos → 400; `id` con caracteres fuera de `[A-Za-z0-9_-]{1,128}` → 400 sin llamar al MCP; `actividad` → `null`; ninguna de estas rutas toca el contenedor.
- [ ] **Paso 2:** `npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar. La ruta se resuelve antes de reenviar al contenedor y después de verificar la sesión.
- [ ] **Paso 4:** `npm run pruebas` y `npm run verificar-tipos` → pasan.
- [ ] **Paso 5: Commit** «Worker: rutas de conexiones hacia gastos-mcp».

### Tarea 6: Worker `gastos-mcp`: OAuth, rutas internas y límites por IP

**Archivos:**
- Crear: `nube-mcp/package.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc` (local), `wrangler.produccion.jsonc`, `src/tipos.ts`, `src/direccion.ts`, `src/autorizacion.ts`, `src/interno.ts`, `src/limiteIp.ts`, `src/index.ts`
- Prueba: `nube-mcp/src/*.prueba.ts`

**Interfaces:**
- Produce:
  - `type PropsMcp = { usuario_id: string; permisos: string[]; cliente: string }`.
  - `Env`: `OAUTH_KV`, `APP: Fetcher` (Service Binding a `control-gastos`), `URL_APP`, `URL_MCP`, `MCP_INTERNO`, `LLAVE_PRIVADA_INTERNA` (JWK privada Ed25519), los cuatro `LIMITE_APP_*`/`LIMITE_USUARIO_*` y `LIMITE_IP_*`, `OAUTH_PROVIDER`.
  - `PERMISOS = ["gastos:leer", "gastos:escribir", "gastos:borrar"]`.
  - `GET /autorizar`: `parseAuthRequest`, `lookupClient`; guarda `solicitud:<id>` en KV con `expirationTtl: 600` (`{authRequest, cliente: {nombre, redirect_uri}}`); 302 a `<URL_APP>/conectar?solicitud=<id>`.
  - `/interno/solicitud`, `/interno/decidir`, `/interno/conexiones`, `/interno/revocar`, con el secreto como `interno.ts` de Kairos (comparación en tiempo constante; sin secreto → 404). `decidir` con `aceptar: true` revoca el grant previo del mismo `clientId` y usuario, llama `completeAuthorization({request, userId: usuario_id, scope: permisos, props, metadata: {cliente}})`, borra la solicitud y devuelve `{redireccion}`; con `aceptar: false` devuelve la redirección de `access_denied` (como `redireccionDeRechazo` de Kairos). `conexiones` devuelve `listUserGrants` con `{grant_id, cliente, permisos, creada_en, ultimo_uso}`.
  - Último uso: KV `uso:<usuario>:<grant>`, escrito solo si el guardado tiene más de 3 600 s.
  - El proveedor con la configuración de la especificación §4 (`accessTokenTTL: 3600`, `refreshTokenTTL: 2592000`, `clientIdMetadataDocumentEnabled: true`, `resourceMetadata.resource = <URL_MCP>/mcp`).

- [ ] **Paso 1: Pruebas que fallan**, con el proveedor real sobre un KV en memoria (patrón de `Kairos/mcp/src/autorizacion.test.ts`):
  - El descubrimiento anuncia el recurso y los tres permisos.
  - `/autorizar` sin PKCE → error; válido → 302 a `/conectar?solicitud=` y la solicitud vence a 600 s.
  - `/interno/*` sin secreto o con otro → 404.
  - `decidir` acepta → la redirección trae `code` y `state`; el canje en `/token` da un token con audiencia `<URL_MCP>/mcp`; las *props* tienen `usuario_id` y solo los permisos aceptados.
  - Rechazo → `error=access_denied`.
  - Solicitud vencida → 404.
  - Segunda aceptación del mismo cliente → el grant anterior ya no existe.
  - `revocar` → la siguiente llamada a `/mcp` con ese token responde 401 (Foco de revisión 4).
  - El límite por IP de `/autorizar`, `/token` y `/registro` → 429.
- [ ] **Paso 2:** `cd nube-mcp && npm install && npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar, tomando como base `Kairos/mcp/src` (`index.ts`, `autorizacion.ts`, `interno.ts`, `limite-ip.ts`, `direccion.ts`), sin D1: todo en KV.
- [ ] **Paso 4:** `npm run pruebas` y `npm run tipos` → pasan.
- [ ] **Paso 5: Commit** «gastos-mcp: OAuth 2.1, rutas internas y límites por IP».

### Tarea 7: Llamadas a la app, moneda y nombres

**Archivos:**
- Crear: `nube-mcp/src/tokenInterno.ts`, `src/app.ts`, `src/moneda.ts`, `src/nombres.ts`, `src/limites.ts`
- Prueba: sus `.prueba.ts`

**Interfaces:**
- Consume: `Env`, `PropsMcp` (tarea 6).
- Produce:
  - `firmarTokenInterno(props: PropsMcp, grant: string, herramienta: string, llavePrivada: string, ahora?: number): Promise<string>` (cuerpo de la especificación §5, `exp = iat + 60`).
  - `pedirApp(env, props, grant, herramienta, metodo, ruta, cuerpo?): Promise<RespuestaApp>`, donde `RespuestaApp = { estado: number; datos: unknown }`. Llama a `env.APP.fetch(<URL_APP><ruta>)` con `X-Gastos-Mcp`. Ante 503 o una caída de red reintenta con espera creciente hasta 20 s en total. Lanza `ErrorDeHerramienta(mensaje)` en 400/404/409/422 (con el `detail` de la API), `ErrorDeConexion` en 401 y `ErrorDeHerramienta("Esta conexión no tiene permiso…")` en 403.
  - `aCentavos(texto: string): number`, que lanza `ErrorDeHerramienta`, y `aPesos(centavos: number): string` (`Intl.NumberFormat("es-MX", {style: "currency", currency: "MXN"})`).
  - `resolver(env, props, grant, herramienta, tipo: "tarjeta" | "cuenta" | "credito" | "meta" | "etiqueta" | "plantilla_gasto" | "plantilla_ingreso" | "compra_msi", valor: number | string): Promise<number>`. Con un número lo devuelve tal cual. Con un texto busca en la lista correspondiente sin distinguir mayúsculas ni acentos (`normalize("NFD")` sin diacríticos): una coincidencia exacta gana; si no la hay, una sola parcial gana; dos o más, o ninguna, lanzan `ErrorDeHerramienta` con las opciones.
  - `limitar(env, props, grant, tipo: "lectura" | "escritura"): Promise<{ reintentarEnSeg: number } | null>`.

- [ ] **Paso 1: Pruebas que fallan:**
  - `aCentavos`: `"350"` → 35000, `"1234.56"` → 123456, `"1,234.56"` → 123456, `"$350"` → 35000, `" 350 "` → 35000, `"350.5"` → 35050, `"0.1"` → 10, `"0.01"` → 1. Se rechazan `"350,5"`, `"-5"`, `"0"`, `"1.234"`, `"1e3"`, `""`, `"abc"` y `"12,34.00"`, con el mensaje «Escribe el monto en pesos, por ejemplo 1234.56».
  - `aPesos(123456) === "$1,234.56"`.
  - `resolver`: «banco ficticio» → id de «Banco Ficticio»; «despensa» → «Despensa»; dos parciales → error que lista ambas; ninguna → error con la lista disponible.
  - `firmarTokenInterno`: lo verifica `jose` con la pública, con `exp − iat = 60`.
  - `pedirApp`: un 503 y luego un 200 → regresa el 200; solo 503 durante 20 s → «La app está despertando; intenta de nuevo»; 401 → `ErrorDeConexion`.
  - `limitar`: pasarse → `reintentarEnSeg > 0`.
- [ ] **Paso 2:** `npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar. `aCentavos` con una expresión regular sobre el texto limpio (`^\$?\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\$?\d+(\.\d{1,2})?$`) y aritmética de enteros sobre las partes; jamás `parseFloat`.
- [ ] **Paso 4:** `npm run pruebas` → pasan.
- [ ] **Paso 5: Commit** «gastos-mcp: token interno, llamadas a la app, moneda y nombres».

### Tarea 8: Servidor MCP y herramientas de lectura

**Archivos:**
- Crear: `nube-mcp/src/servidor.ts`, `src/herramientas/esquemas.ts`, `src/herramientas/lectura.ts`, `src/compacto.ts`
- Modificar: `src/index.ts` (`apiHandler`)
- Prueba: `src/servidor.prueba.ts`, `src/herramientas/lectura.prueba.ts`

**Interfaces:**
- Consume: `pedirApp`, `resolver`, `aPesos`, `limitar` (tarea 7).
- Produce:
  - `interface Herramienta { nombre: string; tipo: "lectura" | "escritura" | "borrado"; descripcion: string; esquema: z.ZodObject; anotaciones: Anotaciones; ejecutar(ctx: ContextoHerramienta, args): Promise<Resultado> }`, con `type Resultado = { texto: string; datos?: unknown }`.
  - `ContextoHerramienta { pedir(metodo, ruta, cuerpo?); resolver(tipo, valor) }`.
  - `HERRAMIENTAS_LECTURA`: las 15 de la especificación §7, con los nombres exactos.
  - El servidor (`createMcpHandler`, sin estado, `legacy: "stateless"`): por cada llamada revisa el permiso (`lectura`→`gastos:leer`, `escritura`→`gastos:escribir`, `borrado`→`gastos:borrar`), luego `limitar`, luego `ejecutar`. `ErrorDeHerramienta` → `isError: true` con el mensaje; `ErrorDeConexion` → HTTP 401 con `WWW-Authenticate` (`desafio401`, como Kairos); el límite → HTTP 429.
  - Parámetros de entrada: los mismos nombres que el esquema de la API (`backend/app/esquemas/`), con dos reglas. Un campo `*_centavos` se recibe como `*` en pesos (texto). Un campo `<x>_id` de tarjeta, cuenta, crédito, meta, etiqueta, plantilla o compra MSI se recibe como `<x>` (id o nombre). Fechas como `AAAA-MM-DD`; el mes como `AAAA-MM`. Listas con `pagina` y `por_pagina` (máximo 50).
  - Respuestas (`compacto.ts`): texto en español, montos con `aPesos`, fechas visibles `dd/mm/aaaa`; `datos` con los `*_centavos` originales.

- [ ] **Paso 1: Pruebas que fallan:**
  - `tools/list` devuelve 15 herramientas con `readOnlyHint: true`.
  - Una conexión sin `gastos:leer` → `isError` con «no tiene permiso».
  - Por cada herramienta, una prueba contra un `APP` falso que comprueba la ruta y el método pedidos y una línea clave del texto (por ejemplo, `resumen_del_mes` con `{total_centavos: 123456}` → contiene «$1,234.56»).
  - `buscar_gastos` con `tarjeta: "banco ficticio"` resuelve el id.
  - `simular` con `tipo: "msi"` llama `/api/msi/simular`.
  - Un 401 de la app → respuesta HTTP 401 con `WWW-Authenticate`.
- [ ] **Paso 2:** `npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar, tomando como base `Kairos/mcp/src/servidor.ts` y `herramientas/lectura.ts`.
- [ ] **Paso 4:** `npm run pruebas` y `npm run tipos` → pasan.
- [ ] **Paso 5: Commit** «gastos-mcp: servidor y herramientas de lectura».

### Tarea 9: Herramientas de captura, confirmación y pago

**Archivos:**
- Crear: `nube-mcp/src/herramientas/captura.ts`
- Prueba: `src/herramientas/captura.prueba.ts`

**Interfaces:**
- Consume: `Herramienta`, `ContextoHerramienta` (tarea 8).
- Produce: `HERRAMIENTAS_CAPTURA` con las 16 de la especificación §7, de `registrar_gasto` a `registrar_rendimiento`, con anotaciones `readOnlyHint: false`, `destructiveHint: false`.
  - `confirmar_recurrente({plantilla, tipo: "gasto" | "ingreso"})`: lee `/api/recurrentes/pendientes`, toma la ocurrencia **más antigua** de esa plantilla, confirma y responde «Confirmé la de dd/mm/aaaa; quedan N pendientes». No acepta una fecha.
  - `marcar_mensualidad_msi({mensualidad_id, pagada: boolean})` y `marcar_pago_credito({pago_id, pagada: boolean} | {credito, pagos_atrasados: true})`.
  - `liquidar({tipo: "msi" | "credito", id})`.

- [ ] **Paso 1: Pruebas que fallan:**
  - `registrar_gasto` con `monto: "350"`, `etiqueta: "despensa"`, `tarjeta: "Banco Ficticio"` envía `{monto_centavos: 35000, etiqueta_id, tarjeta_id, …}`.
  - `confirmar_recurrente`, con pendientes del 14/09 y del 14/08, confirma la del 14/08 (Foco de revisión 3).
  - `editar_gasto` sin `id` → error de esquema.
  - `pagar_tarjeta` con `monto: "1,234.56"` → 123456.
  - Un 400 de la app con `detail` → `isError` con ese texto.
  - Ninguna herramienta de este grupo corre con solo `gastos:leer`.
- [ ] **Paso 2:** `npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar, y registrar el grupo en `servidor.ts`.
- [ ] **Paso 4:** `npm run pruebas` → pasan.
- [ ] **Paso 5: Commit** «gastos-mcp: captura, confirmación y pagos».

### Tarea 10: Herramientas de administración y `eliminar`

**Archivos:**
- Crear: `nube-mcp/src/herramientas/administracion.ts`, `src/herramientas/eliminar.ts`
- Prueba: sus `.prueba.ts`

**Interfaces:**
- Consume: los de la tarea 8.
- Produce:
  - `HERRAMIENTAS_ADMINISTRACION`: los 8 `guardar_*` (sin `id` → `POST`; con `id` → `PUT`). `guardar_cuenta` usa `PUT /api/ahorro/{id}` cuando el tipo es ahorro. `guardar_presupuesto` acepta `copiar_mes_anterior: true`. `guardar_preferencias` rechaza cualquier clave `respaldo_*` antes de llamar a la app.
  - `HERRAMIENTA_ELIMINAR`: `eliminar({tipo, id})`, con `tipo` en la lista de la especificación §7 y `destructiveHint: true`. Lee el registro antes de borrarlo y responde con su descripción. Con `tipo: "cuenta"` primero consulta `/eliminacion`.
  - El servidor queda con 40 herramientas exactas: `HERRAMIENTAS = [...LECTURA, ...CAPTURA, ...ADMINISTRACION, ELIMINAR]`.

- [ ] **Paso 1: Pruebas que fallan:**
  - `tools/list` tiene 40 herramientas, con nombres iguales a la lista de la especificación.
  - `guardar_tarjeta` sin `id` → `POST`; con `id` → `PUT`.
  - `guardar_preferencias({respaldo_aviso_activo: "0"})` → error sin llamar a la app.
  - `eliminar` sin `gastos:borrar` → «no tiene permiso para borrar».
  - `eliminar({tipo: "gasto", id})` hace `GET` y luego `DELETE`, y responde «Se borró el gasto «Supermercado Ejemplo» del 14/08/2026 por $350.00».
  - Un `tipo` desconocido → error de esquema.
- [ ] **Paso 2:** `npm run pruebas` → fallan.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `npm run pruebas` y `npm run tipos` → pasan.
- [ ] **Paso 5: Commit** «gastos-mcp: administración y borrado».

### Tarea 11: Pantalla `/conectar`

**Archivos:**
- Crear: `frontend/src/paginas/Conectar.tsx`, `frontend/src/api/conexiones.ts`, `frontend/src/paginas/Conectar.prueba.tsx`
- Modificar: `frontend/src/App.tsx` (ruta protegida `/conectar`), `frontend/src/tipos/index.ts`

**Interfaces:**
- Consume: las rutas de la tarea 5; `verificarCodigo` del contexto de sesión (`ProveedorSesion.tsx`) para obtener un TOTP nuevo.
- Produce:
  - `conexionesApi.solicitud(id)`, `.aceptar(id, permisos)`, `.rechazar(id)`, `.lista()`, `.revocar(grant)`, `.actividad()`.
  - Tipos: `SolicitudConexion { id; cliente: { nombre; redirect_uri }; permisos: string[]; vence_en: string }`, `Conexion`, `ActividadMcp`.

- [ ] **Paso 1: Pruebas que fallan** (primera línea `// @vitest-environment jsdom`):
  - Muestra el nombre y la `redirect_uri` completa.
  - Casillas: leer marcada y deshabilitada; escribir y borrar marcadas y editables.
  - **Aceptar** pide el código; con el código, llama a `verificarCodigo` y después a `aceptar` con los permisos marcados, y navega a `redireccion`.
  - Un código erróneo muestra el error y no llama a `aceptar`.
  - **Rechazar** llama a `rechazar` y navega.
  - Una solicitud vencida (404) muestra «La solicitud venció. Vuelve a conectar desde tu app».
  - Comprobar que cada prueba falla al quitar la conducta que prueba.
- [ ] **Paso 2:** `cd frontend && npm run pruebas -- Conectar` → fallan.
- [ ] **Paso 3:** implementar con los componentes existentes (`Panel`, `Campo`, `clasesBoton`), los tokens de `@theme` y el aviso «Revisa que sea la app que crees estar autorizando» en texto, no solo con color.
- [ ] **Paso 4:** `npm run pruebas` y `npm run build` → pasan.
- [ ] **Paso 5: Commit** «Interfaz: pantalla para autorizar una app conectada».

### Tarea 12: Apps conectadas en Ajustes

**Archivos:**
- Crear: `frontend/src/componentes/AppsConectadas.tsx`, `AppsConectadas.prueba.tsx`
- Modificar: `frontend/src/paginas/Ajustes.tsx` (sección después de «Respaldo»), `frontend/src/paginas/Ajustes.prueba.tsx` (orden de paneles y mocks)

**Interfaces:**
- Consume: `conexionesApi` (tarea 11).
- Produce: el panel «Apps conectadas», con la lista, **Revocar** (con `DialogoConfirmacion` que nombra la app), «Actividad» (50 filas, fecha `dd/mm/aaaa hh:mm`) y «Conectar una IA», que tiene la dirección `https://mcp-gastos.raulperod.com/mcp` (constante `DIRECCION_MCP` en `frontend/src/api/conexiones.ts`), **Copiar dirección** y los pasos plegados (`<details>`) para Claude y para otros clientes, tomados de `docs/mcp.md`.

- [ ] **Paso 1: Pruebas que fallan:**
  - Lista con permisos y último uso.
  - Estado vacío con instrucciones.
  - Revocar pide confirmación con el nombre, llama a `revocar` e invalida la lista.
  - Copiar dirección usa `navigator.clipboard.writeText` con la dirección exacta.
  - La actividad muestra herramienta y tipo.
- [ ] **Paso 2:** correrlas → fallan.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `npm run pruebas` y `npm run build` → pasan. Revisión visual en claro, oscuro y 375 px con la app local.
- [ ] **Paso 5: Commit** «Interfaz: apps conectadas en Ajustes».

### Tarea 13: Despliegue, documentación y prueba de punta a punta

**Archivos:**
- Modificar: `scripts/desplegar.py`, `backend/pruebas/test_desplegar.py`, `docs/despliegue.md`, `CLAUDE.md`, `README.md`
- Crear: `docs/mcp.md`; `.claude/launch.json` solo para la prueba local, sin commit

**Interfaces:**
- Consume: todo lo anterior.
- Produce:
  - `desplegar.py` agrega dos pasos: «Pruebas de nube-mcp» (después de las de nube) y «Despliegue de gastos-mcp» (`npx wrangler deploy -c wrangler.produccion.jsonc` en `nube-mcp`, después del de la app).
  - `docs/mcp.md` sigue la estructura de `Kairos/docs/mcp/LEEME.md`, con la dirección, las 40 herramientas, los permisos, los límites, la revocación y qué se registra.
  - `docs/despliegue.md`, sección «MCP», con los pasos del dueño de la especificación §14:
    - `wrangler kv namespace create`.
    - Generar el par Ed25519 con un script de un solo uso que imprime la JWK pública y escribe la privada directo a `wrangler secret put LLAVE_PRIVADA_INTERNA` por tubería, sin archivo ni pantalla.
    - `MCP_INTERNO` en los dos Workers.
    - La JWK pública en `vars` de los dos `wrangler.produccion.jsonc`.
    - Comprobar Access.
  - `CLAUDE.md`, regla 8: `gastos-mcp`, y que solo las herramientas despiertan el contenedor.

- [ ] **Paso 1: Pruebas que fallan** en `test_desplegar.py`: el orden de los pasos incluye los dos nuevos y el despliegue de `gastos-mcp` va después del de la app.
- [ ] **Paso 2:** correrlas → fallan. **Paso 3:** implementar. **Paso 4:** pasan.
- [ ] **Paso 5: Punta a punta en local.**
  - Supabase local, el backend, `wrangler dev` con los dos Workers enlazados (`npx wrangler dev -c nube/wrangler.jsonc -c nube-mcp/wrangler.jsonc`), una cuenta ficticia con TOTP y Claude Code conectado a `http://localhost:<puerto>/mcp`.
  - Registrar «gasté 350 en Supermercado Ejemplo con la tarjeta Banco Ficticio».
  - Comprobar que `gasto_del_mes` coincide al centavo con el Panel.
  - Revocar en Ajustes; la siguiente llamada pide reconectar.
  - Al terminar, borrar la cuenta ficticia y `launch.json`.
- [ ] **Paso 6: Suites completas:** backend (con las variables de Supabase local), `frontend`, `nube` y `nube-mcp`, y `npm run build`.
- [ ] **Paso 7: Revisiones:** `revisor-seguridad`, `revisor-backend`, `revisor-frontend`, `revisor-ui-ux` e `ingeniero-qa`. Aplicar los hallazgos y volver a correr las suites afectadas.
- [ ] **Paso 8: Commit** «MCP: despliegue y documentación». No se publica ni se hace push sin que el dueño lo pida.
