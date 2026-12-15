# Correcciones de la revisión de diseño — diseño

Fecha: 9 de noviembre de 2026.
Estado: **aprobada por el dueño** (9 de noviembre de 2026).

Origen: la revisión página por página del 8 de noviembre (28/40). El dueño pidió
«corrige todo» y aclaró que **«vencido» significa «pagado en el banco pero no
registrado»**, no deuda.

## 1. Lo vencido se dice «sin registrar»

Pasó la fecha límite y no hay pago registrado: la app no sabe si se pagó. Deja de
afirmar una deuda.

- **Palabras.** Se usan en Panel, Tarjetas, detalle de tarjeta y Créditos por igual:
  - el bloque: «Pagos sin registrar»;
  - el renglón: «Pasó la fecha de pago el dd/mm/aaaa»;
  - la insignia: «Sin registrar».
  - Desaparecen «Vencido», «venció hace N días», «Se te pasó la fecha de pago» y «pagos vencidos por registrar».
- **Color.** Tono de atención (`text-atencion`, `bg-atencion-suave`), no el rojo de
  `negativo`, con texto que lo explica. El rojo queda para lo que sí es un problema:
  un saldo por pagar **antes** de su fecha que ya excede el límite, presupuestos
  excedidos y saldos negativos.
- **Panel, frase del resumen.** «…, pero tienes $X vencidos» pasa a «… Además, hay
  $X en pagos sin registrar.»

## 2. Lo sin registrar se agrupa y tiene tope

- **Panel.**
  - Un renglón por tarjeta o crédito, no por corte: «Tarjeta Dos · 23 cortes sin registrar · $X», con enlace a su detalle.
  - Muestra como máximo 5 grupos, ordenados por el más antiguo.
  - Si hay más, «Ver los N restantes» los despliega en el mismo lugar.
- **Tarjeta en la lista de Tarjetas** (`ResumenTarjetaCredito`): una sola línea, «N
  cortes sin registrar · $X», en lugar de la lista de cortes.
- **Detalle de tarjeta.**
  - Se quita el bloque repetido de `ResumenTarjetaCredito` (`conEnlace=false`).
  - Los cortes viven solo en «Cortes por pagar».
  - Si son más de 6, se muestran los 6 más recientes y «Ver los N anteriores».

## 3. Registrar lo pendiente de una vez

- **Tarjeta.**
  - **Botón.** En «Cortes por pagar», si hay cortes sin registrar, aparece «Registrar
    pagos atrasados». Abre el diálogo de pago ya existente con estos valores:
    - monto: la suma de los saldos sin registrar, editable;
    - fecha: hoy, editable;
    - nota: «Pagos atrasados hasta el corte del dd/mm/aaaa».
  - **Reparto.** Basta un solo pago, porque los pagos ya se reparten primero al corte
    más antiguo (`repartir_pagos_entre_cortes`).
  - **MSI.** Las mensualidades de esos cortes se marcan como pagadas. Para eso, el
    pago acepta `marcar_mensualidades_hasta: date | None`, que marca las de **todos**
    los cortes con fecha menor o igual.
  - **Validación.** Si el monto no alcanza para lo pendiente de esos cortes (la suma
    de sus saldos, la misma que precarga el diálogo), se responde un error en
    español y no se guarda nada. No se exige la suma de las mensualidades: un corte
    ya pagado sin marcar sus MSI no debe nada.
- **Crédito.**
  - **Endpoint nuevo.** «Marcar pagados los atrasados» usa
    `POST /creditos/{id}/pagos-atrasados`, que marca todos los pagos no pagados con
    `fecha_programada < hoy`.
  - **Atrasado** significa con fecha anterior a hoy: el pago programado hoy todavía no cuenta ni se marca.
  - **Fecha de pago.** Cada uno queda con `fecha_pago = fecha_programada`, porque se
    pagaron a tiempo y solo faltaba anotarlo.
  - **Confirmación.** El diálogo nombra cuántos pagos y el total.
  - **Vista previa.** Antes de confirmar se muestra la lista de fechas.
  - **Deshacer.** Cada pago se puede desmarcar con el «Desmarcar» que ya existe.
- **Acceso desde el Panel.** El renglón agrupado del Panel lleva al detalle, donde
  está el botón. No se registra nada desde el Panel.

## 4. Conclusiones con datos incompletos

- **Simulador**, que pasa a llamarse **«Proyección»** en la navegación, el título y
  la pestaña. La ruta `/simulador` redirige a `/proyeccion`.
  - Sin ingresos recurrentes activos, arriba aparece un aviso de atención: «No tienes
    nómina ni ingresos fijos: la proyección no incluye ingresos futuros.», con el enlace
    «Configurar en Fijos y nómina».
  - En ese caso, la alerta «N meses cierran en negativo» dice «…si no entra ningún
    ingreso».
- **Fijos y nómina.**
  - Si no hay nada configurado, el panel «Por confirmar» ya no dice «Todo al día».
  - En su lugar, el estado vacío dice «Agrega tu nómina y tus gastos fijos para que la
    app te recuerde confirmarlos.», con el botón para agregar.
  - «Todo al día» queda solo cuando sí hay recurrentes y nada pendiente.

## 5. Navegación agrupada

La barra lateral agrupa las 12 secciones bajo títulos discretos (`text-suave`,
pequeños, en mayúscula normal):

| Grupo | Secciones |
|---|---|
| — | Panel |
| Día a día | Gastos, Ingresos, Fijos y nómina |
| Deudas | Tarjetas, Meses sin intereses, Créditos |
| Planear | Presupuestos, Proyección |
| Ahorro | Cajas de ahorro, Metas de ahorro |
| — | Ajustes |

El menú compacto del celular conserva una sola fila desplazable en ese mismo orden.
No se fusionan Metas y Cajas en esta ronda.

## 6. Gastos abre en el mes actual

- Al abrir, el filtro va del primer día al último del mes de hoy.
- Hay un selector de mes con flechas, como el del Panel, y la opción «Todo el
  historial».
- «Limpiar filtros» vuelve al mes actual.

## 7. Detalles de sistema visual y textos

- **Ingresos.**
  - Insignias de tipo: nómina usa acento; las demás, el tono neutro. Ninguna usa
    atención ni positivo.
  - El monto pasa a `text-texto`. El verde se reserva para el balance.
- **Ajustes.**
  - Un solo botón principal por pantalla. «Cambiar contraseña» y «Guardar umbrales»
    pasan a secundarios; los diálogos conservan su principal.
  - «Retención de ISR del ahorro» sale de «Umbrales de alerta» a un panel propio,
    «Cajas de ahorro».
  - Orden: Apariencia, Etiquetas, Umbrales de alerta, Cajas de ahorro, Exportar
    movimientos, Mis datos, Contraseña, Verificación en dos pasos.
- **Nombres unificados.**
  - «Ver dadas de baja» en Fijos y nómina pasa a «Ver archivados», como en Metas
    («Ver archivadas»).
  - En el Panel, «Definir presupuestos» pasa a «Editar presupuestos», igual que el
    botón de la página.
- **Conteos.** `plural()` formatea la cantidad con `Intl.NumberFormat("es-MX")`:
  «2,880 gastos encontrados».
- **Accesibilidad.** «Editar tarjeta» lleva `aria-label="Editar la tarjeta {nombre}"`.
- **MSI.** «3 de 24 facturadas · 0 pagadas» pasa a «3 de 24 mensualidades cobradas ·
  0 registradas como pagadas». «Restan $X» no cambia.
- **Presupuestos.** El editor muestra, debajo de cada etiqueta, «El mes pasado:
  $X». El dato sale de las mismas `salidas_de_dinero()` (regla de `CLAUDE.md`).
- **Recuperar contraseña.** La descripción dice «Te mandaremos un enlace para que
  definas una nueva.»
- **Cajas de ahorro.**
  - El placeholder de la tasa pasa a «Ej. 4.5».
  - «Una vez al mes» no se parte en dos líneas.
- **Modo oscuro.** El segmento elegido de `ControlSegmentado` sube de contraste: el
  token `--color-segmento` oscuro se aclara hasta cumplir 3:1 contra `bg-control`.

## 8. Fuera de alcance

- Fusionar Metas y Cajas.
- Registrar pagos desde el Panel.
- Cambiar cómo se calcula el gasto del mes.

## 9. Pruebas

- **Backend.**
  - `marcar_mensualidades_hasta` marca las mensualidades de varios cortes y
    falla en español si el monto no alcanza.
  - `pagos-atrasados` marca solo los pagos con fecha menor o igual a hoy y pone
    `fecha_pago = fecha_programada`.
  - El aislamiento por dueño se cubre en las dos rutas.
- **Frontend**, con pruebas de componente que fallan contra el código anterior:
  - agrupación y tope del Panel;
  - textos «sin registrar»;
  - botón y diálogo de registro en bloque, para tarjeta y para crédito;
  - aviso de la Proyección sin ingresos;
  - estado vacío de Fijos y nómina;
  - Gastos en el mes actual;
  - `plural` con miles;
  - `aria-label` de «Editar tarjeta».
- **Manual en local.** Con el escenario de carga, revisar Panel, Tarjetas, detalle,
  Créditos, Proyección, Gastos y Ajustes en claro, oscuro y 375 px.
