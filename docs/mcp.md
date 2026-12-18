# Conectar tu IA a Control de Gastos (MCP)

Control de Gastos tiene un servidor MCP remoto: tu IA puede consultar y, si tú lo permites,
capturar, pagar, administrar y borrar en la app, con tu cuenta y sin que le des tu contraseña. Usa
los mismos servicios y la misma seguridad por persona (RLS) que la interfaz.

- **Dirección del servidor:** `https://<dominio del MCP>/mcp` (en esta guía,
  `https://mcp-gastos.ejemplo.com/mcp`). La tuya está en
  **Ajustes > Apps conectadas > Conectar una app**, con el botón **Copiar dirección**.
- **Cómo se autoriza:** OAuth 2.1 con PKCE. Aceptas en la app con tu sesión y el código de tu app
  autenticadora (TOTP).
- **Protocolo:** MCP, Streamable HTTP.

## Qué puede hacer la IA

Cuarenta herramientas, en tres permisos. Las de lectura no cambian nada; `eliminar` es la única que
borra.

### Leer (15), permiso `gastos:leer`

| Herramienta | Qué hace |
|---|---|
| `resumen_del_mes` | El resumen del Panel del mes |
| `gasto_del_mes` | Lo que salió en el mes, por etiqueta; coincide con el Panel |
| `ingresos_del_mes` | Los ingresos del mes |
| `buscar_gastos` | Búsqueda de gastos por texto, fecha, etiqueta y tarjeta |
| `buscar_ingresos` | Búsqueda de ingresos |
| `ver_tarjetas` | Tarjetas, saldos y fechas de corte y pago |
| `estado_de_cuenta` | El estado de cuenta de un corte y los pagos de la tarjeta |
| `ver_msi` | Compras a meses y su proyección |
| `ver_creditos` | Créditos, su tabla de pagos y su proyección |
| `ver_cuentas` | Cuentas de débito, ahorro y efectivo, y sus movimientos |
| `ver_presupuestos` | Presupuestos del mes e histórico |
| `ver_metas` | Metas de ahorro y sus aportaciones |
| `ver_recurrentes` | Plantillas recurrentes, pendientes de confirmar y lo comprometido |
| `ver_etiquetas_y_preferencias` | Etiquetas y preferencias |
| `simular` | Simula una compra a meses, un crédito, un abono o un escenario |

### Escribir (24), permiso `gastos:escribir`

| Herramienta | Qué hace |
|---|---|
| `registrar_gasto` / `editar_gasto` | Captura o corrige un gasto |
| `registrar_ingreso` / `editar_ingreso` | Captura o corrige un ingreso |
| `guardar_compra_msi` | Crea o edita una compra a meses |
| `confirmar_recurrente` | Confirma la ocurrencia vencida **más antigua** de una plantilla y dice cuál |
| `omitir_recurrente` | Omite una ocurrencia |
| `pagar_tarjeta` | Registra un pago a una tarjeta |
| `marcar_mensualidad_msi` | Marca o desmarca una mensualidad como pagada |
| `marcar_pago_credito` | Marca o desmarca un pago de crédito, o registra uno atrasado |
| `abonar_a_credito` | Abono a capital de un crédito |
| `liquidar` | Liquida una compra a meses o un crédito |
| `aportar_a_meta` | Aportación a una meta |
| `transferir_entre_cuentas` | Transferencia entre cuentas (no es gasto ni ingreso) |
| `ajustar_saldo` | Ajusta una cuenta al saldo del banco; admite saldo negativo |
| `registrar_rendimiento` | Rendimiento de una cuenta de ahorro |
| `guardar_tarjeta` | Crea o edita una tarjeta |
| `guardar_credito` | Crea o edita un crédito |
| `guardar_cuenta` | Crea o edita una cuenta |
| `guardar_etiqueta` | Crea o edita una etiqueta |
| `guardar_presupuesto` | Fija presupuestos o copia los del mes anterior |
| `guardar_meta` | Crea o edita una meta |
| `guardar_recurrente` | Crea o edita una plantilla recurrente de gasto o de ingreso |
| `guardar_preferencias` | Cambia los umbrales de alerta (no toca el respaldo) |

### Borrar (1), permiso `gastos:borrar`

| Herramienta | Qué hace |
|---|---|
| `eliminar` | Borra un gasto, ingreso, compra a meses, crédito, cuenta, meta, aportación, plantilla, pago, movimiento, transferencia o el último abono de un crédito. Antes lee el registro y responde qué se borró |

Cómo entiende lo que le dices:

- **Montos:** en pesos, como texto: `"350"`, `"$350"`, `"1,234.56"`, `"350.5"`. Se rechazan los
  negativos (salvo el saldo de `ajustar_saldo`), más de dos decimales, `"350,5"` y la notación
  científica.
- **Fechas:** `AAAA-MM-DD`; sin fecha, la de hoy en `America/Mexico_City`.
- **Nombres:** tarjetas, cuentas, créditos, metas, plantillas y etiquetas se aceptan por id o por
  nombre, sin importar mayúsculas ni acentos. Si hay más de una coincidencia, la IA recibe las
  opciones y no escribe nada. Al capturar solo cuentan los activos; al corregir, reactivar o borrar
  (`guardar_*`, `eliminar`) también los desactivados y las metas archivadas, y si uno activo y uno
  inactivo se llaman igual, la IA recibe los dos para elegir.
- Nada de lo que no está en estas listas se puede hacer por MCP: el respaldo, la restauración, la
  exportación y la gestión de conexiones solo se hacen desde la app.

Al aceptar puedes quitar permisos: sin `gastos:escribir` ni `gastos:borrar` la IA solo lee.

## Conectar Claude

Los nombres de menú son los de la ayuda de Claude consultada el 2026-12-13 («Get started with
custom connectors using remote MCP»). Claude cambia su interfaz seguido: si algo no coincide, busca
«conectores personalizados» en su ayuda.

**Cuenta Pro o Max** (también Free, con un solo conector personalizado):

1. Abre **Customize > Connectors**.
2. Pulsa **+ Add** y luego **Add custom connector**.
3. Escribe un nombre, por ejemplo «Control de gastos», pega `https://mcp-gastos.ejemplo.com/mcp`
   y pulsa **Continue**.
4. En **Sign-in method** elige **OAuth** y pulsa **Add** y luego **Connect**. Se abre esta app en
   el navegador.
5. Revisa el destino (a quién se entrega el acceso), el nombre que declara la app y los permisos;
   pulsa **Continuar**, escribe el código de tu app autenticadora y pulsa **Confirmar y aceptar**.
6. En un chat, pulsa **+** y luego **Connectors**, y activa Control de gastos.

**Team y Enterprise:** un propietario lo agrega en **Organization settings > Connectors > Add >
Custom > Web** con la misma dirección; después cada persona pulsa **Connect** en el conector.

## Conectar otro cliente MCP

Cualquier cliente MCP con OAuth sirve. Los nombres de menú cambian entre clientes y no los
verificamos aquí; busca «servidor MCP remoto» o «conector personalizado».

1. Agrega un servidor remoto de tipo **Streamable HTTP** con la dirección
   `https://mcp-gastos.ejemplo.com/mcp`.
2. Elige autenticación **OAuth**. No hace falta un cliente propio: el servidor anuncia sus metadatos
   en `https://mcp-gastos.ejemplo.com/.well-known/oauth-protected-resource/mcp`, acepta Client ID
   Metadata Documents y registro dinámico.
3. El cliente abre el navegador en la app: revisa la pantalla y pulsa **Aceptar** con tu código.
4. Si pide el alcance: `gastos:leer`, `gastos:escribir` y `gastos:borrar`.

Un cliente que no sepa OAuth no puede usarse: no hay llaves de API.

## La pantalla de consentimiento

Está en `https://gastos.ejemplo.com/conectar`, detrás de Cloudflare Access, y siempre pide el
código de tu app autenticadora al aceptar (con sesión de verificación en dos pasos reciente).
**Mira el destino** (protocolo y anfitrión, arriba de todo): es a quien se entrega el acceso y debe ser
la app que crees estar autorizando. El nombre lo escribe la propia app al registrarse y puede ser falso:
cualquiera puede registrar un cliente llamado «Claude» que devuelva el código a su propio servidor. Si
el destino no lo reconoces, pulsa **Rechazar**. La pantalla avisa si el destino abre una app instalada
en tu equipo o si no usa conexión segura. La solicitud vence a los 10 minutos.

## Ver y revocar apps

En la app: **Ajustes > Apps conectadas**. Ahí ves cada app, sus permisos, cuándo la autorizaste y su
último uso (aproximado: se anota como mucho una vez por hora). **Revocar** corta el acceso al
instante: la siguiente llamada de esa app pide reconectar. Debajo está **Actividad** (las últimas 50
escrituras) y **Conectar una app**.

- Cerrar sesión no revoca las apps: se revocan aquí.
- El token de acceso dura 1 hora y se renueva solo; la renovación vence a los 30 días sin uso.
- Cada renovación entrega un token de renovación nuevo, pero el anterior **sigue valiendo hasta que se
  usa el nuevo** (periodo de gracia del proveedor, `workers-oauth-provider`); el de dos renovaciones
  atrás ya no. Revocar invalida todos.

## Límites de uso

| Límite | Lectura | Escritura y borrado |
|---|---|---|
| Por app y minuto | 60 | 20 |
| Por usuario y minuto | 120 | 30 |

Al pasarlos, el servidor responde 429 con `Retry-After` y «Llegaste al límite de uso; intenta de
nuevo en N segundos». También hay un límite por IP en la autorización y el registro.

## Qué se registra

Cada escritura o borrado hecho por MCP queda en la bitácora de la app (`bitacora_mcp`): app,
herramienta, método, tipo y número de registro, **sin montos, textos ni contenidos**. Se conservan las
últimas 500 por persona y la pantalla muestra 50. Las lecturas no se registran, y autorizar o revocar
una app tampoco: la lista de **Apps conectadas** muestra cuándo se autorizó cada una.

## Riesgos que debes conocer

- **La IA puede escribir y borrar** dentro de lo que le permitas. Si no lo quieres, quita esos
  permisos al aceptar. Un borrado no se deshace; el respaldo de la app es tu red de seguridad.
- **Consentimiento con un nombre falso:** el nombre de la app en `/conectar` lo declara la app. Lee el
  destino antes de aceptar; si no empezaste tú la conexión, recházala.
- **Inyección de instrucciones:** el texto de tus registros (descripciones, notas, nombres) se le
  entrega a la IA. Un texto hostil podría intentar darle órdenes. Revisa lo que hace tu IA.
- **Costo:** solo las llamadas a herramientas despiertan el contenedor de la app (regla 8 de
  `CLAUDE.md`); conectar, autorizar y renovar no.
- El diseño completo está en `docs/superpowers/specs/2026-12-15-mcp-control-de-gastos-design.md`; el
  despliegue, en la sección «MCP» de `docs/despliegue.md`.
