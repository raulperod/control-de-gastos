# Informe de cierre: fase 4, producción

Fechas: 7 y 8 de noviembre de 2026. Rama `nube`.
Plan: `docs/superpowers/plans/2026-11-07-fase-4-produccion.md`.

## Resultado

La aplicación funciona en **https://gastos.raulperod.com** con los datos del dueño. Se
migraron desde `datos/finanzas.db` y se comprobaron al centavo contra la versión local.

- **Respaldo:** hay un respaldo diario cifrado en GitHub, y ya se probó descifrarlo y
  restaurarlo.
- **Correos:** los de invitación y recuperación salen en español por Resend, con la marca
  nueva.

## Decisiones que cambiaron el plan

- **Región: Montreal, no Virginia.** La tarea 1 midió que el contenedor sale por MIA y que
  `us-east-1` ahorra unos 14 ms por consulta. Aun así, producción usa el proyecto de
  Supabase que fue el ensayo, en `ca-central-1`. El plan gratuito permite dos proyectos
  activos y el dueño ocupa el otro en otra aplicación.
  - **Costo de la latencia:** unos 150 ms más en el Panel, que tiene unos 12 viajes a la
    base.
  - **Costo de no tener ensayo:** los cambios se prueban en local antes de publicar.
- **Limpieza del proyecto antes de convertirlo en producción:**
  - se borraron todos sus usuarios, y con ellos sus datos ficticios por el borrado en
    cascada;
  - se borraron el Worker, el contenedor y las imágenes del ensayo, y
    `frontend/.env.ensayo.local`;
  - se cambiaron las contraseñas de `postgres` y de `api_finanzas`.
- **Supabase gratuito.** Pro costaría $35 USD al mes con dos proyectos. Lo que daría
  —respaldos y que el proyecto no se pause— ya lo cubre el flujo diario de GitHub. La base
  pesa unos 252 KB contra un tope de 500 MB.
- **Respaldo en `master` antes de la fusión.** Solo `respaldo.yml` llegó a `master`
  (commits `a270b84` y `eba0292`, con aprobación), para que los datos reales no pasaran un
  día sin respaldo.

## Cifras

### Migración (`migrar_datos.py`, ensayo y real)

| Tabla | Filas |
|---|---|
| gastos / gasto_etiqueta | 218 / 218 |
| mensualidades_msi | 131 |
| movimientos_ahorro | 67 |
| pagos_credito | 48 |
| ingresos | 35 |
| compras_msi / compra_msi_etiqueta / pagos_tarjeta | 24 / 24 / 24 |
| etiquetas | 11 |
| tarjetas / gastos_recurrentes | 6 / 6 |
| configuracion | 5 |
| cajas_ahorro | 2 |
| ingresos_recurrentes / creditos | 1 / 1 |

Los conteos del ensayo coincidieron con un conteo independiente del `.db`, abierto en solo
lectura.

### Comparación al centavo (`comparar_migracion.py`, febrero a noviembre de 2026)

**113 de 114 rutas son idénticas.** La única diferencia fue el CSV de movimientos: los
388 renglones son iguales en las dos versiones, y también la secuencia de fechas. Solo
cambiaba el orden de los movimientos del mismo día, porque SQLite y Postgres devuelven
las filas en distinto orden. Se corrigió en `15bf732`.

### Respaldo (GitHub Actions, `respaldo.yml`)

| Momento | Filas de control | Tamaño cifrado |
|---|---|---|
| Cuenta recién creada | 15 | 107,860 bytes |
| Tras migrar | 16 | 121,427 bytes |

- **Simulacro:**
  - el dueño descifró el artefacto con su llave `age`;
  - `cargar_respaldo_local.py` lo cargó en una base local aparte;
  - `restaurar_usuario.py` lo restauró a una cuenta ficticia local y cuadró 15 de 15
    filas.
- **Horario:** corre a diario a las 09:17 UTC. El artefacto se guarda 30 días.

### Producción

| Medición | Valor |
|---|---|
| `/api/dashboard` sin sesión | 401 en 0.14 s, lo responde el Worker |
| Panel con el contenedor encendido, cuenta vacía | 0.4 s |
| Panel con el contenedor dormido, con datos | 4.1 s |
| Primer arranque tras publicar | Un 503 a los 18 s; luego 200 en 3.8 s. Solo pasa la primera vez |

Revisión del subdominio:
- CSP, `X-Frame-Options: DENY` y `Referrer-Policy` presentes;
- `/docs` y `/openapi.json` sirven la interfaz, no Swagger;
- `workers.dev` responde 404.

### Tarifa de registros de Cloudflare (1 de diciembre de 2026)

Desde esa fecha se cobra la ingesta y el almacenamiento de registros por GB. El plan de
pago incluye 50 GB de ingesta y 10 GB-mes. Con `observability.enabled = false` y uso
personal no hay costo.

## Defectos que aparecieron al operar

Cada uno tiene su prueba, que falló antes de corregirlo.

| Commit | Síntoma | Causa | Arreglo |
|---|---|---|---|
| `5869c36` | El primer respaldo falló | El ejecutor de GitHub trae PostgreSQL 16 y su `pg_dump` se niega a volcar un servidor 17 | Las herramientas de 17 van primero en el `PATH` |
| `b9dcc2c` | `restaurar_usuario.py` y el comparador se caían con la salida redirigida | Windows escribe esa salida en cp1252, que no tiene `→` ni `≠` | Se reemplaza lo que la consola no pueda mostrar |
| `79573e3` | El comparador no pasaba de «no despertó» | Cloudflare responde 403 (error 1010) a `Python-urllib` | Agente propio, y el error final dice cuál fue la última respuesta |
| `15bf732` | El CSV tenía otro orden en Postgres | Los movimientos del mismo día no tenían desempate | Se ordena por el renglón completo |

## Otros cambios de la fase

- **Correos** (`c8a642c`): rediseño con el sistema visual, modo oscuro, el correo del
  usuario y el aviso de vencimiento de una hora.
- **Marca de las quincenas** (`da80051` y `7944f2d`): un anillo partido en dos arcos.
  - Va en la barra lateral, en las pantallas de sesión, en los favicons (SVG, ICO y PNG),
    en el `apple-touch-icon`, en los íconos de Android y en los correos.
  - Reemplaza la cartera con signo de pesos.

## Pendientes

- **Invitar a las demás personas** en **Authentication > Users** (paso 30 de
  `docs/despliegue.md`).
- **Fusionar `nube` en `master`** y poner la etiqueta `local-final`, con aprobación del
  dueño.
- **Menores diferidos:**
  - `verificarProyecto` acepta cualquier llave ES256 del JWKS;
  - `entorno_base` no quita todas las variables con secretos;
  - emparejar listas por `id` en el comparador oculta cambios de orden;
  - dos llamadas fuera del `try` en `cargar_respaldo_local.main`;
  - `hostaddr=` no se valida;
  - `actions/upload-artifact@v4` corre forzado en Node 24 por la obsolescencia de Node 20.
- **Escenario de vitrina:** el escenario de pruebas no registra pagos a tarjeta, y el
  Panel muestra vencidos enormes. Hace falta uno con pagos al día si se quieren capturas
  para mostrar la aplicación.
