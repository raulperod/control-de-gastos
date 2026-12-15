# Despliegue en Cloudflare y Supabase — diseño

Fecha: 4 de noviembre de 2026; revisado el 5 de noviembre tras la fase 0.
Estado: **pendiente de revisión** (revisión 2).

## 1. Objetivo y decisiones tomadas

Llevar Control de Gastos de una aplicación local de un solo usuario (FastAPI + SQLite en
`127.0.0.1`) a una aplicación en internet para **varias personas, cada una con sus
propias finanzas separadas**.

| Tema | Decisión |
|---|---|
| Uso | Varios usuarios, cada uno con sus finanzas aisladas |
| Altas | Solo por invitación; sin registro público |
| Versión local | Se reemplaza; ya no se usa `run.bat` en el día a día |
| Presupuesto | **Workers Paid: $5 USD al mes más uso**; Supabase en plan gratuito |
| Backend | **Se conserva el FastAPI actual** y corre en Cloudflare Containers |
| Correo | Proveedor SMTP gratuito (Resend) conectado a Supabase Auth |
| Pruebas locales | Supabase local (CLI de Supabase, en Docker) |

### Por qué cambió el diseño

La revisión 1 reescribía el backend en TypeScript sobre un Worker gratuito. La fase 0
(`docs/superpowers/informes/2026-11-04-fase-0-cpu.md`) midió que el Panel no cabe en los
10 ms de CPU del plan gratuito, ni cargando solo 14 meses (p99 de unos 37 ms en
Cloudflare). El dueño eligió pagar Workers Paid y conservar el backend en Python, que
ya tiene 574 pruebas, en vez de reescribirlo.

### Hechos verificados en las páginas oficiales (4 y 5 de noviembre de 2026)

- Workers Paid: desde $5 USD al mes; incluye 10 millones de peticiones y, para
  Containers, 25 GiB-hora de memoria, 375 minutos de vCPU y 200 GB-hora de disco al mes.
  Excedentes: $0.0000025 por GiB-segundo, $0.000020 por vCPU-segundo y $0.00000007 por
  GB-segundo; 1 TB de salida incluido en Norteamérica.
- Containers: un Worker recibe las peticiones y las pasa a un contenedor, que es un
  Durable Object. La imagen se construye con Docker en el equipo al publicar. El
  contenedor cobra solo mientras está encendido y se duerme tras `sleepAfter`. El arranque
  en frío «suele estar entre 1 y 3 segundos». El disco es efímero. Por omisión el
  contenedor tiene salida a internet. Tamaños: `lite` (1/16 vCPU, 256 MiB) y `basic`
  (1/4 vCPU, 1 GiB), entre otros.
- **No hay tope de gasto documentado** para Workers Paid ni Containers.
- Supabase Free: 500 MB de base, 50,000 usuarios activos al mes, dos proyectos, **se pausa
  tras una semana de inactividad** y **no incluye respaldos automáticos**.
- El correo de fábrica de Supabase solo envía a miembros del equipo del proyecto (2 por
  hora): para invitar a otras personas hace falta SMTP propio.
- Supabase publica sus llaves de firma en `/auth/v1/.well-known/jwks.json`.

### Pendiente de verificar antes de depender de ello

| Qué | Cuándo |
|---|---|
| Si el contenedor alcanza Supabase por la conexión directa (solo IPv6 en el plan gratuito) o hay que usar el *pooler* (IPv4) | Fase 3 |
| Si `lite` (256 MiB) basta para FastAPI, o hace falta `basic` | Fase 3 |
| Qué cuenta Supabase como actividad para no pausar el proyecto | Fase 4 |
| Límites actuales del plan gratuito de Resend | Fase 4 |

## 2. Arquitectura

```
Navegador ──► Worker de Cloudflare (tu subdominio)
               ├─ /        → frontend compilado (archivos estáticos; no despierta al contenedor)
               └─ /api/*   → verifica la sesión; sin sesión válida responde 401 ahí mismo
                              │
                              ▼
                         Contenedor (una instancia): FastAPI actual
                              │  verifica la sesión otra vez y fija la identidad
                              ▼
                         Supabase Postgres (esquema finanzas, con RLS)

GitHub Actions, una vez al día: respaldo cifrado + consulta que evita la pausa
```

- El Worker sirve la interfaz y el contenedor la API en el mismo origen: sin CORS, y
  `frontend/src/api/cliente.ts` sigue llamando a `/api`.
- El Worker rechaza las peticiones sin sesión válida **antes** de despertar al
  contenedor: así una URL encontrada por alguien no genera horas de contenedor.
- `backend/` sigue siendo el producto. Cambia la base (Postgres), se agregan usuarios y
  sesión, y se retira lo que solo tenía sentido en local.

### Control del gasto

Cloudflare cobra el contenedor por el **tamaño contratado** mientras está encendido, no
por lo que use; la interfaz como archivos estáticos es gratis y no ejecuta el Worker. El
costo depende de cuántas horas está encendido el contenedor y de qué tamaño es. Sin un
tope de gasto documentado, estas reglas son obligatorias:

1. **Tamaño `standard-1`** (1/2 vCPU, 4 GiB, 8 GB de disco), elegido en la fase 3: es el
   único que dejó el p95 del Panel bajo 1 s (950 ms; `basic`, 1,200 ms). Lo incluido
   cubre unas 6 horas encendido al mes; el excedente de memoria cuesta unos $0.036 USD
   por hora encendido. Mediciones en
   `docs/superpowers/informes/2026-11-05-consultas-por-pantalla.md`.
2. **`sleepAfter = "3m"`**: el contenedor se apaga a los 3 minutos sin peticiones.
3. **Nada despierta al contenedor sin necesidad**:
   - la interfaz se sirve como archivos estáticos;
   - el Worker responde por sí mismo las peticiones sin sesión (401) y `/api/estado`;
   - entrar, salir, renovar el token y recuperar la contraseña van directo a Supabase;
   - no hay monitores externos contra la app; el respaldo se conecta directo a Supabase;
   - el frontend conserva `refetchOnWindowFocus: false`, `staleTime` de 30 s y ninguna
     consulta periódica.
4. **Arranque rápido**: las migraciones se aplican al publicar, no al arrancar el
   contenedor; la imagen es `python:3.12-slim` sin dependencias de pruebas; un solo
   proceso de uvicorn sin recarga; `openpyxl` se importa solo al exportar.
5. **Una sola instancia**: `max_instances = 1` y una instancia con nombre fijo. uvicorn
   cierra en cuanto recibe SIGTERM, para que una publicación no deje dos contenedores
   encendidos hasta 15 minutos.
6. **Registros mínimos**: el contenedor solo registra advertencias y errores, sin
   registro de accesos. El cambio de tarifa de registros del 1 de diciembre de 2026 se
   verifica antes de la fase 3.
7. **Pruebas sin consumir cuota**: desarrollo con `wrangler dev` sobre Docker local; el
   despliegue de ensayo se borra o se apaga al terminar de validar.
8. **Tope de CPU del Worker**: `limits.cpu_ms = 50`, para que un error del propio Worker
   se corte en vez de cobrar.
9. **Revisión mensual** del uso en el panel de Cloudflare: no hay alerta de gasto
   disponible para Workers.

Lo que no se hace, a propósito:

- Guardar respuestas de la API en la caché de Cloudflare: son datos de cada usuario y un
  error de configuración mostraría datos ajenos.
- Mantener el contenedor siempre encendido: unos 730 horas al mes, por evitar 1 a 3 s.

Estimación con 3 personas (unas 60 horas encendido al mes en `standard-1`): unos
**$7 USD al mes**, los $5 del plan más unos $2 de memoria y disco excedentes.

## 3. Datos de varios usuarios

### Dueño en cada tabla

Todas las tablas llevan `usuario_id uuid not null`, referencia a `auth.users(id)` con
`on delete cascade`, **incluidas las hijas**:

- Principales: `etiquetas`, `tarjetas`, `configuracion`, `gastos`, `ingresos`,
  `ingresos_recurrentes`, `gastos_recurrentes`, `compras_msi`, `pagos_tarjeta`,
  `creditos`, `presupuestos`, `metas_ahorro`, `cajas_ahorro`.
- Hijas: `mensualidades_msi`, `pagos_credito`, `aportaciones_meta`,
  `movimientos_ahorro`, `gasto_etiqueta`, `compra_msi_etiqueta`.

### Referencias que incluyen al dueño

Cada tabla tiene una clave única `(id, usuario_id)` y las claves foráneas apuntan al par.
Ejemplo: `gastos(tarjeta_id, usuario_id) → tarjetas(id, usuario_id)`. Postgres no aplica
RLS al revisar claves foráneas, así que esto es lo que impide que un registro de un
usuario quede ligado a uno de otro.

### Unicidad por usuario

- `etiquetas(usuario_id, nombre)`, `tarjetas(usuario_id, alias)`,
  `cajas_ahorro(usuario_id, nombre)`.
- `presupuestos(usuario_id, etiqueta_id, anio, mes)`.
- `configuracion`: una fila por usuario, con `usuario_id` como clave primaria.
- Se conservan las demás restricciones (`uq_mensualidad_por_compra`,
  `uq_pago_por_credito`) y **todos** los `CHECK` actuales.

### Tipos

- Montos en `bigint` (un hipotecario puede superar el tope de un `integer` en centavos).
- Fechas en `date`; marcas de auditoría en `timestamptz`.

### Tres capas de aislamiento

1. **Servicios**: toda consulta filtra por el `usuario_id` de la sesión. Los servicios lo
   reciben como parámetro, igual que hoy reciben `hoy`.
2. **RLS**: cada tabla tiene RLS activado y la política
   `usuario_id = (select auth.uid())` en `using` y `with check`. FastAPI se conecta con
   el rol `api_finanzas`, **sin** `BYPASSRLS`, y cada petición corre en una transacción
   que fija la identidad:
   `select set_config('request.jwt.claims', '{"sub":"<uuid>","role":"authenticated"}', true)`.
   Una consulta sin filtro devuelve cero filas, no datos ajenos.
3. **Esquema no publicado**: las tablas viven en el esquema `finanzas`, que no se agrega a
   los esquemas expuestos de la API de Supabase. La llave pública del navegador no
   alcanza esas tablas, y el rol anónimo no tiene permisos.

### Datos iniciales de cada cuenta

Un disparador sobre `auth.users` (después de insertar), con `search_path` fijo, crea las
10 etiquetas iniciales y la fila de `configuracion` del usuario nuevo. Reemplaza a
`sembrar_datos_iniciales`.

### Pruebas de aislamiento (condición para cerrar la fase 1)

Con dos usuarios ficticios, A y B:

- A no ve ninguna fila de B en ningún endpoint ni en ninguna tabla.
- Un `update` o `delete` de A sobre identificadores de B no afecta nada y responde 404.
- A no puede ligar un gasto suyo a una tarjeta de B.
- Sin sesión, toda ruta de `/api` responde 401.
- Toda tabla de `finanzas` tiene RLS activado (se lee del catálogo de Postgres).

## 4. Inicio de sesión e invitaciones

- Registro público desactivado en Supabase Auth. Las cuentas se crean desde el panel de
  Supabase («Invite user»); la app no tiene pantalla de administración.
- Correo por Resend (SMTP) con un dominio verificado en Cloudflare: invitaciones y
  recuperación de contraseña.
- Flujo de invitación: el enlace lleva a «Define tu contraseña»; al guardarla, la persona
  entra.
- El frontend usa `supabase-js` **solo para la sesión**. Los datos pasan por `/api` con
  `Authorization: Bearer <token>`.
- El token se verifica dos veces con las llaves públicas del JWKS (firma, `exp`, `iss` y
  `aud = authenticated`):
  - en el Worker, con `jose`, para no despertar al contenedor sin sesión;
  - en FastAPI, con PyJWT, como dependencia de cada ruta, porque es la que fija
    `usuario_id`.
- Respuesta 401 ante un token ausente, vencido o inválido, con mensaje en español.
- Fuera de alcance: verificación en dos pasos, inicio con Google, administración de
  usuarios en la app.

## 5. Cambios en el backend

### De SQLite a Postgres

- Driver `psycopg` 3; `config.url_base_datos` lee la cadena de conexión de una variable
  de entorno.
- Se quitan los `PRAGMA` de `base_datos.py`.
- `func.strftime("%Y-%m", …)` en `consultas.py` pasa a `to_char(…, 'YYYY-MM')`.
- Las migraciones de Alembic se reinician con una **migración base para Postgres** con
  el esquema multiusuario completo, RLS, el rol, el disparador y el esquema `finanzas`.
  Las 6 migraciones de SQLite quedan en el historial de git, no en la carpeta activa.

### Usuarios

- Dependencia `usuario_actual` en `rutas/dependencias.py`: verifica el token, abre la
  transacción con la identidad (sección 3) y entrega el `usuario_id`.
- Los servicios reciben `usuario_id` y lo usan en cada consulta y en cada alta.
- Las pruebas existentes pasan a correr contra Supabase local con un usuario ficticio
  fijo; se agregan las de aislamiento.

### Reglas que se conservan o se corrigen

- Dinero en centavos, fechas ISO, capas `dominio/servicios/rutas`, mensajes en español:
  sin cambios. `app/dominio/` no se toca.
- `hoy_local()` pasa a calcular la fecha en `America/Mexico_City` con `zoneinfo` (y el
  paquete `tzdata` en la imagen). Corrige que en la nube, con el reloj en UTC, la app
  pase al día siguiente a partir de las 6 pm.
- La exportación CSV y Excel sigue en el servidor, filtrada por usuario.
- Se eliminan el respaldo y la restauración del archivo `.db` (servicio, rutas, pruebas
  y la sección de Ajustes); los reemplaza la sección 7.
- Dentro del contenedor, uvicorn escucha en `0.0.0.0` del puerto que fije la imagen:
  es la única forma de que el Worker le entregue tráfico. El contenedor no tiene
  dirección pública propia.
- FastAPI deja de servir el frontend: lo sirve el Worker.

## 6. Frontend

### Pantallas nuevas (fuera del marco con barra lateral)

1. **Iniciar sesión**: correo, contraseña, «¿Olvidaste tu contraseña?». El error no
   distingue entre correo y contraseña.
2. **Recuperar contraseña**: la respuesta es la misma exista o no la cuenta.
3. **Define tu contraseña**: destino de los enlaces de invitación y recuperación;
   contraseña dos veces, mínimo de longitud visible.

Siguen `.interface-design/system.md`: tokens, claro y oscuro, 375 px, foco visible,
errores junto al campo.

### Cambios en piezas existentes

- Rutas protegidas: sin sesión, cualquier ruta lleva a «Iniciar sesión» y guarda el
  destino; al entrar, regresa ahí. Mientras se lee la sesión, estado de carga.
- `api/cliente.ts`: agrega el token; ante 401 cierra la sesión y lleva a iniciar sesión
  con «Tu sesión expiró».
- Primera petición tras el reposo del contenedor (1 a 3 s): el estado de carga actual
  la cubre; no se agrega nada.
- Barra lateral: «Datos guardados solo en este equipo» se reemplaza por el correo y
  «Cerrar sesión».
- Cerrar sesión vacía la caché de React Query.
- Ajustes: sale el respaldo del `.db`; entran «Cambiar contraseña» y «Descargar mis
  datos» (JSON con todo lo del usuario, generado por la API).

### Configuración y seguridad

- `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` entran al compilar. Son públicas
  por diseño.
- El Worker agrega a todas las respuestas una CSP que solo permite el propio dominio y el
  de Supabase, `X-Frame-Options: DENY` y `Referrer-Policy: strict-origin-when-cross-origin`.

### Fuera de alcance

PWA e instalación en el celular, modo sin conexión.

## 7. Operación

### Migración de los datos actuales (una sola vez)

1. Un script lee `datos/finanzas.db` en **solo lectura** y carga todo en la cuenta del
   dueño con su `usuario_id`. No modifica el archivo.
2. Se pide confirmación explícita antes de correrlo.
3. Comprobación, al centavo: el mismo backend sobre la copia de solo lectura en SQLite
   (versión anterior, en su commit) y sobre Postgres:
   - registros por tabla;
   - total de gasto e ingreso de cada mes con datos;
   - saldo de cada tarjeta, crédito, compra MSI y caja de ahorro.
4. El `.db` se queda en el equipo como copia final.

### Respaldos y pausa de Supabase

- GitHub Actions, una vez al día: `pg_dump` con un rol de solo lectura, cifrado con una
  llave pública `age` cuya llave privada solo tiene el dueño, guardado como artefacto
  durante 30 días. El mismo trabajo consulta la base, lo que debería evitar la pausa.
- La cadena de conexión de solo lectura vive en los secretos del repositorio, que debe
  ser **privado**.
- Restauración por script, para un usuario a la vez, con confirmación.
- «Descargar mis datos» en Ajustes, para cada persona.

### Entornos y despliegue

- **Producción**: un proyecto de Supabase; el Worker con el contenedor en un subdominio
  propio.
- **Pruebas automáticas**: Supabase local con su CLI, en Docker. Un Postgres simple no
  basta: RLS y el disparador usan `auth.uid()` y `auth.users`.
- **Ensayo de despliegue**: el segundo proyecto gratuito de Supabase.
- Publicación con `wrangler deploy` desde el equipo (construye la imagen con Docker),
  solo con las pruebas del backend, las del frontend y la compilación en verde.
- Secretos fuera del repositorio: la cadena de conexión de `api_finanzas` como secreto
  del Worker, entregado al contenedor como variable de entorno.

## 8. Fases

Cada fase tiene su propio plan de implementación y un punto de revisión.

| Fase | Contenido | Termina cuando |
|---|---|---|
| 1 | Backend sobre Postgres para varios usuarios: migración base, `usuario_id` en servicios, RLS, rol `api_finanzas`, disparador, migraciones fuera del arranque y `hoy` en `America/Mexico_City`; todo contra Supabase local | Las pruebas adaptadas y las de aislamiento en verde |
| 2 | Sesión: Supabase Auth con invitaciones, dependencia `usuario_actual`, pantallas del frontend | Pruebas de componentes en verde; revisión en ambos temas |
| 3 | Contenedor y Worker: `Dockerfile`, `wrangler` con las reglas de control del gasto, verificación de sesión en el Worker, despliegue de ensayo; medir memoria, arranque y tiempo del Panel en `lite` y elegir tamaño; comprobar la conexión a Supabase | La app responde en `workers.dev` contra el proyecto de ensayo y se eligió el tamaño |
| 4 | Migración de tus datos, producción, subdominio, Resend como SMTP propio y las plantillas de correo en español (Supabase no deja editarlas sin SMTP propio), respaldos y pausa, `CLAUDE.md` y README | Datos migrados y verificados al centavo; app en línea |

## 9. Retiro de lo local

Se retiran `run.bat`, `instalar.bat`, el soporte de SQLite y el respaldo de `.db` **solo
después** de que la migración cuadre y el dueño haya usado la versión en línea unos días.
Antes de borrar se pide confirmación.

`CLAUDE.md` se reescribe:

- Salen «local, SQLite, 127.0.0.1» y «nada de servicios externos».
- Entran «Cloudflare Containers + Supabase, varios usuarios, aislamiento obligatorio por
  `usuario_id` y RLS», la zona horaria `America/Mexico_City` y las medidas de control
  del gasto.
- Se conservan sin cambios: dinero en centavos, fechas ISO, `hoy` inyectado, capas,
  datos ficticios, todo en español y las reglas de negocio centrales.

## 10. Lo que se necesitará del dueño

| Fase | Paso |
|---|---|
| 1 | Crear la cuenta y el proyecto de Supabase (o solo instalar la CLI para trabajar en local) |
| 3 | Activar Workers Paid ($5 al mes) en Cloudflare |
| 3 | Crear el segundo proyecto de Supabase, para el ensayo |
| 4 | Dominio y subdominio en Cloudflare |
| 4 | Cuenta de Resend y verificación del dominio |
| 4 | Repositorio de GitHub privado y la llave `age` para los respaldos |

Cada paso se explicará en su momento.

## 11. Riesgos

| Riesgo | Mitigación |
|---|---|
| Gasto inesperado sin tope documentado | Las 9 reglas de «Control del gasto» (sección 2) |
| Fuga de datos entre usuarios | Tres capas (sección 3) y pruebas de aislamiento en la fase 1 |
| Comportamiento distinto entre SQLite y Postgres | Las 574 pruebas corren contra Postgres; comparación al centavo en la migración |
| Arranque en frío de 1 a 3 s tras el reposo | Aceptado; el estado de carga lo cubre; migraciones fuera del arranque |
| `lite` (1/16 vCPU) hace lento el Panel | Medición en la fase 3; `basic` si pasa de 1 s |
| Pausa de Supabase o pérdida de datos en plan gratuito | Trabajo diario de GitHub Actions y «Descargar mis datos» |
| Cambios de precios o límites de los proveedores | Hechos fechados en la sección 1 |
