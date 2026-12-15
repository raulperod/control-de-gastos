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
   cd nube
   node scripts\sembrar.ts
   node scripts\medir.ts
   ```

   `sembrar.ts` se niega a correr si la cuenta ya tiene gastos. Los límites del contenedor
   son los de `standard-1` (1/2 vCPU, 4 GiB), el tamaño de producción.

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
| Wrangler (`-c`) | `nube\wrangler.jsonc` | `nube\wrangler.produccion.jsonc` |
| Dirección | `workers.dev` | `gastos.raulperod.com` (dominio propio, sin `workers.dev`) |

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

Lista de pasos para quien monta la aplicación en `https://gastos.raulperod.com`. Se hace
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
   dueño, en orden», arriba) y el dominio `raulperod.com` administrado en esa cuenta;
   Supabase; Resend; y GitHub con un repositorio **privado** para este proyecto.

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
   - **Site URL**: `https://gastos.raulperod.com`. A esta dirección llegan las
     invitaciones enviadas desde el panel.
   - **Redirect URLs**: `https://gastos.raulperod.com/definir-contrasena`. Si vas a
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
   `<dominio>` (`raulperod.com`), región `us-east-1` (la de Resend, independiente de la base), Return-Path `send` y **sin**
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

    El logotipo de los correos es `https://gastos.raulperod.com/marca-correo.png`
    (sale de `frontend\public`): pega las plantillas después de publicar, o el correo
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
    algunos proyectos empieza con `aws-1`). Necesitas cuatro, según quién las lea:

    | Para | Variable | Forma |
    |---|---|---|
    | Migraciones y `desplegar.py` | `FINANZAS_URL_MIGRACIONES_PRODUCCION` (y `FINANZAS_URL_MIGRACIONES` para `alembic`) | `postgresql+psycopg://postgres.<ref>:<contraseña de la base>@<servidor>:5432/postgres` |
    | La aplicación (secreto del Worker) | `FINANZAS_URL_BASE_DATOS` | `postgresql+psycopg://api_finanzas.<ref>:<contraseña A>@<servidor>:5432/postgres` |
    | `migrar_datos.py` y `restaurar_usuario.py` | `FINANZAS_URL_MIGRACION` (sin la **S** final) | `postgresql://postgres.<ref>:<contraseña de la base>@<servidor>:5432/postgres` |
    | El respaldo (secreto de GitHub) | `FINANZAS_URL_RESPALDO` | `postgresql://respaldo_finanzas.<ref>:<contraseña B>@<servidor>:5432/postgres` |

    Dos detalles. `FINANZAS_URL_MIGRACIONES` (con S) y `FINANZAS_URL_MIGRACION` (sin S)
    son variables distintas, de herramientas distintas. Y SQLAlchemy lleva
    `postgresql+psycopg://`, mientras que `psycopg`, `psql` y `pg_dump` llevan
    `postgresql://`. Si una contraseña tiene `@`, `:`, `/`, `?`, `#` o `%` hay que
    codificarla en la URL; es más fácil generarla solo con letras y números.

    `<contraseña A>` y `<contraseña B>` se crean en el paso 15.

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
    - `FINANZAS_URL_RESPALDO`: una URL `postgresql://` **sin ningún parámetro** después
      de `?`. El flujo escribe la raíz y fija `PGSSLMODE=verify-full`, y se detiene si la
      cadena trae parámetros, porque cualquiera de ellos ganaría sobre esas variables.

    Cuando Supabase renueve su raíz, reemplaza el archivo y la copia que trae
    `.github\workflows\respaldo.yml`; una prueba exige que coincidan y otra fija su huella.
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
    crea el segundo, que solo puede leer. Volver a correrla no hace nada.

15. **Contraseña y `login` para los dos roles.** En Supabase, **SQL Editor**, pega y
    ejecuta, con dos contraseñas **distintas entre sí y distintas de la de la base**,
    largas (24 caracteres o más) y generadas por un administrador de contraseñas:

    ```sql
    alter role api_finanzas login password '<contraseña A>';
    alter role respaldo_finanzas login password '<contraseña B>';
    ```

    Sin comillas simples dentro de la contraseña. Con ellas armas las cadenas del paso 13.

### E. Cloudflare

16. **Llaves de la interfaz.** Crea `frontend\.env.produccion.local` (git lo ignora) con
    dos líneas:

    ```
    VITE_SUPABASE_URL=<URL>
    VITE_SUPABASE_PUBLISHABLE_KEY=<llave publicable>
    ```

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

18. **Dominio.** El dominio propio se crea al publicar (`custom_domain` en
    `nube\wrangler.produccion.jsonc`; `workers_dev` está en `false`, así que no existe
    dirección de `workers.dev`). Antes, en **DNS** de `raulperod.com`, comprueba que no
    exista ya un registro llamado `gastos`: si lo hay, el despliegue falla por conflicto.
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
    curl -i https://gastos.raulperod.com/api/dashboard
    ```

    Debe responder `401` con «Inicia sesión para continuar.». Si el certificado aún no
    está listo, espera unos minutos. En el navegador, `https://gastos.raulperod.com`
    muestra la pantalla de inicio de sesión.

    Con Cloudflare Access activo (abajo), esa misma comprobación responde `302` hacia la
    pantalla de Access: es lo esperado. El `401` solo se ve después de pasar Access.

20b. **Cloudflare Access (capa previa a la app).** Desde noviembre de 2026,
    `gastos.raulperod.com` está detrás de una aplicación de **Cloudflare Zero Trust →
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

### G. Respaldos diarios en GitHub

Este bloque va **antes** de migrar tus datos: los datos reales no deben existir un solo
día sin respaldo.

22. **Llave `age` poscuántica.** En tu equipo, con `age` **1.4.0 o posterior** (descárgalo
    de su página de versiones en GitHub; `age --version` lo dice). Desde la 1.4,
    `age-keygen` genera por omisión una llave híbrida ML-KEM-768 + X25519; con la 1.3
    hay que pedirla con `age-keygen -pq`:

    ```bat
    age-keygen -o llave-age.txt
    ```

    Imprime `Public key: age1pq1...`, una línea larga (unos dos mil caracteres). Si
    empieza con `age1` sin `pq1`, es una llave X25519 sola: el flujo de respaldo se niega
    a usarla, porque lo cifrado con ella podría descifrarse en el futuro con una
    computadora cuántica. **Solo la llave pública sale de tu equipo.** El
    archivo `llave-age.txt` es la privada: guárdala fuera de línea (administrador de
    contraseñas, o impresa en papel) y bórrala de carpetas sincronizadas y de Descargas.
    **Si la pierdes, todos los respaldos quedan ilegibles.** Nunca la pegues en el
    repositorio, en un chat ni en GitHub.

23. **Repositorio privado, secreto y variables.** El repositorio ya existe
    (`github.com/raulperod/ControlDeGastos`). Primero comprueba que sea **privado**:
    **Settings > General**, al final, **Danger Zone > Change repository visibility**
    debe decir que hoy es privado. Si es público, cámbialo antes de guardar nada.
    Después, en **Settings > Secrets and variables > Actions**:

    | Dónde | Nombre | Valor |
    |---|---|---|
    | **Secrets** | `FINANZAS_URL_RESPALDO` | la cadena de respaldo del paso 13 |
    | **Variables** | `LLAVE_PUBLICA_AGE` | `age1pq1...`, la pública del paso 22 |
    | **Variables** | `FINANZAS_SUPABASE_URL` | `<URL>`, sin `/` final |
    | **Variables** | `FINANZAS_SUPABASE_CLAVE_PUBLICABLE` | la llave `sb_publishable_...` |

    Las tres variables son públicas por diseño (la llave publicable viaja en la
    interfaz); solo la cadena de conexión es secreta.

24. **Activar el flujo en `master` y hacer el primer respaldo.** La programación diaria
    de `.github\workflows\respaldo.yml` (09:17 UTC, las 3:17 am de México) y el botón
    **Run workflow** solo existen cuando el archivo está en la rama por omisión,
    `master`. No hace falta fusionar toda la rama `nube`: el flujo no usa
    `actions/checkout` ni ningún otro archivo de la rama, así que basta un commit en
    `master` que agregue **solo** ese archivo. Eso no cambia la aplicación local de
    `master` (`scripts\run.bat` sigue igual). **Es un cambio en `master` y un `push`: hazlo solo
    con tu aprobación explícita.** Desde la carpeta de la versión local (rama `master`,
    árbol limpio):

    ```bat
    git checkout nube -- .github/workflows/respaldo.yml
    git commit -m "Respaldo diario de la nube"
    git push
    ```

    Después, en **Actions > Respaldo diario > Run workflow** (`workflow_dispatch`), corre
    uno a mano. Debe terminar en verde y dejar el artefacto `respaldo-finanzas` con
    `respaldo-AAAA-MM-DD.dump.age` (se conserva 30 días). El trabajo falla a propósito si
    el rol de respaldo no ve filas o si el archivo sale de menos de 4096 bytes: por eso
    este paso va **después** de invitarte (paso 21), cuando la cuenta ya tiene las
    etiquetas iniciales, y antes de migrar. Así, desde el primer día hay respaldo.

25. **Probar la llave una vez.** Descarga el artefacto, descomprime el `.zip` y descifra:

    ```bat
    age -d -i llave-age.txt -o respaldo.dump respaldo-AAAA-MM-DD.dump.age
    ```

    Usa `-o`, no `>`: en PowerShell 5.1 la redirección `>` recodifica la salida binaria y
    corrompe el volcado. Debe crear un `respaldo.dump` de varios KB sin errores. Es la única prueba de que
    guardaste la llave correcta: hazla el primer día, no el día que necesites el
    respaldo. Este es el simulacro de descifrado: hazlo **antes** de migrar tus datos. Borra `respaldo.dump` al terminar: tiene tus datos sin cifrar.

26. **Revisar cada mes que sigan apareciendo respaldos.** GitHub desactiva las
    ejecuciones programadas de un repositorio **público** tras 60 días sin actividad. Con
    el repositorio privado no debería pasar, pero comprobarlo cada mes no cuesta nada. En **Actions**, la lista debe mostrar
    una ejecución diaria en verde. Si ves un aviso de que el workflow está desactivado,
    vuelve a activarlo desde esa pantalla.

    **Pausa de Supabase.** El plan gratuito pausa el proyecto tras una semana sin
    actividad. El mismo trabajo consulta la base y Auth cada día, como precaución para que no
    se pause, pero no se ha verificado qué cuenta Supabase como actividad. Si algún día el panel
    dice que el proyecto está pausado, pulsa **Restore project**.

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
           --vieja http://127.0.0.1:8799 --nueva https://gastos.raulperod.com ^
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

1. Descarga el artefacto `respaldo-finanzas` más reciente de **Actions > Respaldo
   diario**, descomprime el `.zip` y descifra con tu llave privada:

   ```bat
   age -d -i <llave privada> -o respaldo.dump respaldo-AAAA-MM-DD.dump.age
   ```

   La llave privada se queda donde la guardas siempre: no la copies al repositorio.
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

Para recuperar a **una** cuenta sin tocar a las demás. Todo en tu terminal, con Docker
abierto y `npx supabase start` corriendo.

1. Descarga el artefacto `respaldo-finanzas` de **Actions > Respaldo diario** (elige la
   ejecución con la fecha que quieras) y descomprime el `.zip`.
2. Descifra con tu llave privada:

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

## Cambiar a la llave `age` poscuántica

Los respaldos de antes de diciembre de 2026 se cifraron para una llave X25519 sola
(`age1...`). Desde la versión 1.4.0, el autor de `age` advierte que esas llaves ya no
bastan para guardar algo muchos años: quien copie hoy un respaldo podría descifrarlo
cuando exista una computadora cuántica capaz. Las llaves nuevas (`age1pq1...`) son
híbridas ML-KEM-768 + X25519.

El flujo de respaldo se niega a cifrar para una llave sin `pq1`. Por eso la variable
cambia **antes** de que el flujo nuevo llegue a `master`; si no, el respaldo de esa
noche falla, a propósito y avisando.

1. **Generar la llave nueva** como en el paso 22, con `age` 1.4.0 o posterior, en otro
   archivo (por ejemplo `llave-age-pq.txt`). Guárdala igual que la anterior: fuera de
   línea, nunca en el repositorio ni en un chat.
2. **Cambiar la variable.** GitHub, **Settings > Secrets and variables > Actions >
   Variables**: `LLAVE_PUBLICA_AGE` = la línea `age1pq1...`. Es pública por diseño.
3. **Subir el flujo nuevo a `master`** (push) y correr **Actions > Respaldo diario > Run
   workflow**. Debe terminar en verde y mostrar `age --version` 1.4.0.
4. **Probar la llave nueva** como en el paso 25, con `llave-age-pq.txt`. Tu `age` local
   debe ser 1.3 o posterior para leer el formato nuevo.
5. **Conservar la llave anterior** mientras existan respaldos viejos que quieras poder
   abrir: los artefactos de GitHub vencen solos a los 30 días. Después puedes borrarla.
6. **Copias de respaldos viejos fuera de GitHub** (descargadas a tu equipo o a otro
   disco): siguen cifradas para la llave anterior. Vuelve a cifrarlas para la nueva o
   bórralas. Para volver a cifrar sin dejar el respaldo en claro en el disco, encadena
   los dos `age` en **cmd** (no en PowerShell: su `|` y su `>` corrompen datos binarios):

   ```bat
   age -d -i llave-age.txt respaldo-AAAA-MM-DD.dump.age | age -r <age1pq1...> -o respaldo-AAAA-MM-DD.pq.dump.age
   age -d -i llave-age-pq.txt -o NUL respaldo-AAAA-MM-DD.pq.dump.age && echo se descifra
   ```

   Cuando la segunda línea diga `se descifra`, **borra el original** `.dump.age`, y
   también sus copias en carpetas sincronizadas o en otros discos. Mientras exista,
   sigue siendo lo que alguien podría descifrar en el futuro, aunque ya no tengas la
   llave vieja.

Si el orden se invierte (el flujo viejo, con el `age` 1.1.1 de apt, recibe una llave
`age1pq1...`), el respaldo también falla, pero con un error poco claro de `age` sobre el
destinatario. No es otra avería: sube el flujo nuevo.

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
4. **GitHub.** Que haya un respaldo cifrado por cada día reciente (paso 26). Y que la
   versión mayor de PostgreSQL de tu proyecto de Supabase (**Project Settings > Infrastructure**)
   siga siendo la 17, que es la de `postgresql-client-17` en el flujo: si Supabase la sube,
   `pg_dump` 17 se niega y el respaldo falla todos los días.
5. **Tarifa de registros.** El 1 de diciembre de 2026 cambia la de Cloudflare: revisa,
   en el primer mes después de esa fecha, que el cobro no incluya registros (paso 19).
