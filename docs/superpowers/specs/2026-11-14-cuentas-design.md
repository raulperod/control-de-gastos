# Cuentas con saldo al día — diseño

Fecha: 2026-11-14. Aprobado por partes en la conversación con el dueño.

## Objetivo

Que la app muestre cuánto dinero hay **realmente** en cada cuenta (nómina o débito,
ahorro y efectivo), igual que en el banco, y que el saldo se mueva solo con lo que ya
se captura, sin registrar dos veces un mismo pago.

Éxito: el saldo de cada cuenta en la app coincide con el del banco; cuando no, un
ajuste lo corrige en un paso y deja rastro.

## Decisiones

| #   | Decisión | Elegido |
|-----|----------|---------|
| D1  | Alcance | **Todas las cuentas**: nómina o débito, ahorro y efectivo. |
| D2  | Enfoque | Cada movimiento que toca dinero lleva una **cuenta** opcional; el saldo se calcula, nunca se guarda. |
| D3  | Cajas de ahorro | Pasan a ser cuentas de tipo **Ahorro**, sin perder historial, tasa ni rendimiento. |
| D4  | Efectivo | Es una cuenta más. Retirar del cajero es una transferencia débito → efectivo. |
| D5  | Datos anteriores | No se reasignan. Cada cuenta nueva arranca con su **saldo al final del día** de una fecha; solo cuenta lo posterior. |
| D6  | Descuadres | «Ajustar al saldo del banco» registra la diferencia como ajuste. |
| D7  | Captura | El campo «Cuenta» llega lleno con la cuenta habitual de cada origen; se puede cambiar. |
| D8  | Gasto del mes | Sin cambios: transferencias y ajustes nunca son gasto ni ingreso. |
| D9  | Regla 8 | Los saldos viajan en la respuesta del Panel existente; ninguna consulta nueva. |

## Modelo

### Cuenta (antes `cajas_ahorro`)

La tabla se renombra a `cuentas` y gana:

- `tipo`: `'debito'` (se muestra «Nómina o débito»), `'ahorro'` o `'efectivo'`.
- `saldo_inicial_centavos` (entero, puede ser 0 o negativo solo si el banco lo
  permite: se admite ≥ 0 en efectivo y ahorro; en débito se admite cualquier entero
  para no bloquear un sobregiro real).
- `fecha_saldo_inicial` (`date | null`): saldo al **final** de ese día. `null` = todo
  el historial cuenta (las cajas migradas).
- `principal` (bool): a lo más una principal por usuario y tipo `debito`.

Tasa, periodicidad, día y marca de rendimiento siguen igual y solo aplican a `ahorro`.
Las cajas existentes quedan `tipo = 'ahorro'`, saldo inicial 0 y fecha nula.

### Movimientos propios de la cuenta (antes `movimientos_ahorro`)

La tabla se renombra a `movimientos_cuenta`. Tipos:

- `entrada` (antes `aportacion`) y `salida` (antes `retiro`): dinero que entra o sale
  desde o hacia fuera de las cuentas registradas, o una pata de una transferencia.
- `rendimiento`: igual que hoy (crea su `Ingreso` de tipo rendimiento).
- `ajuste_a_favor` y `ajuste_en_contra`.

Campos nuevos: `transferencia` (identificador que liga las dos patas de una
transferencia entre cuentas; nulo en lo demás). El signo lo pone el tipo; el monto
siempre es positivo.

### Columna `cuenta_id` (nullable, referencia con dueño, `RESTRICT`)

| Tabla | Sentido | Notas |
|---|---|---|
| `ingresos` | suma | Los de tipo rendimiento no llevan cuenta: ya cuentan por su movimiento. |
| `gastos` | resta | Solo `debito` o `efectivo`; con `credito` debe ser nula (restricción). |
| `pagos_tarjeta` | resta | |
| `pagos_credito` | resta | Solo cuando la forma de pago no es descuento de nómina. |
| `abonos_credito` | resta | |
| `gastos_recurrentes`, `ingresos_recurrentes` | — | Plantilla: la cuenta que heredan sus ocurrencias al confirmar. |
| `tarjetas` | — | `cuenta_pago_id`: cuenta habitual para pagarla. |
| `creditos` | — | `cuenta_pago_id`: cuenta habitual de sus pagos y abonos. |

Índice por `(cuenta_id, fecha)` donde haya fecha.

### Saldo (dominio puro, `app/dominio/cuentas.py`)

```
saldo(cuenta, movimientos, hoy) =
  saldo_inicial
  + Σ entradas − Σ salidas     sobre movimientos con
                               fecha > fecha_saldo_inicial (o todos si es nula)
                               y fecha ≤ hoy
```

Una sola función recibe la lista de movimientos ya normalizados
(`fecha`, `monto_centavos`, `sentido`) y no sabe de tablas. El servicio
(`app/servicios/servicio_cuentas.py`) arma esa lista con una consulta por origen,
filtrada por dueño, y la reutilizan la pantalla de cuentas, el historial y el Panel.

### Lo que no cuenta en el saldo

- Gastos con crédito (sale el **pago** a la tarjeta, no la compra).
- Pagos de créditos con descuento de nómina.
- Cualquier movimiento sin cuenta.
- Movimientos con fecha futura (hasta que llega su día).

## Experiencia

### Pantalla «Cuentas» (reemplaza «Ahorro»; `/ahorro` redirige a `/cuentas`)

- Total disponible arriba y una tarjeta por cuenta activa con su saldo de hoy.
- Lo que hoy hace «Ahorro» (rendimientos, tasa, proyección) se conserva en las de tipo
  ahorro.
- Al abrir una cuenta: historial único en orden de fecha con todos los orígenes,
  cada renglón diciendo de dónde viene («Pago a tarjeta Banco Ficticio», «Nómina»,
  «Transferencia a Efectivo», «Ajuste»).
- **Transferir:** origen, destino, fecha, monto, nota. Origen o destino puede ser
  «Fuera de mis cuentas».
- **Ajustar al saldo del banco:** se escribe el saldo que muestra el banco; si
  difiere, se registra un ajuste por la diferencia con fecha de hoy.
- **Nueva cuenta:** tipo, nombre, banco, saldo al final de hoy (fecha editable),
  principal.
- Una cuenta con movimientos no se borra: se desactiva y deja de ofrecerse.

### Campo «Cuenta» en formularios

Aparece solo si hay al menos una cuenta activa. Valor inicial:

| Formulario | Cuenta por omisión |
|---|---|
| Gasto con débito | la principal de débito |
| Gasto en efectivo | la cuenta de tipo efectivo (si hay una) |
| Gasto con crédito | no se muestra |
| Ingreso | la principal |
| Pago a tarjeta | `cuenta_pago_id` de la tarjeta |
| Pago o abono de crédito | `cuenta_pago_id` del crédito (no con descuento de nómina) |
| Confirmar un fijo | la de su plantilla |

Tarjetas y créditos ganan el campo «Cuenta de pago habitual»; las plantillas de fijos,
«Cuenta».

### Panel

Una tarjeta «Dinero disponible» con el total y el saldo de cada cuenta activa, servida
en la misma respuesta del Panel.

## Migración

Una migración de Alembic que:

1. Renombra `cajas_ahorro` → `cuentas` y `movimientos_ahorro` → `movimientos_cuenta`
   conservando datos, RLS y políticas (se recrean con nombres nuevos si hace falta).
2. Agrega `tipo`, `saldo_inicial_centavos`, `fecha_saldo_inicial`, `principal`.
3. Convierte `aportacion` → `entrada` y `retiro` → `salida`; agrega
   `ajuste_a_favor`, `ajuste_en_contra` y `transferencia`.
4. Agrega `cuenta_id` y `cuenta_pago_id` según la tabla de arriba, todas nulas.

Invariante probada: el saldo de cada caja antes de la migración es idéntico al de su
cuenta después. Antes de publicar se le resume al dueño qué cambia en producción.

## Respaldo, restauración y exportación

- `copia_de_datos.py`, `restaurar_usuario.py` y `cargar_respaldo_local.py` usan los
  nombres nuevos; un respaldo anterior (con `cajas_ahorro`) se sigue restaurando
  (se mapea a los nombres nuevos).
- La exportación CSV y Excel gana la columna «Cuenta».
- `test_respuestas_de_referencia.py`: solo se agregan las claves nuevas a la lista
  permitida; las respuestas de referencia no se regeneran.

## Validaciones

- Montos positivos; tipos válidos; transferencia con origen ≠ destino.
- La cuenta referida es del usuario y está activa (al crear o cambiar).
- Gasto con crédito sin cuenta; pago con descuento de nómina sin cuenta.
- A lo más una cuenta principal de débito.
- Mensajes al usuario en español, sin trazas.

## Pruebas

- **Dominio** (`cuentas.py`): saldo con fecha nula; movimiento el mismo día del saldo
  inicial (no cuenta); movimiento al día siguiente (cuenta); fecha futura (no cuenta
  hasta su día); cruce de año; ajustes y transferencias.
- **Servicio:** cada origen suma o resta con su signo; gasto con crédito y pago con
  descuento de nómina no mueven saldo; el rendimiento no se cuenta dos veces.
- **Gasto del mes:** transferencias y ajustes no entran a `salidas_de_dinero()`;
  totales y presupuestos sin cambios.
- **Aislamiento:** no se puede vincular ni leer la cuenta de otra persona.
- **Migración:** saldos de cajas idénticos antes y después.
- **Frontend:** campo «Cuenta» con su valor por omisión en cada formulario; pantalla
  Cuentas (transferir, ajustar, desactivar); tarjeta del Panel; claro y oscuro, 375 px.

## Fuera de alcance

- Conciliación automática con el banco (descargas, APIs bancarias).
- Saldo proyectado con pagos futuros.
- Varias monedas.
