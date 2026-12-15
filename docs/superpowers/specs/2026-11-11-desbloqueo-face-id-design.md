# Desbloqueo con Face ID o huella — diseño

Fecha: 2026-11-11. Aprobado por partes en la conversación con el dueño.

## Objetivo

Abrir Control de Gastos en el teléfono con Face ID (iPhone) o la huella o el rostro
(Android), sin teclear contraseña ni código, de forma **opcional** y **equipo por equipo**.
La entrada con contraseña y código de 6 dígitos sigue igual y siempre está disponible.

## Decisiones

| #  | Decisión | Elegido |
|----|----------|---------|
| D1 | Qué hace Face ID | **Desbloquea la sesión guardada** en el equipo al abrir la app. No reemplaza la contraseña ni el código en la entrada. |
| D2 | Mecanismo | Llave de acceso (WebAuthn) con la extensión **PRF**; su secreto deriva la llave que cifra la sesión guardada. |
| D3 | Descartados | Segundo paso por WebAuthn de Supabase: el panel del proyecto solo ofrece TOTP y teléfono (captura del 2026-11-11). Entrar con llave de acceso de Supabase: beta y no se confirmó que dé `aal2`. Modelo de Tessera (Face ID en lugar de la contraseña): obligaría a guardar la contraseña cifrada en el equipo. |
| D4 | Activación | Nunca por omisión. En Ajustes, equipo por equipo. |
| D5 | Bloqueo en segundo plano | Más de **5 minutos** oculta → al volver, la página se recarga y pide Face ID. |
| D6 | Al cerrar sesión | Se borra la sesión; el equipo recuerda la llave de acceso y, tras volver a entrar, pregunta una vez si se protege con Face ID. |
| D7 | Servidor | Sin cambios: Worker, backend, base, migraciones y reglas de Cloudflare intactos. La sesión sigue en `aal2`. |
| D8 | Dependencias | Ninguna nueva: WebAuthn y Web Crypto del navegador. |
| D9 | Prueba real | En producción tras publicar, con la función apagada hasta que el dueño la active. |

Antecedente: Tessera (fase 8.5) comprobó el 2026-11-11 que PRF funciona en el iPhone del
dueño (iOS 18.7, Safari y app instalada, llavero de iCloud) y en su tablet Samsung (Brave,
Administrador de contraseñas de Google), y que con el PIN del equipo se obtiene el mismo
secreto que con Face ID.

## Experiencia

### Ajustes → «Desbloqueo con Face ID o huella»

- Solo se muestra activable si el navegador soporta WebAuthn con PRF y hay
  almacenamiento local. Si no: «Este equipo no permite desbloquear con Face ID o huella».
- **Activar:** crea la llave de acceso (primer Face ID) y obtiene el secreto PRF
  (segundo Face ID). Desde ese momento la sesión de este equipo se guarda cifrada.
  Si el equipo ya recuerda una llave de acceso de este usuario, se reutiliza (un solo
  Face ID) en lugar de crear otra.
- Aviso visible antes de activar: «Si Face ID falla, el teléfono ofrece su código de
  desbloqueo; quien lo conozca podrá abrir la app en este equipo».
- **Desactivar:** la sesión vuelve a guardarse como hoy y se olvida el registro cifrado.
  La llave de acceso sigue en el llavero; el texto explica cómo borrarla desde los
  ajustes del teléfono si se desea.

### Pantalla de desbloqueo

Al abrir la app con el desbloqueo activo, antes de cualquier otra pantalla: la marca y
dos acciones.

- **«Desbloquear»** (botón: iOS solo pide Face ID tras un toque). Con éxito, entra
  directo a la ruta que se abrió.
- **«Iniciar sesión con contraseña»**: descarta la sesión cifrada y lleva a la entrada
  normal (contraseña y código).

### Bloqueo en segundo plano

Si la página estuvo oculta (`visibilitychange`) más de 5 minutos, al volver se recarga.
La recarga borra de la memoria la llave, la caché de consultas y lo que había en
pantalla; al arrancar, el almacén está bloqueado. Un formulario a medio llenar que se
dejó más de 5 minutos se pierde (aceptado).

### Después de cerrar sesión o de que venza

Tras entrar de nuevo con contraseña y código, si el equipo recuerda una llave de acceso
de ese usuario, se pregunta una vez: «¿Proteger esta sesión con Face ID?». «Ahora no» no
vuelve a preguntar en esa sesión.

## Arquitectura

Todo en `frontend/src/sesion/desbloqueo/`.

### `cifrado.ts` (lógica pura)

- Llave: HKDF-SHA256 sobre el secreto PRF (32 bytes), con `info`
  `"control-gastos/desbloqueo/v1"`, a una `CryptoKey` AES-GCM de 256 bits **no
  extraíble**.
- Cifrado: AES-GCM con un vector de 12 bytes al azar en **cada** escritura.
- Dato autenticado: versión (1), id del usuario y id de la llave de acceso. Un registro
  copiado a otro usuario o a otra llave no abre.
- Funciones: `derivarLlave(prf)`, `cifrar(llave, texto, contexto)`,
  `descifrar(llave, registro, contexto)`.

### `llaveDeAcceso.ts`

- `soportaDesbloqueo()`: WebAuthn disponible y autenticador de plataforma con PRF.
- `crearLlave(usuario)`: `navigator.credentials.create` con
  `authenticatorSelection.userVerification: "required"`, `residentKey: "preferred"` y la
  extensión `prf`. Falla si PRF no viene habilitado.
- `obtenerSecreto(credencialId, sal)`: `navigator.credentials.get` con
  `allowCredentials: [credencialId]`, `userVerification: "required"` y
  `prf.eval.first = sal`. Antes de devolver el secreto comprueba que `rawId` sea
  `credencialId`, que el bit UV de `authenticatorData` esté encendido y que haya
  resultado PRF de 32 bytes. Copia el secreto y borra con ceros el original en cuanto
  deriva la llave.
- El `rpId` es el dominio de la página (`gastos.raulperod.com` en producción).

### `almacenSesion.ts`

Implementa el `SupportedStorage` asíncrono de supabase-js y se pasa en
`createClient(..., { auth: { storage } })`. Tres estados:

- **Sin desbloqueo:** delega en `localStorage`, igual que hoy.
- **Bloqueado:** `getItem` de la llave de sesión de Supabase **espera** hasta que se
  desbloquea (devuelve la sesión) o se elige la contraseña (devuelve `null`). Mientras
  tanto Supabase no inicializa ni renueva, y no sale ninguna petición.
- **Abierto:** cada `getItem` descifra lo vigente en `localStorage` (si otra pestaña
  renovó el token, se lee el nuevo); cada `setItem` cifra; `removeItem` borra el
  registro cifrado. En memoria solo vive la `CryptoKey`.

Claves en `localStorage` (vía `utilidades/memoria.ts` o junto a ella, con `try/catch`):

- `finanzas.sesion_cifrada`: `{ version, usuarioId, credencialId, iv, cifrado }`.
- `finanzas.llave_de_acceso.<usuarioId>`: `{ credencialId, sal }`. No son secretos; se
  conservan al cerrar sesión (D6). La sal es de 32 bytes al azar por equipo.

Con el desbloqueo activo, la sesión de Supabase **no** queda en claro en `localStorage`.

### `ProveedorSesion` y pantallas

- `EstadoSesion` gana `{ estado: "bloqueada" }`, que muestra la pantalla de desbloqueo.
- Acciones nuevas en `ValorSesion`: `desbloquear()`, `usarContrasena()`,
  `activarDesbloqueo()`, `desactivarDesbloqueo()`, `estadoDesbloqueo()` (para Ajustes)
  y la pregunta de D6.
- Al desbloquear, el `sub` de la sesión descifrada debe ser el `usuarioId` del registro;
  si no, se descarta.
- El bloqueo a los 5 minutos vive en un módulo pequeño con el reloj inyectado, para
  probarlo sin esperar.

## Seguridad

- **Equipo perdido o robado:** la sesión guardada no sirve sin Face ID o el código del
  teléfono.
- **Copia del almacenamiento:** no abre sin la llave de acceso. Excepción: la llave se
  sincroniza (iCloud o Google), así que otro equipo de la misma cuenta con esa copia sí
  podría abrirla.
- **XSS con la app abierta:** el mismo riesgo que hoy; además podría pedir Face ID. Lo
  mitiga la política de contenido estricta del Worker. WebAuthn no lo bloquea la CSP ni
  hay `Permissions-Policy` que lo impida.
- **Procedimiento ante un equipo perdido:** se documenta en `docs/despliegue.md` tras
  comprobar qué ofrece el panel de Supabase para cerrar las sesiones de un usuario
  (y si cambiar la contraseña las revoca).

## Errores

| Situación | Comportamiento |
|-----------|----------------|
| Face ID cancelado o fallido | Sigue en la pantalla de desbloqueo con el mensaje; se puede reintentar. |
| Llave borrada del llavero, registro que no abre o de otro usuario | «No se pudo abrir la sesión guardada»; se descarta el registro y se pasa a la entrada normal. Ningún dato se pierde. |
| Sesión vencida mientras estaba cifrada | Tras desbloquear, Supabase la rechaza y sigue el flujo de sesión vencida existente. |
| Sin PRF o sin almacenamiento | La opción no se puede activar. |
| Varias pestañas | Cada pestaña se desbloquea por su cuenta; comparten el registro cifrado. |

Todos los mensajes en español, sin trazas.

## Pruebas

- **`node`:** `cifrado.ts` (ida y vuelta; falla al alterar versión, usuario, llave de
  acceso, vector o texto cifrado; vector distinto en cada escritura; llave no
  extraíble) y los tres estados de `almacenSesion.ts` con un PRF simulado.
- **`jsdom`:** pantalla de desbloqueo, sección de Ajustes (incluido el aviso del código
  del teléfono y el caso sin PRF), proveedor con `navigator.credentials` simulado
  (rechazo por `rawId`, por UV y por `sub` distinto) y el bloqueo a los 5 minutos con
  reloj inyectado. Cada prueba de componente se comprueba revirtiendo el cambio.
- **De punta a punta:** el proyecto no tiene Playwright; una prueba con el autenticador
  virtual de Chrome con PRF queda propuesta aparte, fuera de este alcance.
- **Prueba real:** en el iPhone y el Android del dueño, en producción, tras publicar
  (D9).
- Suites completas en verde: backend, frontend, `nube` y `npm run build`.

## Fuera de alcance

- Cambios en Supabase, en el Worker o en el backend.
- Entrar sin contraseña ni código en un equipo nuevo.
- Playwright.
