# Informe: consultas por pantalla

Fecha: 6 de noviembre de 2026. Rama `nube`.
Especificación: `docs/superpowers/specs/2026-11-05-consultas-por-pantalla-design.md`.

## Resultado

Con el contenedor `standard-1`, el Panel tarda **789 ms de mediana y 950 ms de p95**.
La meta era bajar de 1 s de p95, y se cumple. Antes del cambio, con `lite`, tardaba 21.4 s
de mediana.

Todas las mediciones usan la cuenta de ensayo, con 24 meses de datos ficticios. Son 50
peticiones en serie a través del Worker (`nube/scripts/medir.ts`).

## Qué se hizo

1. **Consultas fijas por pantalla** (tareas 1 a 7 del plan). Cada pantalla carga una sola
   vez lo que necesita y calcula en memoria. Ya no se suma por cada corte cerrado ni se
   recalculan las salidas de dinero por mes. Las consultas del Panel bajaron de 252 a 19,
   y ya no dependen de cuántos datos tenga el usuario.
2. **Menos viajes a la base**:
   - Se unieron lecturas con `UNION ALL`: salidas e ingresos, movimientos de tarjeta,
     parecidos de recurrentes y tarjetas.
   - Se quitó `pool_pre_ping`. Ahora solo se prueba una conexión si llevaba 30 s o más
     sin usarse. Además lleva *keepalives* y `tcp_user_timeout`, para que una conexión
     medio abierta no cuelgue la petición.
   - El Panel bajó de 22 envíos a la base a 13: 11 sentencias más `BEGIN` y `ROLLBACK`.
3. **Desglose de tiempos en `Server-Timing`.** Lo envían el Worker y el contenedor:
   tiempo de sesión, ida y vuelta al contenedor, tiempo dentro de él, espera a la base,
   número de consultas y el viaje más corto.

Las respuestas de referencia (`backend/pruebas/referencia/`) no cambiaron ni un centavo.
Una prueba revisa el SQL emitido: cada rama de cada unión tiene que llevar el filtro por
dueño. El aislamiento entre usuarios pasa con RLS y sin RLS.

## Envíos a la base por petición (local, proxy TCP)

| Ruta | Antes | Después |
|---|---|---|
| `/api/dashboard` | 22 | 13 |
| Resumen de tarjetas (las dos rutas) | 9 | 6 |
| `/api/presupuestos` | 10 | 7 |
| `/api/presupuestos/historico` | 9 | 6 |
| `/api/simulador` | 14 | 10 |

## Mediciones en Cloudflare (Panel)

| Código | Tamaño | Mediana | p95 | Máximo | Primera petición |
|---|---|---|---|---|---|
| Antes de todo | `lite` | 21.4 s | — | 26.8 s | — |
| Consultas fijas | `lite` | 3804 ms | 7610 ms | 8580 ms | 20.6 s |
| Consultas fijas | `basic` | 1347 ms | 1954 ms | 2228 ms | 11.0 s |
| Consultas fijas | `standard-1` | 1339 ms | 1408 ms | 1526 ms | 9.4 s |
| Menos viajes | `basic` | 811 ms | 1200 ms | 1298 ms | 7.3 s |
| Menos viajes | `standard-1` | **789 ms** | **950 ms** | 1021 ms | 6.7 s |

Desglose con `standard-1` y menos viajes. Son medianas en ms, cada una de su propia
serie, así que los niveles no se restan exactamente:

| Parte | ms |
|---|---|
| Verificar la sesión en el Worker | 0 |
| Worker → contenedor, ida y vuelta | 731 |
| Dentro del contenedor | 627 |
| Esperando a la base (10 consultas) | 535 |
| Viaje más corto a la base | 47 |

Lecturas:

- **Cada consulta es casi pura distancia.** El viaje más corto tarda 47 ms y el promedio
  unos 54. Los otros 90 ms que se pasan dentro del contenedor son `BEGIN` y `ROLLBACK`,
  dos viajes más. Python ya casi no cuenta.
- **El tamaño no cambia la mediana, cambia la cola.** Con `basic` (1/4 de vCPU), el p95
  queda unos 400 ms por encima de la mediana. Con `standard-1` (1/2 vCPU), solo 160 ms.
- **Fuera del contenedor quedan unos 100 a 160 ms.** Es la red entre la máquina que mide,
  el Worker y el contenedor.

## Escritura (punto 3 de la medición final)

Son 20 repeticiones con `standard-1` (`nube/scripts/medirEscritura.ts`). Cada vez se
registra un gasto ficticio en efectivo y se borra enseguida.

| Operación | Mediana | p95 | Consultas |
|---|---|---|---|
| Registrar un gasto | 610 ms | 643 ms | 5 |
| Borrar un gasto | 493 ms | 526 ms | — |

Los 0.76 s que tardaba antes registrar un gasto eran sobre todo viajes a la base, no
CPU. Cinco consultas más `BEGIN` y `COMMIT`, a unos 50 ms cada una, suman unos 350 ms. A
eso se agrega el trayecto hasta el contenedor. La escritura mejoró sola, al quitar
`pool_pre_ping` y pasar a un tamaño mayor.

## Costo del tamaño

Cloudflare Workers Paid ($5 USD al mes) incluye cada mes 25 GiB-h de memoria, 375
vCPU-min y 200 GB-h de disco. Lo que excede se cobra a:

- memoria: $0.0000025 por GiB-s, unos $0.009 por GiB-h;
- CPU: $0.000020 por vCPU-s, solo mientras trabaja;
- disco: $0.00000007 por GB-s.

El contenedor se duerme a los 3 min sin uso. La estimación supone 1 hora encendido al
día, unas 30 h al mes:

| Tamaño | Memoria y disco | Memoria al mes | Excedente estimado |
|---|---|---|---|
| `basic` | 1 GiB, 4 GB | 30 GiB-h | unos $0.05 USD |
| `standard-1` | 4 GiB, 8 GB | 120 GiB-h | unos $0.90 USD |

La CPU activa de un uso personal queda dentro de los 375 vCPU-min incluidos.

## Recomendación

**`standard-1`.** Es el único tamaño que cumple la meta de p95, y cuesta menos de $1 USD
extra al mes con el uso supuesto.

## Pendientes menores

- La prueba de uniones cuenta cuántas uniones emite cada ruta, pero no cuántas ramas
  tiene cada una.
- Falta una prueba de esquema que falle si `compras_msi.tarjeta_id` deja de ser
  obligatorio. La proyección MSI del Panel depende de eso.
- La prueba que corta conexiones termina todos los procesos de `api_finanzas` de la base
  local. Una corrida paralela en otro worktree fallaría al azar.
- La especificación y `restricciones.md` siguen con los topes de consultas viejos. En el
  Panel ya son 11, no 19.
- Si algún día se usa el pooler en modo transacción (puerto 6543), hace falta
  `prepare_threshold=None` en `crear_motor`.
- Para bajar más: mandar varias consultas sin esperar respuesta (modo *pipeline* de
  psycopg). El contenedor ya se pide cerca de Montreal, y aun así cada viaje tarda unos
  47 ms; falta averiguar por qué.
