# Informe de cierre: fase 3, contenedor y Worker

Fecha: 7 de noviembre de 2026. Rama `nube`.
Plan: `docs/superpowers/plans/2026-11-05-fase-3-contenedor-y-worker.md`.

## Resultado

La aplicación responde en `workers.dev` contra el proyecto de ensayo de Supabase. El
tamaño elegido es **`standard-1`**: con él, el Panel tarda 789 ms de mediana y 950 ms de
p95.

En la tarea 8 apareció un problema: con `lite`, el Panel tardaba 21.4 s. Esa tarea se
pausó para optimizar las consultas, con su propia especificación, plan e informe
(`2026-11-05-consultas-por-pantalla.md`). Las cifras de ese trabajo están allá; aquí va
el resumen.

## Cifras

### Local (tarea 6, Docker con la CPU limitada, 24 meses, antes de optimizar)

| CPU | Equivale a | Arranque | Mediana del Panel | p95 |
|---|---|---|---|---|
| Sin tope | — | — | 586 ms | 683 ms |
| 0.5 | `standard-1` | 0.5 s | 618 ms | 712 ms |
| 0.25 | `basic` | 4.8 s | 1130 ms | 1302 ms |
| 0.0625 | `lite` | ~19.5 s | ~6 s | — |

### Cloudflare (Panel, 50 peticiones en serie, cuenta de ensayo con 24 meses)

| Momento | Tamaño | Mediana | p95 | Primera petición |
|---|---|---|---|---|
| Primera publicación | `lite` | 24.0 s | 29.7 s | 32.0 s |
| Contenedor fijado en ENAM | `lite` | 21.4 s | 25.1 s | 35.8 s |
| Consultas por pantalla | `lite` | 3804 ms | 7610 ms | 20.6 s |
| Consultas por pantalla | `basic` | 1347 ms | 1954 ms | 11.0 s |
| Consultas por pantalla | `standard-1` | 1339 ms | 1408 ms | 9.4 s |
| Menos viajes a la base | `basic` | 811 ms | 1200 ms | 7.3 s |
| Menos viajes a la base | `standard-1` | **789 ms** | **950 ms** | 6.7 s |

- **Escritura** con `standard-1`:
  - registrar un gasto: 610 ms de mediana y 643 ms de p95;
  - borrarlo: 493 ms.
  - Al sembrar con `lite`, antes de optimizar, tardaba ~0.76 s.
- **Métricas del contenedor** en el panel de Cloudflare, 6 de noviembre:
  - memoria: P99 de 182.6 MiB, menos del 5 % de los 4 GiB;
  - CPU: P50 de 17 % y P99 de 65 %, con picos de más de 150 % en los arranques;
  - disco: 256 MB.

## Tamaño elegido: `standard-1`

`standard-1` es 1/2 vCPU, 4 GiB y 8 GB. Es el único tamaño que dejó el p95 del Panel bajo
1 s. La razón es la CPU, no la memoria: con `basic` (1/4 de vCPU) la mediana es casi igual,
pero la cola sube unos 400 ms.

- **Costo para un usuario:** con 1 hora encendido al día, el excedente de memoria es de
  unos $0.90 USD al mes.
- **Costo para 3 personas:** con unas 60 horas al mes, sale en unos $7 USD al mes en
  total.
- La regla 1 del control del gasto, en la especificación de despliegue, quedó
  actualizada con esta decisión.

## Conexión usada

Se usa el **pooler de Supabase en modo sesión**
(`aws-0-<región>.pooler.supabase.com:5432`, usuario `api_finanzas.<ref>`). La conexión
directa es solo IPv6 en el plan gratuito. El modo transacción no se usa; si algún día se
usara, `crear_motor` necesitaría `prepare_threshold=None`.

- **Viaje a la base:** cuesta unos 47 ms, aun con el contenedor en ENAM y la base en
  Montreal (`ca-central-1`).
- **`pool_pre_ping` quitado:** solo se comprueban las conexiones que llevan 30 s o más
  sin usarse, con *keepalives* y `tcp_user_timeout` de 5 s.

## Verificación en `workers.dev` (paso 9)

- **Recorrido en el navegador integrado** (el dueño inició sesión):
  - Panel;
  - registrar un gasto ficticio («Supermercado Ejemplo (recorrido)», $250.50, efectivo):
    201;
  - exportar movimientos a Excel: 200, `.xlsx` de 50.7 KB en 2.1 s;
  - borrar el gasto: 204;
  - cerrar sesión.
- **Consola:** sin errores de la aplicación durante el recorrido.
- **Encabezados:** `/` y `/gastos` traen CSP, `X-Frame-Options: DENY` y
  `Referrer-Policy`, también en la caída del modo SPA.
- **`/api/dashboard` sin token:** 401 con «Inicia sesión para continuar.» en 0.13 s. Lo
  responde el Worker sin despertar el contenedor.
- **`/docs`:** sirve la interfaz, no Swagger.
- **Registros de Workers:** no se activaron (`observability.enabled = false`). El tope de
  CPU del Worker es `cpu_ms = 50`.
- **Arranque en frío:** el límite de 8 s de la librería para obtener el contenedor no se
  alcanzó con `standard-1`, porque la primera petición respondió al primer intento en
  6.7 s. Con `lite` sí aparecían 503.

## Pendientes para la fase 4

- **Correo:**
  - Resend como SMTP propio;
  - con él, las plantillas de invitación y recuperación en español
    (`supabase/plantillas/`). Supabase no deja editarlas sin SMTP propio, y en el ensayo
    llegan en inglés.
- **Producción:**
  - migración de los datos, verificada al centavo;
  - subdominio propio;
  - respaldos y la pausa de Supabase;
  - `CLAUDE.md` y README.
- **Cambio de tarifa de registros** del 1 de diciembre de 2026: revisarlo antes de
  publicar en producción.
- **Menores anotados en los registros de las fases 3 y de consultas:**
  - pruebas de guardias de `sembrar.ts` contra producción;
  - avisos de `npm audit` sin revisar;
  - la prueba que corta conexiones en `test_viajes_a_la_base.py` afecta a todas las del
    rol en la base local;
  - topes viejos en la especificación de consultas y en `restricciones.md`;
  - entre otros.
- **Posible mejora de velocidad:** averiguar por qué el viaje a la base tarda unos 47 ms
  estando en la misma zona, o mandar consultas en *pipeline* con psycopg.
