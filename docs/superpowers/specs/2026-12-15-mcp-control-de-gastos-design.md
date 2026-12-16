# Diseño: servidor MCP de Control de Gastos

Fecha: 15 de diciembre de 2026. Estado: aprobado en conversación; pendiente de revisión escrita.

## 1. Propósito

Que Claude, o cualquier agente que hable MCP remoto con OAuth, use la aplicación en nombre de su
dueño, con estos alcances:

- **Consultar y analizar**: gasto del mes, pagos próximos, presupuestos, saldos, simulaciones.
- **Capturar movimientos**: gastos, ingresos y compras a meses dictados en lenguaje natural.
- **Confirmar y pagar**: gastos e ingresos fijos vencidos, pagos a tarjetas, mensualidades MSI y
  pagos de créditos.
- **Administrar todo**: tarjetas, créditos, cuentas, etiquetas, presupuestos, metas, plantillas
  recurrentes y preferencias.
- **Borrar uno por uno**, con un permiso aparte que se puede negar al conectar.

Fuera de alcance para el agente: restaurar un respaldo, el aviso de respaldo, las exportaciones
completas, la cuenta y la sesión (contraseña, verificación en dos pasos, dispositivos).

**Éxito**: desde Claude se conecta la app con OAuth en `https://mcp-gastos.raulperod.com/mcp`, se
registra un gasto dictado y la consulta del mes coincide al centavo con el Panel; cada persona solo
alcanza sus datos; revocar en la app corta el acceso al instante; y conectar o renovar tokens no
despierta el contenedor.

## 2. Decisión: un MCP propio, no unificado con Kairos

`mcp.raulperod.com` es el MCP de Kairos: otro Worker, con otra identidad (cuentas en D1) y otro
OAuth. Unificar mezclaría dos sistemas de identidad, dos pantallas de consentimiento y dos juegos
de permisos en un mismo despliegue, y un token alcanzaría a las dos apps. Tampoco sirve
`gastos.raulperod.com/mcp`: Cloudflare Access solo deja pasar al dueño, y los servidores de los
clientes MCP no pasarían.

Se hace un MCP propio que toma el de Kairos como base. Cuando existan los dos, se decidirá extraer
a un paquete común lo que no depende de la app (OAuth, límites, revocación, ruta `/interno`); eso
queda fuera de este trabajo.

## 3. Arquitectura

```
Cliente MCP (Claude)
   │  HTTPS, OAuth 2.1
   ▼
gastos-mcp  (Worker nuevo, nube-mcp/, mcp-gastos.raulperod.com, fuera de Access)
   │  KV propio: clientes, grants, tokens, solicitudes, último uso
   │  Service Binding  ─────────────────────────────┐
   ▼                                                │
control-gastos  (Worker actual, nube/, gastos.raulperod.com, detrás de Access)
   │  /api/conexiones/*  ── Service Binding ─▶ gastos-mcp /interno/*
   │  /api/*  ── contenedor
   ▼
backend FastAPI  ── Postgres de Supabase (rol api_finanzas, RLS)
```

Piezas:

| Pieza | Cambio |
|---|---|
| `nube-mcp/` (nuevo) | Worker `gastos-mcp`: OAuth con `@cloudflare/workers-oauth-provider` 1.4.x, MCP con `agents` (`createMcpHandler`, sin estado) y el SDK `@modelcontextprotocol/server` 2.x; revisión MCP 2026-07-28 y clientes de 2025 (`legacy: "stateless"`). `compatibility_flags = ["nodejs_compat", "global_fetch_strictly_public"]`. Antes de fijar versiones se verifican las vigentes en npm, como hizo Kairos. |
| `nube/` | Rutas `/api/conexiones/*` y verificación del token interno en las llamadas del MCP. |
| `backend/` | Dependencia de identidad MCP, permisos por método, lista cerrada de rutas y bitácora. |
| `frontend/` | Pantalla `/conectar` y sección «Apps conectadas» en Ajustes. |

`gastos-mcp` nunca toca Postgres ni recibe un token de Supabase: solo guarda `usuario_id` y
permisos en las *props* del grant.

## 4. Autorización (OAuth 2.1)

Configuración del proveedor, igual que Kairos salvo los nombres:

- Recurso (audiencia de todo token): `https://mcp-gastos.raulperod.com/mcp`. Emisor: el mismo
  Worker. Metadatos en `/.well-known/oauth-protected-resource/mcp` y
  `/.well-known/oauth-authorization-server`.
- Endpoints: `/autorizar`, `/token`, `/registro` (RFC 7591). No hace falta `/autorizar/fin`:
  `/interno/decidir` devuelve directamente la redirección de regreso. Client ID Metadata
  Documents activado. PKCE S256 obligatorio para todo cliente.
- Permisos: `gastos:leer`, `gastos:escribir`, `gastos:borrar`. Se piden los tres de entrada; el
  usuario puede negar escribir y borrar al aceptar.
- Vigencias: acceso 1 h; renovación 30 días, rota en cada uso.

Flujo:

1. El cliente llega a `GET /autorizar`. `gastos-mcp` valida con el proveedor la solicitud
   (cliente, `redirect_uri`, PKCE, permisos, recurso), la guarda en KV con un id aleatorio y
   vigencia de 10 minutos, y redirige a `https://gastos.raulperod.com/conectar?solicitud=<id>`.
2. El navegador pasa Cloudflare Access y la sesión de la app (`aal2`). `/conectar` pide
   `GET /api/conexiones/solicitudes/<id>`; el Worker `control-gastos` verifica la sesión y consulta
   a `gastos-mcp` `/interno/solicitud` por el Service Binding. La pantalla muestra el nombre del
   cliente, su dirección de redirección **completa**, los permisos con una casilla cada uno
   (leer marcada y fija; escribir y borrar marcadas, se pueden desmarcar) y cuándo vence.
3. **Aceptar** pide el código TOTP de nuevo: el frontend hace `mfa.challengeAndVerify` de
   Supabase y obtiene un token nuevo. Envía `POST /api/conexiones/solicitudes/<id>/aceptar` con
   los permisos elegidos. El Worker exige `aal2` y un elemento `amr` con `method = "totp"` y
   `timestamp` de los últimos 5 minutos; si no, 403 «Vuelve a escribir tu código».
4. El Worker llama `/interno/decidir` con `{solicitud, usuario_id, permisos}`. `gastos-mcp` llama
   `completeAuthorization` con *props* `{usuario_id, permisos}` y devuelve la URL de regreso; el
   frontend navega a ella. **Rechazar** devuelve `error=access_denied` al cliente.
5. Si la misma app (mismo `client_id`) ya tenía un grant de ese usuario, se revoca y queda el nuevo.

Rutas internas de `gastos-mcp` (solo por Service Binding, con el encabezado `X-Gastos-Interno` y
el secreto `MCP_INTERNO`, comparado en tiempo constante; sin él, 404. Solo existen con el host
`gastos-mcp.interno`, el que usa `control-gastos` y que no está en DNS: por el host público,
también 404 aunque traigan el secreto):

| Ruta | Uso |
|---|---|
| `GET /interno/solicitud?id=` | Datos de una solicitud pendiente para la pantalla |
| `POST /interno/decidir` | Aceptar o rechazar |
| `GET /interno/conexiones?usuario_id=` | Grants del usuario, con permisos, fecha y último uso |
| `POST /interno/revocar` | Borra un grant y sus tokens (`revokeGrant`) |

Rutas de `control-gastos` para el frontend, todas con sesión `aal2`:
`GET /api/conexiones/solicitudes/{id}`, `POST …/{id}/aceptar`, `POST …/{id}/rechazar`,
`GET /api/conexiones`, `DELETE /api/conexiones/{grant}` y `GET /api/conexiones/actividad`. Esta
última sí va al backend (lee la bitácora); las demás se resuelven entre los Workers y no despiertan
el contenedor.

Cerrar sesión en la app no revoca conexiones. Si la cuenta deja de existir en Supabase, hoy el
backend no lo detecta con el token interno (no consulta Supabase Auth en cada llamada): las
escrituras fallan con un error genérico, no con 401, y las lecturas no encuentran datos. Para
cortar el acceso de verdad, se revocan las conexiones (Ajustes → Apps conectadas) antes de borrar
la cuenta.

## 5. Identidad hacia el backend

Por cada llamada a una herramienta, `gastos-mcp` firma un **token interno** con Ed25519 (EdDSA):

```
encabezado: {alg: "EdDSA", typ: "gastos-mcp+jwt"}
cuerpo: {iss: "gastos-mcp", aud: "gastos-api", sub: <usuario_id>, permisos: [...],
         grant: <id del grant>, cliente: <client_id>, herramienta: <nombre>, iat, exp: iat + 60}
```

- La llave **privada** es un secreto solo de `gastos-mcp` (`LLAVE_PRIVADA_INTERNA`). La pública
  vive en la configuración del Worker `control-gastos` y del backend; no es secreta. Así, ni el
  Worker ni el backend pueden fabricar identidades del MCP.
- El token viaja en el encabezado `X-Gastos-Mcp`, nunca en `Authorization`. La verificación de
  sesiones de Supabase sigue aceptando solo ES256 y RS256, y la del token interno solo EdDSA con su
  llave fija: no hay confusión de algoritmos ni de audiencias. Una petición con los dos
  encabezados, o con `X-Gastos-Mcp` desde fuera del Service Binding sin token válido, recibe 401.
- El Worker `control-gastos` lo verifica (firma, `iss`, `aud`, `exp` con margen de 10 s, `sub`
  como UUID canónico) y reenvía al contenedor como hoy. El backend lo verifica otra vez con una
  dependencia nueva junto a `verificar_token`, y toma `sub` como `usuario_id` para los filtros
  por dueño y para la RLS. Los servicios no cambian.

## 6. Permisos y rutas permitidas

El backend aplica el permiso por método: `GET` pide `gastos:leer`; `POST` y `PUT`,
`gastos:escribir`; `DELETE`, `gastos:borrar`. Sin el permiso: 403 «Esta conexión no tiene permiso
para …».

Además, con identidad MCP solo se aceptan las rutas de una lista cerrada (las de la tabla de la
sección 7). Cualquier otra, 403 «Esta acción no está disponible para apps conectadas». Quedan
fuera, entre otras: `/api/respaldo/*`, `/api/exportar/*`, `/api/dashboard/*` salvo las que usa
`resumen_del_mes` y `gasto_del_mes`, y `/api/conexiones/*`.

## 7. Herramientas

Cuarenta herramientas. Las de escritura y borrado llevan las anotaciones MCP correspondientes
(`readOnlyHint` en lectura; `destructiveHint` en `eliminar`).

### Lectura (15), permiso `gastos:leer`

| Herramienta | Rutas |
|---|---|
| `resumen_del_mes` | `GET /api/dashboard` |
| `gasto_del_mes` | `GET /api/dashboard/gasto-del-mes`, `GET /api/presupuestos/gasto-por-etiqueta` |
| `ingresos_del_mes` | `GET /api/dashboard/ingresos-del-mes` |
| `buscar_gastos` | `GET /api/gastos`, `GET /api/gastos/{id}` |
| `buscar_ingresos` | `GET /api/ingresos` |
| `ver_tarjetas` | `GET /api/tarjetas`, `/api/tarjetas/resumen`, `/api/tarjetas/{id}/resumen` |
| `estado_de_cuenta` | `GET /api/tarjetas/{id}/periodos/{fecha_corte}`, `/api/tarjetas/{id}/pagos` |
| `ver_msi` | `GET /api/msi`, `/api/msi/{id}`, `/api/msi/proyeccion` |
| `ver_creditos` | `GET /api/creditos`, `/api/creditos/{id}`, `/api/creditos/proyeccion` |
| `ver_cuentas` | `GET /api/cuentas`, `/api/cuentas/{id}/movimientos`, `/api/ahorro`, `/api/ahorro/{id}/generado` |
| `ver_presupuestos` | `GET /api/presupuestos`, `/api/presupuestos/historico` |
| `ver_metas` | `GET /api/metas`, `/api/metas/{id}` |
| `ver_recurrentes` | `GET /api/gastos-recurrentes`, `/api/ingresos-recurrentes`, `/api/recurrentes/pendientes`, `/api/recurrentes/comprometido` |
| `ver_etiquetas_y_preferencias` | `GET /api/etiquetas`, `/api/configuracion` |
| `simular` | `GET /api/msi/simular`, `/api/creditos/simular`, `/api/creditos/{id}/simular-abono`, `/api/simulador` |

### Escritura (24), permiso `gastos:escribir`

| Herramienta | Rutas |
|---|---|
| `registrar_gasto` / `editar_gasto` | `POST /api/gastos`, `PUT /api/gastos/{id}` |
| `registrar_ingreso` / `editar_ingreso` | `POST /api/ingresos`, `PUT /api/ingresos/{id}` |
| `guardar_compra_msi` | `POST /api/msi`, `PUT /api/msi/{id}` |
| `confirmar_recurrente` | `POST /api/gastos-recurrentes/{id}/confirmar`, `POST /api/ingresos-recurrentes/{id}/confirmar` |
| `omitir_recurrente` | `POST …/{id}/omitir` de gastos e ingresos |
| `pagar_tarjeta` | `POST /api/tarjetas/{id}/pagos` |
| `marcar_mensualidad_msi` | `POST /api/msi/mensualidades/{id}/pagar` y `/despagar` |
| `marcar_pago_credito` | `POST /api/creditos/pagos/{id}/pagar` y `/despagar`, `POST /api/creditos/{id}/pagos-atrasados` |
| `abonar_a_credito` | `POST /api/creditos/{id}/abonos` |
| `liquidar` | `POST /api/msi/{id}/liquidar`, `POST /api/creditos/{id}/liquidar` |
| `aportar_a_meta` | `POST /api/metas/{id}/aportaciones` |
| `transferir_entre_cuentas` | `POST /api/cuentas/transferencias` |
| `ajustar_saldo` | `POST /api/cuentas/{id}/ajustes` |
| `registrar_rendimiento` | `POST /api/ahorro/{id}/rendimientos` |
| `guardar_tarjeta` | `POST /api/tarjetas`, `PUT /api/tarjetas/{id}` |
| `guardar_credito` | `POST /api/creditos`, `PUT /api/creditos/{id}` |
| `guardar_cuenta` | `POST /api/cuentas`, `PUT /api/cuentas/{id}`, `PUT /api/ahorro/{id}` |
| `guardar_etiqueta` | `POST /api/etiquetas`, `PUT /api/etiquetas/{id}` |
| `guardar_presupuesto` | `PUT /api/presupuestos`, `POST /api/presupuestos/copiar-mes-anterior` |
| `guardar_meta` | `POST /api/metas`, `PUT /api/metas/{id}` |
| `guardar_recurrente` | `POST` y `PUT` de `/api/gastos-recurrentes` e `/api/ingresos-recurrentes` |
| `guardar_preferencias` | `PUT /api/configuracion` (solo umbrales; las claves `respaldo_*` no) |

`confirmar_recurrente` confirma siempre la ocurrencia **más antigua** pendiente de la plantilla:
`ultima_confirmacion` es una sola marca de agua.

### Borrado (1), permiso `gastos:borrar`

`eliminar` con `tipo` y `id`. Tipos y rutas: gasto (`DELETE /api/gastos/{id}`), ingreso,
compra MSI, crédito, cuenta (`GET /api/cuentas/{id}/eliminacion` antes, para describir qué arrastra),
meta, aportación, plantilla de gasto o de ingreso, pago a tarjeta, movimiento de cuenta, movimiento
de ahorro, transferencia y último abono de un crédito. Antes de borrar, la herramienta lee el
registro y su respuesta dice qué se borró («Se borró el gasto «Supermercado Ejemplo» del
14/08/2026 por $350.00»). Si la lectura falla, o el registro no aparece en la lista que lo contiene
(plantillas, aportaciones, movimientos de ahorro), no borra y lo dice.

### Reglas comunes

- **Montos de entrada**: texto en pesos con hasta dos decimales (`"350"`, `"1234.56"`,
  `"1,234.56"`). Se rechazan negativos, más de dos decimales, notación científica y cualquier otra
  forma. La conversión a centavos enteros vive en `nube-mcp/src/moneda.ts`, sin flotantes. Las
  respuestas traen `*_centavos` y el texto `$1,234.56` (`Intl.NumberFormat("es-MX")`).
  La única excepción es `ajustar_saldo`: acepta saldos negativos a propósito (un débito
  sobregirado) con `saldoACentavos` de `moneda.ts`; ese valor es un saldo, no un monto.
- **Fechas**: `AAAA-MM-DD`, como texto. Sin fecha, el backend usa el «hoy» de `America/Mexico_City`.
  Las respuestas muestran `dd/mm/aaaa`.
- **Nombres en vez de ids**: tarjeta, cuenta, crédito, meta, plantilla y etiqueta se aceptan por
  `id` o por nombre (sin distinguir mayúsculas ni acentos). Con más de una coincidencia, o ninguna,
  la herramienta responde con las opciones y no escribe nada. La captura busca solo entre los
  activos; editar, reactivar y eliminar buscan también entre los inactivos (y las metas archivadas).
- **Respuestas**: texto compacto en español y, cuando el cliente lo admite, `structuredContent` con
  los mismos datos. Las listas largas se paginan.
- **Validación**: cada herramienta valida su entrada con un esquema antes de llamar a la API; los
  límites de la app se respetan igual (montos positivos, MSI entre 2 y 60 meses).

## 8. Costos (regla 8 de `CLAUDE.md`)

- `gastos-mcp` no tiene contenedor; `limits.cpu_ms = 50`, `observability.enabled = false`,
  `workers_dev = false`, `preview_urls = false`.
- Solo las llamadas a herramientas despiertan el contenedor. No lo despiertan: descubrimiento,
  registro, autorización, renovación, peticiones sin token o con token inválido, límites
  superados ni las rutas `/api/conexiones/*` salvo `actividad`.
- Sin consultas periódicas, sin monitores, sin caché de respuestas de la API.
- KV: el «último uso» de un grant se escribe como mucho una vez por hora.

## 9. Límites de uso

Rate Limiting bindings de Cloudflare:

| Límite | Lectura | Escritura y borrado |
|---|---|---|
| Por app y minuto | 60 | 20 |
| Por usuario y minuto | 120 | 30 |

Y por IP en `/autorizar`, `/token` y `/registro`. Respuesta: 429 con `Retry-After` y «Llegaste al
límite de uso; intenta de nuevo en N segundos». Sin tope diario en esta versión.

## 10. Bitácora

Tabla nueva `finanzas.bitacora_mcp`, con migración de Alembic, `usuario_id`, RLS y sus políticas
(como toda tabla de `finanzas`):

| Columna | Tipo |
|---|---|
| `id` | entero, llave |
| `usuario_id` | UUID, referencia a `auth.users` |
| `creada_en` | timestamp con zona |
| `cliente` | texto (nombre de la app, máx. 200) |
| `grant_id` | texto (máx. 128) |
| `herramienta` | texto (máx. 60) |
| `metodo` | `POST`, `PUT` o `DELETE` |
| `tipo` | texto (gasto, tarjeta, …) |
| `registro_id` | entero, nulo si la ruta no lo tiene |

Se escribe en el backend, en la misma transacción de la escritura o el borrado. No guarda montos,
textos ni contenidos. La lectura no se registra. Se conservan las últimas 500 filas por usuario.
El backend expone `GET /api/conexiones/actividad` (solo con sesión de Supabase, nunca con
identidad MCP) con las últimas 50. Se incluye en `tablas_con_dueno`, y por lo tanto en el respaldo
y la restauración de la app.

## 11. Errores

| Situación | Respuesta de la herramienta |
|---|---|
| 400/422 de la API | Error de herramienta con el mensaje en español de la API |
| 403 por permiso o ruta | «Esta conexión no tiene permiso para borrar», etc. |
| 404 | «No encontré ese gasto», etc. |
| Contenedor arrancando | Una lectura reintenta todo 503 hasta 20 s en total, contando las esperas y lo que tardan las llamadas; una escritura o un borrado solo el 503 con `X-Gastos-Sin-Entrega: 1` (el Worker lo pone cuando la petición seguro no llegó al backend). Al final, «La app está despertando; intenta de nuevo» |
| 503 sin esa marca, 5xx o red caída en una escritura | «No se pudo confirmar si se guardó. Revisa antes de repetirlo.», sin repetir |
| Lote JSON-RPC (arreglo) | HTTP 400 con error `-32600`, sin ejecutar nada: un 429 a mitad ocultaría escrituras hechas |
| Grant revocado o vencido | El proveedor responde 401; el cliente pide reconectar |
| Falla inesperada | «No se pudo completar; no se cambió nada» sin trazas ni rutas |

## 12. Interfaz

- **`/conectar`**: el destino (protocolo y anfitrión de la redirección) como identidad principal,
  con aviso en texto si no es `https`; la dirección completa; el nombre como «Nombre que declara la
  app» y el `client_id` como dato secundario; el aviso «Revisa que sea la app que crees estar
  autorizando»; las tres casillas de permiso («Consultar», «Capturar y editar», «Borrar» con
  «Irreversible»); el vencimiento en hora de Ciudad de México; **Continuar** (pide el código TOTP,
  con **Cambiar permisos** y **Confirmar y aceptar**) y **Rechazar**. La redirección solo se sigue
  si va al destino mostrado. Estados: cargando, solicitud vencida, enlace inválido (con «Ir al
  Panel»), error, y el resultado si la app no se abre.
- **Ajustes → Apps conectadas**: cada app con permisos, fecha y último uso, y **Revocar** (con
  confirmación que nombra la app). Estado vacío: cómo conectar una. Debajo, **Actividad**
  (últimas 50 escrituras) y **Conectar una app**: la dirección con botón **Copiar dirección** y los
  pasos plegados para Claude y para otros clientes.
- Claro y oscuro, tokens de `@theme`, sin depender solo del color, como el resto de la app.

## 13. Pruebas

Todas locales (Supabase local, `wrangler dev`, Docker), sin consumir cuota.

- `nube-mcp/` (vitest): OAuth completo (descubrimiento, registro, PKCE, solicitud vencida,
  rechazo, aceptación, recurso equivocado); rutas internas sin secreto → 404; firma y vigencia del
  token interno; límites; `moneda.ts` (residuos, `"0.1"`, `"1,234.56"`, negativos, tres decimales,
  `"1e3"`, vacío); búsqueda por nombre con ambigüedad; cada herramienta contra una API simulada,
  incluida la confirmación de la ocurrencia más antigua.
- `nube/`: `/api/conexiones/*` exige `aal2`; aceptar exige TOTP de los últimos 5 minutos; token
  interno vencido, de otra llave, con `alg` distinto o con audiencia de Supabase → 401; los dos
  encabezados a la vez → 401.
- Backend (pytest): identidad MCP equivalente a la sesión; **aislamiento** (un token de A no lee
  ni escribe datos de B); permiso por método; rutas fuera de la lista → 403; `respaldo/restaurar`
  y `exportar/*` con identidad MCP → 403; bitácora en la misma transacción y sin contenidos;
  migración con RLS; `test_esquema` y las pruebas de aislamiento en verde.
- Frontend (vitest, `jsdom`): `/conectar` y «Apps conectadas», cada prueba comprobada fallando
  contra el código sin la corrección.
- Punta a punta en local: Claude Code conectado a `gastos-mcp` en `wrangler dev`, con cuenta
  ficticia; registrar un gasto y comparar el mes con el Panel.
- Revisiones: `revisor-seguridad`, `revisor-backend`, `revisor-frontend`, `revisor-ui-ux`,
  `ingeniero-qa`.

## 14. Despliegue y operación

- `scripts/desplegar.py`: tras publicar `control-gastos`, publica `gastos-mcp` con
  `nube-mcp/wrangler.produccion.jsonc`, y corre las pruebas de `nube-mcp`.
- Pasos del dueño, una vez: crear el KV; generar el par Ed25519 y guardar la privada con
  `wrangler secret put` en `gastos-mcp` (nunca en el chat ni en el repositorio); generar
  `MCP_INTERNO` y guardarlo en los dos Workers; comprobar que `mcp-gastos.raulperod.com` no esté
  detrás de Access y que `gastos.raulperod.com/conectar` sí.
- Nada se publica sin que el dueño lo pida en ese momento.

## 15. Documentación

- `docs/mcp.md`: conectar Claude y otros clientes, herramientas, permisos, límites, revocación y
  qué se registra.
- `CLAUDE.md`: el Worker nuevo, la identidad interna y la regla de costos.
- `docs/despliegue.md`: los pasos del dueño de la sección 14.

## 16. Fuera de este trabajo

Paquete común con Kairos; recursos y *prompts* MCP; tope diario de uso; llaves de API para
clientes sin OAuth.
