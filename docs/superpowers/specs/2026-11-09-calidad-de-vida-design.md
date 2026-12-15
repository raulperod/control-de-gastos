# Mejoras de calidad de vida — diseño

Fecha: 9 de noviembre de 2026.
Estado: **pendiente de aprobación del dueño**.

Origen: la revisión de calidad de vida del 9 de noviembre, sección por sección. El dueño
pidió «aplica todos en orden». Para los abonos a capital eligió que **se decida en cada
abono** si se reduce el plazo o la mensualidad.

Restricciones que valen para todo: las reglas de `CLAUDE.md` (centavos enteros, fechas
como texto ISO, sin `new Date("AAAA-MM-DD")`, todo en español, colores desde tokens,
claro y oscuro). **Ninguna mejora agrega consultas periódicas ni refetch al enfocar**
(regla 8). Lo que se recuerda entre visitas va en `localStorage` con `try/catch` y la
pantalla funciona igual si no hay nada guardado.

## Ronda 1 — Captura diaria

1. **Enter guarda.**
   - Los formularios de Gastos, Ingresos y Fijos y nómina (plantilla y confirmación)
     pasan a `<form onSubmit>`, con el botón principal como `type="submit"`.
   - Enter guarda desde cualquier campo, salvo en un `<textarea>`.
   - En el celular funciona la tecla «Ir».
   - **Cursor.** Al abrir un gasto o ingreso **nuevo**, el cursor queda en Monto. Al
     editar, no se mueve.
2. **«Hoy» y «Ayer».** Dos botones pequeños junto a la fecha de Gastos e Ingresos.
   - Escriben la fecha ISO de `hoyISO()` y de un día antes, calculada en
     `utilidades/fechas.ts`.
   - El botón que coincide con la fecha elegida se ve marcado.
3. **«Guardar y agregar otro».**
   - Es un botón secundario en el gasto nuevo y en el ingreso nuevo (no aparece al editar).
   - Al usarlo:
     - se guarda;
     - se conservan fecha, forma de pago, tarjeta y etiquetas;
     - se vacían descripción y monto;
     - el cursor vuelve a Monto;
     - aparece «Gasto guardado: {descripción} · $X» dentro del modal.
   - Atajo: Ctrl+Enter.
   - **Lo último usado.** Al guardar un gasto nuevo se recuerdan la forma de pago, la
     tarjeta y las etiquetas. El siguiente gasto nuevo arranca con ellas, y la fecha
     siempre vuelve a hoy.
   - Si la tarjeta o una etiqueta recordada ya no existe o está archivada, se omite
     sin aviso.
4. **«Repetir».**
   - Es una acción por fila en Gastos e Ingresos.
   - Abre el formulario de **alta** con los mismos datos y la fecha de hoy. No hay
     edición en curso, y el cursor queda en Monto.
   - En un gasto que vino de un fijo (`gasto_recurrente_id`), la copia **no** hereda
     ese vínculo: es un gasto suelto.
5. **Botón flotante «Nuevo gasto» en el celular.**
   - Va fijo abajo a la derecha, solo por debajo de `md`, dentro del marco. Respeta
     `env(safe-area-inset-bottom)`.
   - Lleva a `/gastos?nuevo`. En la propia pantalla de Gastos abre el formulario sin
     navegar.
   - Se oculta mientras hay un modal abierto.
   - `main` gana el relleno inferior necesario para que no tape el último renglón.
6. **Errores con «Reintentar».**
   - `EstadoConsulta` en error muestra el botón «Reintentar», que llama a
     `consulta.refetch()`.
   - El error de red dice: «No hay conexión con el servidor. Revisa tu internet e
     inténtalo de nuevo.»
   - `EstadoCarga`, si pasan 4 s sin respuesta, agrega «Despertando el servidor…».
   - Es un temporizador local, no una consulta.
7. **Ingresos sin parpadeo.** La consulta de Ingresos usa `placeholderData:
   keepPreviousData`, igual que Gastos.

## Ronda 2 — Deudas y pagos

8. **Copiar el monto.**
   - Hay un botón con icono y `aria-label="Copiar el monto"` junto a la cifra grande
     de `ResumenTarjetaCredito` y junto al saldo de cada corte en el detalle.
   - Copia la cifra sin signo ni comas, con dos decimales (`1234.56`). El formato sale
     de `utilidades/moneda.ts`.
   - Durante 2 s muestra «Copiado».
   - Si el portapapeles falla, muestra «No se pudo copiar».
9. **«Vence en N días».** Si el próximo pago no registrado de una tarjeta vence en 0
   a 5 días, aparece una insignia de atención: «Vence hoy», «Vence mañana» o «Vence en
   N días».
   - Se ve en la ficha de Tarjetas, en el detalle y en el renglón de tarjetas del Panel.
   - El umbral de 5 días es fijo en esta ronda.
10. **Registrar el pago desde la lista.**
    - Cada ficha de Tarjetas con algo por pagar lleva «Registrar pago». El botón
      navega a `/tarjetas/:id?pagar`, y el detalle abre su diálogo de pago ya
      existente.
    - El monto sale del mismo corte que la ficha muestra como próximo pago (el corte
      cerrado más antiguo que aún no vence). Así la cifra del diálogo es la que el
      usuario vio.
    - Al abrirse, el detalle quita `pagar` de la URL sin tocar otros parámetros.
11. **Fecha al marcar un pago de crédito o MSI.**
    - «Marcar pagado» abre un diálogo corto con la fecha (hoy por omisión) y dos
      atajos: «Hoy» y «En su fecha programada».
    - «Desmarcar» sigue siendo directo.
12. **Compra a MSI desde la tarjeta.**
    - El detalle de tarjeta lleva «Nueva compra a MSI», que navega a
      `/msi?nueva=<tarjetaId>`. MSI abre el formulario con esa tarjeta.
    - Sin parámetro, MSI propone la **última tarjeta usada** en una compra MSI, en vez
      de la primera.
13. **Listas de MSI y créditos.**
    - **Próximo pago.** Cada crédito activo muestra «Próximo pago: $X el dd/mm/aaaa»,
      además de «Liquida el…».
    - **Orden.** Un control segmentado en MSI y en Créditos: «Termina primero» (por
      omisión), «Mayor saldo» y «Mayor mensualidad». La elección se recuerda.
    - **Filtro.** MSI filtra por tarjeta («Todas» por omisión), y el filtro se puede
      fijar con `/msi?tarjeta=<id>`.
    - **Liquidados.** Los paneles de liquidados se pliegan por omisión con «Mostrar N
      liquidados».

## Ronda 3 — Planear y ahorro

14. **Confirmar varios fijos de una vez.**
    - Botón «Confirmar todos» en «Por confirmar» de Fijos y nómina, visible si hay dos
      o más ocurrencias pendientes.
    - Abre un diálogo con casillas, todas marcadas salvo las que traen un gasto
      `parecido`. Cada renglón muestra fecha, nombre y monto sugerido, y el diálogo
      suma el total.
    - **Orden.** Se confirman en el cliente, una por una y **de la más antigua a la
      más reciente** dentro de cada plantilla, con el monto sugerido. Si una falla, se
      detienen las demás de **esa plantilla**; el resumen dice cuáles se registraron y
      cuáles no.
    - El monto no se edita en el lote. Para ajustarlo está el «Confirmar» individual.
15. **Presupuestos.**
    - **Este mes.** En el editor, debajo de cada etiqueta, «Este mes llevas $Z» junto a
      «El mes pasado: $X». Usa el mismo endpoint `gasto-por-etiqueta` con el mes
      mostrado, y se pide al abrir el editor.
    - **Completar.** En el editor, «Completar con el mes anterior» rellena en el estado
      local **solo las etiquetas vacías** con el presupuesto del mes anterior. No
      guarda nada hasta «Guardar presupuestos». Si no hubo presupuestos el mes
      anterior, el botón no aparece.
    - **Sin presupuesto.** El avance agrega al final el renglón «Sin presupuesto: $W»,
      con la lista de etiquetas que gastaron sin tener presupuesto. Las cifras salen
      del mismo `gasto-por-etiqueta`, es decir, de `salidas_de_dinero()`.
16. **Metas.**
    - **Sugerido.** En «Registrar aportación», si la meta tiene ritmo sugerido, el chip
      «Usar sugerido $X» rellena el monto.
    - **Ritmo actual.** Promedio mensual de las aportaciones, contando los meses desde
      la primera aportación hasta hoy, ambos incluidos. Con eso:
      - Si alcanza la fecha objetivo o no hay fecha: «Al ritmo actual (~$Y al mes) la
        alcanzas en {mes aaaa}».
      - Si no alcanza la fecha objetivo: «Vas atrasado: tu ritmo es $Y al mes y
        necesitas $X», con insignia de atención.
      - Con menos de dos meses de historia: «Aún no hay suficientes aportaciones para
        estimar».
      - La cuenta se hace con enteros de centavos y aritmética de `(año, mes)`.
17. **Avisos de guardado.** `AvisoGuardado` en:
    - Metas: «Aportación de $X registrada en {meta}».
    - Cajas de ahorro: «Movimiento de $X registrado en {caja}».
    - Presupuestos: «Presupuestos de {mes aaaa} guardados».
    - Exportación: «Archivo descargado».
18. **Exportar.**
    - **Atajos de rango:** «Este mes», «Mes pasado» y «Este año».
    - Si «Desde» es posterior a «Hasta», se muestra el aviso «La fecha inicial es
      posterior a la final» y se deshabilitan los botones.
    - El botón que se está descargando dice «Preparando…».

## Ronda 4 — Las más grandes

19. **Deshacer tras eliminar** un gasto o un ingreso.
    - Tras eliminar se muestra un aviso con «Deshacer» durante 10 s, que vuelve a
      crear el movimiento con los mismos datos.
    - La confirmación previa **se queda**: «Deshacer» es una red, no un reemplazo.
    - En un gasto que vino de un fijo no se ofrece «Deshacer», porque perdería el
      vínculo con su confirmación. El aviso dice solo «Gasto eliminado».
20. **Filtros en la URL.**
    - Gastos e Ingresos guardan en la URL el rango (`desde`, `hasta`), los filtros, el
      texto, el orden y la página. «Atrás» y recargar los conservan.
    - Sin parámetros, Gastos abre en el mes actual como hoy.
    - Quitar `nuevo` borra solo esa clave.
    - Los cambios de filtro reemplazan la entrada del historial en vez de apilar una
      por tecla (`replace: true`).
21. **Autocompletar la descripción.**
    - **Endpoint nuevo** `GET /gastos/descripciones-recientes`. Devuelve hasta 200
      descripciones distintas del usuario, la más reciente primero. Cada una trae su
      último método de pago, tarjeta, etiquetas y monto.
    - Filtra por `usuario_id` y respeta RLS. Se resuelve en una consulta, más la de
      etiquetas.
    - **En el formulario.** Se pide al abrir el primer gasto nuevo y se invalida al
      guardar un gasto.
    - **Sugerencias.** La descripción ofrece un `<datalist>`. Elegir una descripción
      conocida en un gasto **nuevo** rellena método, tarjeta y etiquetas **solo si el
      usuario no los cambió** en ese formulario. El monto nunca se rellena.
22. **Gastos en el celular como tarjetas.**
    - **Formato.** Por debajo de `sm`, cada gasto es un renglón de dos líneas:
      descripción y monto arriba; fecha, forma de pago y etiquetas abajo.
    - **Acciones.** Tocar el renglón abre la edición. El menú «Más acciones» agrupa
      Repetir y Eliminar.
    - En escritorio la tabla no cambia.
    - Ingresos aplica el mismo formato.
23. **Renovar la sesión antes de expulsar.**
    - Ante una 401 en una petición con token, `pedir` llama una vez a
      `clienteSupabase.auth.refreshSession()`. Si obtiene un token distinto, reenvía la
      petición.
    - Solo si la renovación falla o el reenvío vuelve a dar 401, se avisa que la
      sesión expiró.
    - Una 401 con `sin_segundo_paso` no se reintenta.
    - Si hay un modal con cambios abierto, la expulsión espera. El modal muestra «Tu
      sesión venció y estos datos no se guardaron. Entra de nuevo para continuar.» y el
      botón «Entrar de nuevo».
24. **Abonos a capital en créditos.**
    - Solo en créditos **con tasa**. En uno sin tasa, el botón no aparece y el detalle
      explica: «Sin tasa no se puede recalcular el calendario».
    - **Diálogo.** Pide monto, fecha (hoy por omisión) y modo: «Reducir plazo» (la
      mensualidad se queda y termina antes) o «Reducir mensualidad» (el plazo se queda
      y cada pago baja). Antes de confirmar muestra la vista previa: nueva fecha de
      liquidación o nueva mensualidad, e interés que se ahorra.
    - **Validación.** El monto es positivo y menor que el capital pendiente. Para
      liquidar todo está «Liquidar anticipadamente».
    - **Esquema.** Tabla nueva `finanzas.abonos_credito`: `usuario_id`, `credito_id`,
      `fecha`, `monto_centavos`, `modo`, auditoría. Lleva RLS, políticas y migración.
    - **Recálculo** (`app/dominio/creditos.py`). Parte del saldo después del último
      pago pagado, le resta el abono y regenera los pagos **no pagados**:
      - con el mismo pago y menos pagos, si se reduce el plazo;
      - con el mismo número de pagos restantes y un pago nuevo, si se reduce la
        mensualidad.
      - Se mantienen las invariantes de la regla de créditos: el último pago absorbe
        el ajuste y el saldo cierra en cero. La de capital pasa a ser
        `suma(capital de los pagos) + suma(abonos) == monto_original`.
    - **Gasto del mes.** El abono es dinero que sale en su fecha y cuenta en
      `salidas_de_dinero()`, aun en un crédito con descuento de nómina, porque no sale
      del sueldo.
    - **Deshacer.** Solo se puede borrar el **último** abono, y solo si no se ha
      marcado ningún pago después de su fecha. El calendario se regenera sin él.
    - Lo revisa `arquitecto-finanzas`.

## Fuera de alcance

- Edición en línea en la tabla.
- Orden de etiquetas por uso.
- Umbral configurable de «Vence en N días».
- Pago mínimo de tarjeta.
- Abonos a MSI.
- Abrir en la última sección visitada.
- Fusionar Metas y Cajas.

## Pruebas

- **Frontend.** Cada punto lleva una prueba de componente o de lógica que falla
  contra el código anterior. En especial:
  - Enter y Ctrl+Enter;
  - lo último usado ignora tarjetas y etiquetas archivadas;
  - «Repetir» no hereda `gasto_recurrente_id`;
  - el monto copiado sin formato;
  - el umbral de 5 días;
  - el orden de «Confirmar todos» y su corte ante un fallo;
  - «Completar» no pisa lo escrito;
  - el ritmo de metas con menos de dos meses;
  - el rango invertido en Exportar;
  - Deshacer recrea el movimiento;
  - los filtros sobreviven a recargar;
  - el reintento de sesión ocurre una sola vez.
- **Backend.**
  - Descripciones recientes: aislamiento por dueño, unicidad y límite.
  - Abonos, con casos límite:
    - abono en los dos modos;
    - abono que deja un solo pago;
    - abono del día de un pago;
    - la invariante de capital;
    - el saldo final en cero;
    - borrar el último abono restaura el calendario;
    - el abono cuenta en el gasto del mes;
    - aislamiento por dueño.
- **Manual en local.** Con datos ficticios, revisar cada pantalla tocada en claro,
  oscuro y 375 px.
