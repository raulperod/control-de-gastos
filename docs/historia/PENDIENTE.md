# Pendiente

Continuación del trabajo en **Control de Gastos**. Última sesión: 15 de agosto de 2026.
Se corrigieron los tres defectos de los créditos (antes sección 1) y se reparó
`instalar.bat`, que no detectaba un entorno virtual copiado de otra computadora.

## Dónde quedó todo

El sistema está completo y funcionando. Arranca con `run.bat` en
`http://127.0.0.1:8766`. La base (`datos\finanzas.db`) está **vacía**, con solo el
catálogo inicial de 10 etiquetas: quedó lista para datos reales y todavía no se ha
capturado ninguno.

Estado verificado al cerrar la sesión:

```bash
cd backend && .venv\Scripts\python.exe -m pytest -q
```

371 pruebas de backend en verde. Frontend: `npm run verificar-tipos` limpio,
`npm run build` sin errores y 32 de Vitest, de las que 12 son de componentes.

---

## 1. Defectos de los créditos — **corregidos**

Los tres que documentaba esta sección quedaron resueltos, con pruebas:

- **Validación de respaldos**: `TABLAS_ESPERADAS` y `COLUMNAS_ESPERADAS` ya incluyen
  `creditos` y `pagos_credito`, así que un respaldo anterior a los créditos se rechaza
  con un mensaje claro en vez de restaurarse y romper el panel. Se descartó comparar
  `alembic_version` contra las revisiones conocidas: rechazaría respaldos antiguos cuya
  estructura sí sirve y dejaría al usuario sin poder recuperar sus datos; quien decide
  la compatibilidad son las comprobaciones de tablas y columnas. El ayudante
  `_base_con_tablas_vacias` de `test_api_robustez.py` ahora deriva su lista de
  `TABLAS_ESPERADAS` en vez de repetirla, que fue lo que permitió la desincronización.
- **Exportación**: los pagos de crédito ya salen en el CSV/XLSX como
  `"Pago de crédito"` con monto negativo. Los de descuento de nómina **se incluyen**
  con la marca «(descuento de nómina)» y su forma de pago, decisión documentada en el
  README: la exportación es un registro de movimientos, no el cálculo del gasto.
- **Código muerto y edición**: se borró `servicio_creditos.total_pagos_del_mes`, y la
  pantalla de Créditos ya permite corregir descripción, institución y etiqueta desde el
  detalle. De paso, `actualizar` pasó a `model_dump(exclude_unset=True)` como el resto
  de los servicios, para poder **quitar** una etiqueta y no solo cambiarla.

---

## 2. Revisión con los subagentes — **ejecutada**

Los seis revisores corrieron sobre el módulo de créditos. **Ninguno encontró un defecto
de corrección en el dinero.** Las invariantes centrales quedaron confirmadas
empíricamente, no solo leídas: `suma(capital) == monto_original` y saldo final en cero
exacto se sostuvieron en más de 13,000 calendarios generados por fuzzing, y el
calendario quincenal con recorte a fin de mes no mostró huecos, duplicados ni fechas no
crecientes en 5,000 combinaciones que cruzaban años y febreros bisiestos.

### Corregido a raíz de la revisión

- **Deduplicación de altas** (`servicio_creditos.crear`): comparaba solo descripción,
  monto, plazo y fecha del primer pago dentro de una ventana de 10 s. Dos créditos
  legítimamente distintos que coincidieran en esos cuatro campos hacían que el segundo
  alta **desapareciera sin error**. Ahora compara todos los campos que definen el
  crédito. Es plausible al migrar varios créditos de una hoja de cálculo de un jalón.
- **`institucion` vs `etiqueta_id` en `actualizar`**: quedaron asimétricos al introducir
  `exclude_unset`. Ahora un nulo explícito vacía cualquiera de los dos; la descripción
  es la única excepción, porque su columna no admite nulos.
- **Textos que engañaban sobre dinero** en `Creditos.tsx`: «El resto son intereses» era
  falso en cuanto existe un crédito sin tasa — de ese saldo no se sabe cuánto es capital.
  Además el detalle ya explica por qué aparecen «—» sin tasa, y «No, se descuenta» ya
  dice de dónde.
- **Cobertura**: la exclusión del descuento de nómina está implementada **dos veces** en
  `consultas.py` (total y desglose por etiqueta) y solo la primera tenía prueba. Ahora
  las tres vías —total, gráfica y presupuestos— están cubiertas. También se cubrió la
  transición de estado activo → liquidado → activo al marcar el último pago.
- Esquema muerto `MarcarPagoCredito` eliminado; docstring de `generar_calendario`
  corregido (prometía un ajuste del último pago sin tasa que el código no hace, ni debe).

### Lo que la auditoría descubrió sobre `pago_sugerido`

Midió algo que cambia el diagnóstico. Primero probó ajustar el pago sugerido unos
centavos: solo reparaba el 5.6 % de los fallos. Después amplió la red a **±$2,000
en pasos de $0.50 sobre 200 casos** del rango extremo y **ninguno** encontró un
pago que `generar_calendario` aceptara.

Es decir: no es que el pago sugerido esté mal calculado ni que la banda válida
quede lejos. Para esas combinaciones **no existe ningún pago fijo** que amortice
en exactamente ese plazo sin caer en uno de los dos errores —quedarse corto de
interés o liquidar antes de tiempo—. El conjunto solución está vacío.

Eso reencuadra el problema: no hay nada que arreglar en `pago_sugerido`. Lo que
sobra es que `simular()` devuelva un número en un rango donde ningún número sirve.
Si algún día se quiere cerrar, lo honesto es que `simular()` detecte el caso y
responda «con esa tasa y ese plazo no hay un pago fijo que funcione; sube el plazo
o baja la tasa», en vez de proponer una cifra que el alta va a rechazar.

### Hallazgo real que se decidió NO corregir

`pago_sugerido()` puede proponer un pago que `generar_calendario()` rechaza. Reproducible
con monto $100,000.00, 96 pagos y tasa 200 % anual. La causa: con tasas muy altas y
plazos largos la anualidad tiende al pago de solo interés, y ambos caen en el mismo
centavo al redondear.

Se intentó corregir redondeando hacia arriba y **se revirtió**: elimina ese modo de
fallo pero dispara el contrario («el pago liquida el crédito antes de completar el
plazo»), de 703 a 6,932 casos sobre 20,000. Forzar el pago un centavo por encima del
interés tampoco sirve: «funciona», pero produce un calendario absurdo con 95 pagos
mínimos y uno final gigantesco, que es peor que un error honesto.

Lo decisivo: en el rango que de verdad se contrata —tasa hasta 45 %, plazo hasta 10
años— **las dos versiones aceptan el 100 % de 20,000 casos**. El fallo solo aparece con
tasas ≥ 25-40 % combinadas con plazos ≥ 90 pagos, y cuando aparece el sistema se niega
con un mensaje claro en español, sin producir cifras incorrectas. La corrección de
fondo sería que `simular()` valide su propia propuesta antes de devolverla, para que la
interfaz no sugiera un número que el alta rechazará; no se hizo por no justificarse.

---

## 3. Huecos funcionales — **cerrados**

Los cinco quedaron expuestos en la interfaz. No hizo falta tocar el backend: todos los
endpoints ya existían y estaban probados; lo único que faltaba era la pantalla.

- **Deshacer una aportación** (el que el documento marcaba como el más molesto): cada
  renglón del desglose de una meta tiene su botón, con confirmación que describe fecha,
  monto y nota. Ya no hay que borrar la meta completa.
- **Archivar una meta**, con «Reactivar» para revertirlo y una casilla «Ver archivadas».
  Es la alternativa a eliminar: conserva la meta y sus aportaciones, solo dejan de
  estorbar en la lista y en el panel.
- **Editar una compra a MSI** (descripción y etiquetas) desde el detalle, con el mismo
  patrón y la misma advertencia que la edición de créditos.
- **Editar, dar de baja y eliminar nóminas y gastos fijos**. Dar de baja usa
  `activa: false` y es reversible: la plantilla deja de sugerir ocurrencias pero los
  movimientos ya confirmados se conservan. Eliminar es lo irreversible y su diálogo
  remite explícitamente a «Dar de baja» como opción menos drástica.
- **Filtrar gastos por tarjeta y por rango de monto**, con aviso cuando el monto inicial
  supera al final, porque en ese caso ningún gasto puede cumplir el filtro.

Dos correcciones a lo que decía este documento: la ruta para borrar una aportación es
`DELETE /api/metas/aportaciones/{id}`, no anidada bajo la meta; y
`recurrentesApi.listarIngresos/listarGastos` no pasaban `incluir_inactivas`, que el
backend sí aceptaba, así que se agregó el parámetro.

Se cubrieron con pruebas las rutas que la interfaz empezó a usar y no tenían: filtro por
tarjeta, rango de monto acotado por ambos extremos, y que dar de baja una plantilla la
saque de las sugerencias sin borrar lo ya confirmado.

---

## 3 bis. Pendientes que dejó la revisión de los subagentes

Ordenados por lo que más se nota. Ninguno es un defecto de corrección.

- **Accesibilidad de la tabla de amortización**: con 360 pagos hay que tabular por cada
  fila antes de llegar a los botones del crédito. Mover las acciones antes de la tabla y
  dar `role="region"` + `tabIndex={0}` al contenedor con scroll.
- **`GraficaCompromisos` es muda para un lector de pantalla**: sin `aria-label` ni tabla
  alternativa. Es compartida, así que arreglarla cubre Créditos y el panel a la vez.
- **`BarraProgreso` sin `aria-label`**: con varias tarjetas se anuncia «62 %, barra de
  progreso» sin decir de qué crédito.
- **El panel esconde la sección de créditos cuando no hay ninguno**, sin `EstadoVacio`,
  a diferencia de Presupuestos y Metas. Un usuario nuevo no descubre la función.
- **Etiqueta desactivada en un `<select>`**: si la etiqueta de un registro se desactiva
  después, el selector aparece en blanco aunque el registro sí la tenga. Mismo patrón en
  `Creditos.tsx`, `Msi.tsx` y `Presupuestos.tsx`: o se arregla en las tres o en ninguna.
- **`consultaEtiquetas` sin manejo de error** en cinco pantallas: si falla, los
  selectores muestran solo «Sin etiqueta» sin avisar.
- **`CreditoLeer` tipa `tipo`, `periodicidad`, `forma_pago` y `estado` como `str`** en
  vez de reusar los `Literal` del mismo archivo, mientras el frontend sí los estrecha.
- **Pruebas menores que faltan**: amortización real en los extremos de plazo (2 y 360) y
  tasa máxima, el borde `pagos_realizados == num_pagos - 1`, y febrero bisiesto mensual.
- **`restaurar()` captura solo `OSError`** al devolver la base a su sitio; con otra
  excepción el usuario quedaría sin `finanzas.db` en su ruta, aunque el contenido
  sobrevive en `.anterior`.

---

## 4. Deuda técnica — atendida

- **Poda de respaldos**: `crear_respaldo` llama a `podar_respaldos()`, que conserva las
  `RESPALDOS_A_CONSERVAR` (20) más recientes. Si un archivo no se puede borrar porque
  está abierto, se omite en silencio: la poda es higiene, nunca un motivo para que
  falle un respaldo que ya se generó bien.
- **Consultas del panel**: `_evolucion` usa `consultas.totales_por_mes`, que agrupa con
  `strftime('%Y-%m', fecha)` en cuatro consultas —no tres por mes—. Son cuatro y no
  tres porque los pagos de crédito son un agregado aparte, con su exclusión de nómina.
  Hay dos pruebas: una compara la gráfica contra los agregados mes por mes para
  garantizar que el refactor no movió cifras, y otra cuenta las consultas para que el
  costo no vuelva a crecer con los meses.
- **N+1 en `MensualidadMSI.compra`**: resuelto con `selectinload` en
  `servicio_tarjetas.detalle_periodo`.
- **`ArchivoRespaldo`**: ya tiene esquema Pydantic y `response_model`; el campo se llama
  `fecha_hora` y el frontend lo muestra con `formatearFechaHora` en vez de recortarlo.
- **Accesibilidad**: los selectores de color anuncian «Verde» y no el hexadecimal, vía
  `utilidades/colores.ts` compartido entre Ajustes y Tarjetas; `SelectorEtiquetas` ya
  va con `role="group"` y nombre.
- **Aserciones `as number`**: eliminadas de `Msi.tsx`, `Metas.tsx`, `Presupuestos.tsx` y
  las dos que quedaban en `Creditos.tsx`, estrechando dentro de `mutationFn`/`queryFn`.
- **Regla duplicada en `Msi.tsx`**: se agregó `GET /api/msi/simular`, que devuelve el
  reparto calculado por el dominio. La interfaz ya no hace `Math.floor` y además avisa
  cuándo la primera mensualidad es mayor por el residuo, que antes ni se mencionaba.

- **Duplicación en el frontend**: hecha. Eran **20** tríos carga/error/vacío, no 15,
  repartidos en 10 archivos, y 6 tablas.

  `<EstadoConsulta>` (en `Basicos.tsx`) recibe los hijos como **función**, no como
  nodo. Esa decisión es la que da la garantía: los hijos solo se evalúan cuando hay
  datos, así que dentro `datos` ya no es opcional y desaparecen los `?? []` y los
  `data &&` repetidos. Antes era posible —y pasaba— escribir el caso de éxito sin el
  de error; ahora no hay forma de pintar contenido sin que el error esté cubierto.

  `componentes/comunes/Tabla.tsx` toma las columnas como datos y se encarga del
  envoltorio, del `<thead>`, del `sr-only` de las columnas de acciones y de quitarle
  la separación derecha a la última columna, que era el detalle que se olvidaba al
  copiar el bloque. Admite `desplazable` para los calendarios con encabezado fijo y
  `pie` para la fila de totales del detalle de tarjeta. El parámetro `relleno` existe
  solo porque MSI usa `px-4` donde el resto usa `px-3`: se dejó configurable en vez de
  unificarlo para no cambiar el aspecto de una pantalla sin que nadie lo pidiera.

  Verificado ejecutando la aplicación contra una base temporal con datos ficticios,
  no solo compilando: las diez pantallas renderizan sin errores de consola, y se probó
  de punta a punta el borrado de una aportación (el avance de la meta bajó y la meta
  sobrevivió).

---

## 5. Decisiones ya tomadas (no relitigar)

Para no volver a discutirlas en la próxima sesión:

- **Stack**: FastAPI + SQLite + React/TS, el backend sirve el build. Elegido por el
  usuario.
- **Dinero**: enteros de centavos en toda la pila. Conversión solo al presentar.
- **Tasa de créditos**: opcional, en puntos base enteros. Con tasa hay amortización;
  sin tasa no se inventa el reparto.
- **Descuento de nómina**: configurable por crédito y excluido del gasto del mes.
- **Presupuestos**: copiar los del mes anterior es una acción explícita del usuario,
  nunca automática al consultar.
- **Recurrentes**: se confirman del más antiguo al más reciente.
- **Separador del CSV**: coma. Es el separador de lista de la configuración regional
  es-MX; un revisor sugirió punto y coma y se descartó a propósito.
- **Flujo de trabajo**: el usuario prefiere que se construya de corrido y se le entregue
  verificado, sin pausas de confirmación por fase.

---

## Cómo verificar antes de cerrar cualquier cambio

```bash
cd backend && .venv\Scripts\python.exe -m pytest -q
```

```bash
cd frontend && npm run build
```

Si se toca `app/dominio/`, agregar pruebas de casos límite (meses cortos, febrero
bisiesto, cruce de año, residuo de centavos). Si se toca el esquema:

```bash
cd backend && .venv\Scripts\python.exe -m alembic revision --autogenerate -m "descripción en español"
```
