# Despliegue en la nube

Esta guía acumula los pasos para correr y desplegar la versión en la nube (Worker de
Cloudflare delante del contenedor del backend, con Supabase para identidad y datos).
Cubre el ensayo en tu equipo, el ensayo en Cloudflare y la puesta en producción (pasos
del dueño, respaldos, restauración y revisión mensual).

## En local

Se ensaya el Worker real, la interfaz compilada y el backend en su imagen de Docker,
contra el Supabase local y con datos ficticios. Parte de
[desarrollo-local.md](desarrollo-local.md): Docker Desktop abierto, `npx supabase start`
y la base preparada con `scripts\preparar_base_local.py`.

### Variables de `nube\.dev.vars`

El archivo no se versiona. Se crea a mano; `nube\.dev.vars.example` es la plantilla.

| Variable | Valor local |
|---|---|
| `FINANZAS_URL_BASE_DATOS` | `postgresql+psycopg://api_finanzas:<contraseña de CONTRASENA_LOCAL en scripts\preparar_base_local.py>@host.docker.internal:55322/postgres` |
| `FINANZAS_SUPABASE_URL` | `http://127.0.0.1:55321` |
| `FINANZAS_URL_LLAVES` | `http://host.docker.internal:55321/auth/v1/.well-known/jwks.json` |
| `MCP_INTERNO` | Solo para ensayar el MCP: un valor aleatorio, el mismo que en `nube-mcp\.dev.vars` |
| `FINANZAS_LLAVE_PUBLICA_MCP` | Solo para ensayar el MCP: la JWK pública de usar y tirar (ver «Con el servidor MCP») |

### Pasos

1. Compilar la interfaz con las llaves locales (salen de `npx supabase status -o env`):

   ```bat
   set VITE_SUPABASE_URL=http://127.0.0.1:55321
   set VITE_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY>
   cd frontend && npm run build
   ```

2. Escribir los encabezados de seguridad (CSP) de los archivos estáticos:

   ```bat
   cd nube && node scripts\escribirEncabezados.ts
   ```

3. Levantar el Worker.

   - **Linux, macOS o WSL**: `npx wrangler dev`. Construye la imagen de
     `backend\Dockerfile` y arranca el contenedor por su cuenta.
   - **Windows**: `wrangler dev` se niega a correr contenedores («Local development
     with containers is currently not supported on Windows»). Se levanta el contenedor
     aparte y un Worker de ensayo reenvía a él. Es el mismo `atender` del Worker real;
     solo cambia a dónde reenvía:

     ```bat
     docker build --platform linux/amd64 -t control-gastos-api:local backend
     docker run -d --rm --name control-gastos-api-ensayo --memory 4g --cpus 0.5 -p 18080:8080 ^
       -e "FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:<contraseña>@host.docker.internal:55322/postgres" ^
       -e FINANZAS_SUPABASE_URL=http://127.0.0.1:55321 ^
       -e FINANZAS_URL_LLAVES=http://host.docker.internal:55321/auth/v1/.well-known/jwks.json ^
       -e "FINANZAS_LLAVE_PUBLICA_MCP=<la misma JWK pública de nube\.dev.vars; omítela sin MCP>" ^
       control-gastos-api:local
     cd nube
     npx wrangler dev -c wrangler.sin-contenedor.jsonc --ip 127.0.0.1 --port 8787
     ```

   La aplicación queda en `http://127.0.0.1:8787`.

4. Crear un usuario ficticio (con contraseña a tu elección):

   ```bat
   backend\.venv\Scripts\python.exe scripts\invitar_local.py ensayo@pruebas.invalid
   ```

   La invitación llega a Mailpit (`http://127.0.0.1:55324`). Para un usuario con
   contraseña ya fijada, usa la API de administración como hace `scripts\probar_imagen.py`.

5. Sembrar los datos y medir el Panel. Los dos scripts leen su configuración del entorno
   y nunca imprimen el token ni la contraseña:

   ```bat
   set FINANZAS_URL_APP=http://127.0.0.1:8787
   set VITE_SUPABASE_URL=http://127.0.0.1:55321
   set VITE_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY>
   set FINANZAS_CORREO_PRUEBA=ensayo@pruebas.invalid
   set FINANZAS_CONTRASENA_PRUEBA=<la contraseña del usuario>
   set FINANZAS_TOTP_PRUEBA=<clave en texto del alta de la verificación en dos pasos>
   cd nube
   node scripts\sembrar.ts
   node scripts\medir.ts
   ```

   El backend exige la verificación en dos pasos, así que los scripts la completan: con
   `FINANZAS_TOTP_PRUEBA` generan el código de 6 dígitos a partir de la clave; sin ella, lo
   piden en la terminal (el de tu app autenticadora). La clave tampoco se imprime.

   `sembrar.ts` se niega a correr si la cuenta ya tiene gastos. Los límites del contenedor
   son los de `standard-1` (1/2 vCPU, 4 GiB), el tamaño de producción.

### Con el servidor MCP

Para ensayar `gastos-mcp` contra la app local (Windows, con el contenedor aparte del paso 3).
Las llaves y el secreto son de usar y tirar y viven solo en los `.dev.vars`, que git ignora.

1. **Par de llaves local.** La privada va directo a `nube-mcp\.dev.vars`; la pública se imprime.
   `--destino` solo funciona con `FINANZAS_ENSAYO_LLAVE=1` en el entorno; sin ella el script se
   niega, para que un `--destino` pegado por error en la publicación real no desvíe la llave:

   ```bat
   set FINANZAS_ENSAYO_LLAVE=1
   node scripts\generar_llave_mcp.mjs --destino node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>require('fs').appendFileSync('nube-mcp/.dev.vars','LLAVE_PRIVADA_INTERNA='+d.trim()+'\n'))"
   ```

2. **`nube\.dev.vars`**: agrega `FINANZAS_LLAVE_PUBLICA_MCP=<la pública impresa>` y
   `MCP_INTERNO=<un valor aleatorio>`. **`nube-mcp\.dev.vars`**: agrega el mismo `MCP_INTERNO`.
   Pasa también la pública al contenedor con `-e FINANZAS_LLAVE_PUBLICA_MCP=...` (paso 3).
3. **Los dos Workers, cada uno en su consola.** Wrangler enlaza los Service Bindings entre procesos
   (`env.MCP (gastos-mcp) [connected]` y `env.APP (control-gastos-ensayo-sin-contenedor) [connected]`).
   `-c a -c b` en un solo proceso no sirve: expone solo el primero y el MCP necesita su puerto:

   ```bat
   cd nube && npx wrangler dev -c wrangler.sin-contenedor.jsonc --ip 127.0.0.1 --port 8787
   cd nube-mcp && npm run dev
   ```

   `nube-mcp\wrangler.jsonc` ya trae `URL_APP=http://127.0.0.1:8787` (la pantalla `/conectar`) y
   `URL_MCP=http://127.0.0.1:8788`. El cliente MCP se conecta a `http://127.0.0.1:8788/mcp`.
4. Al terminar, borra `nube-mcp\.dev.vars` y las líneas del MCP de `nube\.dev.vars`; el KV local
   queda en `nube-mcp\.wrangler\` (ignorado).

Sin `gastos-mcp` corriendo, las rutas de Ajustes → Apps conectadas y `/conectar` responden 503; el
resto de la app funciona igual.

### Cómo detener todo

- Detener `wrangler dev` con Ctrl+C.
- En Windows, parar el contenedor del ensayo: `docker stop control-gastos-api-ensayo`.
- Borrar el usuario y todos sus datos:
  `backend\.venv\Scripts\python.exe scripts\invitar_local.py --borrar ensayo@pruebas.invalid`.
- Supabase local se detiene aparte con `npx supabase stop`.

## Ensayo en Cloudflare

`scripts\desplegar.py --entorno ensayo` publica el ensayo en orden y se detiene en el primer
fallo: pruebas del backend, del frontend y de `nube`; compilación con
`--mode ensayo`; encabezados de seguridad; migraciones de la base; y
`wrangler deploy`. Publica de verdad en Cloudflare: no lo corras para probarlo.

Desde la raíz del proyecto:

```bat
set FINANZAS_URL_MIGRACIONES_ENSAYO=<conexión de migraciones del proyecto de ensayo>
backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno ensayo
```

| Pide | Para qué |
|---|---|
| `FINANZAS_URL_MIGRACIONES_ENSAYO` | Conexión con un rol que puede cambiar el esquema. Solo la recibe el paso de `alembic`, como `FINANZAS_URL_MIGRACIONES`. Nunca se imprime |
| `frontend\.env.ensayo.local` | Archivo que git ignora, con `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` del proyecto de ensayo, en líneas `CLAVE=valor`. La compilación y los encabezados salen de él. Las dos llaves son obligatorias en cada archivo `.env.<entorno>.local`: si faltara una, Vite la tomaría de `frontend\.env.local` (la de desarrollo local) y la publicaría, así que el script se niega a empezar |

El script se niega a empezar, sin correr nada, si falta la variable, si apunta a
`127.0.0.1`, `localhost` o `host.docker.internal`, o si falta el archivo. Las pruebas
del backend corren siempre con las variables de Supabase local de
[desarrollo-local.md](desarrollo-local.md), nunca con las del ensayo.

### Producción

El mismo script publica producción con `--entorno produccion`. La opción es obligatoria
y no tiene valor por omisión. Cada entorno usa su propia variable de migraciones, su
archivo de entorno de Vite y su archivo de Wrangler:

| | `ensayo` | `produccion` |
|---|---|---|
| Variable de migraciones | `FINANZAS_URL_MIGRACIONES_ENSAYO` | `FINANZAS_URL_MIGRACIONES_PRODUCCION` |
| Archivo de entorno | `frontend\.env.ensayo.local` | `frontend\.env.produccion.local` |
| Modo de Vite | `ensayo` | `produccion` |
| Wrangler (`-c`) | `nube\wrangler.jsonc` | `nube\wrangler.produccion.generado.json`, hecho de `nube\wrangler.produccion.jsonc` |
| Dirección | `workers.dev` | `FINANZAS_DOMINIO_APP` (dominio propio, sin `workers.dev`) |

El repositorio es público, así que el dominio propio no está en ningún archivo versionado: vive en
`frontend\.env.produccion.local`, con las llaves de Supabase:

| Clave | Ejemplo | Para qué |
|---|---|---|
| `FINANZAS_DOMINIO_APP` | `gastos.ejemplo.com` | Ruta (`custom_domain`) del Worker `control-gastos` y `URL_APP` de `gastos-mcp` |
| `FINANZAS_DOMINIO_MCP` | `mcp-gastos.ejemplo.com` | Ruta de `gastos-mcp`, su `URL_MCP` y `VITE_URL_MCP` (`https://<dominio>/mcp`), la dirección que muestra «Apps conectadas» |

Van sin `https://`, sin barra, sin puerto y en minúsculas; el script se niega si falta una, si no
es un nombre de host o si las dos son iguales. Con ellas escribe, junto a cada
`wrangler.produccion.jsonc` de `nube` y `nube-mcp`, un `wrangler.produccion.generado.json` (git lo
ignora) con `routes` y, en `nube-mcp`, `URL_APP` y `URL_MCP`; publica con `-c` ese archivo y lo
borra al terminar, aunque falle. El ensayo no las pide.

```bat
set FINANZAS_URL_MIGRACIONES_PRODUCCION=<conexión de migraciones del proyecto de producción>
backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno produccion
```

Producción se niega a empezar, sin construir ni publicar nada, si `git status
--porcelain` no está vacío o si la rama no es `nube` ni `master`. Publica de verdad:
no lo corras para probarlo. Los pasos para montar producción desde cero están en
«Puesta en producción», más abajo.

Para revisar la configuración pública de un proyecto de Supabase (registro cerrado,
sin usuarios anónimos, firma `ES256`), desde `nube`:

```bat
node scripts\verificarProyecto.ts <URL> <llave pública>
```

Sale con código 1 y nombra cada comprobación que falla.

### Pasos del dueño, en orden

Antes de empezar, revisa «Lo que necesitas» en [desarrollo-local.md](desarrollo-local.md):
`backend\.venv` creado con `scripts\instalar.bat` y las dependencias de `frontend` y `nube`
instaladas.

Lista para quien nunca ha usado los paneles de Cloudflare ni de Supabase. Haz los pasos
en este orden: varios dependen del anterior. Aquí `<URL>` es la dirección de tu proyecto
de Supabase (`https://<ref>.supabase.co`, la ves en **Project Settings > API**) y
`<ref>` es la parte que va antes de `.supabase.co`.

1. **Activar Workers Paid.** En el panel de Cloudflare entra a **Workers & Pages >
   Plans** y elige el plan de pago (Workers Paid). Los contenedores no funcionan en el
   plan gratuito.

2. **Crear el proyecto de Supabase.** En supabase.com, **New project**. Anota la
   contraseña de la base que te pide: la necesitas en el paso 8. Usa un proyecto solo
   para el ensayo.

3. **Apagar el registro abierto y los anónimos.** Por omisión Supabase deja que
   cualquiera cree una cuenta con la llave pública, que viaja en la interfaz. En
   **Authentication > Sign In / Providers**:
   - Apaga **Allow new users to sign up**.
   - Apaga **Allow anonymous sign-ins**.
   - Guarda con **Save changes**.

   Sin esto, cualquiera podría crearse una cuenta y entrar a la aplicación. El Worker y
   el backend también rechazan los tokens de usuarios anónimos, pero la puerta se cierra
   aquí.

4. **Contraseña mínima de 8 caracteres.** En **Authentication > Sign In / Providers >
   Email** (o **Password security**), pon **Minimum password length** en 8.

5. **Llave de firma ECC (P-256).** El Worker y el backend solo aceptan las firmas
   `ES256` y `RS256`. En **Project Settings > JWT Keys** (pestaña **JWT Signing Keys**),
   la llave vigente (**Current key**) debe ser **ECC (P-256)**. Si es otra, crea una
   llave ECC (P-256) y márcala como la vigente. Compruébalo en una terminal:

   ```bat
   curl <URL>/auth/v1/.well-known/jwks.json
   ```

   En la respuesta debe aparecer `"alg":"ES256"`. Si no aparece, el paso 5 no quedó bien.

6. **Direcciones de la interfaz.** La dirección de la aplicación ya se conoce antes de
   publicar: es `https://control-gastos-ensayo.<subdominio>.workers.dev`. El
   `<subdominio>` se ve en el panel de Cloudflare, en **Workers & Pages** (a la derecha,
   «Your subdomain»). Si tu cuenta es nueva y aún no tiene subdominio, lo creas al
   publicar en el paso 13 (ver ahí); en ese caso haz este paso después de publicar. En
   **Authentication > URL Configuration** de Supabase pon:
   - **Site URL**: `https://control-gastos-ensayo.<subdominio>.workers.dev`.
   - **Redirect URLs**: agrega `https://control-gastos-ensayo.<subdominio>.workers.dev/definir-contrasena`.

7. **Plantillas de correo.** En el ensayo **no se cambian**: Supabase solo deja editar
   las plantillas si el proyecto tiene SMTP propio. Las de fábrica ya llevan el mismo
   enlace (`{{ .ConfirmationURL }}`), así que la invitación y la recuperación funcionan;
   solo llegan en inglés. Además, el correo de fábrica solo envía a los miembros del
   equipo del proyecto, por eso en el paso 14 te invitas a tu propio correo.

   Las plantillas en español (`supabase\plantillas\invitacion.html` y
   `recuperacion.html`, con los asuntos de `supabase\config.toml`) se ponen en producción,
   donde sí hay SMTP propio (paso 11 de «Puesta en producción»).

8. **Aplicar las migraciones.** En **Project Settings > Database > Connection string**
   copia la cadena de conexión y cámbiala al formato de SQLAlchemy: empieza con
   `postgresql+psycopg://` en lugar de `postgresql://`. Usa la de **Session pooler**
   (puerto 5432, no la del modo transacción), cuyo usuario es `postgres.<ref>`; la
   conexión directa es solo IPv6 en el plan gratuito y puede no conectar desde tu red.
   Con ella:

   ```bat
   set FINANZAS_URL_MIGRACIONES=<cadena con la contraseña del paso 2>
   cd backend
   .venv\Scripts\python.exe -m alembic upgrade head
   cd ..
   ```

   Los comandos de esta guía se corren desde la raíz del proyecto (la carpeta de
   `CLAUDE.md`); cuando un bloque usa `cd`, regresa con `cd ..`.

   `scripts\desplegar.py --entorno ensayo` vuelve a correr este paso y no hace nada si ya se aplicó.
   Esto crea el rol `api_finanzas`, que nace sin permiso de entrar.

9. **Dar contraseña al rol de la aplicación.** En **SQL Editor** de Supabase, pega y
   ejecuta (con una contraseña nueva y larga que inventes; no es la del paso 2):

   ```sql
   alter role api_finanzas login password '<nueva>';
   ```

10. **Cadena de la aplicación.** Es la misma forma que en el paso 8, pero con el rol
    `api_finanzas` y la contraseña nueva. Usa por omisión el **Session pooler** (modo
    sesión, puerto 5432): el usuario es `api_finanzas.<ref>` y el servidor el que muestra
    el panel (algo como `aws-0-<región>.pooler.supabase.com:5432`). La conexión directa
    del plan gratuito (`postgresql+psycopg://api_finanzas:<nueva>@db.<ref>.supabase.co:5432/postgres`)
    es solo IPv6 y no está verificado que el contenedor salga por IPv6; úsala únicamente
    como alternativa.

11. **Guardar la cadena como secreto del Worker.** Pégala tú, sin escribirla en ningún
    archivo ni en un chat:

    ```bat
    cd nube
    npx wrangler login
    npx wrangler secret put FINANZAS_URL_BASE_DATOS
    cd ..
    ```

    `wrangler login` abre el navegador para que autorices tu cuenta de Cloudflare.
    Si `secret put` pregunta si debe crear el Worker `control-gastos-ensayo`, responde que
    sí. Wrangler te pide el valor y no lo muestra al escribirlo.

12. **Llaves de la interfaz.** Crea `frontend\.env.ensayo.local` (git lo ignora) con dos
    líneas. La llave pública está en **Project Settings > API Keys**
    (**Publishable key**, empieza con `sb_publishable_`):

    ```
    VITE_SUPABASE_URL=<URL>
    VITE_SUPABASE_PUBLISHABLE_KEY=<llave pública>
    ```

    De este archivo sale la única copia de `<URL>`: el script la pasa al Worker.

13. **Publicar.** Antes, deja listo lo que el script exige (los detalles están en
    [desarrollo-local.md](desarrollo-local.md)):
    - Docker Desktop encendido (Cloudflare construye la imagen del backend con Docker).
    - `npx supabase start` corriendo: las pruebas del backend que el script ejecuta usan
      Supabase local, nunca el proyecto de ensayo.
    - La base local preparada, desde la raíz:
      `backend\.venv\Scripts\python.exe scripts\preparar_base_local.py`. Sin esto la
      suite del backend no tiene la contraseña local de `api_finanzas` y el script se
      detiene en el primer paso.
    - Dependencias instaladas: `cd frontend && npm install` y `cd nube && npm install`
      (regresa a la raíz con `cd ..`).

    Desde la raíz del proyecto:

    ```bat
    set FINANZAS_URL_MIGRACIONES_ENSAYO=<la cadena del paso 8>
    backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno ensayo
    ```

    Si tu cuenta de Cloudflare es nueva y no tiene subdominio de `workers.dev`,
    `wrangler deploy` te lo pedirá: escribe un nombre y acepta. Al terminar imprime la
    dirección de la aplicación; si el paso 6 quedó pendiente, hazlo ahora.

14. **Invitarte a ti mismo.** En Supabase, **Authentication > Users > Invite user**, con
    tu propio correo. Abre el correo, usa el enlace, define tu contraseña y entra a la
    aplicación en la dirección de `workers.dev`.

15. **Medir.** Con tu usuario ya creado, siembra datos ficticios y mide el Panel como en
    «En local», paso 5, pero con `FINANZAS_URL_APP=<URL de workers.dev>` y las llaves del
    proyecto de ensayo. La primera petición puede tardar hasta un minuto si el contenedor
    estaba dormido; `medir.ts` informa los 503 de ese arranque y reintenta hasta 3 veces.

### Cómo borrar el ensayo

El contenedor cobra mientras exista. Borra el Worker **y** el contenedor:

1. Borrar el Worker:

   ```bat
   cd nube
   npx wrangler delete
   ```

   Wrangler pregunta si también debe borrar los recursos asociados («Delete them as
   well?»). La respuesta por omisión es **No**: escribe **y** y Enter. Si lo dejas en No,
   el contenedor sigue existiendo y cobrando.

2. Comprobar que no quedó contenedor:

   ```bat
   npx wrangler containers list
   ```

   La lista debe salir vacía. Si queda alguno, bórralo con su id:

   ```bat
   npx wrangler containers delete <id>
   ```

3. Comprobar y borrar la imagen publicada:

   ```bat
   npx wrangler containers images list
   npx wrangler containers images delete <imagen>
   cd ..
   ```

4. El secreto desaparece con el Worker.
5. Borrar el proyecto de Supabase: **Project Settings > General > Delete project**.

## Puesta en producción

Lista de pasos para quien monta la aplicación en su dominio propio (en esta guía,
`https://gastos.ejemplo.com`; el real va en `FINANZAS_DOMINIO_APP`). Se hace
una vez; los pasos dependen unos de otros, así que síguelos en orden. Cada paso dice
dónde se hace y cómo comprobar que quedó. Todo lo que lleva `<entre ángulos>` lo sustituyes
tú. Los valores reales (contraseñas, cadenas de conexión, llaves) los escribes **solo** en
tu terminal o en el panel que se indica: no van a un archivo versionado, a un chat ni a
una captura de pantalla. No reutilices contraseñas: cada una de las de abajo es distinta.

Los comandos están escritos para la terminal de Windows (`cmd`), como en
[desarrollo-local.md](desarrollo-local.md), y se corren desde la raíz del proyecto salvo
que se diga otra cosa. En PowerShell cambia la sintaxis de `set` y de `^`.

En el texto, `<ref>` es el identificador del proyecto de Supabase (la parte de la URL
antes de `.supabase.co`) y `<URL>` es `https://<ref>.supabase.co`, sin `/` al final.

Producción vive en **Montreal (`ca-central-1`)**, en el proyecto de Supabase que se usó
para el ensayo: el plan gratuito permite dos proyectos activos y el otro lo ocupa otra
aplicación. Ya no hay entorno de ensayo; los cambios se prueban en local antes de
publicar. Se midió desde dónde sale el contenedor: Cloudflare lo ejecuta en la zona MIA
(Miami) y la distancia a la base es de unos 50 ms por consulta (con `us-east-1` habrían
sido unos 36 ms). En `nube\wrangler.produccion.jsonc` el contenedor queda restringido a
`ENAM` para mantenerlo cerca.

### A. Antes de empezar

1. **Árbol de git limpio.** En tu terminal, desde la raíz del proyecto:

   ```bat
   git status --porcelain
   ```

   Debe salir vacío. `scripts\desplegar.py --entorno produccion` se niega a publicar si
   hay cualquier cosa sin confirmar, **incluidos archivos sin seguimiento**. Si aparece
   algo ajeno al proyecto (por ejemplo una carpeta `.codex\`), bórrala o muévela fuera
   del proyecto; no la subas al repositorio. Los archivos `frontend\.env.*.local`
   ya están ignorados. La rama debe ser `nube` o `master`.

2. **Cuentas.** Necesitas: Cloudflare con **Workers Paid** activo (paso 1 de «Pasos del
   dueño, en orden», arriba) y tu dominio (en esta guía, `ejemplo.com`) administrado en esa cuenta;
   Supabase; y Resend.

### B. Proyecto de Supabase

3. **El proyecto.** Es el que fue de ensayo (`ca-central-1`). Antes de usarlo como
   producción se borraron todos sus usuarios, y con ellos sus datos ficticios por el
   borrado en cascada; se borraron el Worker, el contenedor y las imágenes del ensayo,
   y `frontend\.env.ensayo.local`; y se cambiaron las contraseñas de `postgres` y de
   `api_finanzas`. Si algún día se monta en un proyecto nuevo, la región se elige al
   crearlo y no se puede cambiar después. La contraseña de `postgres` se usa en el
   paso 13.

4. **Cerrar el registro y los anónimos.** **Authentication > Sign In / Providers**:
   apaga **Allow new users to sign up** y **Allow anonymous sign-ins**, y guarda.

5. **Contraseña mínima de 8.** En **Authentication > Sign In / Providers > Email**
   (o **Password security**), pon **Minimum password length** en 8. El valor de fábrica
   del proyecto alojado es 6.

6. **Llave de firma ES256.** **Project Settings > JWT Keys > JWT Signing Keys**: la
   llave vigente (**Current key**) debe ser **ECC (P-256)**. Con una de otro tipo, el
   Worker y el backend rechazan todos los tokens. Si no lo es, crea una ECC (P-256) y
   márcala como vigente. Comprueba:

   ```bat
   curl <URL>/auth/v1/.well-known/jwks.json
   ```

   La respuesta debe contener `"alg":"ES256"`.

7. **Direcciones de la interfaz.** **Authentication > URL Configuration**:
   - **Site URL**: `https://<FINANZAS_DOMINIO_APP>` (en esta guía,
     `https://gastos.ejemplo.com`). A esta dirección llegan las invitaciones enviadas desde el
     panel, y de ella toman las plantillas de correo el logotipo (`{{ .SiteURL }}`).
   - **Redirect URLs**: `https://<FINANZAS_DOMINIO_APP>/definir-contrasena`. Si vas a
     probar también el despliegue de ensayo contra este proyecto, agrega
     `https://control-gastos-ensayo.<subdominio>.workers.dev/definir-contrasena`.

   **Verificación en dos pasos.** Antes de publicar la versión que la trae, en el panel de
   Supabase, **Authentication > Multi-Factor**: TOTP habilitado (alta y verificación). Si
   no lo está, la pantalla de alta de la app autenticadora falla. **Al publicar, la sesión
   que tengas abierta pedirá dar de alta la app autenticadora**: nada se pierde, solo se
   te lleva a «Configura la verificación en dos pasos». Después de publicar, recarga las
   pestañas abiertas de la aplicación. Si pierdes la app, mira «Perdí mi app
   autenticadora», más abajo.

### C. Correo con Resend

Supabase solo deja editar las plantillas de correo cuando el proyecto tiene SMTP propio,
y su correo de fábrica solo envía a miembros del equipo del proyecto. Por eso el SMTP va
antes que las plantillas.

8. **Cuenta y dominio en Resend.** En resend.com crea la cuenta y, en **Domains**, agrega
   `<dominio>` (en esta guía, `ejemplo.com`), región `us-east-1` (la de Resend, independiente de la base), Return-Path `send` y **sin**
   rastreo de clics ni de aperturas: el rastreo de clics reescribe los enlaces de un
   solo uso de Supabase. Resend ofrece autorizar los registros en Cloudflare de una vez
   (dos CNAME, `send` y `rsend`, y el TXT `resend._domainkey`, todos en solo DNS).
   Pulsa **Verify**: el dominio debe quedar en **Verified**. El dominio es uno solo para
   el ensayo y producción; si ya está verificado, sáltate este paso.

9. **Llave de envío.** En Resend, **API Keys > Create API Key** con permiso de envío
   (**Sending access**) limitado a ese dominio. Usa una llave por proyecto de Supabase
   (`supabase-ensayo`, `supabase-produccion`) para poder revocar una sin tumbar la otra.
   Cópiala en ese momento: no se vuelve a mostrar. Es la contraseña SMTP del paso
   siguiente.

10. **SMTP en Supabase.** **Authentication > Emails > SMTP Settings** (en versiones
    anteriores del panel, **Project Settings > Authentication**). Activa **Enable custom
    SMTP** y llena:

    | Campo | Valor |
    |---|---|
    | Host | `smtp.resend.com` |
    | Port | `465` |
    | Username | `resend` |
    | Password | la llave del paso 9 |
    | Sender email | `no-responder@<dominio>` |
    | Sender name | `Control de Gastos` |

    El remitente queda como `Control de Gastos <no-responder@<dominio>>`. Con SMTP propio
    aparece el límite de envíos por hora en **Authentication > Rate Limits**: déjalo
    por debajo de lo que permita tu plan de Resend. Revisa los límites vigentes en la
    página de precios de Resend; no se verificaron al escribir esta guía.

11. **Plantillas en español.** **Authentication > Emails > Templates**. Para cada una,
    copia el asunto y pega el HTML completo del archivo:

    | Plantilla del panel | Asunto exacto | Archivo |
    |---|---|---|
    | **Invite user** | `Te invitaron a Control de Gastos` | `supabase\plantillas\invitacion.html` |
    | **Reset password** | `Restablece tu contraseña de Control de Gastos` | `supabase\plantillas\recuperacion.html` |

    Las plantillas dicen que el enlace vence en una hora: en **Authentication >
    Sign In / Providers > Email**, **Email OTP Expiration** debe quedar en `3600`.

    El logotipo de los correos es `{{ .SiteURL }}/marca-correo.png`: el Site URL del paso 7
    más `/marca-correo.png`, que sale de `frontend\public`: pega las plantillas después de publicar, o el correo
    llegará con la imagen rota. Si cambias una plantilla en el repositorio, vuelve a
    pegarla aquí; Supabase no la lee del repositorio.

    Conserva `{{ .ConfirmationURL }}` en el HTML. La aplicación usa el flujo implícito
    de Supabase: los enlaces con `token_hash` o PKCE no se reconocen. Las plantillas de
    `supabase\config.toml` solo aplican al Supabase local, no a este proyecto.

    Opcional: en **Authentication > Emails** puedes activar el aviso por correo cuando
    cambia la contraseña, y la opción `secure_password_change`. Ninguno de los dos es
    requisito.

12. **Comprobar la configuración pública.** Desde `nube`, con la llave publicable
    (**Project Settings > API Keys > Publishable key**, empieza con `sb_publishable_`):

    ```bat
    cd nube
    node scripts\verificarProyecto.ts <URL> <llave publicable>
    cd ..
    ```

    Debe terminar sin fallas. Si nombra alguna (registro abierto, usuarios anónimos o
    firma distinta de `ES256`), vuelve a los pasos 4 y 6.

### D. Base de datos y roles

13. **Cadenas de conexión.** Todas pasan por el pooler **Supavisor en modo sesión**
    (puerto **5432**). **Nunca** el modo transacción (puerto 6543) ni el host directo
    `db.<ref>.supabase.co`: el directo solo habla IPv6 y los ejecutores de GitHub no lo
    alcanzan. El usuario del pooler es `<rol>.<ref>`. Copia el servidor de **Connect >
    Session pooler** en el panel (algo como `aws-1-ca-central-1.pooler.supabase.com`; en
    algunos proyectos empieza con `aws-1`). Necesitas tres, según quién las lea:

    | Para | Variable | Forma |
    |---|---|---|
    | Migraciones y `desplegar.py` | `FINANZAS_URL_MIGRACIONES_PRODUCCION` (y `FINANZAS_URL_MIGRACIONES` para `alembic`) | `postgresql+psycopg://postgres.<ref>:<contraseña de la base>@<servidor>:5432/postgres` |
    | La aplicación (secreto del Worker) | `FINANZAS_URL_BASE_DATOS` | `postgresql+psycopg://api_finanzas.<ref>:<contraseña A>@<servidor>:5432/postgres` |
    | `migrar_datos.py` y `restaurar_usuario.py` | `FINANZAS_URL_MIGRACION` (sin la **S** final) | `postgresql://postgres.<ref>:<contraseña de la base>@<servidor>:5432/postgres` |

    Dos detalles. `FINANZAS_URL_MIGRACIONES` (con S) y `FINANZAS_URL_MIGRACION` (sin S)
    son variables distintas, de herramientas distintas. Y SQLAlchemy lleva
    `postgresql+psycopg://`, mientras que `psycopg`, `psql` y `pg_dump` llevan
    `postgresql://`. Si una contraseña tiene `@`, `:`, `/`, `?`, `#` o `%` hay que
    codificarla en la URL; es más fácil generarla solo con letras y números.

    `<contraseña A>` se crea en el paso 15.

    **TLS verificado.** La conexión debe comprobar el certificado de Supabase. Sin eso,
    `psycopg`, `psql` y `pg_dump` usan `sslmode=prefer`: cifran si pueden, pero no
    verifican con quién hablan y aceptan bajar a texto plano. La raíz pública de Supabase
    («Supabase Root 2021 CA», vigente hasta abril de 2031) está en
    `backend\certificados\supabase-raiz.crt`. Cómo la usa cada cadena:

    - `FINANZAS_URL_BASE_DATOS`, las de migraciones y `FINANZAS_URL_MIGRACION`: **sin**
      `sslmode`. El backend (`ajustes_tls` en `backend\app\base_datos.py`), y con él
      `migrar_datos.py` y `restaurar_usuario.py`, exige `verify-full` con esa raíz
      ante cualquier servidor que no sea de esta máquina, aunque la cadena diga otra
      cosa. Lee la cadena como libpq: un `host`, `hostaddr` o `service` en el query
      también cuenta como servidor remoto. La raíz va dentro de la imagen.
    Cuando Supabase renueve su raíz, reemplaza el archivo.
    En **Database > Settings > SSL Configuration** mantén activo **Enforce SSL on incoming
    connections**, para que el servidor tampoco acepte conexiones sin TLS.

14. **Aplicar las migraciones.** En tu terminal, desde la raíz:

    ```bat
    set FINANZAS_URL_MIGRACIONES=<la de migraciones del paso 13>
    cd backend
    .venv\Scripts\python.exe -m alembic upgrade head
    cd ..
    ```

    Crea el esquema `finanzas` con RLS y los roles `api_finanzas` y `respaldo_finanzas`,
    ambos **sin permiso de entrar** (`nologin`). La migración `20261107_c4e8f1a27b05`
    crea el segundo, que solo puede leer; lo usaba el respaldo de GitHub, ya retirado, y
    se queda sin permiso de entrar. Volver a correrla no hace nada.

15. **Contraseña y `login` para `api_finanzas`.** En Supabase, **SQL Editor**, pega y
    ejecuta, con una contraseña **distinta de la de la base**, larga (24 caracteres o
    más) y generada por un administrador de contraseñas:

    ```sql
    alter role api_finanzas login password '<contraseña A>';
    ```

    Sin comillas simples dentro de la contraseña. Con ella armas la cadena del paso 13.

### E. Cloudflare

16. **Llaves de la interfaz y dominios.** Crea `frontend\.env.produccion.local` (git lo ignora)
    con cuatro líneas:

    ```
    VITE_SUPABASE_URL=<URL>
    VITE_SUPABASE_PUBLISHABLE_KEY=<llave publicable>
    FINANZAS_DOMINIO_APP=<dominio de la app, p. ej. gastos.ejemplo.com>
    FINANZAS_DOMINIO_MCP=<dominio del MCP, p. ej. mcp-gastos.ejemplo.com>
    ```

    Los dominios van sin `https://` ni barra final (ver «Producción», arriba).

    `<URL>` sin `/` final. De este archivo sale también el valor que el backend recibe como
    `FINANZAS_SUPABASE_URL`, y debe ser **exactamente** la URL del proyecto, porque el
    emisor (`iss`) de los tokens se compara letra por letra. No dejes que falte ninguna de
    las dos líneas: Vite tomaría la de `frontend\.env.local` (la del Supabase local) y la
    publicaría, así que el script se niega a empezar.

17. **Secreto de la aplicación en el Worker.** Pega tú la cadena de `FINANZAS_URL_BASE_DATOS`
    del paso 13; Wrangler no la muestra al escribirla:

    ```bat
    cd nube
    npx wrangler login
    npx wrangler secret put FINANZAS_URL_BASE_DATOS -c wrangler.produccion.jsonc
    cd ..
    ```

    Si pregunta si debe crear el Worker `control-gastos`, responde que sí. El `-c` es
    obligatorio: sin él, el secreto va al Worker de ensayo.

18. **Dominio.** El dominio propio se crea al publicar: `scripts\desplegar.py` agrega
    `routes` con `custom_domain` para `FINANZAS_DOMINIO_APP` (`workers_dev` está en `false`,
    así que no existe dirección de `workers.dev`). Antes, en **DNS** de tu dominio, comprueba
    que no exista ya un registro con ese nombre (en el ejemplo, `gastos`): si lo hay, el
    despliegue falla por conflicto.
    Wrangler crea el registro y el certificado por su cuenta.

19. **Revisar el cambio de tarifa de registros del 1 de diciembre de 2026.** Antes de
    publicar, abre las páginas de precios de Cloudflare Workers y de Containers y busca
    el aviso del cambio de tarifa de registros que entra en vigor ese día. La
    configuración tiene `observability.enabled = false` y el contenedor registra solo
    advertencias y errores; confirma que con eso no te cobra por registros. Si algo no
    cuadra, resuélvelo antes de publicar.

20. **Publicar.** Deja listo lo mismo que pide el paso 13 de «Pasos del dueño, en orden»
    (Docker Desktop, `npx supabase start`, `scripts\preparar_base_local.py`, dependencias
    de `frontend` y `nube`). Después, desde la raíz:

    ```bat
    set FINANZAS_URL_MIGRACIONES_PRODUCCION=<la de migraciones del paso 13>
    backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno produccion
    ```

    Corre las pruebas (del backend, del frontend y de `nube`), compila con
    `--mode produccion`, escribe los encabezados de seguridad, aplica migraciones y corre
    `wrangler deploy`. Se detiene en el primer fallo. Comprueba:

    ```bat
    curl -i https://gastos.ejemplo.com/api/dashboard
    ```

    Debe responder `401` con «Inicia sesión para continuar.». Si el certificado aún no
    está listo, espera unos minutos. En el navegador, `https://gastos.ejemplo.com`
    muestra la pantalla de inicio de sesión.

    Con Cloudflare Access activo (abajo), esa misma comprobación responde `302` hacia la
    pantalla de Access: es lo esperado. El `401` solo se ve después de pasar Access.

20b. **Cloudflare Access (capa previa a la app).** Desde noviembre de 2026,
    `gastos.ejemplo.com` está detrás de una aplicación de **Cloudflare Zero Trust →
    Access → Applications**. Su política deja entrar **solo al correo del dueño** y la
    sesión de Access dura **un mes**. Toda petición sin esa sesión, incluida `/api/*`,
    recibe un `302` a la pantalla de Access antes de llegar al Worker, así que no
    despierta al contenedor. Es una capa además de la sesión de Supabase y su segundo
    paso, no en su lugar.

    Si un día se invita a otra persona a la app, hay que agregar su correo a la
    política de Access; si no, la invitación de Supabase le llegará pero no podrá abrir
    la página.

### F. Tu cuenta

Solo tú, por ahora: **no invites a nadie más hasta terminar el bloque H**, porque
`migrar_datos.py` se niega a correr si cualquier otra cuenta ya tiene filas.

21. **Invitarte a ti mismo.** En Supabase, **Authentication > Users > Invite user**, con
    tu correo. Abre el mensaje (llega de `Control de Gastos <no-responder@<dominio>>`,
    en español), pulsa el enlace, define tu contraseña (mínimo 8) y entra. Si no llega,
    mira **Logs** en Resend y la carpeta de no deseados. La cuenta nace con las
    etiquetas iniciales y la configuración.

### G. Respaldos

22. **Respaldo desde la aplicación.** En *Ajustes → Respaldo* cada persona descarga sus
    datos en un archivo `.cgr`, cifrado en el navegador con una contraseña que nunca llega
    al servidor. Haz el primero antes de migrar tus datos y guárdalo fuera del equipo,
    con su contraseña en tu administrador de contraseñas. El Panel recuerda hacer uno
    nuevo cada 7 días. Sin la contraseña, el archivo no se puede abrir.

    Los pasos 23 a 26 de versiones anteriores de esta guía eran del respaldo diario en
    GitHub Actions, retirado el 15 de diciembre de 2026.

### H. Tus datos

El orden importa: **migra tus datos antes de invitar a nadie más**, y con el respaldo
diario (bloque G) ya activo. `migrar_datos.py` conserva los identificadores del archivo
SQLite y se niega a correr si cualquier otra cuenta ya tiene filas, porque podrían chocar.

27. **Ensayar la migración.** `datos\finanzas.db` solo se abre en modo de solo lectura,
    sobre una copia temporal: el original no se modifica ni se mueve. La base debe estar
    en la revisión `216e917fa812` de la aplicación local; si no, el script lo dice y se
    detiene. Desde la raíz de esta carpeta (el `.db` está en la carpeta de la versión
    local):

    ```bat
    set FINANZAS_URL_MIGRACION=<la de migrar_datos.py del paso 13>
    backend\.venv\Scripts\python.exe scripts\migrar_datos.py --origen <ruta a datos\finanzas.db> --correo <tu correo> --ensayar
    ```

    Hace todo, imprime los conteos por tabla y deshace la transacción. Revisa que las
    cifras sean las que esperas.

28. **Migrar de verdad.** El mismo comando sin `--ensayar`. Pide escribir `MIGRAR`.
    Es todo o nada: si los conteos del destino no cuadran con los del origen, se deshace.
    Rechaza la migración si tu cuenta ya tiene datos propios (salvo las etiquetas y la
    configuración iniciales, que reemplaza). El `.db` queda donde estaba, como copia final.

29. **Comparar al centavo con la aplicación local.** Es la prueba de que la migración
    cuadra. Necesitas la aplicación **anterior** corriendo sobre una **copia** de la base,
    nunca sobre el original.

    a. Haz la copia con la API de respaldo de SQLite (consistente aunque la aplicación
       tenga la base abierta), desde la raíz de esta carpeta:

       ```bat
       backend\.venv\Scripts\python.exe -c "import sys; sys.path.insert(0, 'scripts'); from pathlib import Path; from copia_de_datos import copiar_en_solo_lectura as c; c(Path(r'<ruta a datos\finanzas.db>'), Path(r'<carpeta temporal>\copia.db'))"
       ```

    b. En la carpeta de la versión local (rama `master`, la que tiene `scripts\run.bat`), en otra
       terminal:

       ```bat
       set FINANZAS_BASE_DATOS=<carpeta temporal>\copia.db
       set FINANZAS_PUERTO=8799
       cd backend
       .venv\Scripts\python.exe -m app
       ```

    c. Con la aplicación vieja en `http://127.0.0.1:8799`, en una terminal de esta
       carpeta:

       ```bat
       set FINANZAS_CORREO=<tu correo>
       set FINANZAS_CONTRASENA=<tu contraseña>
       backend\.venv\Scripts\python.exe scripts\comparar_migracion.py ^
           --vieja http://127.0.0.1:8799 --nueva https://gastos.ejemplo.com ^
           --desde <AAAA-MM del primer mes con datos> --hasta <AAAA-MM del último> --hoy <AAAA-MM-DD de hoy>
       ```

       La URL y la llave de Supabase las lee de `frontend\.env.produccion.local`. Termina
       con código 0 y «Se compararon N rutas; 0 difieren.» cuando todo cuadra. Si hay
       diferencias, imprime las rutas y los valores (son cifras reales de tu cuenta: corre
       esto solo en tu terminal) y **no sigas** hasta entender por qué.

    Cierra la aplicación vieja con `Ctrl+C` y borra la copia temporal.

30. **Invitar a las demás personas.** Hasta aquí, solo tú. Ahora sí, **Authentication >
    Users > Invite user** por cada persona. El retiro de `scripts\run.bat`, `scripts\instalar.bat` y
    SQLite se pospone hasta que lleves unos días usando la versión en línea, y se pide
    confirmación antes de borrarlos.

## Publicar la versión con cuentas

Esta versión convierte las cajas de ahorro en cuentas. La migración
`4a81eebd82ce` renombra `cajas_ahorro` a `cuentas` y `movimientos_ahorro` a
`movimientos_cuenta` (con `ALTER ... RENAME`, así que datos, RLS y permisos se
conservan), y la `0956627c4560` añade la columna `cuenta_id` a los movimientos. Corren
solas al publicar, pero conviene ensayarlas antes y comprobar el resultado después.

**Antes de publicar (recomendado).** Ensaya la migración sobre una copia local de un
respaldo de producción, con Docker abierto y `npx supabase start` corriendo. Es la
única prueba contra datos reales antes de las dos migraciones: síguela al pie de la
letra.

1. Consigue un volcado reciente de producción, `respaldo.dump`, como se explica en
   «Volcado de `pg_dump` de producción».
2. Carga el respaldo en una base aparte del Supabase local, `respaldo_cargado`:

   ```bat
   set FINANZAS_URL_LOCAL=postgresql://postgres:postgres@127.0.0.1:55322/postgres
   backend\.venv\Scripts\python.exe scripts\cargar_respaldo_local.py respaldo.dump
   ```

   Si ya existe de un ensayo anterior, agrega `--reemplazar` (ver «Restaurar los datos
   de una persona desde un respaldo»).
3. Anota el saldo de cada caja de ahorro en la versión actual: aportaciones más
   rendimientos menos retiros.
4. Migra esa base. `FINANZAS_URL_MIGRACIONES` apunta a `respaldo_cargado`, **no** a
   `postgres`, que es la base de las pruebas del backend:

   ```bat
   set FINANZAS_URL_MIGRACIONES=postgresql+psycopg://postgres:postgres@127.0.0.1:55322/respaldo_cargado
   cd backend
   .venv\Scripts\python.exe -m alembic upgrade head
   .venv\Scripts\python.exe -m alembic downgrade -2
   .venv\Scripts\python.exe -m alembic upgrade head
   cd ..
   ```

   El `downgrade -2` comprueba que también se revierte. Recién migrada, la copia no
   tiene nada que la revisión anterior no sepa guardar, así que debe pasar. Cierra esa
   terminal al terminar, o vuelve a fijar `FINANZAS_URL_MIGRACIONES` a la de
   [desarrollo-local.md](desarrollo-local.md) antes de correr pruebas.
5. Borra la base de ensayo y el respaldo descifrado, que tienen datos sin cifrar:

   ```bat
   docker exec supabase_db_CONTROL_GASTOS-nube psql -U postgres -c "drop database respaldo_cargado with (force)"
   del respaldo.dump
   ```

**Revertir después de usar la versión.** Las dos reversas se niegan, con «No se puede
revertir», en cuanto hay algo que la revisión anterior perdería: la `0956627c4560`, si
algún gasto, ingreso, pago, abono, plantilla, tarjeta o crédito está ligado a una
cuenta; la `4a81eebd82ce`, si hay cuentas que no son de ahorro, con saldo inicial, con
fecha o principal, o movimientos que no sean entradas, salidas o rendimientos. No
quites esos vínculos a mano para forzarla: los saldos cambiarían sin aviso.

**Después de publicar.** Entra a **Cuentas** y comprueba que el saldo de cada caja de
ahorro (ahora una cuenta de tipo Ahorro) sea el mismo que anotaste antes. Revisa también
que sus rendimientos y su historial sigan completos. Si algo no cuadra, no captures
movimientos nuevos y restaura desde el último respaldo.

## Restaurar los datos de una persona desde un respaldo

**El camino normal es la aplicación.** Cada persona entra con su cuenta y, en *Ajustes →
Respaldo → Restaurar un respaldo*, elige su archivo `.cgr` y escribe su contraseña. Se
reemplazan todos sus datos en una sola transacción; las demás cuentas no se tocan.
Funciona aunque la cuenta se haya vuelto a crear con otro UUID, o en un proyecto de
Supabase nuevo, después de migrar e invitar a la persona.

Lo que sigue es para un volcado de `pg_dump` del esquema `finanzas`, por ejemplo uno
hecho a mano como en «Volcado de `pg_dump` de producción». Todo en tu terminal, con
Docker abierto y `npx supabase start` corriendo.

1. Ten a la mano el volcado, `respaldo.dump`.
2. Si lo guardaste cifrado con `age`, descífralo con tu llave privada:

   ```bat
   age -d -i <llave privada> -o respaldo.dump respaldo-AAAA-MM-DD.dump.age
   ```

3. Cárgalo en una base aparte del Supabase local (nunca toca producción):

   ```bat
   set FINANZAS_URL_LOCAL=postgresql://postgres:postgres@127.0.0.1:55322/postgres
   backend\.venv\Scripts\python.exe scripts\cargar_respaldo_local.py respaldo.dump
   ```

   Crea la base `respaldo_cargado` (otro nombre con `--base NOMBRE`; si ya existe,
   `--reemplazar`; se niega a usar `postgres`, `template0`, `template1` ni la base de la
   conexión). Al terminar imprime, por cada cuenta que trae el respaldo, su identificador
   (UUID) y cuántas filas tiene por tabla (solo conteos, nunca contenido), y la línea
   `--origen "postgresql://postgres@127.0.0.1:55322/respaldo_cargado"`, **sin
   contraseña**. Antes de usarla en el paso siguiente, escribe la contraseña del Supabase
   local, la misma de `FINANZAS_URL_LOCAL`, entre `postgres:` y `@`, es decir
   `postgres:<contraseña>@`: con el valor de arriba queda como
   `postgresql://postgres:postgres@127.0.0.1:55322/respaldo_cargado`.
4. Restaura a la persona en producción:

   ```bat
   set FINANZAS_URL_MIGRACION=<la de restaurar_usuario.py del paso 13 de «Puesta en producción»>
   backend\.venv\Scripts\python.exe scripts\restaurar_usuario.py --origen <conexión del paso 3, con contraseña> --correo <correo de la persona>
   ```

   Muestra tabla por tabla las filas «actual → respaldo» y pide escribir
   `RESTAURAR <correo>`. **Borra** los datos actuales de esa cuenta y pone los del
   respaldo, en una sola transacción; las demás cuentas no se tocan. La cuenta debe
   existir ya en Supabase Auth. El origen debe estar en esta máquina.

   Antes de restaurar de verdad puedes agregar `--ensayar`: hace todo, imprime los
   conteos y deshace al final, sin escribir nada.

   **Si la cuenta tiene otro UUID que en el respaldo** (la borraste de **Authentication >
   Users** y la volviste a invitar, o perdiste el proyecto de Supabase y lo recreaste),
   los datos del respaldo siguen a nombre del UUID anterior y el script dice que «el
   respaldo no trae datos». Elige en la lista del paso 3 el UUID que tenía la cuenta
   (compáralo por el número de filas de cada tabla) y agrégalo:

   ```bat
   backend\.venv\Scripts\python.exe scripts\restaurar_usuario.py --origen <conexión del paso 3, con contraseña> --correo <correo de la persona> --usuario-del-respaldo <UUID del paso 3> --ensayar
   ```

   Se leen las filas de ese UUID del respaldo y se escriben a nombre de la cuenta que
   tiene el correo en el destino. Si el ensayo cuadra, repite sin `--ensayar`. Conviene
   guardar fuera de línea una tabla «correo ↔ UUID» de las cuentas (**Authentication >
   Users** muestra el UUID de cada una), porque el respaldo no la trae.
5. Borra `respaldo.dump` y la base `respaldo_cargado`: tienen datos sin cifrar.

## Volcado de `pg_dump` de producción

Solo para ensayar una migración sobre datos reales o para tener una copia completa de
todas las cuentas. Sale **en claro**: bórralo al terminar o cífralo enseguida. Con Docker
abierto, desde la raíz, en **cmd** (no en PowerShell: su `>` corrompe datos binarios):

```bat
set FINANZAS_URL_MIGRACION=<la de restaurar_usuario.py del paso 13 de «Puesta en producción»>
docker run --rm -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/raiz.crt -v "%CD%\backend\certificados\supabase-raiz.crt:/raiz.crt:ro" postgres:17 pg_dump --schema=finanzas --no-owner --no-privileges -Fc "%FINANZAS_URL_MIGRACION%" > respaldo.dump
```

La versión mayor de `pg_dump` debe coincidir con la de Postgres del proyecto (**Project
Settings > Infrastructure**); hoy es la 17. El rol `postgres` de Supabase salta RLS, así
que el volcado trae a todas las cuentas.

## Llave `age`

El respaldo de GitHub ya no existe, pero conserva tu llave privada `age` mientras tengas
archivos cifrados con ella, como `datos-sqlite-2026-12-05.tar.age`. Si la pierdes, esos
archivos quedan ilegibles.

## Equipo perdido con el desbloqueo activo

Si activaste el desbloqueo con Face ID o huella, la sesión guardada en ese equipo está
cifrada con una llave que solo se obtiene con tu rostro, tu huella o el código del
teléfono. Perder el equipo no entrega la sesión. Aun así, conviene cerrarla en el
servidor para que ningún token guardado sirva.

**Qué protege y qué no**

- La sesión cifrada no abre sin la llave de acceso. Excepción: la llave de acceso se
  sincroniza con iCloud o con Google. Quien tenga tu cuenta de Apple o de Google **y** la
  copia del almacenamiento de la app, desde otro equipo, sí podría abrirla. Por eso
  también hay que proteger esas cuentas.
- Supabase no revoca un token de acceso ya emitido hasta que vence (por omisión, una
  hora). Cerrar las sesiones corta la renovación, no el token vigente.

**Procedimiento**

1. **Entra a la aplicación desde otro equipo** con tu correo, contraseña y código de la
   app autenticadora, y cambia tu contraseña. La documentación de Supabase lista el
   cambio de contraseña entre los hechos que terminan una sesión, pero no dice con
   precisión si revoca los tokens de renovación de **todas** las sesiones. Sin
   confirmar: no te apoyes solo en este paso.
2. **El botón «Salir» de la aplicación no basta**: cierra solo la sesión de ese equipo
   (`signOut` con alcance `local`), no las de otros equipos. Supabase documenta el
   alcance `global` (el de su biblioteca por omisión) como el que termina todas las
   sesiones del usuario y destruye sus tokens de renovación, pero la aplicación no lo
   expone.
3. **Panel de Supabase.** Sin confirmar: que **Authentication > Users** ofrezca un botón
   para cerrar todas las sesiones de una persona. La documentación consultada no lo
   menciona. Abre a tu usuario ahí y revisa qué opciones muestra.
4. **API de administración.** `auth.admin.signOut` pide el token de acceso (JWT) de la
   persona, que no tendrás si perdiste el equipo, así que no sirve para este caso. Sin
   confirmar: otra vía de administración que cierre sesiones solo con el identificador del
   usuario.

   Si ninguna de las vías de los pasos 3 y 4 existe, cambia la contraseña (paso 1) y
   contacta al soporte de Supabase para pedir que cierren las sesiones de tu usuario.
5. **Como último recurso, en Supabase, Authentication > Sessions**, activa un tiempo de
   inactividad o una duración máxima de sesión. **Estas opciones exigen el plan Pro o
   superior** (lo dice la documentación de Supabase): con el plan gratuito, que es el de
   este proyecto, no existen y este paso no está disponible. Si las tienes, se aplican en
   la siguiente renovación y la sesión del equipo perdido deja de renovarse. La
   documentación advierte que no se destruyen al momento: la duración real es el plazo
   configurado más la vigencia del token de acceso.
6. **Protege tus cuentas de Apple o de Google** (cambia su contraseña y revisa sus
   dispositivos), porque de ellas depende la llave de acceso sincronizada.
7. Si el equipo aparece o compras otro, entra con contraseña y vuelve a activar el
   desbloqueo desde «Ajustes».

No escribas contraseñas, llaves ni cadenas de conexión en archivos ni en un chat durante
este procedimiento: todo se hace en las pantallas de la aplicación y de Supabase.

Fuentes consultadas:
<https://supabase.com/docs/guides/auth/signout>,
<https://supabase.com/docs/guides/auth/sessions>,
<https://supabase.com/docs/reference/javascript/auth-signout>.

## Perdí mi app autenticadora

Al entrar se pide, además de la contraseña, el código de una app autenticadora. Si perdiste
el teléfono o la app:

1. **Entra con el dispositivo de respaldo**, si diste de alta más de uno. En «Ajustes»,
   sección de verificación en dos pasos, quita el dispositivo perdido y agrega uno nuevo.
2. **Si no hay otro dispositivo**, en el panel de Supabase ve a **Authentication > Users**,
   abre a la persona y borra su factor de verificación.
3. **Entra de nuevo.** La aplicación pide dar de alta una app autenticadora, como la primera
   vez. Sus datos no se tocan.

## MCP: conectar una app (`gastos-mcp`)

El servidor MCP es un Worker aparte, `gastos-mcp`, en `https://<FINANZAS_DOMINIO_MCP>/mcp`
(guía de uso en [mcp.md](mcp.md); diseño en
`docs/superpowers/specs/2026-12-15-mcp-control-de-gastos-design.md`). No tiene contenedor: cada
herramienta firma un token interno de 60 s y llama al Worker `control-gastos` por Service Binding.
`scripts\desplegar.py` corre sus pruebas y lo publica **después** de la app, con
`nube-mcp\wrangler.produccion.jsonc` más su dominio (ver «Producción»). Con `--entorno ensayo` no lo publica (no hay configuración
de ensayo y se publicaría el de producción): imprime «gastos-mcp solo se publica en producción».
Por lo mismo, `nube\wrangler.jsonc` (ensayo) no enlaza `MCP`: el ensayo en Cloudflare responde 503
en las rutas de conexiones en lugar de llamar al MCP de producción. Para ensayar el MCP en tu equipo,
ver «En local» → «Con el servidor MCP».

Secretos y valores (ninguno va en el repositorio, el frontend ni el chat):

| Nombre | Dónde | Qué es |
|---|---|---|
| `OAUTH_KV` | `nube-mcp\wrangler.produccion.jsonc` (`kv_namespaces`) | Clientes, grants y solicitudes de autorización. El id sustituye a `PENDIENTE-id-del-KV-OAUTH_KV` |
| `MCP_INTERNO` | secreto de `control-gastos` y de `gastos-mcp` | Secreto compartido del Service Binding (`X-Gastos-Interno`); sin él `/interno/*` responde 404. Mismo valor en los dos |
| `LLAVE_PRIVADA_INTERNA` | secreto de `gastos-mcp` | JWK privada Ed25519 con la que se firma el token interno |
| `FINANZAS_DOMINIO_APP`, `FINANZAS_DOMINIO_MCP` | `frontend\.env.produccion.local` | Dominios de la app y del MCP. No son secretos, pero no se versionan. `scripts\desplegar.py` arma con ellos `routes`, `URL_APP`, `URL_MCP` y `VITE_URL_MCP` |
| `FINANZAS_LLAVE_PUBLICA_MCP` | `vars` de `nube\wrangler.produccion.jsonc` | JWK pública. No es secreta; el Worker de la app la pasa al contenedor. Vacía, todo token interno da 401 |

### Pasos del dueño, una sola vez

Nada se publica sin que lo pidas en ese momento. Desde la raíz del proyecto:

1. **Crear el KV.** En `nube-mcp`:

   ```bat
   cd nube-mcp
   npx wrangler kv namespace create gastos-mcp-oauth -c wrangler.produccion.jsonc
   ```

   Copia el `id` que imprime y pégalo en `kv_namespaces` de
   `nube-mcp\wrangler.produccion.jsonc`, en lugar de `PENDIENTE-id-del-KV-OAUTH_KV`. Haz commit
   (el id no es secreto).
2. **Primera publicación de `gastos-mcp`, a mano.** `control-gastos` lo enlaza por Service Binding
   y `wrangler secret put` necesita que el Worker exista:

   ```bat
   cd nube-mcp
   npx wrangler deploy -c wrangler.produccion.jsonc
   ```

   Esta publicación manual **no** crea el dominio: el archivo versionado no trae `routes` y deja
   `URL_APP` y `URL_MCP` vacías. Solo crea el Worker; el dominio, con sus URLs, lo pone
   `scripts\desplegar.py` en el paso 6. Mientras tanto no atiende nada útil.
3. **Generar el par de llaves.** El script imprime solo la JWK **pública** y entrega la privada por
   tubería a `wrangler secret put LLAVE_PRIVADA_INTERNA`, sin archivo ni pantalla:

   ```bat
   node scripts\generar_llave_mcp.mjs
   ```

   Si Wrangler falla, el script avisa y no debes usar la pública que imprima. Guarda la pública en
   un lugar temporal; no la privada, que no existe fuera de Cloudflare.
4. **`MCP_INTERNO` en los dos Workers**, con el mismo valor y sin verlo:

   ```bat
   node -e "const {execSync:e}=require('child_process');const s=require('crypto').randomBytes(32).toString('hex');for(const d of ['nube','nube-mcp'])e('npx wrangler secret put MCP_INTERNO -c wrangler.produccion.jsonc',{cwd:d,input:s,stdio:['pipe','inherit','inherit']})"
   ```
5. **La JWK pública en `vars`.** Pégala como valor de `FINANZAS_LLAVE_PUBLICA_MCP` en
   `nube\wrangler.produccion.jsonc` (entre comillas, el JSON escapado) y haz commit. El contenedor la
   recibe de ese Worker; `gastos-mcp` no la necesita.
6. **Publicar la app y el MCP juntos:**

   ```bat
   backend\.venv\Scripts\python.exe scripts\desplegar.py --entorno produccion
   ```

   El script se niega antes de publicar nada si el árbol tiene cambios sin commit, si la rama no es
   `nube` ni `master`, si `nube-mcp\wrangler.produccion.jsonc` aún dice `PENDIENTE` (paso 1) o si
   `FINANZAS_LLAVE_PUBLICA_MCP` está vacía en `nube\wrangler.produccion.jsonc` (paso 5), y también si
   faltan `FINANZAS_DOMINIO_APP` o `FINANZAS_DOMINIO_MCP` en `frontend\.env.produccion.local`. Antes de
   publicar, lleva el trabajo a una de esas ramas.
7. **Comprobar Access** (con tus dominios en lugar de los de ejemplo). `mcp-gastos.ejemplo.com` **no** debe estar detrás de Cloudflare Access (lo
   llaman las apps de IA desde internet); `gastos.ejemplo.com/conectar` **sí**:

   ```bat
   curl -s -o NUL -w "%{http_code}\n" https://mcp-gastos.ejemplo.com/.well-known/oauth-protected-resource/mcp
   curl -s -o NUL -w "%{http_code} %{redirect_url}\n" https://gastos.ejemplo.com/conectar
   curl -s -i -X POST https://mcp-gastos.ejemplo.com/mcp
   ```

   La primera debe dar `200`, la segunda `302` hacia `cloudflareaccess.com` y la tercera `401` con
   `WWW-Authenticate`. Si la primera da `302`, Access cubre el dominio del MCP: ninguna IA podrá
   conectarse; revisa la aplicación de Access en Zero Trust.
8. **Conectar Claude** con [mcp.md](mcp.md) y probar con una lectura (`gasto_del_mes`).
9. **Revisar el consumo tras publicar** (y al día siguiente, con algo de uso):
   - **CPU p99 de `gastos-mcp`** en **Workers & Pages > gastos-mcp > Metrics**. El tope es
     `limits.cpu_ms = 50`: si el p99 se acerca, las peticiones empezarán a cortarse con error, y
     subir el tope cuesta dinero (regla 8 de `CLAUDE.md`); revisa qué herramienta lo causa antes.
   - **Clientes registrados en el KV.** Cada app que se registra deja una llave `client:<id>` (es
     el prefijo de `@cloudflare/workers-oauth-provider`). Cuéntalas desde `nube-mcp`:

     ```bat
     npx wrangler kv key list --binding OAUTH_KV --prefix client: --remote -c wrangler.produccion.jsonc | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).length))"
     ```

     Con un solo usuario deberían ser pocas (una por app que conectaste). Muchas más indican
     registros automáticos de alguien más: el registro es abierto, pero sin consentimiento no da
     acceso; revisa el límite por IP de `/registro` (`LIMITE_IP_AUTORIZAR`).

Para rotar las llaves se repite el paso 3 y el 5 y se vuelve a publicar (paso 6, desde `nube` o
`master`). Las conexiones existentes siguen valiendo porque la llave solo firma el token interno de
60 s, **pero** el `secret put` del paso 3 cambia la privada de `gastos-mcp` al instante, y la app
sigue verificando con la pública anterior hasta que se publica la nueva: en esa ventana toda
herramienta responde 401 y el cliente pide reconectar. Haz los pasos 3, 5 y 6 seguidos, sin pausas
y en un momento sin uso.

### Costos y revisión

`gastos-mcp` cumple la regla 8: sin contenedor, `limits.cpu_ms = 50`, `observability.enabled = false`,
`workers_dev = false`, `preview_urls = false`. Solo las llamadas a herramientas despiertan el
contenedor de la app. En la revisión mensual agrega **Workers & Pages > gastos-mcp > Metrics** (con
el CPU p99) y el uso del KV, con el número de clientes registrados (paso 9 de arriba).

## Revisión mensual del uso

Cloudflare no ofrece alerta de gasto para Workers ni para Containers, así que la
vigilancia es manual. Una vez al mes, y después de cualquier cambio de configuración:

1. **Cloudflare.** En el panel, **Manage account > Billing** (uso y facturación del
   mes) y **Workers & Pages > control-gastos > Metrics** (peticiones y CPU). La
   estimación para 3 personas es de unos **$7 USD al mes**: los $5 del plan más un
   excedente pequeño de memoria y disco del contenedor. Si ves mucho más, mira las
   horas de contenedor encendido: debería apagarse a los 3 minutos sin peticiones.
   Comprueba que sigue habiendo **una sola** instancia con `npx wrangler containers list`
   desde `nube`.
2. **Supabase.** En **Organization > Usage**: tamaño de la base (el plan gratuito
   incluye 500 MB), usuarios activos y salida de datos. Y que el proyecto no esté
   pausado.
3. **Resend.** Cuántos correos se enviaron contra el límite de tu plan.
4. **Respaldo.** Que tengas un respaldo de la aplicación de los últimos días, guardado
   fuera del equipo. El plan gratuito de Supabase pausa el proyecto tras una semana sin
   actividad: si el panel dice que está pausado, pulsa **Restore project**.
5. **Tarifa de registros.** El 1 de diciembre de 2026 cambia la de Cloudflare: revisa,
   en el primer mes después de esa fecha, que el cobro no incluya registros (paso 19).
