# Cierre de la fase 2: inicio de sesión

Fecha: 5 de noviembre de 2026. Rama `nube` (commits `187dcd3..ba36118`), sin fusionar a
`master` hasta la fase 4.

## Resultado

- Backend: 653 pruebas en verde contra Supabase local. Frontend: 203 pruebas en verde y
  compilación sin errores.
- Recorrido completo en el navegador con usuarios ficticios: invitación por correo
  (Mailpit), «Define tu contraseña», Panel con 10 etiquetas, gasto, salir y volver a entrar,
  «¿Olvidaste tu contraseña?» de punta a punta, y un segundo usuario que no ve el gasto
  del primero. Pantallas de sesión revisadas en claro y oscuro a 1280 y 375 px.
- Revisión final de la fase: un hallazgo importante (una renovación de token fallida por
  caída de Supabase cerraba una sesión válida), corregido con pruebas; el resto menores.

## Lo que quedó

- **Backend**: cada petición a `/api` se identifica solo por el token de Supabase (JWKS,
  ES256/RS256, `iss`, `aud`, `exp`, `sub` UUID). Sin token o con token malo, 401; llaves
  inalcanzables o mal formadas, 503. No queda ningún usuario de desarrollo.
- **Frontend**: sesión con `supabase-js` solo para autenticación; token en cada petición;
  pantallas «Iniciar sesión», «Recuperar contraseña», «Define tu contraseña»; rutas
  protegidas; correo y «Cerrar sesión» en la barra; «Cambiar contraseña» en Ajustes.
- **Privacidad entre personas en un mismo navegador**: al cerrar sesión o cambiar de
  usuario la app se vuelve a montar y la caché se vacía; «Cerrar sesión» borra la sesión del
  navegador aunque falle la red; los enlaces de correo solo valen para el usuario de su
  token.
- **Herramientas locales**: `scripts/invitar_local.py` (invita o borra usuarios
  `@pruebas.invalid`), `scripts/preparar_base_local.py` (migra y da contraseña al rol sin
  borrar nada) y la guía `docs/desarrollo-local.md`.

## Lo que la fase 4 debe replicar en el proyecto de Supabase alojado

- Llaves de firma **asimétricas (ES256) como llave vigente**; comprobar que
  `<URL>/auth/v1/.well-known/jwks.json` la publica. Con un proyecto en HS256 todo token
  sería rechazado.
- Registro cerrado (`enable_signup = false`), sin usuarios anónimos, contraseña mínima de
  **8** (el valor por omisión alojado es 6).
- `site_url` = la raíz de producción (las invitaciones del panel llegan ahí);
  `additional_redirect_urls` con `https://<dominio>/definir-contrasena` y el origen de
  ensayo de `workers.dev`.
- Plantillas de invitación y recuperación copiadas al panel, con sus asuntos exactos
  («Te invitaron a Control de Gastos», «Restablece tu contraseña de Control de Gastos»);
  las de `config.toml` no aplican al proyecto alojado. Mantener `{{ .ConfirmationURL }}` y
  el flujo implícito: los enlaces PKCE o `token_hash` no se reconocen hoy.
- SMTP de Resend y límites de envío de correo acordes.
- `FINANZAS_SUPABASE_URL` exactamente igual a la URL del proyecto, sin `/` final (el `iss`
  debe coincidir).
- Considerar: aviso por correo al cambiar la contraseña y `secure_password_change`.

## Para la fase 3 (contenedor y Worker)

- El Worker verifica el token con `jose` con la misma lista de algoritmos y el mismo
  `iss`/`aud`; la CSP permite el origen de Supabase en `connect-src`.
- `/docs` y `/openapi.json` se sirven sin sesión: decidir si el Worker los bloquea.
- Durante una caída del JWKS cada petición puede esperar hasta 5 s en `usuario_actual`;
  considerar servir las llaves en caché si la recarga falla.

## Pendientes conocidos

- `scripts/sembrar_datos_ejemplo.py` **no funciona** con varios usuarios: importa
  `sembrar_datos_iniciales` (ya no existe) y usa `SesionLocal` sin usuario, que el filtro por
  dueño rechaza. El README todavía lo anuncia. Rehacerlo o retirarlo en la fase 4.
- Menores: un 401 en una pestaña deja a las demás en el login sin el aviso «expiró»;
  `preparar_base_local.py` no revisa `host`/`hostaddr` en la consulta de la URL;
  `destinoSeguro` descarta `%2F` también en la consulta; «Define tu contraseña» repite la
  ayuda y el error con una contraseña corta; la ayuda de contraseña no tiene
  `aria-describedby` (componente `Campo` compartido); una recarga fallida del JWKS no inicia
  la espera de 10 s.
