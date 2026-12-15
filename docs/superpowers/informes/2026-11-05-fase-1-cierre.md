# Cierre de la fase 1: backend sobre Postgres para varios usuarios

Fecha: 5 de noviembre de 2026. Rama `nube` (12 commits desde `737d081`), sin fusionar a
`master` hasta la fase 4.

## Resultado

- Backend: 622 pruebas en verde contra Supabase local. Frontend: 131 pruebas en verde y
  compilación sin errores.
- Revisión final de toda la rama: sin hallazgos críticos ni importantes.
- Aislamiento probado capa por capa: filtro del ORM (también sin RLS), RLS con el rol
  `api_finanzas`, claves foráneas compuestas, y 401 en toda ruta de `/api` sin sesión
  (la lista de rutas sale de la propia app).
- Defectos encontrados por las pruebas de aislamiento y corregidos:
  - `/api/msi/simular` y `/api/creditos/simular` respondían sin sesión.
  - Un gasto fijo con una etiqueta ajena o inexistente daba 500; ahora 404 en español.

## Decisiones tomadas durante la ejecución

- El filtro por dueño vive en un solo lugar del ORM (`app/base_datos.py`) en vez de un
  parámetro `usuario_id` en cada servicio.
- `configuracion` usa la clave primaria `(usuario_id, clave)`.
- `downgrade()` de la migración base deja vacío el esquema `finanzas`, porque ahí vive la
  tabla de versiones de Alembic.
- Las pruebas del frontend pasan `--no-experimental-webstorage` a Node cuando lo admite:
  Node 26 trae su propio `localStorage`, que tapaba el de jsdom.
- `fastapi`, `starlette` y `uvicorn` tienen tope de versión menor en `requirements.txt`.

## Para las fases siguientes

- **Pooler de Supabase**: si el contenedor se conecta por Supavisor en modo transacción
  (puerto 6543), hay que pasar `prepare_threshold=None` a psycopg. La identidad por
  transacción (`set_config(..., true)`) ya funciona en ese modo.
- **Contraseña de `api_finanzas`**: la migración crea el rol sin `LOGIN`; en Supabase
  alojado hace falta un paso documentado (no una migración) para darle `LOGIN PASSWORD`.
- **Permisos sobre `auth`**: los `grant` sobre el esquema `auth` de la migración no tienen
  efecto (el dueño es `supabase_admin`). Funciona porque `auth.uid()` es ejecutable por
  PUBLIC; comprobarlo también en Supabase alojado (fase 3).
- **Tablas nuevas en `finanzas`**: no hay privilegios por omisión; cada tabla nueva necesita
  a mano su `grant` a `api_finanzas`, RLS y la política `dueno`. Las pruebas de esquema
  detectan una política olvidada.
- **Usuario de desarrollo**: `FINANZAS_DESARROLLO=1` con `FINANZAS_USUARIO_DESARROLLO` sirve
  cualquier petición como ese usuario. La fase 2 lo reemplaza por la verificación del
  token; no debe poder activarse fuera de loopback.
- **Correr la app en esta rama** requiere `FINANZAS_URL_BASE_DATOS`,
  `FINANZAS_DESARROLLO=1`, `FINANZAS_USUARIO_DESARROLLO` y contraseña para `api_finanzas`;
  se documenta en la fase 4.

## Pendientes menores (no bloquean)

- Índices por fecha que no empiezan por `usuario_id`; `ix_configuracion_usuario_id`
  duplica el prefijo de la clave primaria.
- `python-multipart` ya no se usa (era para subir el respaldo).
- `future=True` sin efecto en `base_datos.py`.
- `env.py` en modo offline no crea el esquema `finanzas`; `_valores` de la migración no
  escapa comillas (los valores actuales no las tienen).
- `modelos/base.py` importa `servicios.comunes` de forma perezosa para `ahora_utc`.
- Pruebas que se pueden reforzar: control positivo de que el panel de B contiene sus
  marcas; gasto fijo a crédito con tarjeta de B; alta de MSI con etiquetas de B; privilegios
  de `service_role` más allá de tablas.
- Un gasto fijo acepta una etiqueta inactiva (créditos la rechaza): regla de negocio, no
  aislamiento.
- La frase de `CLAUDE.md` sobre jsdom y Node 20.10 está desactualizada; se reescribe en la
  fase 4.
