# Desarrollo en local

Cómo levantar en tu equipo la aplicación completa —Supabase, el backend y la
interfaz— y recorrer una invitación de punta a punta sin tocar la nube. Todo corre
en `127.0.0.1` y los correos no salen del equipo: los atrapa Mailpit.

Los comandos son para la terminal de Windows (`cmd`) y se escriben desde la raíz
del proyecto salvo que se diga otra cosa.

## Lo que necesitas

- **Docker Desktop** abierto. Si su CLI no está en el `PATH`, apunta la variable
  `FINANZAS_DOCKER_BIN` a la carpeta `resources\bin` de Docker Desktop; las pruebas
  y el script de invitaciones la agregan al `PATH` por su cuenta.
- El entorno del backend (`backend\.venv`) y las dependencias del frontend
  (`frontend\node_modules`), como los deja `scripts\instalar.bat`, que instala
  `backend\requirements-pruebas.txt` (las dependencias de producción más `pytest` y
  `httpx`). Si ya tienes el entorno, basta
  `backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-pruebas.txt`.

## 1. Supabase local

```bat
npx supabase start
```

La primera vez descarga las imágenes y tarda unos minutos. Toma la configuración
de `supabase\config.toml`: registro público cerrado, plantillas de correo en
español y la interfaz en `http://127.0.0.1:5173` como destino de los enlaces.

Para ver las direcciones y las llaves del Supabase local:

```bat
npx supabase status -o env
```

De ahí salen los valores que se mencionan abajo. Las llaves locales son de este
equipo y cambian si borras los contenedores: no las copies a ningún archivo que se
versione.

| Servicio | Dirección |
|---|---|
| API (Auth) | http://127.0.0.1:55321 |
| Postgres | 127.0.0.1:55322 |
| Studio | http://127.0.0.1:55323 |
| Mailpit (correos) | http://127.0.0.1:55324 |

### Base de datos lista para el backend

> **Puertos propios.** Esta Supabase usa el rango 553xx (API 55321, base 55322,
> estudio 55323, correo 55324) para no chocar con otros proyectos que usan los de
> omisión 543xx. Además, la suite de pruebas y `preparar_base_local.py` preguntan a
> Docker quién publica el puerto de la base y se niegan a migrar si no es
> `supabase_db_CONTROL_GASTOS-nube`.

> **Antes de cualquier comando:** la suite de pruebas del backend (`pytest`)
> **vacía todas las tablas** de `finanzas` y borra a los usuarios
> `@pruebas.invalid`. No la uses para preparar la base ni la corras a mitad de un
> recorrido si quieres conservar lo que capturaste.

El backend se conecta como `api_finanzas`, un rol sin privilegios de esquema que
respeta RLS. Las migraciones lo crean sin contraseña. Con una base recién creada
—o tras borrar los contenedores—, corre una vez desde la raíz:

```bat
backend\.venv\Scripts\python.exe scripts\preparar_base_local.py
```

El script aplica las migraciones pendientes y le pone a `api_finanzas` la
contraseña local `pruebas-locales`. No borra ni vacía nada, y se niega a seguir si
`FINANZAS_URL_MIGRACIONES` apunta a otra máquina.

## 2. Backend

En una terminal propia, desde `backend`:

```bat
set FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres
set FINANZAS_SUPABASE_URL=http://127.0.0.1:55321
set FINANZAS_DESARROLLO=1
.venv\Scripts\python.exe -m app
```

| Variable | Para qué sirve | De dónde sale |
|---|---|---|
| `FINANZAS_URL_BASE_DATOS` | Conexión de la aplicación a Postgres, como `api_finanzas` | Puerto de `DB_URL` en `supabase status`; contraseña la que fija `preparar_base_local.py` |
| `FINANZAS_SUPABASE_URL` | Proyecto que emite los tokens; de ahí se bajan las llaves públicas para verificarlos | `API_URL` en `supabase status` |
| `FINANZAS_DESARROLLO` | Con `1`, permite peticiones desde Vite (`127.0.0.1:5173`) | Fija `1` solo en desarrollo |
| `FINANZAS_URL_MIGRACIONES` | Solo para `alembic`: conexión con un rol que puede cambiar el esquema | `DB_URL` en `supabase status` (usuario `postgres`) |
| `FINANZAS_URL_LLAVES` | Dirección de las llaves públicas, si no es la del emisor. Solo cuando el backend corre en Docker y alcanza Supabase en `host.docker.internal` (los tokens siguen diciendo `127.0.0.1`) | Por omisión `{FINANZAS_SUPABASE_URL}/auth/v1/.well-known/jwks.json`; ejemplo `http://host.docker.internal:55321/auth/v1/.well-known/jwks.json` |
| `FINANZAS_PUERTO` | Puerto del backend; por omisión `8766` | Opcional |

El backend queda en `http://127.0.0.1:8766`. Sin sesión, `/api/...` responde
«Inicia sesión para continuar.».

## 3. Interfaz con Vite

Crea `frontend\.env.local` (git lo ignora) copiando `frontend\.env.example`:

| Variable | Para qué sirve | De dónde sale |
|---|---|---|
| `VITE_SUPABASE_URL` | Dirección de Auth para iniciar sesión desde el navegador | `API_URL` en `supabase status` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Llave publicable, hecha para viajar al navegador | `PUBLISHABLE_KEY` en `supabase status` |

La llave secreta (`SECRET_KEY` o `SERVICE_ROLE_KEY`) **nunca** va en este archivo:
cualquiera que abra la página la vería.

En otra terminal, desde `frontend`:

```bat
npm run dev
```

Abre `http://127.0.0.1:5173`. Vite reenvía `/api` al backend del puerto 8766
(o al de `FINANZAS_PUERTO`).

## 4. Invitar a una persona ficticia

El registro público está cerrado: solo entra quien recibe una invitación. Para
probarlo en local:

```bat
backend\.venv\Scripts\python.exe scripts\invitar_local.py prueba@pruebas.invalid
```

El script solo acepta correos que terminen en `@pruebas.invalid` y se niega a
hablar con un Supabase que no esté en `127.0.0.1` o `localhost`. Lee la llave
secreta de `npx supabase status -o env` en cada ejecución y no la imprime.

Luego:

1. Abre Mailpit en `http://127.0.0.1:55324`. Llega «Te invitaron a Control de
   Gastos».
2. Pulsa «Definir mi contraseña». El enlace abre la aplicación en «Define tu
   contraseña».
3. Elige una contraseña de al menos 8 caracteres. Entras al Panel, vacío, con las
   10 etiquetas iniciales en Ajustes.

«¿Olvidaste tu contraseña?», en la pantalla de inicio de sesión, manda «Restablece
tu contraseña de Control de Gastos» al mismo Mailpit; su enlace también lleva a
«Define tu contraseña».

Para borrar a la persona y todos sus datos:

```bat
backend\.venv\Scripts\python.exe scripts\invitar_local.py --borrar prueba@pruebas.invalid
```

## 4 bis. Verificación en dos pasos en local

Entrar pide, además de la contraseña, el código de una app autenticadora (TOTP).

- **Activación.** Ya está en `supabase/config.toml` (`[auth.mfa.totp]`, con
  `enroll_enabled` y `verify_enabled` en `true`). Si lo cambias, reinicia Supabase:

  ```bat
  npx supabase stop
  npx supabase start
  ```

- **Alta.** La primera vez que entra una persona, la aplicación muestra «Configura la
  verificación en dos pasos» con un QR y, debajo, la clave en texto. Con esa clave se
  generan los códigos sin teléfono: usa un generador TOTP cualquiera (SHA-1, 6 dígitos,
  30 segundos). `_codigo_totp`, en `backend/pruebas/test_sesion_supabase.py`, es una
  referencia mínima de RFC 6238 con `hmac` de la biblioteca estándar. No guardes claves en
  archivos versionados.
- **Recuperar la contraseña.** La sesión que abre el enlace de Mailpit es de un solo
  factor, y Supabase no cambia la contraseña de una cuenta con dispositivo sin el
  código. Por eso la aplicación pide primero el código y, ya verificado, lleva a
  «Define tu contraseña». Una invitación, que todavía no tiene dispositivo, va al revés:
  primero la contraseña y después el alta.

## 5. Medir las consultas de cada pantalla

Para ver cuántas consultas SQL hace cada ruta GET y cuánto tarda (total, esperando a
la base y en Python), con 24 meses de datos ficticios:

```bat
backend\.venv\Scripts\python.exe scripts\medir_consultas.py
```

El script crea un usuario temporal `medicion-consultas@pruebas.invalid`, siembra el
escenario de referencia, imprime la tabla y borra al usuario con todos sus datos. No
toca los de nadie más, pero se niega a correr si la base no es la de este proyecto.
Los tiempos son de referencia: en la nube cada consulta paga además el viaje a la base.

## 6. Correr las pruebas

Con Docker abierto, Supabase local en marcha y la base preparada (sección 1), desde la
raíz del proyecto:

```bat
set FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres
set FINANZAS_URL_MIGRACIONES=postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres
set FINANZAS_SUPABASE_URL=http://127.0.0.1:55321
cd backend && .venv\Scripts\python.exe -m pytest -q
cd ..\frontend && npm run pruebas
cd ..\nube && npm run pruebas
```

Las pruebas del backend corren siempre contra el Supabase local y **vacían** las tablas
de `finanzas`. Nunca dos suites del backend a la vez: comparten la base. Para compilar:
`cd frontend && npm run build`.

### Servidor MCP en local

Vite no pasa por el Worker, así que con este montaje Ajustes → Apps conectadas y `/conectar` no
funcionan. Para ensayar `gastos-mcp` se usa el ensayo con el Worker real: «En local» →
«Con el servidor MCP» de [despliegue.md](despliegue.md). Ahí están `MCP_INTERNO` y
`FINANZAS_LLAVE_PUBLICA_MCP` en `nube\.dev.vars` (y `-e FINANZAS_LLAVE_PUBLICA_MCP` en el
`docker run`), `MCP_INTERNO` y `LLAVE_PRIVADA_INTERNA` en `nube-mcp\.dev.vars`, `URL_APP`
(`http://127.0.0.1:8787`) y los dos `wrangler dev`, uno por consola. Las pruebas del MCP no
necesitan nada de esto: `cd nube-mcp && npm run pruebas`.

## 7. Datos de ejemplo

El sembrado de datos de ejemplo de la versión local ya no existe: cargaba datos sin dueño y
no funciona con varias personas. Para llenar una cuenta con datos ficticios, invita a una persona de
prueba (sección 4) y usa `nube\scripts\sembrar.ts`, como en el paso 5 de «En local» de
[despliegue.md](despliegue.md). Esa guía también cubre el ensayo en Cloudflare y la
puesta en producción.

## 8. Detener todo

- Vite y el backend: `Ctrl+C` en sus terminales.
- Supabase local: `npx supabase stop`. Los datos se conservan para la próxima vez;
  `npx supabase stop --no-backup` los borra.

## 9. Capturas de la interfaz

Las imágenes de `docs/capturas/` (las que muestra el README) salen de
`frontend\scripts\capturas.ts`, que abre la app local con Playwright, entra con una
cuenta ficticia y guarda una captura por pantalla: el Panel en claro, en oscuro y en
celular (390×844), y Gastos, el detalle de una tarjeta, Meses sin intereses, Créditos,
Cuentas, Presupuestos, Fijos y nómina, Metas, Proyección y Ajustes a 1440×900.

Lo que necesita:

- Supabase local, el backend y Vite en marcha (secciones 1 a 3).
- Una persona ficticia invitada (sección 4) con contraseña, verificación en dos pasos
  dada de alta (sección 4 bis) y datos ficticios sembrados (sección 7). La cuenta no debe
  tener nada real: las capturas se publican en el repositorio.
- El Chromium de Playwright (`npx playwright install chromium-headless-shell` desde
  `frontend`, si no está ya en `%LOCALAPPDATA%\ms-playwright`).

Desde `frontend`:

```bat
set FINANZAS_URL_CAPTURAS=http://127.0.0.1:5173
set FINANZAS_CORREO_PRUEBA=capturas@pruebas.invalid
set FINANZAS_CONTRASENA_PRUEBA=<contraseña de la cuenta ficticia>
set FINANZAS_TOTP_PRUEBA=<clave en texto que mostró el alta de la verificación>
npm run capturas
```

El script se niega si `FINANZAS_URL_CAPTURAS` no es `127.0.0.1` ni `localhost`. Genera él
mismo el código de 6 dígitos a partir de la clave, fija el modo claro u oscuro como lo
guarda Ajustes (`data-esquema` en `<html>`), espera a que no quede nada cargando y cambia
el correo de la cuenta por `ana@pruebas.invalid` antes de cada captura. La contraseña y la
clave van solo en variables de entorno: no se escriben en ningún archivo del repositorio.

Revisa cada imagen antes de versionarla: datos ficticios, sin errores en pantalla y sin
correos ni nombres reales.
