# Desbloqueo con Face ID — decisiones y pendientes de la ejecución

Bitácora del plan `2026-11-11-desbloqueo-face-id.md`: cada decisión tomada sin consultar al dueño, con lo que costaría si fuera errónea, y los hallazgos menores que se dejaron para después.

## Decisiones

- Ruling: desbloquear toma credencialId del registro y la sal de la llave recordada de registro.usuarioId; si falta la llave recordada → irrecuperable — sin sal no hay secreto — costo: una entrada con contraseña.
- Ruling: Task 5 puede modificar App.prueba.tsx aunque no esté en Files — la prueba de App vive ahí — costo: ninguno.
- Ruling: si window.localStorage lanza al crear el cliente, el almacén usa un Storage en memoria (el desbloqueo queda no disponible) — no debe romper la carga — costo: sesión no persistente en navegadores sin almacenamiento, igual que hoy.
- Task 3: Ruling: el minor «sesión en claro junto al registro nunca se limpia» se regradúa a Important — rompe de forma persistente la garantía central de la spec (no en claro) — costo: una ronda.
- Task 4: DONE_WITH_CONCERNS (acccee8, implementer ace373084d25062a4, opus). Ruling: en activar, con llave recordada, un «cancelado» también olvida la llave para que el siguiente intento cree otra — en iOS una llave borrada del llavero da NotAllowedError indistinguible de cancelar; sin esto activar falla para siempre — costo: una cancelación genuina crea una llave duplicada en el llavero al reintentar. El primer intento sigue devolviendo el mensaje de cancelado.
- Task 4: Ruling: I-2 — la pregunta de D6 aparece solo cuando en esta pestaña se entró con contraseña (iniciarSesion exitoso y luego aal2); «Ahora no» y desactivar la apagan en memoria; se abandona la marca de sessionStorage del plan — la spec D6 dice «tras volver a entrar con contraseña y código» y con sessionStorage la PWA preguntaría en cada apertura — costo: si la persona entra con contraseña y recarga antes de responder, no se vuelve a preguntar.
- Task 6: Ruling: el minor «la pregunta no repite el aviso del código del teléfono» se regradúa a Important — la spec pide el aviso visible antes de activar y «Proteger» activa — costo: una ronda.
- Final: Ruling: el reloj de pared en segundoPlano se queda — el revisor final lo da por correcto — costo: un cambio de hora del sistema adelanta o atrasa el bloqueo.
- Final: parked — renovación ya en vuelo antes de bloquear(), o bloquear() durante await cifrar: la sesión entra sin Face ID tras la recarga y el desbloqueo queda apagado en silencio (o el token rotado se pierde) — Ruling: Minor, ventana de milisegundos y Supabase detiene la renovación con la pestaña oculta; arreglo barato conocido (bloquear conserva llave saliente y setItem en bloqueado cifra con ella) — costo: un caso raro pide reactivar Face ID o volver a entrar.

## Hallazgos menores diferidos

- Task 1: minor (deferred): base64url acepta codificaciones no canónicas
- Task 1: minor (deferred): IV decodificado no se valida en 12 bytes (falla igual por GCM)
- Task 1: minor (deferred): cast `as unknown as` en prueba
- Task 1: minor (deferred): confirmar build con pruebas (tsc) — se verifica al cierre
- Task 2: minor (deferred): obtenerSecreto no valida sal de 32 bytes
- Task 2: minor (deferred): PRF no se borra en credencial_ajena/sin_verificacion (usar finally)
- Task 2: minor (deferred): credencial null → cancelado en get pero sin_prf en create, sin prueba
- Task 2: minor (deferred): errores distintos de NotAllowed/Abort se relanzan crudos — Task 4 debe tratarlos (carry)
- Task 2: minor (deferred): prueba de challenge laxa (>=32); faltan pruebas de borrado con longitud incorrecta, PRF como vista, copia de la sal
- Task 3: minor (deferred): setItem abierto no revisa estado tras await cifrar (registro reaparece)
- Task 3: minor (deferred): getItem abierto sin registro devuelve null aunque haya sesión en claro de otra pestaña
- Task 3: minor (deferred): proteger no exige sin_desbloqueo (bloqueado → espera colgada); Task 4 solo lo llama con sesión
- Task 3: minor (deferred): desproteger silencioso fuera de abierto
- Task 3: minor (deferred): tipo hereda retornos síncronos; declarar Promise
- Task 3: minor (deferred): sin prueba con Storage que lanza
- Task 3: minor (deferred): borrarSesionesEnClaro borra toda clave *-auth-token (inocuo con un proyecto)
- Task 3: minor (deferred): rechazo por carrera se reporta como ErrorDeDescifrado (mensaje engañoso)
- Task 4: minor (deferred): ProveedorSesion creció ~215 líneas; auxiliares podrían ir a sesion/desbloqueo/
- Task 4: minor (deferred): entroConContrasena no se apaga con SIGNED_OUT ajeno (podría preguntar una vez tras un enlace)
- Task 5: minor (deferred): prueba «se rehabilita si falla» usa mock que resuelve, no rechaza
- Task 5: minor (deferred): try/finally sin catch en Desbloquear (confirmar que desbloquear nunca rechaza)
- Task 5: minor (deferred): vigilante montado con la página ya oculta no mide ese ocultamiento
- Task 5: minor (deferred): reloj de pared (Date.now) en segundoPlano
- Task 5: minor (deferred): sin gestión de foco al montar Desbloquear
- Task 5: minor (deferred): prueba usa un mensaje no literal
- Task 6: minor (deferred): sin try/finally en Ajustes y PreguntaDesbloqueo (procesando quedaría en true si algo rechaza)
- Task 6: minor (deferred): lectura inicial de estadoDesbloqueo que rechaza deja el panel vacío sin explicación
- Task 6: minor (deferred): setState tras desmontar
- Task 6: minor (deferred): onClick pasa el evento a noPreguntarDesbloqueo
- Task 6: minor (deferred): faltan pruebas de «Cancelar» al desactivar y de cierre real de la pregunta
- Task 6: minor (deferred): formato en App.tsx (indentación, orden de import) y cabecera de Ajustes
- Task 6: minor (deferred): orden de imports en Ajustes; constante exportada desde módulo de componente
- Task 7: minor (deferred): Salir usa scope local; no hay opción en la app para cerrar sesiones en todos los equipos
- Task 7: minor (deferred): CLAUDE.md línea pegada al párrafo de secretos; línea larga en despliegue.md

## Verificación

- Frontend 755/755, build sin errores, nube 123/123, backend 1031 pruebas.
- Revisión visual en local con datos ficticios: pantalla de desbloqueo en claro y oscuro, caso irrecuperable, Ajustes a 375 px.
- Pendiente: prueba real en el iPhone y el Android del dueño tras publicar.
