# Cuentas con saldo al día — decisiones y pendientes de la ejecución

Bitácora del plan `2026-11-14-cuentas.md`: cada decisión tomada sin consultar al dueño, con lo que costaría si fuera errónea, y los hallazgos menores que se dejaron para después.

## Decisiones

- Ruling: hasta la Task 10 la API de ahorro acepta y devuelve `aportacion`/`retiro` (mapeados a entrada/salida en el servicio) — el frontend actual los usa — costo: un mapeo temporal que la Task 10 retira.
- Ruling: la Task 2 actualiza scripts/migrar_datos.py y su prueba para mapear cajas_ahorro/movimientos_ahorro y aportacion/retiro de la base SQLite local a los nombres nuevos — si no, esa prueba rompe — costo: ninguno.
- Ruling: además del índice único parcial, check `principal → tipo = 'debito'` en la Task 2 — la spec dice que la principal es de débito — costo: ninguno.
- Ruling: los implementadores corren la suite completa del backend una vez por tarea (antes del commit final) y solo archivos afectados en rondas de corrección — la suite tarda ~20 min — costo: una rotura cruzada se ve al final de la tarea o en la revisión final.
- Task 2: DONE_WITH_CONCERNS (1f48f39, implementer af50b6d49c6efb549, opus). Ruling: se aceptan renombrar movimientos_cuenta.caja_ahorro_id → cuenta_id (la API conserva caja_ahorro_id hasta T10) y el CHECK de saldo inicial negativo solo en débito — ambos siguen la spec — costo: ninguno.
- Task 4: DONE_WITH_CONCERNS (118433b, implementer a0a9f8f01eda48317, opus). Ruling: borrar un movimiento suelto (ajuste o pata de transferencia) pasa a la Task 5: `DELETE /api/cuentas/movimientos/{id}` que borra su par si tiene transferencia (y su ingreso si es rendimiento), y ahorro.eliminar_movimiento delega ahí — la Task 5 ya toca ese servicio — costo: Review Focus 4 queda cubierto una tarea después.
- Task 4: Ruling: se aceptan `hoy` opcional en transferir/ajustar, 409 por saldo insuficiente, tipo no editable y ajustes solo con fecha > saldo inicial y ≤ hoy — coherentes con la spec y CLAUDE.md — costo: ninguno.
- Task 5: DONE_WITH_CONCERNS (15ad666, implementer a14c50018622740b3, opus). Ruling: `DELETE /api/ahorro/{id}` con referencias da 500 (RESTRICT) — se lleva a la Task 10: esa ruta delega en servicio_cuentas.eliminar_o_desactivar o se retira junto con la pantalla Ahorro — el frontend nuevo usa /api/cuentas — costo: ninguno si la T10 lo cumple.
- Task 5: Ruling: se aceptan ajustes mostrados como aportación/retiro con nota en la API vieja, 404 para cuentas no-ahorro en /api/ahorro y saldo al cierre de hoy — coherentes con la spec — costo: ninguno.
- Task 6: DONE_WITH_CONCERNS (5e10d48, implementer acceec95afca3fb1b, opus). Ruling: se aceptan `sin_cuenta` en /pagar (la Task 9 debe mandarlo para «Fuera de mis cuentas»), liquidar con la cuenta habitual, y cuenta_id opcional en la edición (ausente = sin cambio, null = quitar) — no rompen el frontend actual — costo: ninguno.
- Task 6: Ruling: los pagos marcados al dar de alta un crédito en curso quedan sin cuenta — ocurrieron antes de registrar la cuenta y su saldo inicial ya los refleja — costo: ninguno.
- Task 7: Ruling: se aceptan los 2 viajes extra del Panel (~116 ms) — fusionarlos rompería que el dominio sea el único que calcula el saldo; costo fijo, no por cuenta; con cero cuentas solo 1 — costo si es erróneo: si el p95 del Panel en producción se acerca a 1 s, hay que fusionar cuentas y saldos en una sentencia.
- Task 8: Ruling: el minor «editar ingreso de nómina a rendimiento sin tocar la cuenta» se regradúa a Important — el formulario debe mandar cuenta_id: null al pasar a rendimiento; si no, el guardado falla o la cuenta queda donde no debe — costo: una ronda.
- Task 9: Ruling: se acepta que las plantillas nuevas usen los orígenes ingreso/gasto_debito/gasto_efectivo (un fijo en efectivo propone la cuenta Efectivo) y que la cuenta de pago habitual arranque en «Sin cuenta» — coherente con los gastos e ingresos — costo: ninguno.
- Task 10: Ruling: se aceptan GET /api/cuentas/{id}/eliminacion (la confirmación debe decir si borra o desactiva), «Cuentas» al inicio de «Día a día», y retirar de /api/ahorro POST movimientos, DELETE /{id} y el mapeo aportacion/retiro — cumple el encargo — costo: ninguno.
- Task 10: review: spec ✅, quality approved. Ruling: el minor «la confirmación de eliminar puede decir se desactivará cuando el servidor borrará» se regradúa a Important — CLAUDE.md exige que toda acción irreversible diga exactamente qué pasará — costo: una ronda.
- Final: Ruling: I1 se resuelve con fecha del saldo inicial por omisión = ayer, campo «Saldo actual» con ayuda que pide no volver a capturar lo que el banco ya descontó, y un ajuste con fecha = fecha del saldo inicial corrige el saldo inicial en lugar de rechazarse — es la propuesta del revisor final y la persona puede capturar todo lo de hoy — costo si es erróneo: si la persona ya había capturado hoy un gasto que el banco ya descontó, ese gasto se resta dos veces hasta que ajuste.
- Final: Ruling: entran a la ola final, además de I1-I4, los menores T10 (refetch fallido en eliminar), T11 (pasos de ensayo en despliegue.md, aviso de downgrade, sobregiro en CLAUDE.md), T5 (ahorro con saldo inicial sin fecha no rinde), «Disponible hoy» → «Dinero disponible» y el nuevo menor 1 (fecha de saldo inicial futura se rechaza) — baratos y tocan lo mismo — costo: un diff algo mayor.
- Final: parked — rendimiento pendiente el mismo día del alta de una cuenta de ahorro (podría contarse dos veces si el banco ya lo incluyó) — Ruling: Minor; es visible y la persona decide si confirmarlo — costo: un ajuste manual si lo confirma de más.

## Hallazgos menores diferidos

- Task 1: minor (deferred, carry T4): validar_saldo_inicial lanza TypeError con no-entero; las rutas deben devolver 4xx, no 500
- Task 1: minor (deferred): saldo_de_cuenta no valida monto negativo (la tabla lo impide con CHECK)
- Task 1: minor (deferred): orden de validación de sentido; línea larga en prueba; TIPO_DEBITO interno
- Task 2: minor (deferred, carry T5): _cajas y el simulador no filtran tipo='ahorro'; ajustes llegarían sin traducir a la API vieja
- Task 2: minor (deferred): _tipo_para_el_saldo redundante con SENTIDO_POR_TIPO; LectorPostgres._en_origen repite consulta
- Task 3: minor (deferred): prueba RESTRICT solo cubre gasto y por ORM; filtro de una columna en test_migrar_datos; estilo de comillas de la migración
- Task 4: minor (deferred): la validación de saldo en transferencias solo mira el saldo a max(hoy, fecha), no días intermedios
- Task 4: minor (deferred): editar saldo inicial/fecha o un ajuste en contra con fecha pasada puede dejar ahorro/efectivo en negativo
- Task 4: minor (deferred): 404 en línea en eliminar_transferencia; CuentaLeer.tipo/periodicidad como str en vez de Literal
- Task 4: minor (deferred): suite corrida con -p no:warnings; correrla sin ese flag en la revisión final
- Task 5: minor (deferred): registrar_movimiento usa hoy_local() en vez de hoy inyectado
- Task 5: minor (deferred): ahorro con saldo inicial, sin fecha y sin movimientos nunca ofrece rendimiento
- Task 5: minor (deferred): 422 en caja desactivada sin prueba; falta prueba de que las consultas no crecen con los días; _saldo alias
- Task 6: minor (deferred): marcar_pagos_atrasados y liquidar no aceptan cuenta ni sin_cuenta (lote siempre a la habitual)
- Task 6: minor (deferred): pagar con cuenta_id y sin_cuenta juntos no responde 422
- Task 6: minor (deferred): sin prueba de liquidar; contrato no uniforme (rendimiento 422 vs crédito descarta en silencio); `datos` sin tipo
- Task 7: minor (deferred): comentario enredado del tope de viajes; SaldoDeCuenta copiado campo por campo
- Task 8: minor (deferred): faltan pruebas de Repetir/Deshacer con cuenta inactiva; Repetir descarta la cuenta si las cuentas no han cargado; línea larga en recursos.ts
- Task 8: minor (deferred): CampoCuenta no se pinta sin cuentas activas aunque el registro siga ligado a una inactiva
- Task 9: minor (deferred): prueba de Tarjetas sin expect propio; «Cuenta de pago habitual» en crédito con descuento de nómina sin texto de apoyo; Creditos.tsx y Recurrentes.tsx grandes
- Task 10: minor (deferred): tasa_anual_bps/100 a mano (usar tasaATexto); aviso «Movimiento» al registrar rendimiento; faltan pruebas de edición y de borrar rendimiento; restos aportacion/retiro en dominio/ahorro.py; «Disponible hoy» vs «Dinero disponible»
- Task 10: minor (deferred, a la ola final): si el refetch de la eliminación falla con datos previos, se vuelve a mostrar la acción vieja en vez de «no se pudo revisar»
- Task 11: minor (deferred, a la ola final): despliegue.md — ensayo sin pasos de descifrar/FINANZAS_URL_LOCAL, borrar la base de ensayo sin decir cómo, aclarar que FINANZAS_URL_MIGRACIONES apunta a respaldo_cargado; CLAUDE.md sin mención de sobregiro solo en débito
- Final: minor (deferred): prueba del sobregiro en ajuste sin comprobar estado 200

## Verificación

- Backend 1140 (más 1 error intermitente conocido de test_viajes_a_la_base, que pasa solo), frontend 842, build sin errores, nube 123.
- Revisión visual en local con datos ficticios: Cuentas en claro y oscuro, 375 px, alta, ajuste y Dinero disponible en el Panel.
- Antes de publicar: ensayo de la migración sobre una copia local de un respaldo de producción (docs/despliegue.md).
