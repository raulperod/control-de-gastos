# Mejoras de calidad de vida — decisiones y pendientes de la ejecución

Bitácora de la ejecución del plan `2026-11-09-calidad-de-vida.md`: cada decisión que se tomó sin consultar al dueño, con lo que costaría si fuera errónea, y los hallazgos menores que se dejaron para después.

## Decisiones

- Ruling: T3 expone un contexto de modales (contador); T17 lo extiende con la marca "tiene cambios" que Modal ya conoce por su aviso de descartar — evita que T3 adivine una necesidad futura — costo si es errado: un refactor chico en T17.
- Ruling: T14 usa la prueba de aislamiento que ya cubra rutas (test_aislamiento.py u homóloga) — el plan no fija el archivo — costo: ninguno.
- Task 2: Ruling: el minor «lo recordado se omite si el alta abre antes de cargar datos» se regradúa a Important — es el camino de ?nuevo desde Panel y del botón flotante — costo si errado: una ronda de corrección.
- Task 2: Ruling: crédito recordado (o repetido) con tarjeta inválida cae a efectivo — evita un formulario bloqueado — costo: el usuario re-elige crédito.
- Task 4: Ruling: se muestran ambas insignias (Sin registrar de un corte pasado + Vence en N días del próximo) — son cortes distintos y ambos hechos son ciertos — costo: algo de ruido visual
- Task 5: Ruling: trailer «Claude Opus 5.5» se mantiene — es el que fija el recordatorio de atribución del controlador — costo: ninguno.
- Task 6: Ruling: en MSI «En su fecha programada» usa fecha_corte (lo único que trae Mensualidad; la pantalla la muestra como «Se carga al corte») — el límite de pago no viene en el tipo — costo: la fecha de pago registrada queda en el corte y no en el límite
- Task 6: Ruling: el minor «Enter con pendiente envía de nuevo» se regradúa a Important — puede registrar un pago doble — costo: una ronda.
- Task 8: Ruling: plantillaId admite string ("ingreso:5"/"gasto:5") — los ids de ingresos y gastos son espacios distintos — costo: ninguno.
- Task 8: Ruling: desmarcar una ocurrencia desmarca y deshabilita las posteriores de su plantilla — la marca de agua única haría desaparecer las anteriores (CLAUDE.md) — costo: menos flexibilidad en el lote.
- Task 9: dispatched (BASE d55f29d, implementer a976e880ca90c6dba, sonnet). Ruling: «Sin presupuesto» incluye el renglón sin etiqueta si gasto-por-etiqueta lo trae — es dinero gastado sin presupuesto — costo: ninguno.
- Task 10: dispatched (BASE 2fc3363, implementer ac3a2ed32477bc500, sonnet). Ruling: ritmo 0 => insuficiente — evita dividir entre cero — costo: ninguno.
- Task 11: Ruling: el aviso de presupuestos usa nombrePeriodo tal cual («Presupuestos de noviembre de 2026 guardados») — el plan cita «noviembre 2026» pero también dice «con el formato de nombrePeriodo»; gana el formato existente y el español natural — costo: una palabra.
- Task 12: dispatched (BASE 281487b, implementer a282af76b05751472, sonnet). Ruling: Deshacer deshabilitado mientras está pendiente y el aviso desaparece al terminar — evita duplicados — costo: ninguno.
- Task 12: Ruling: minors «aviso vence con Deshacer pendiente/fallido» y «carrera A/B en onSuccess» se regradúan a Important — un fallo invisible hace creer que se recuperó el movimiento — costo: una ronda.
- Task 13: dispatched (BASE 92877fb, implementer a11293bb891d349ba, opus — refactor de estado en archivos grandes). Ruling: «Todo el historial» se representa con todo=1 en la URL — sin parámetros significa mes actual — costo: ninguno.
- Task 13: Ruling: se acepta el cambio fuera del brief en App.tsx (tecla N conserva los filtros de la URL en Gastos) — sin él la tecla N borraba los filtros — costo: ninguno.
- Task 13: Ruling: conservar parámetros ajenos al esquema al escribir la URL (minor del revisor) entra en la ronda — es barato y protege a tareas futuras — costo: ninguno.
- Task 15: dispatched (BASE c76e886, implementer a072fc111c0643032, sonnet). Ruling: lo sugerido pasa por las mismas reglas de validez que lo recordado (tarjeta inexistente → efectivo, etiquetas inactivas omitidas) — coherencia — costo: ninguno.
- Task 15: Ruling: «tocado» se conserva tras «Guardar y agregar otro» — el formulario sigue siendo el mismo y el usuario ya expresó su elección — costo: menos autocompletado en esa racha.
- Task 16: dispatched (BASE 7a7f8da, implementer a987a8ee042d76eaf, sonnet). Ruling: la revisión manual a 375 px la hace el controlador en el cierre — evita levantar servidores por tarea — costo: hallazgos visuales llegan al final.
- Task 17: dispatched (BASE 3863a1f, implementer aaea39acaa365d05d, opus — sesión y seguridad). Ruling: la 401 sin segundo paso se reconoce por detail == «Falta la verificación en dos pasos.» — no hay código en la respuesta — costo: si el texto cambia, se renueva una vez de más (inocuo).
- Task 17: Ruling: se acepta que al cerrar o descartar el modal con la expulsión en espera, la expulsión ocurra — sin ello la sesión vencida queda abierta sin aviso — costo: ninguno.
- Task 17: Ruling: aplazar el SIGNED_OUT involuntario mientras haya un modal con cambios; «Salir» y cambio de usuario se aplican de inmediato; ninguna petición sale sin token durante la espera — cumple la spec 23 sin cruzar estado entre usuarios — costo: más superficie en ProveedorSesion.
- Task 17: Ruling: la carrera fuera de alcance (reenvío con token de otro usuario) entra como ronda 2 — es de seguridad y barata — costo: una ronda.
- Task 18: Ruling: reducir plazo = mínimo de pagos hasta saldo cero, último pago = resto + interés; interés ahorrado solo sobre no pagados; sin fechas nuevas — completa lo que el plan deja abierto — costo: ajuste de redondeo distinto al del banco.
- Task 18: Ruling: capital base = suma del capital de los pagos no pagados (no saldo_despues del último pagado) — es igual en el caso normal y correcto con dos abonos seguidos; la firma no recibe monto_original — costo: ninguno.
- Task 18: Ruling: tasa 0 se acepta como tasa capturada (interés ahorrado 0) — la regla es «con tasa», y 0 es una tasa — costo: ninguno.
- Task 19: Ruling: la migración se genera y aplica solo en Supabase local (aditiva); producción al publicar con aprobación — CLAUDE.md pide aprobación para migraciones de producción — costo: ninguno.
- Task 19: Ruling: pagos pagados fuera de orden → 409 antes de abonar — atiende el minor de la Task 18 — costo: el usuario debe ordenar sus pagos primero.
- Task 19: Ruling: la prueba de referencia tolera solo claves NUEVAS en una lista explícita (CLAVES_NUEVAS_PERMITIDAS={"abonos"}); los JSON no se regeneran y faltantes/valores distintos siguen fallando — conserva la garantía sobre montos — costo: la lista hay que mantenerla.
- Task 19: Ruling: si reducir plazo deja num_pagos <= pagos_realizados_al_alta, se ajusta el dato histórico o se rechaza 400; ningún 500 alcanzable — errores al usuario en español — costo: ninguno.
- Task 19: Ruling: aceptados restaurar_pendientes (dominio), bloqueo extra al deshacer y abono dentro de pagos_credito_centavos — necesarios para deshacer exacto y para que el total cuadre — costo: más superficie a revisar por arquitecto-finanzas.
- Task 19: Ruling: rechazar (400) abonos con fecha anterior al último abono o al último pago registrado; «último» por id — elimina los estados atorados — costo: no se pueden capturar abonos atrasados fuera de orden.
- Task 19: Ruling: exportación de movimientos y total_pagos_credito_del_mes incluyen los abonos — no esconder dinero que salió — costo: ninguno.
- Task 19: Ruling: tolerar solo TABLAS_POSTERIORES_AL_PRIMER_RESPALDO={"abonos_credito"}; cualquier otra ausente → ErrorDeRestauracion antes de borrar; resumen lista lo que se vacía — evita pérdida silenciosa — costo: ninguno.
- Task 20: dispatched (BASE a44a457, implementer accfd91b94b5458dc, sonnet). Ruling: simulación con debounce ~400 ms; textos de vista previa y confirmación fijados por el controlador — el plan no los fija — costo: ninguno.
- Task 20: Ruling: en el resumen corto del Panel los abonos quedan dentro de «Pagos de crédito»; el detalle sí los separa — evita un campo nuevo en el backend — costo: menos visibilidad en la lista corta.
- Final: Ruling: una sola pasada con 13 puntos (2 Important + 11 minors baratos y visibles, ver final-fix-brief.md) — los minors elegidos tocan textos falsos, accesibilidad o pasos que la spec pide — costo: una pasada más larga.
- Final: Ruling: CLAUDE.md gana una línea sobre abonos y descuento de nómina — la regla nueva de la spec debe quedar documentada junto a la de nómina — costo: ninguno.
- Final: hallazgos manuales — desborde horizontal a 375 px en MSI y Créditos (ControlSegmentado de orden, T7) y en Panel «Pagos sin registrar» (previo a la rama). Ruling: corregir ambos antes de fusionar — CLAUDE.md prohíbe scroll horizontal — costo: una tarea chica.

## Hallazgos menores diferidos

- Task 1: minor (deferred): formularios nuevos sin noValidate (convención del repo); burbuja nativa no alcanzable hoy
- Task 1: minor (deferred): Enter solo probado en confirmación de Recurrentes; los otros 3 forms sin prueba
- Task 1: minor (deferred): prueba de doble Enter no distingue la guarda isPending del botón deshabilitado
- Task 1: minor (deferred): CampoFecha con atajos desalinea la grilla de 2 columnas (revisar visualmente)
- Task 2: minor (deferred): prueba de gasto_recurrente_id no puede fallar (GastoEntrada no lo incluye)
- Task 2: minor (deferred): «al editar no aparece el botón» pasa también contra el código previo; Ctrl+Enter al editar sin prueba
- Task 2: minor (deferred): Ctrl+Enter no se anuncia en la interfaz
- Task 2: minor (deferred): "intacto" se compara por valor (cambiar y regresar cuenta como intacto)
- Task 2: minor (deferred): prueba de caída de :547 — el waitFor de Efectivo se cumple desde el inicio
- Task 2: minor (deferred): efecto de Repetir omite tarjetas en dependencias (mismo patrón que baseDelAlta)
- Task 3: minor (deferred): pruebas usan getAllByRole("Nuevo gasto")[0], dependen del orden del DOM
- Task 3: minor (deferred): Ingresos con keepPreviousData no atenúa datos viejos (isPlaceholderData)
- Task 3: minor (deferred): ternario anidado en EstadoCarga; z-30 del flotante vs menú compacto sin verificar; pathname exacto "/gastos"
- Task 4: minor (deferred): condición de vencimiento repetida en ResumenTarjetaCredito y Panel
- Task 4: minor (deferred): BotonCopiar crea temporizador tras desmontar; aria-label pierde contexto al decir «Copiado»; prueba no restaura navigator.clipboard
- Task 5: minor (deferred): prueba ?pagar no cubre varios cortes a tiempo (elección del más antiguo)
- Task 5: minor (deferred): useEffect omiten abrirPago/abrirNueva en dependencias
- Task 6: minor (deferred): se puede cerrar el diálogo con Esc mientras pendiente; import fuera de orden; sin prueba de reinicio a hoy al reabrir
- Task 7: minor (deferred): en MSI el texto dice «Mostrar N liquidados» aunque son compras (femenino) — literal de la spec; corregir a «liquidadas» en el cierre
- Task 7: minor (deferred): ?tarjeta= parpadea mientras cargan las tarjetas (validar contra compras)
- Task 7: minor (deferred): «Compras en curso (N)» cuenta todas, no las filtradas
- Task 7: minor (deferred): prueba «Avance» debilitada a findAllByText; formato Prettier en fragmentos
- Task 8: minor (deferred): diálogo de lote se puede cerrar con Esc mientras procesa (no se ve el resumen)
- Task 8: minor (deferred): ocurrencias posteriores a una con parecido quedan sin marcar sin texto que lo explique
- Task 8: minor (deferred): resumen no da el motivo del fallo
- Task 9: minor (deferred): «Sin presupuesto» no se ve si el mes no tiene presupuestos
- Task 9: minor (deferred): si falla la consulta del mes, «Este mes llevas» y «Sin presupuesto» desaparecen sin aviso
- Task 9: minor (deferred): sin prueba del filtro >0 ni de «Completar» con texto inválido
- Task 10: minor (deferred): chip «Usar sugerido» aparece con sugerido 0; aviso lee monto de la clausura (frágil)
- Task 11: minor (deferred): avisos de cotejo y ajuste de rendimiento en Ahorro sin prueba
- Task 11: minor (deferred): exportar no limpia el aviso al fallar (error y «Archivo descargado» a la vez)
- Task 11: minor (deferred): atajos de rango no marcan el activo
- Task 12: minor (deferred): AvisoDeshacer sin contenedor de superficie (revisar visual en claro/oscuro)
- Task 12: minor (deferred): Ingresos sin prueba de la carrera A/B
- Task 12: minor (deferred): deshacer.reset() al eliminar B pierde el error de un deshacer A en curso que luego falla
- Task 13: minor (deferred): un marcador de «este mes» cambia de mes con el tiempo (consecuencia de sin parámetros = mes actual)
- Task 13: minor (deferred): sin prueba de que «Todo el historial» → un mes quita todo=1; sin prueba de teclear durante el retardo
- Task 14: minor (deferred): filtro manual por usuario_id se omite si la sesión no tiene usuario (no explotable; podría lanzar RuntimeError)
- Task 15: minor (deferred): prueba «al editar» no aísla la guarda enEdicion; datalist muestra sugerencias cacheadas al editar
- Task 16: minor (deferred): al elegir opción del menú el foco queda en body (devolverlo al botón antes de abrir diálogo); Tab no cierra el menú; sin Home/End
- Task 17: minor (deferred): aviso duplicado con dos modales apilados con cambios; cada 401 durante la espera reintenta renovar (ruido)
- Task 17: minor (deferred): A re-entra desde otra pestaña durante la espera: consultas quedan en error tras el modal hasta navegar
- Task 17: minor (deferred): sin localStorage, un «Salir» en otra pestaña se toma por involuntario (no expone datos nuevos)
- Task 17: minor (deferred): prueba de token vigente de otra persona no afirma que el oyente no se llama; sin prueba con - y _ en base64url
- Task 18: minor (deferred): pagos pagados fuera de orden dejan saldo_despues inconsistente — vigilar en Task 19
- Task 19: minor (deferred): restaurar_pendientes sin validar tipos/primer_numero; pagos_realizados_al_alta no se restaura al deshacer; «Pago N de M» se reetiqueta tras reducir plazo
- Task 19: minor (deferred): porcentaje_avance cuenta pagos, no dinero (con reducir plazo queda bajo) — decidir en Task 20
- Task 20: minor (deferred): «Pagos de crédito» cifra distinta entre resumen corto y detalle (consecuencia de la ruling); Registrar habilitado durante el debounce; «Sin tasa…» en la fila de botones (ver a 375 px)

## Segunda ronda: pendientes menores (10 nov 2026)

Se atendieron los pendientes de la lista anterior en la rama `pendientes-menores`, salvo los que se dejan por diseño. Decisiones de esa ronda:

- Ruling: la barra de avance de créditos mide dinero pagado (total_pagado/total_a_pagar) calculado en el frontend; porcentaje_avance del backend no cambia — evita alterar las respuestas de referencia — costo: dos fuentes para el avance.
- Ruling: no se cambian (por diseño): marcador de «este mes», «Pago N de M» tras reducir plazo, pagos_realizados_al_alta al deshacer, «Salir» sin localStorage.
- Lote 1: complete (4367440..d20bb85, review clean); minors de estilo y alias pasan al lote 3. Ruling: Exportar abre con el rango de «Este mes» — así el atajo coincide — costo: el rango llega al fin de mes y no a hoy.
- Lote 2: implementado (d20bb85..f4ba086). Ruling: tras cancelar la espera solo se recargan consultas con aal2 — con aal1 la API rechaza y dispararía otra expulsión — costo: con aal1 la recarga espera a completar el segundo paso.
- Lote 3: implementado (9b7c97d..c73da0f; backend 1031, frontend 647, nube 123). Ruling: una sola revisión opus de toda la rama con foco en el lote 3 hace de revisión del lote y final — los lotes 1 y 2 ya tienen su revisión — costo: un asiento menos de revisión independiente para el lote 3.
- Final: Ruling: Exportar llega a fin de mes (incluye pagos programados aún no ocurridos) se acepta — es el costo ya decidido y coincide con el atajo «Este mes» — costo: el archivo trae movimientos futuros del mes.
- Final: Ruling: escribir refs durante el render (DetalleTarjeta, Msi) se deja — mismo patrón que App.tsx, sin errores hoy — costo: moverlo si se activa la regla de lint.
