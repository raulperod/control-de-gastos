# Verificación en dos pasos — diseño

Fecha: 8 de noviembre de 2026.
Estado: **aprobada por el dueño** (8 de noviembre de 2026).

## 1. Objetivo y decisiones del dueño

Que una contraseña robada no baste para ver las finanzas de nadie. Después del correo
y la contraseña se pide un código de 6 dígitos de una app autenticadora.

| Tema | Decisión |
|---|---|
| Alcance | **Obligatoria** para toda cuenta, sin opción de desactivarla |
| Método | App autenticadora (TOTP): Google Authenticator, 1Password, Authy, Microsoft Authenticator |
| Respaldo | Un segundo dispositivo registrado y, como último recurso, el dueño borra el dispositivo perdido en el panel de Supabase |
| Costo | Ninguno: el TOTP de Supabase Auth viene en el plan gratuito |

Fuera de alcance: SMS (cuesta y pide Twilio), llaves de acceso (WebAuthn como segundo
paso aún es reciente en Supabase), «recordar este dispositivo» y los códigos de
respaldo. `@supabase/auth-js` 2.119 trae `mfa.recoveryCodes`, pero marcado como
experimental; se reconsidera cuando sea estable.

## 2. Cómo funciona en Supabase

- Al entrar con contraseña la sesión queda en nivel `aal1`. Al verificar un código
  TOTP, Supabase emite un token nuevo con `"aal": "aal2"` en sus reclamos.
- Renovar el token conserva el nivel: el código se pide solo al iniciar sesión en un
  navegador, no a diario.
- `mfa.getAuthenticatorAssuranceLevel()` responde `currentLevel` y `nextLevel` leyendo
  la sesión guardada, sin red. `nextLevel = "aal2"` significa que la cuenta ya tiene un
  dispositivo verificado.
- `mfa.enroll` devuelve el QR como SVG en una dirección `data:`. La política de
  contenido del Worker ya permite `img-src 'self' data:`, y nada se carga de afuera.
- Un factor que se inscribió pero nunca se verificó queda «sin verificar». Se puede
  borrar en `aal1` y se borra antes de iniciar una inscripción nueva.
- El rol `authenticated` no tiene acceso al esquema `finanzas`, y la Data API solo
  expone `public` y `graphql_public`. Por eso un token `aal1` no tiene otra puerta a
  los datos fuera del Worker y el backend. Se verificó en Supabase local el 8 de
  noviembre.

## 3. Dónde se exige

Hay dos barreras, y las dos exigen `aal2`:

1. **Worker** (`nube/src/sesion.ts`). `verificarSesion` agrega el resultado
   `{ tipo: "sin_segundo_paso" }` cuando el token es válido pero `aal` no es `"aal2"`.
   `atender` responde 401 con «Falta la verificación en dos pasos.» **sin despertar al
   contenedor**, igual que hoy el 401 sin sesión (regla 8.3 de `CLAUDE.md`).
2. **Backend** (`backend/app/sesion.py`). `verificar_token` lanza la excepción nueva
   `FaltaSegundoPaso`, subclase de `SesionInvalida`, si `aal` no es `"aal2"`.
   `usuario_actual` la traduce al mismo 401 y al mismo mensaje. Es una defensa en
   profundidad, por si alguien llega al contenedor sin pasar por el Worker.

No cambian las políticas de RLS: aíslan a cada persona de las demás, y el nivel de la
sesión se decide en la puerta.

## 4. Interfaz

### Estado de la sesión

`EstadoSesion` gana un estado:

```ts
| { estado: "falta_segundo_paso"; correo: string; paso: "inscribir" | "verificar" }
```

`ProveedorSesion` lo calcula en cada evento de Supabase, con
`getAuthenticatorAssuranceLevel()`:

| Situación | Estado |
|---|---|
| `currentLevel = "aal2"` | `con_sesion` |
| `aal1` y `nextLevel = "aal2"` | `falta_segundo_paso`, paso `verificar` |
| `aal1` y `nextLevel = "aal1"` (sin dispositivo) | `falta_segundo_paso`, paso `inscribir` |

El evento `MFA_CHALLENGE_VERIFIED` lleva al estado `con_sesion`. Mientras falte el
segundo paso no se monta ninguna pantalla de datos, así que ninguna consulta despierta
al contenedor.

El proveedor expone tres acciones nuevas, con los errores ya en español:

- `verificarCodigo(codigo)`;
- `iniciarInscripcion()`, que devuelve el QR y la clave;
- `confirmarInscripcion(codigo)`.

### Orden de las pantallas

El enlace (invitación o recuperación) deja la sesión en `aal1`. Supabase no cambia la
contraseña de una cuenta con un dispositivo verificado si la sesión no es `aal2`
(`insufficient_aal`), así que el orden depende de si ya hay dispositivo:

1. **Con dispositivo** (`paso === "verificar"`, la recuperación de casi todos): primero
   «Código de verificación», aunque haya un enlace pendiente. El enlace queda guardado;
   al llegar a `aal2`, la sesión pasa a `con_sesion` y el enlace lleva a «Define tu
   contraseña».
2. **Sin dispositivo** (`paso === "inscribir"`: la invitación, o una cuenta que aún no
   lo dio de alta): primero «Define tu contraseña», como hoy, porque sin MFA `aal1` sí
   puede cambiarla. Después, «Configura la verificación en dos pasos».
3. Sin enlace, si falta el segundo paso, cualquier ruta muestra la pantalla que toca.
   Recuperar la contraseña no abre la puerta por sí solo.

Si aun así Supabase responde `insufficient_aal` al definir la contraseña, la pantalla
dice «Primero verifica el código de tu app autenticadora; después podrás definir tu
contraseña.» y no «El enlace ya no es válido».

### Pantalla «Código de verificación»

Usa `MarcoSesion`:

- El texto dice: «Abre tu app autenticadora y escribe el código de 6 dígitos de
  Control de Gastos.»
- Un solo campo con `inputMode="numeric"`, `autoComplete="one-time-code"` y 6
  dígitos. Acepta un código pegado con espacios. Se envía al completar los 6 dígitos o
  al pulsar «Verificar».
- Debajo, «Usar otra cuenta», que cierra la sesión.
- Errores:
  - código incorrecto: «El código no coincide. Escribe el que muestra tu app ahora;
    si sigue fallando, revisa que la hora de tu celular esté al día.»;
  - demasiados intentos: «Demasiados intentos. Espera un minuto y vuelve a
    intentarlo.»;
  - cualquier otro error (un 5xx, un factor que ya no existe, un desafío vencido):
    «No se pudo verificar el código. Intenta de nuevo.»
- Sin selector de dispositivo: el código se prueba contra cada dispositivo verificado,
  en orden, y vale el primero que lo acepte. Si uno responde «demasiados intentos» o
  falla la red, se detiene ahí.

### Pantalla «Configura la verificación en dos pasos»

Es la primera vez y también usa `MarcoSesion`:

1. Explica en una frase qué es y por qué es obligatoria.
2. Muestra el QR y, debajo, «¿No puedes escanearlo? Escribe esta clave:», con la
   clave en grupos de 4 y un botón «Copiar».
3. Pide el campo de código y el botón «Activar».
4. Al activarse, entra al Panel con un aviso: «Verificación en dos pasos activada.
   Agrega un dispositivo de respaldo en Ajustes.»

### Sección en Ajustes

La sección «Verificación en dos pasos»:

- Lista los dispositivos verificados con su nombre y fecha de alta.
- «Agregar dispositivo de respaldo» abre el mismo flujo de QR, clave y código en un
  diálogo y pide ponerle nombre, por ejemplo «Celular» o «1Password».
- «Quitar» pide confirmación nombrando el dispositivo.
- El último dispositivo no se puede quitar, porque la verificación es obligatoria. Su
  botón está deshabilitado y lo explica el texto «Es tu único dispositivo; agrega otro
  antes de quitar este.»
- Si hay un solo dispositivo, un aviso de atención recomienda agregar uno de
  respaldo, con color **y** texto.

## 5. Configuración y puesta en marcha

- **`supabase/config.toml`:** `[auth.mfa.totp] enroll_enabled = true`,
  `verify_enabled = true`. Hay que reiniciar Supabase local.
- **Producción (el dueño, en el panel de Supabase):**
  - en Authentication → Multi-Factor, confirmar que TOTP está habilitado;
  - el emisor que muestra la app autenticadora sale del nombre del proyecto, o se fija
    con `issuer` en `mfa.enroll` como «Control de Gastos».
- **Al publicar:**
  - la sesión abierta del dueño queda en `aal1`;
  - la app lo lleva a «Configura la verificación…»;
  - nada se pierde, solo se pide el alta.
- **`docs/despliegue.md`:** sección «Perdí mi app autenticadora»:
  1. entrar con el dispositivo de respaldo;
  2. si no hay, en el panel de Supabase ir a Authentication → Users → la persona →
     borrar su factor;
  3. al entrar de nuevo, la app pide inscribir uno.
- **`docs/desarrollo-local.md`:** cómo probarlo en local. La clave del QR sirve para
  generar códigos en las pruebas.

## 6. Pruebas

- **Backend:**
  - los tokens de las pruebas llevan `aal2` por omisión;
  - pruebas nuevas: token `aal1` → 401 «Falta la verificación en dos pasos.», token
    sin `aal` → 401;
  - las de aislamiento siguen en verde.
- **Worker:**
  - `verificarSesion` con `aal1` y sin `aal` → `sin_segundo_paso`;
  - `atender` no llama al contenedor en ese caso.
- **Frontend, en jsdom con el cliente de Supabase simulado:**
  - el proveedor da el estado correcto en las tres situaciones de la tabla;
  - la pantalla de código envía al completar 6 dígitos y acepta pegado con espacios;
  - errores en español;
  - con un enlace pendiente, «Define tu contraseña» va antes que el segundo paso;
  - en Ajustes, el último dispositivo no se puede quitar y quitar otro pide
    confirmación con su nombre.

  Cada prueba de componente se comprueba revirtiendo el cambio, como pide
  `CLAUDE.md`.
- **Manual en local:**
  1. inscribir con una app real o con la clave más un generador TOTP;
  2. cerrar sesión y entrar con el código;
  3. recuperar la contraseña por Mailpit y comprobar que se pide el código;
  4. agregar y quitar un dispositivo de respaldo.
  5. Revisar los modos claro y oscuro, y el ancho de celular.
