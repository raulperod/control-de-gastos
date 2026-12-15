# Fase 3: contenedor y Worker — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la app responda en `workers.dev` contra el proyecto de ensayo de Supabase, con el FastAPI actual en un contenedor de Cloudflare detrás de un Worker que sirve la interfaz y verifica la sesión, y con el tamaño del contenedor elegido por medición.

**Architecture:** Una carpeta nueva `nube/` contiene el Worker (TypeScript): los archivos estáticos de `frontend/dist` se sirven sin ejecutar el Worker, y solo `/api/*` lo ejecuta. Ahí se verifica el token con `jose`, se responde 401 o `/api/estado` sin despertar al contenedor, y lo demás se reenvía a una sola instancia con nombre fijo del contenedor (`backend/Dockerfile`, `python:3.12-slim`, uvicorn en `0.0.0.0:8080`). Todo se prueba primero en local, con `wrangler dev` sobre Docker y Supabase local. Solo al final se paga y se despliega el ensayo.

**Tech Stack:** Cloudflare Workers + Containers (`@cloudflare/containers`), Wrangler 4, `jose`, Vitest 2, Docker, FastAPI/uvicorn, Supabase (local y proyecto de ensayo).

**Spec:** `docs/superpowers/specs/2026-11-04-despliegue-cloudflare-supabase-design.md` (revisión 2), secciones 2 «Control del gasto», 4, 5, 6 «Configuración y seguridad», 7 «Entornos y despliegue» y fila 3 de la sección 8.

## Global Constraints

- Todo en español: archivos, funciones, variables, mensajes, comentarios y commits (CLAUDE.md, regla 1).
- Rama `nube`, worktree `F:/CLAUDE/CONTROL_GASTOS-nube`. `master` y `datos/finanzas.db` no se tocan.
- Datos ficticios siempre: «Supermercado Ejemplo», «Banco Ficticio», correos `@pruebas.invalid` en local.
- Tamaño `lite`; `sleepAfter = "3m"`; `max_instances = 1`; una sola instancia con nombre fijo `"api"`.
- `limits.cpu_ms = 50`; `observability.enabled = false` (Workers Logs cobra por evento y el registro se enciende por omisión en Workers nuevos).
- Migraciones al publicar, nunca al arrancar el contenedor; la imagen no lleva dependencias de pruebas; un solo proceso de uvicorn, sin recarga y sin registro de accesos; solo advertencias y errores.
- uvicorn escucha en `0.0.0.0:8080` **solo dentro de la imagen** (`FINANZAS_HOST`/`FINANZAS_PUERTO` en el `Dockerfile`); fuera de ella, el valor por omisión sigue siendo `127.0.0.1`.
- Imagen `linux/amd64`.
- Algoritmos aceptados: `ES256` y `RS256`. `iss = <FINANZAS_SUPABASE_URL>/auth/v1`, `aud = authenticated`; `exp` y `sub` obligatorios.
- Mensajes del Worker, idénticos a los del backend: sin token, `Inicia sesión para continuar.` (401); token inválido o vencido, `Tu sesión expiró. Inicia sesión de nuevo.` (401); llaves inalcanzables, `No se pudo verificar tu sesión. Intenta de nuevo en un momento.` (503). Y uno nuevo: si el contenedor no responde, `El servidor no respondió. Intenta de nuevo en un momento.` (503). Todos como JSON `{"detail": "..."}`.
- Encabezados en todas las respuestas: la CSP del spec (solo el propio origen y el de Supabase), `X-Frame-Options: DENY` y `Referrer-Policy: strict-origin-when-cross-origin`.
- Secretos: nunca en el repositorio ni en el frontend. La cadena de `api_finanzas` va como secreto del Worker (`wrangler secret put`) y en local en `nube/.dev.vars`, que no se versiona.
- No se cachean respuestas de la API.
- Antes de cerrar: `pytest` del backend, `npm run pruebas` y `npm run build` del frontend, y `npm run pruebas` de `nube/`, todo en verde.
- Pasos que cuestan dinero o publican (activar Workers Paid, `wrangler deploy`, `wrangler secret put`, borrar el despliegue) se detienen y se piden al dueño.

## Review Focus

1. **Token firmado por otro proyecto de Supabase** (otro `iss`, otra llave): un token real pero ajeno debe dar 401 en el Worker, no llegar al contenedor. Prueba en la tarea 3.
2. **Encabezado `Authorization` raro**: `bearer` en minúsculas, espacios de más o solo `Bearer`. El esquema no distingue mayúsculas, igual que `_token_de` del backend, y un `Bearer` vacío cuenta como sin token. Prueba en la tarea 3.
3. **Contenedor que no arranca o tarda** (aprovisionamiento tras publicar, imagen rota): la persona debe ver un 503 en español, nunca un HTML de Cloudflare ni una traza. Prueba en la tarea 5.
4. **Descargas de exportación**: los CSV y Excel deben pasar por el Worker con su cuerpo binario intacto y sus encabezados `Content-Type` y `Content-Disposition`, además de los de seguridad. Prueba en la tarea 5.
5. **Llave desconocida o JWKS caído**: un `kid` que no está en el JWKS da 401; un JWKS inalcanzable da 503. Así nadie queda fuera de su sesión por un problema de red. Prueba en la tarea 3.

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `backend/requirements.txt` | Solo dependencias de ejecución (va a la imagen) |
| `backend/requirements-pruebas.txt` | `-r requirements.txt` + pytest y httpx |
| `backend/Dockerfile`, `backend/.dockerignore` | Imagen del contenedor |
| `backend/app/config.py` | Agrega `URL_LLAVES` sustituible por `FINANZAS_URL_LLAVES` |
| `backend/app/main.py` | Deja de servir el frontend |
| `backend/app/__main__.py` | uvicorn sin registro de accesos |
| `backend/app/servicios/servicio_exportacion.py` | `openpyxl` se importa solo al exportar a Excel |
| `scripts/probar_imagen.py` | Construye la imagen, la arranca con los límites de `lite` contra Supabase local y mide |
| `nube/package.json`, `nube/tsconfig.json`, `nube/vitest.config.ts` | Paquete del Worker |
| `nube/wrangler.jsonc` | Configuración con las reglas de control del gasto |
| `nube/src/sesion.ts` | Verificación del token con `jose` |
| `nube/src/encabezados.ts` | CSP y encabezados de seguridad; contenido de `_headers` |
| `nube/src/worker.ts` | Enrutado de `/api/*` |
| `nube/src/contenedor.ts` | Clase `ContenedorApi` (Durable Object del contenedor) |
| `nube/scripts/escribirEncabezados.ts` | Escribe `frontend/dist/_headers` después de compilar |
| `nube/scripts/escenario.ts`, `sembrar.ts`, `medir.ts`, `sesionDePrueba.ts` | Datos ficticios por la API y medición del Panel |
| `nube/pruebas/*.prueba.ts` | Pruebas del Worker y de los scripts |
| `scripts/desplegar_ensayo.py` | Publicación ordenada: pruebas, compilación, encabezados, migraciones y `wrangler deploy` |
| `docs/despliegue.md` | Guía local con `wrangler dev` y pasos del dueño para el ensayo |
| `docs/superpowers/informes/2026-11-05-fase-3-cierre.md` | Mediciones, tamaño elegido y conexión usada |

---

### Task 1: Backend listo para correr en un contenedor

**Files:**
- Modify: `backend/requirements.txt`; Create: `backend/requirements-pruebas.txt`
- Modify: `backend/app/config.py`, `backend/app/main.py`, `backend/app/__main__.py`, `backend/app/servicios/servicio_exportacion.py`
- Modify: `frontend/vite.config.ts` (solo el comentario que dice que FastAPI sirve `dist`)
- Modify: `docs/desarrollo-local.md` (instalar con `requirements-pruebas.txt`; nueva variable `FINANZAS_URL_LLAVES`)
- Test: `backend/pruebas/test_contenedor.py` (nuevo); ajustar `backend/pruebas/test_api_robustez.py`, que usa `DIRECTORIO_FRONTEND`

**Interfaces:**
- Produces: `config.URL_LLAVES: str`, que vale `FINANZAS_URL_LLAVES` si existe y si no `f"{EMISOR_TOKENS}/.well-known/jwks.json"`. `EMISOR_TOKENS` no cambia: el `iss` sigue saliendo de `FINANZAS_SUPABASE_URL`. Hace falta porque en local el contenedor alcanza Supabase en `host.docker.internal`, pero los tokens dicen `127.0.0.1`.
- Produces: la app ya no expone rutas fuera de `/api` (salvo `/docs` y `/openapi.json` de FastAPI, que el Worker nunca reenvía).

- [ ] **Step 1: Write the failing tests** en `backend/pruebas/test_contenedor.py`:
  - `test_url_llaves_se_puede_sustituir`: con `monkeypatch.setenv("FINANZAS_URL_LLAVES", "http://host.docker.internal:54321/auth/v1/.well-known/jwks.json")` y `importlib.reload(config)`, `config.URL_LLAVES` es esa URL y `config.EMISOR_TOKENS` sigue siendo `f"{SUPABASE_URL}/auth/v1"`. Recargar de nuevo al terminar.
  - `test_url_llaves_por_omision`: sin la variable, `config.URL_LLAVES == config.EMISOR_TOKENS + "/.well-known/jwks.json"`.
  - `test_arrancar_no_importa_openpyxl`: en un subproceso `sys.executable -c "import app.main, sys; print('openpyxl' in sys.modules)"`, con `cwd=backend`, la salida es `False`.
  - `test_la_raiz_no_sirve_la_interfaz`: aunque exista un `index.html` en un `DIRECTORIO_FRONTEND` temporal (mismo truco de subproceso que `test_api_robustez.py`), `GET /` y `GET /gastos` responden 404.
  - `test_requirements_sin_dependencias_de_pruebas`: `requirements.txt` no menciona `pytest`, `httpx` ni `python-multipart`; `requirements-pruebas.txt` empieza con `-r requirements.txt` y sí trae `pytest` y `httpx`.
  - `test_uvicorn_sin_registro_de_accesos`: con `uvicorn.run` sustituido por un doble que guarda sus argumentos, `app.__main__.main()` pasa `access_log=False`, `log_level="warning"` y ningún `reload`.
- [ ] **Step 2: Run** `cd backend && .venv\Scripts\python.exe -m pytest pruebas/test_contenedor.py -q`. Expected: las seis fallan (`URL_LLAVES` no existe; `openpyxl` en `True`; 200 en `/`; `pytest` en requirements; falta `access_log`).
- [ ] **Step 3: Implement.**
  - `config.URL_LLAVES` con la regla de arriba, y `sesion.py`/`LlavesDelProceso` lo usan en vez de `URL_LLAVES` calculado. Un `grep URL_LLAVES` muestra el único sitio.
  - Quitar `_montar_interfaz`, `DIRECTORIO_FRONTEND` y los imports que queden sin uso. Se conserva el manejador de 404 en español de `/api/`.
  - `openpyxl` se importa dentro de la función que arma el Excel.
  - Dividir los requirements y quitar `python-multipart`.
  - `access_log=False` en `uvicorn.run`.
  - Actualizar `test_api_robustez.py` si dependía de la interfaz montada.
- [ ] **Step 4: Run** la suite completa del backend como en `docs/desarrollo-local.md` (`.venv\Scripts\python.exe -m pytest -q`). Expected: todo verde, 653 o más.
- [ ] **Step 5: Commit** `git commit -m "Backend listo para el contenedor: sin interfaz, sin dependencias de pruebas y openpyxl al exportar"`

### Task 2: Imagen del contenedor y medición local con los límites de `lite`

**Files:**
- Create: `backend/Dockerfile`, `backend/.dockerignore`, `scripts/probar_imagen.py`
- Test: `backend/pruebas/test_imagen.py` (lee el texto del `Dockerfile`; no construye nada)

**Interfaces:**
- Consumes: `requirements.txt` de la tarea 1; `FINANZAS_URL_LLAVES`.
- Produces: imagen que escucha en el puerto **8080** y lee `FINANZAS_URL_BASE_DATOS`, `FINANZAS_SUPABASE_URL` y, opcional, `FINANZAS_URL_LLAVES`. La tarea 5 fija `defaultPort = 8080` y lo compara con este archivo.

- [ ] **Step 1: Write the failing test** `backend/pruebas/test_imagen.py`. Sobre el texto del `Dockerfile`:
  - `FROM python:3.12-slim`;
  - `ENV FINANZAS_HOST=0.0.0.0` y `FINANZAS_PUERTO=8080`;
  - `PYTHONUNBUFFERED=1`;
  - copia e instala `requirements.txt` y nunca `requirements-pruebas.txt`;
  - copia `app/` y nunca `pruebas/`, `migraciones/` ni `.venv`;
  - un `USER` que no es root;
  - `CMD` en forma de lista `["python", "-m", "app"]`, para que uvicorn sea el PID 1 y reciba SIGTERM.

  Sobre `.dockerignore`: excluye `.venv`, `pruebas`, `__pycache__`, `migraciones` y `.pytest_cache`.
- [ ] **Step 2: Run** `pytest pruebas/test_imagen.py -q`. Expected: FAIL, no existe el archivo.
- [ ] **Step 3: Write** `Dockerfile` y `.dockerignore`. Instalar con `pip install --no-cache-dir -r requirements.txt` antes de copiar `app/`, para aprovechar la caché de capas.
- [ ] **Step 4: Run** la prueba. Expected: PASS.
- [ ] **Step 5: Write `scripts/probar_imagen.py`**, que hace en orden:
  1. `docker build --platform linux/amd64 -t control-gastos-api:local backend`;
  2. comprueba que `pip list` dentro de la imagen no muestra `pytest`;
  3. `docker run -d --rm --memory 256m --cpus 0.0625 -p 18080:8080` con `FINANZAS_URL_BASE_DATOS` hacia `host.docker.internal:54322` como `api_finanzas`, `FINANZAS_SUPABASE_URL=http://127.0.0.1:54321` y `FINANZAS_URL_LLAVES=http://host.docker.internal:54321/auth/v1/.well-known/jwks.json`;
  4. mide los segundos hasta que `/api/estado` responde 200;
  5. con un token de un usuario local `@pruebas.invalid` (lo obtiene como `invitar_local.py`), pide `/api/dashboard` 20 veces y reporta mediana y máximo en ms;
  6. lee el pico de memoria con `docker stats --no-stream`;
  7. detiene el contenedor y verifica con `docker ps` que se fue antes de 10 s (SIGTERM atendido).

  La contraseña de `api_finanzas` sale de la misma variable que usa `preparar_base_local.py`. El script se niega a correr si la URL de base no es `127.0.0.1` ni `host.docker.internal`.
- [ ] **Step 6: Run** `backend\.venv\Scripts\python.exe scripts\probar_imagen.py`, con Supabase local encendido. Expected: arranque menor a 15 s, el Panel responde 200, memoria por debajo de 256 MiB y la parada termina antes de 10 s. Anotar las cifras en el ledger: son la primera señal sobre `lite` antes de pagar.
- [ ] **Step 7: Commit** `git commit -m "Imagen del contenedor y medición local con los límites de lite"`

### Task 3: Verificación de la sesión en el Worker

**Files:**
- Create: `nube/package.json`, `nube/tsconfig.json`, `nube/vitest.config.ts`, `nube/.gitignore` (`node_modules/`, `.dev.vars`, `.wrangler/`)
- Create: `nube/src/sesion.ts`
- Test: `nube/pruebas/sesion.prueba.ts`

**Interfaces:**
- Produces:
  ```ts
  export const ALGORITMOS = ["ES256", "RS256"] as const;
  export type ResultadoSesion =
    | { tipo: "valida"; usuario: string }
    | { tipo: "sin_token" }
    | { tipo: "invalida" }
    | { tipo: "sin_llaves" };
  export function tokenDe(autorizacion: string | null): string | null;
  export async function verificarSesion(
    autorizacion: string | null,
    llaves: JWTVerifyGetKey,   // de jose
    emisor: string,            // `${FINANZAS_SUPABASE_URL}/auth/v1`
  ): Promise<ResultadoSesion>;
  export function llavesRemotas(urlSupabase: string): JWTVerifyGetKey; // createRemoteJWKSet, una por aislamiento
  ```
- Dependencias: `jose`, `@cloudflare/containers`, `wrangler@^4`, `@cloudflare/workers-types@^5`, `typescript@^5`, `vitest@^2`. Scripts de npm: `pruebas` (`vitest run`), `verificar-tipos` (`tsc --noEmit`), `dev` (`wrangler dev`).

- [ ] **Step 1: Write the failing tests** en `nube/pruebas/sesion.prueba.ts`. Generar un par ES256 con `generateKeyPair` y firmar con `SignJWT` (`kid: "llave-1"`, `iss = "http://127.0.0.1:54321/auth/v1"`, `aud = "authenticated"`, `sub` UUID, `exp` en una hora). Llaves con `createLocalJWKSet`. Casos:
  - `tokenDe`:
    - `"Bearer abc"` → `"abc"`;
    - `"bearer abc"` → `"abc"`;
    - `"Bearer   abc  "` → `"abc"`;
    - `"Bearer"`, `"Bearer "`, `"Basic abc"`, `null` → `null`.
  - Token válido → `{tipo:"valida", usuario:<sub>}`.
  - Sin encabezado → `sin_token`.
  - Vencido (sin margen, `exp` hace 10 min) → `invalida`.
  - Otro `iss` (`https://otro.supabase.co/auth/v1`) firmado con la **misma** llave → `invalida`.
  - Otra `aud` → `invalida`.
  - Sin `sub` → `invalida`.
  - Firmado con otro par de llaves y el mismo `kid` → `invalida`.
  - `kid` que no está en el JWKS → `invalida`.
  - HS256 con un secreto → `invalida`.
  - Texto que no es JWT → `invalida`.
  - Función de llaves que lanza un error de red (`TypeError("fetch failed")`) → `sin_llaves`.
  - Función de llaves que lanza `JWKSTimeout` o `JWKSInvalid` → `sin_llaves`.
- [ ] **Step 2: Run** `cd nube && npm install && npm run pruebas`. Expected: FAIL, falta el módulo.
- [ ] **Step 3: Implement `sesion.ts`.** Usar `jwtVerify(token, llaves, { issuer: emisor, audience: "authenticated", algorithms: [...ALGORITMOS], requiredClaims: ["exp", "sub"] })`. Errores de `jose` de token (`JWTExpired`, `JWSSignatureVerificationFailed`, `JWKSNoMatchingKey`, `JWTClaimValidationFailed`, `JWSInvalid`, `JOSEAlgNotAllowed`) → `invalida`. `JWKSTimeout`, `JWKSInvalid` y cualquier error que no sea de `jose` (red) → `sin_llaves`. `llavesRemotas` usa `createRemoteJWKSet(new URL(`${urlSupabase}/auth/v1/.well-known/jwks.json`))`.
- [ ] **Step 4: Run** `npm run pruebas && npm run verificar-tipos`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Worker: verificación de la sesión con jose"`

### Task 4: Encabezados de seguridad

**Files:**
- Create: `nube/src/encabezados.ts`, `nube/scripts/escribirEncabezados.ts`
- Test: `nube/pruebas/encabezados.prueba.ts`

**Interfaces:**
- Produces:
  ```ts
  export function politicaDeContenido(urlSupabase: string): string;
  export function encabezadosDeSeguridad(urlSupabase: string): Record<string, string>;
  export function conEncabezadosDeSeguridad(respuesta: Response, urlSupabase: string): Response; // copia; no altera cuerpo ni estado
  export function archivoDeEncabezados(urlSupabase: string): string; // contenido de _headers, regla "/*"
  ```
- CSP exacta: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' <origen de Supabase>; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`. El origen de Supabase sale de `new URL(urlSupabase).origin`.
- `nube/scripts/escribirEncabezados.ts` lee `VITE_SUPABASE_URL` del entorno y escribe `../frontend/dist/_headers`. Si falta la variable o no existe `dist/index.html`, falla con un mensaje en español. Corre con `node scripts/escribirEncabezados.ts`: Node 26 quita los tipos solo.

- [ ] **Step 1: Write the failing tests.**
  - La CSP contiene `connect-src 'self' https://abc.supabase.co` cuando la URL es `https://abc.supabase.co/` (con barra) y no contiene `'unsafe-inline'` ni `*`.
  - Con `http://127.0.0.1:54321` el origen queda con su puerto.
  - Una URL inválida lanza un error, en vez de producir una CSP abierta.
  - `encabezadosDeSeguridad` trae exactamente las tres llaves con los valores del spec.
  - `conEncabezadosDeSeguridad`:
    - conserva estado 201, cuerpo binario (`Uint8Array` de 0 a 255) y `Content-Disposition`;
    - agrega los tres encabezados;
    - reemplaza un `X-Frame-Options` que viniera distinto.
  - `archivoDeEncabezados`:
    - empieza con la línea `/*`;
    - tiene las tres cabeceras sangradas con dos espacios;
    - ninguna línea pasa de 2,000 caracteres.
- [ ] **Step 2: Run** `npm run pruebas`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run pruebas && npm run verificar-tipos`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Worker: CSP y encabezados de seguridad, también para los archivos estáticos"`

### Task 5: Worker, contenedor y configuración de Wrangler

**Files:**
- Create: `nube/src/worker.ts`, `nube/src/contenedor.ts`, `nube/wrangler.jsonc`, `nube/.dev.vars.example`
- Test: `nube/pruebas/worker.prueba.ts`, `nube/pruebas/configuracion.prueba.ts`

**Interfaces:**
- Consumes: `verificarSesion`, `llavesRemotas` (tarea 3); `conEncabezadosDeSeguridad` (tarea 4); puerto 8080 (tarea 2).
- Produces:
  ```ts
  export interface Entorno {
    ASSETS: Fetcher;
    CONTENEDOR: DurableObjectNamespace<ContenedorApi>;
    FINANZAS_SUPABASE_URL: string;
    FINANZAS_URL_BASE_DATOS: string;     // secreto
    FINANZAS_URL_LLAVES?: string;        // solo local
  }
  export interface Dependencias {
    llaves: JWTVerifyGetKey;
    contenedor: { fetch(peticion: Request): Promise<Response> };
  }
  export async function atender(peticion: Request, entorno: Entorno, dependencias: Dependencias): Promise<Response>;
  export default { fetch(peticion, entorno) } // arma Dependencias reales: llavesRemotas(entorno.FINANZAS_SUPABASE_URL) en caché por aislamiento y getContainer(entorno.CONTENEDOR, "api")
  export class ContenedorApi extends Container // en contenedor.ts, reexportada desde worker.ts
  ```
- Reglas de `atender`, en este orden:
  1. Ruta que no empieza con `/api/` → `entorno.ASSETS.fetch(peticion)`. No debería ocurrir con `run_worker_first`; es una red de seguridad.
  2. `GET /api/estado` → 200 `{"estado":"activo","aplicacion":"control-gastos"}` sin tocar al contenedor ni las llaves.
  3. `verificarSesion`:
     - `sin_token` → 401 con el mensaje de sin sesión y `WWW-Authenticate: Bearer`;
     - `invalida` → 401 con el de sesión vencida y `WWW-Authenticate: Bearer`;
     - `sin_llaves` → 503.
  4. Sesión válida → `dependencias.contenedor.fetch(peticion)` con la petición original (método, cuerpo, `Authorization` y consulta intactos). Si lanza un error → 503 con el mensaje de que el servidor no respondió.
  5. Toda respuesta, incluso la del contenedor, pasa por `conEncabezadosDeSeguridad` y lleva `Cache-Control: no-store` si es de `/api/`.
- `ContenedorApi`:
  - `defaultPort = 8080`; `sleepAfter = "3m"`; `enableInternet = true` (alcanza Supabase y su JWKS);
  - en el constructor, `this.envVars = { FINANZAS_URL_BASE_DATOS, FINANZAS_SUPABASE_URL, FINANZAS_URL_LLAVES? }`, tomados de `env`;
  - `onError` registra solo `console.error` del mensaje, nunca la cadena de conexión.
- `wrangler.jsonc`:
  - `name: "control-gastos-ensayo"`, `main: "src/worker.ts"`, `compatibility_date: "2026-11-05"`;
  - `assets`: `{ directory: "../frontend/dist", binding: "ASSETS", not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`;
  - `containers`: `[{ class_name: "ContenedorApi", image: "../backend/Dockerfile", max_instances: 1, instance_type: "lite" }]`;
  - `durable_objects.bindings`: `[{ name: "CONTENEDOR", class_name: "ContenedorApi" }]`;
  - la declaración del Durable Object con SQLite que acepte la versión de Wrangler instalada: `exports` según la guía actual, o `migrations` con `new_sqlite_classes` si `exports` no se reconoce. Ledger con lo elegido;
  - `limits: { cpu_ms: 50 }`; `observability: { enabled: false }`;
  - `vars: { FINANZAS_SUPABASE_URL: "<URL del proyecto de ensayo>" }`. La URL es pública, pero se llena en la tarea 8; hasta entonces queda vacía, y la tarea 6 usa `.dev.vars`.
- `.dev.vars.example` lista `FINANZAS_URL_BASE_DATOS`, `FINANZAS_SUPABASE_URL` y `FINANZAS_URL_LLAVES` con los valores locales y la contraseña como `<la de preparar_base_local.py>`.

- [ ] **Step 1: Write the failing tests** `worker.prueba.ts`, con dobles: `ASSETS` y `contenedor` que registran llamadas, y llaves locales de la tarea 3.
  - `/api/estado` responde sin llamar al contenedor ni a las llaves.
  - Sin token → 401, mensaje exacto, contenedor sin llamadas.
  - Token de otro `iss` → 401 de sesión vencida, contenedor sin llamadas.
  - Llaves que fallan por red → 503 con el mensaje exacto.
  - Válido → el doble recibe `POST /api/gastos?x=1` con el mismo cuerpo JSON y el mismo `Authorization`; la respuesta trae CSP, `X-Frame-Options`, `Referrer-Policy` y `Cache-Control: no-store`.
  - Exportación: el doble responde un cuerpo binario con `Content-Type` de Excel y `Content-Disposition: attachment; filename="movimientos.xlsx"`, y llegan intactos.
  - Contenedor que lanza `Error("container is not running")` → 503 JSON con `El servidor no respondió. Intenta de nuevo en un momento.`, sin el texto del error.
  - `/gastos` → va a `ASSETS`.

  `configuracion.prueba.ts` lee `wrangler.jsonc` (quitando comentarios `//` de línea) y comprueba:
  - `max_instances === 1`, `instance_type === "lite"`, `limits.cpu_ms === 50`, `observability.enabled === false`;
  - `run_worker_first` igual a `["/api/*"]` y `not_found_handling === "single-page-application"`;
  - `image` apunta a un archivo que existe;
  - `ContenedorApi.prototype` o una instancia de prueba tiene `defaultPort === 8080` y `sleepAfter === "3m"`;
  - el `Dockerfile` contiene `FINANZAS_PUERTO=8080`.

  Si `@cloudflare/containers` no se puede importar en Vitest con Node, exportar las constantes `PUERTO_CONTENEDOR = 8080` y `DORMIR_TRAS = "3m"` desde un módulo sin dependencias, `nube/src/ajustesContenedor.ts`, y probar esas.
- [ ] **Step 2: Run** `npm run pruebas`. Expected: FAIL.
- [ ] **Step 3: Implement** `worker.ts`, `contenedor.ts`, `wrangler.jsonc` y `.dev.vars.example`.
- [ ] **Step 4: Run** `npm run pruebas && npm run verificar-tipos && npx wrangler deploy --dry-run --outdir .wrangler/simulacro`. Expected: pruebas verdes; el simulacro valida la configuración sin publicar. Si el simulacro exige sesión de Cloudflare o construye la imagen, anotarlo en el ledger y seguir.
- [ ] **Step 5: Commit** `git commit -m "Worker: enruta /api al contenedor y responde sin despertarlo cuando no hay sesión"`

### Task 6: Ensayo completo en local con `wrangler dev`, datos ficticios y medición

**Files:**
- Create: `nube/scripts/escenario.ts`, `nube/scripts/sesionDePrueba.ts`, `nube/scripts/sembrar.ts`, `nube/scripts/medir.ts`
- Create: `docs/despliegue.md` (sección «En local»)
- Test: `nube/pruebas/escenario.prueba.ts`, `nube/pruebas/medir.prueba.ts`

**Interfaces:**
- Produces:
  ```ts
  // escenario.ts — puro y determinista, como el escenario «normal» de la fase 0
  export interface Escenario { tarjetas: AltaTarjeta[]; gastos: AltaGasto[]; ingresos: AltaIngreso[]; comprasMsi: AltaMsi[]; creditos: AltaCredito[] }
  export function escenarioNormal(hoy: string /* AAAA-MM-DD */): Escenario;
  // medir.ts
  export function percentil(muestras: number[], p: number): number; // p en [0,100], rango más cercano
  // sesionDePrueba.ts
  export async function iniciarSesion(urlSupabase: string, llavePublica: string, correo: string, contrasena: string): Promise<string>; // POST /auth/v1/token?grant_type=password; error en español sin la contraseña
  ```
- Los cuerpos `Alta*` siguen los esquemas Pydantic de `backend/app/esquemas/`; leerlos, no adivinarlos.
- `sembrar.ts` y `medir.ts` leen todo del entorno: `FINANZAS_URL_APP` (p. ej. `http://127.0.0.1:8787`), `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `FINANZAS_CORREO_PRUEBA` y `FINANZAS_CONTRASENA_PRUEBA`. Nunca imprimen el token ni la contraseña.
- `sembrar.ts` se niega a correr si la cuenta ya tiene gastos, para no duplicar.
- `medir.ts` imprime: el tiempo de la primera petición al Panel (arranque en frío si el contenedor dormía), y luego 50 peticiones en serie al Panel con mediana, p95 y máximo en ms.

- [ ] **Step 1: Write the failing tests.**
  - `escenarioNormal("2026-11-05")`:
    - 24 meses: gastos entre `2024-12-01` y `2026-11-05`;
    - 3 tarjetas, 2,880 gastos, 48 ingresos, 3 compras MSI (72 mensualidades en total) y 2 créditos (96 pagos en total);
    - todos los montos son enteros positivos;
    - las descripciones vienen de una lista ficticia que incluye «Supermercado Ejemplo» y las tarjetas son de «Banco Ficticio»;
    - dos llamadas devuelven lo mismo;
    - ninguna fecha pasa de `hoy`;
    - los meses MSI quedan entre 2 y 60.
  - `percentil([5,1,3,2,4], 50) === 3`, `percentil([...1..100], 95) === 95` y `percentil([], 50)` lanza un error.
- [ ] **Step 2: Run** `npm run pruebas`. Expected: FAIL.
- [ ] **Step 3: Implement** los cuatro scripts.
- [ ] **Step 4: Run** `npm run pruebas`. Expected: PASS.
- [ ] **Step 5: Ensayo local**, con Supabase local y Docker encendidos:
  1. `cd frontend && npm run build`;
  2. `cd nube && node scripts/escribirEncabezados.ts`, con `VITE_SUPABASE_URL=http://127.0.0.1:54321`;
  3. copiar `.dev.vars.example` a `.dev.vars` con los valores locales;
  4. `npx wrangler dev`;
  5. crear `ensayo@pruebas.invalid` con `invitar_local.py`;
  6. `node scripts/sembrar.ts` y luego `node scripts/medir.ts`.

  Expected: el contenedor arranca; la siembra termina sin errores; el Panel responde 200. En el navegador integrado, en `http://127.0.0.1:8787`:
  - iniciar sesión → Panel con datos → registrar un gasto → recargar `/gastos` → cerrar sesión;
  - `GET /api/dashboard` sin token → 401 en español;
  - `/gastos` y `/` traen la CSP;
  - `/docs` devuelve la interfaz, no Swagger;
  - sin errores de CSP en la consola.

  Si `wrangler dev` no puede correr contenedores en este Windows, anotarlo en el ledger, probar el Worker con `enable_containers: false` contra el contenedor de la tarea 2 en `localhost:18080` y seguir: la prueba real queda en la tarea 8.
- [ ] **Step 6: Write** `docs/despliegue.md`, sección «En local»: pasos anteriores, variables de `.dev.vars` y cómo detener todo.
- [ ] **Step 7: Commit** `git commit -m "Datos ficticios por la API, medición del Panel y ensayo local con wrangler dev"`

### Task 7: Publicación ordenada del ensayo

**Files:**
- Create: `scripts/desplegar_ensayo.py`
- Modify: `docs/despliegue.md` (sección «Ensayo en Cloudflare»: pasos del dueño, ver la tarea 8)
- Test: `backend/pruebas/test_desplegar_ensayo.py`

**Interfaces:**
- Produces: `pasos(raiz: Path) -> list[Paso]` con `Paso(nombre: str, comando: list[str], cwd: Path, entorno_extra: dict[str, str])`, y `ejecutar(pasos, correr=subprocess.run) -> int` (0 si todo pasó; se detiene en el primer fallo e imprime en español qué paso falló).
- Orden fijo:
  1. pruebas del backend;
  2. `npm run pruebas` del frontend;
  3. `npm run pruebas` de `nube`;
  4. `npm run build -- --mode ensayo` (lee `frontend/.env.ensayo.local`, que no se versiona);
  5. `node scripts/escribirEncabezados.ts` con la `VITE_SUPABASE_URL` de ese archivo;
  6. `alembic upgrade head` con `FINANZAS_URL_MIGRACIONES` del entorno;
  7. `npx wrangler deploy` en `nube`.
- Se niega a empezar si falta `FINANZAS_URL_MIGRACIONES`, si apunta a `127.0.0.1`/`localhost`, o si falta `frontend/.env.ensayo.local`. La cadena de conexión nunca se imprime.

- [ ] **Step 1: Write the failing tests:**
  - el orden de los nombres de `pasos()` es exactamente el de arriba;
  - `ejecutar` con un `correr` falso que falla en el paso 3 no llama a los pasos 4 a 7 y devuelve un valor distinto de 0;
  - sin `FINANZAS_URL_MIGRACIONES`, o con `postgresql://postgres:x@127.0.0.1:54322/postgres`, sale con error antes de correr nada;
  - la salida capturada nunca contiene la contraseña de la URL de prueba.
- [ ] **Step 2: Run** `pytest pruebas/test_desplegar_ensayo.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** la suite del backend. Expected: verde.
- [ ] **Step 5: Commit** `git commit -m "Publicación del ensayo: pruebas, compilación, encabezados, migraciones y despliegue en orden"`

### Task 8: Ensayo en Cloudflare, medición y elección de tamaño

Esta tarea **se detiene** para pedir los pasos del dueño. El controlador los explica uno por uno y no los ejecuta por su cuenta, porque cuestan dinero o publican.

- [ ] **Step 1 (dueño): Activar Workers Paid** ($5 USD al mes) en el panel de Cloudflare, en Workers & Pages → Plans.
- [ ] **Step 2 (dueño): Crear el proyecto de ensayo en Supabase**, el segundo gratuito, y configurarlo. Guía en `docs/despliegue.md`:
  - JWT Signing Keys con una llave ES256 vigente. Comprobar con `curl <URL>/auth/v1/.well-known/jwks.json`, que debe mostrar `"alg":"ES256"`;
  - registro desactivado, sin usuarios anónimos, contraseña mínima de 8;
  - Site URL igual a la URL de `workers.dev`, y redirección a `<URL>/definir-contrasena`;
  - plantillas en español copiadas de `supabase/plantillas/`.
- [ ] **Step 3 (dueño): Darle contraseña a `api_finanzas`.**
  1. Correr `alembic upgrade head` (es el paso 6 de `desplegar_ensayo.py`; se puede correr suelto antes) con `FINANZAS_URL_MIGRACIONES` del rol `postgres` del ensayo.
  2. En el SQL Editor, `alter role api_finanzas login password '<una nueva>'`.
  3. Comprobar con el controlador:
     - que `select tgname from pg_trigger where tgname = 'al_crear_usuario'` devuelve una fila;
     - que el rol tiene `rolbypassrls = false`.
- [ ] **Step 4: Decidir la conexión.** Primero la conexión directa (`db.<ref>.supabase.co:5432`). Si el contenedor no la alcanza (es solo IPv6 en el plan gratuito), usar el *pooler* en modo sesión (`aws-0-<región>.pooler.supabase.com:5432`, usuario `api_finanzas.<ref>`). El modo transacción (6543) solo si los otros fallan, y entonces con `prepare_threshold=None`, que obliga a una tarea extra con prueba. El dueño corre `npx wrangler secret put FINANZAS_URL_BASE_DATOS` y pega la cadena; el controlador nunca la ve.
- [ ] **Step 5:** Llenar `vars.FINANZAS_SUPABASE_URL` en `wrangler.jsonc` y crear `frontend/.env.ensayo.local` con la URL y la llave publicable del ensayo. Commit del `wrangler.jsonc`.
- [ ] **Step 6 (con confirmación del dueño):** correr `scripts/desplegar_ensayo.py`. Esperar unos minutos de aprovisionamiento: mientras tanto, la API puede responder el 503 de la tarea 5.
- [ ] **Step 7 (dueño):** invitar a su propio correo desde el panel del ensayo, porque el SMTP de fábrica solo envía a miembros del equipo. Definir la contraseña y entrar. Luego correr `node scripts/sembrar.ts` y `node scripts/medir.ts` con `FINANZAS_URL_APP` de `workers.dev`, y pegar la salida.
- [ ] **Step 8: Medir y elegir.**
  - Arranque en frío: `medir.ts` tras más de 3 min sin peticiones.
  - Panel en caliente: mediana y p95.
  - Pico de memoria: panel de Cloudflare, Containers → métricas.

  **Regla:** `basic` si el p95 en caliente pasa de 1,000 ms, si la memoria llega a 230 MiB (90 % de 256) o si hay reinicios por memoria. Si no, `lite`. Si toca `basic`, cambiar `instance_type`, volver a publicar y repetir la medición.
- [ ] **Step 9: Verificar en `workers.dev`**, en el navegador integrado:
  - iniciar sesión, Panel, registrar un gasto, exportar Excel y cerrar sesión;
  - `curl -I` a `/` y a `/gastos`: deben traer la CSP. Si la caída a `index.html` del modo SPA no la trae, anotarlo como hallazgo y resolverlo antes de cerrar;
  - `/api/dashboard` sin token: 401 sin que el contenedor despierte, comprobado en las métricas;
  - `/docs` no muestra Swagger.
- [ ] **Step 10: Escribir el informe** `docs/superpowers/informes/2026-11-05-fase-3-cierre.md`:
  - cifras locales y en Cloudflare;
  - tamaño elegido y por qué;
  - conexión usada;
  - que no se activó el registro de Workers;
  - pendientes para la fase 4.

  Commit y push de `nube`, con autorización.
- [ ] **Step 11 (dueño): Apagar el ensayo.** El contenedor ya duerme solo a los 3 minutos. Preguntar si se borra con `npx wrangler delete` o se conserva para ensayar la fase 4 (regla 7 del control del gasto).
