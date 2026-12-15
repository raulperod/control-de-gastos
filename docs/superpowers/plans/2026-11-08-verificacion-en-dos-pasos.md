# Verificación en dos pasos — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exigir un código TOTP de app autenticadora, además de la contraseña, para ver cualquier dato.

**Architecture:** Supabase Auth emite tokens `aal1` o `aal2`. El Worker y el backend aceptan solo
`aal2`. El frontend calcula el nivel de la sesión y, mientras falte el segundo paso, monta
solo las pantallas «Código de verificación» o «Configura la verificación en dos pasos». En
Ajustes se administran los dispositivos.

**Tech Stack:**
- Backend: FastAPI y PyJWT.
- Worker: Cloudflare con jose.
- Frontend: React 19, TypeScript y `@supabase/supabase-js` (auth-js 2.119), con pruebas en Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-08-verificacion-en-dos-pasos-design.md`

## Global Constraints

- Todo en español: nombres, textos, mensajes y commits (`CLAUDE.md`, regla 1).
- La verificación en dos pasos es obligatoria para toda cuenta y no se puede desactivar.
- El método es TOTP. No hay SMS, ni llaves de acceso, ni «recordar dispositivo», ni códigos de respaldo.
- Mensaje 401 del Worker y del backend: `Falta la verificación en dos pasos.`
- El 401 por falta del segundo paso **no despierta al contenedor** (regla 8.3).
- `issuer` del alta: `Control de Gastos`.
- El código del error por código incorrecto: `El código no coincide. Escribe el que muestra tu app ahora; si sigue fallando, revisa que la hora de tu celular esté al día.`
- El código del error por demasiados intentos: `Demasiados intentos. Espera un minuto y vuelve a intentarlo.`
- Colores solo con los tokens de `src/estilos.css`. Las pantallas se revisan en claro, en oscuro y a ancho de celular.
- Las pruebas de componentes llevan `// @vitest-environment jsdom` y se comprueban revirtiendo el cambio.
- Pruebas del backend solo contra Supabase local, nunca dos suites a la vez.
- No se publica sin que el dueño lo pida en ese momento.

## Decisiones tomadas al planear

- **El nivel no se pide a `getAuthenticatorAssuranceLevel()` desde `onAuthStateChange`.** Supabase advierte
  que llamar a otra función de `auth` dentro del oyente puede bloquearse: las dos
  esperan el mismo candado. La función pura `nivelDeSesion(sesion)` hace lo mismo que la
  biblioteca, sin red ni candado:
  - el nivel actual sale del reclamo `aal` del `access_token`;
  - el siguiente es `aal2` si `sesion.user.factors` tiene algún factor `verified`.
- **Nombres de los dispositivos.** El primero se llama `Dispositivo principal`. Los de
  respaldo toman el nombre que escribe la persona, recortado y de 1 a 40 caracteres.
  Supabase exige nombres únicos por persona; un nombre repetido se responde con «Ya tienes
  un dispositivo con ese nombre.»
- **El aviso posterior al alta** usa `AvisoGuardado`, que ya existe en
  `componentes/comunes/Basicos.tsx`. Se muestra en el Panel con una bandera de
  `sessionStorage` que se borra al leerse.

## Review Focus

1. **Factor sin verificar.** Si la persona cierra la pestaña a la mitad del alta, queda
   un factor `unverified`. Al volver, la pantalla de alta debe funcionar: se borra el
   factor viejo antes del `enroll`. Prueba en la tarea 3.
2. **Recuperar la contraseña.** El enlace deja la sesión en `aal1`. Tras «Define tu
   contraseña» debe pedirse el código, nunca entrar directo. Prueba en la tarea 4.
3. **Otra pestaña verifica.** `MFA_CHALLENGE_VERIFIED` o `TOKEN_REFRESHED` con `aal2` en
   otra pestaña llevan esta pestaña a `con_sesion`, sin pedir el código otra vez. Prueba
   en la tarea 3.
4. **Pegar el código** con espacios o guiones («123 456», «123-456»): se aceptan los 6
   dígitos y se envía una sola vez, no dos. Prueba en la tarea 4.
5. **El reloj del celular adelantado o atrasado** da códigos que no coinciden: el error
   debe decirlo. Ya lo cubre el texto fijo; la prueba de la tarea 4 lo verifica.

> **Corrección al Review Focus 2 (revisión final).** Daba por hecho que en `aal1` se
> puede definir la contraseña. No es así: con un dispositivo verificado, GoTrue responde
> `insufficient_aal`. Con `paso === "verificar"` se pide primero el código y, ya en
> `aal2`, el enlace guardado lleva a «Define tu contraseña». Con `paso === "inscribir"`
> (invitación) el orden sigue siendo contraseña y luego alta. Ver la spec, §4, «Orden de
> las pantallas».

---

### Tarea 1: el backend exige `aal2`

**Files:**
- Modify: `backend/app/sesion.py`
- Modify: `backend/app/rutas/dependencias.py`
- Test: `backend/pruebas/test_sesion.py`

**Interfaces:**
- Produces:
  - `class FaltaSegundoPaso(SesionInvalida)` en `app/sesion.py`;
  - `MENSAJE_SIN_SEGUNDO_PASO = "Falta la verificación en dos pasos."` en `dependencias.py`.

- [ ] **Paso 1: pruebas que fallan.**
  - En `_carga` de `test_sesion.py`, agregar `"aal": "aal2"` a los datos por omisión.
  - Agregar estas pruebas:

```python
@pytest.mark.parametrize("nivel", ["aal1", None, "aal3", 2])
def test_rechaza_token_sin_segundo_paso(nivel):
    with pytest.raises(FaltaSegundoPaso):
        _verificar(_token(aal=nivel))

def test_falta_segundo_paso_es_sesion_invalida():
    assert issubclass(FaltaSegundoPaso, SesionInvalida)
```

  - En la sección «usuario_actual por la API», con el mismo arreglo que las demás:
    - un token `aal1` → 401;
    - `detail == "Falta la verificación en dos pasos."`;
    - el encabezado `WWW-Authenticate: Bearer`.
  - Comprobar que un token `aal2` sigue entrando.
- [ ] **Paso 2:** correr
  `.venv\Scripts\python.exe -m pytest pruebas/test_sesion.py -q` (variables de Supabase
  local fijadas como en `CLAUDE.md`). Debe fallar con `ImportError` de `FaltaSegundoPaso`.
- [ ] **Paso 3: implementar.**
  - En `verificar_token`, después del chequeo de anónimo: si `datos.get("aal") != "aal2"`,
    lanzar `FaltaSegundoPaso`.
  - En `usuario_actual`, atrapar `FaltaSegundoPaso` **antes** que `SesionInvalida` y
    responder 401 con `MENSAJE_SIN_SEGUNDO_PASO` y el mismo encabezado.
- [ ] **Paso 4:** correr el mismo comando. Debe pasar todo `test_sesion.py`.
- [ ] **Paso 5:** suite completa del backend: `.venv\Scripts\python.exe -m pytest -q`. Debe
  pasar todo, incluido el aislamiento; `conftest` sustituye `usuario_actual` y no se
  afecta.
- [ ] **Paso 6:** commit «El backend exige la verificación en dos pasos».

### Tarea 2: el Worker exige `aal2` sin despertar al contenedor

**Files:**
- Modify: `nube/src/sesion.ts`
- Modify: `nube/src/worker.ts`
- Test: `nube/pruebas/sesion.prueba.ts`
- Test: `nube/pruebas/worker.prueba.ts`

**Interfaces:**
- Produces: `ResultadoSesion` gana `{ tipo: "sin_segundo_paso" }`.

- [ ] **Paso 1: pruebas que fallan.**
  - En las dos funciones `firmar`, agregar `aal: "aal2"` por omisión. En `sesion.prueba.ts`,
    agregar una opción `aal` que acepte `null` para omitirlo.
  - Agregar estas pruebas:
    - `verificarSesion` con `aal: "aal1"` y sin `aal` → `{ tipo: "sin_segundo_paso" }`;
    - con `aal2` → `valida`.
  - En `worker.prueba.ts`, con un token `aal1`:
    - la respuesta es 401;
    - el cuerpo trae `detail` igual a `Falta la verificación en dos pasos.`;
    - el doble del contenedor registra **cero** llamadas, con el mismo mecanismo que la
      prueba existente del 401 sin token.
- [ ] **Paso 2:** `cd nube && npm run pruebas`. Las pruebas nuevas deben fallar.
- [ ] **Paso 3: implementar.**
  - En `verificarSesion`, después del chequeo del anónimo: si `payload.aal !== "aal2"`,
    devolver `{ tipo: "sin_segundo_paso" }`.
  - En `atender`, agregar
    `case "sin_segundo_paso": return deApi(error(401, MENSAJE_SIN_SEGUNDO_PASO, { "WWW-Authenticate": "Bearer" }))`.
    La constante va junto a las demás.
- [ ] **Paso 4:** `npm run pruebas` en verde y `npx tsc --noEmit` sin errores, si el
  proyecto lo usa en `pruebas`.
- [ ] **Paso 5:** commit «El Worker exige la verificación en dos pasos».

### Tarea 3: estado de la sesión y acciones del proveedor

**Files:**
- Create: `frontend/src/sesion/nivelDeSesion.ts`
- Create: `frontend/src/sesion/nivelDeSesion.prueba.ts`
- Modify: `frontend/src/sesion/contextoSesion.ts`
- Modify: `frontend/src/sesion/ProveedorSesion.tsx`
- Modify: `frontend/src/sesion/errores.ts`
- Test: `frontend/src/sesion/ProveedorSesion.prueba.tsx`
- Modify: `supabase/config.toml`

**Interfaces:**
- Produces:
  - `nivelDeSesion(sesion: Session): { actual: "aal1" | "aal2"; siguiente: "aal1" | "aal2" }`.
    Un token ilegible o sin `aal` cuenta como `aal1`.
  - `EstadoSesion` agrega
    `| { estado: "falta_segundo_paso"; correo: string; paso: "inscribir" | "verificar" }`.
  - En `ValorSesion`:
    - `verificarCodigo(codigo: string): Promise<string | null>`;
    - `iniciarInscripcion(): Promise<{ qr: string; clave: string } | { error: string }>`;
    - `confirmarInscripcion(codigo: string): Promise<string | null>`;
    - `listarDispositivos(): Promise<{ id: string; nombre: string; creadoEn: string }[] | { error: string }>`
      (solo verificados; `creadoEn` en ISO);
    - `agregarDispositivo(nombre: string): Promise<{ id: string; qr: string; clave: string } | { error: string }>`;
    - `confirmarDispositivo(id: string, codigo: string): Promise<string | null>`;
    - `quitarDispositivo(id: string): Promise<string | null>`.
    - `null` significa que salió bien; si no, se devuelve el mensaje en español.
  - En `errores.ts`:
    - `mensajeAlVerificar(error: unknown): string`;
    - `mensajeAlInscribir(error: unknown): string`.
  - En `MENSAJES_SESION`:
    - `codigoIncorrecto` y `demasiadosIntentosCodigo`, con los textos de Global Constraints;
    - `nombreRepetido: "Ya tienes un dispositivo con ese nombre."`;
    - `noSeActivo: "No se pudo activar la verificación. Intenta de nuevo."`.

- [ ] **Paso 1: pruebas que fallan en `nivelDeSesion.prueba.ts` (entorno node).**
  - Un `access_token` con carga `{aal:"aal2"}` → `actual "aal2"`.
  - `aal1` con un factor `{status:"verified"}` → `{actual:"aal1", siguiente:"aal2"}`.
  - `aal1` con solo factores `unverified` o sin factores → `siguiente "aal1"`.
  - Token basura → `actual "aal1"`.
  - Armar los tokens con `btoa(JSON.stringify(...))` en base64url.
- [ ] **Paso 2: pruebas que fallan en `ProveedorSesion.prueba.tsx`.** Extender el doble
  `clienteSupabase.auth` con `mfa: { enroll, challengeAndVerify, listFactors, unenroll }` como `vi.fn`.
  - Sesión `aal2` → `con_sesion`.
  - `aal1` con factor verificado → `falta_segundo_paso` / `verificar`.
  - `aal1` sin factor → `inscribir`.
  - Con `MFA_CHALLENGE_VERIFIED` y una sesión `aal2` → `con_sesion`. Con `TOKEN_REFRESHED`
    `aal2` pasa lo mismo (Review Focus 3).
  - `iniciarInscripcion`:
    - con un factor TOTP `unverified` en `listFactors().data.all`, llama `unenroll` con su
      id **antes** de `enroll` (Review Focus 1);
    - llama `enroll` con `{ factorType: "totp", issuer: "Control de Gastos", friendlyName: "Dispositivo principal" }`;
    - devuelve `{ qr: data.totp.qr_code, clave: data.totp.secret }`.
  - `verificarCodigo`: un error `{ code: "mfa_verification_failed" }` devuelve el texto de
    código incorrecto, y `{ status: 429 }` el de demasiados intentos.
  - `agregarDispositivo`: `{ code: "mfa_factor_name_conflict" }` devuelve el texto de nombre
    repetido.
- [ ] **Paso 3:** `cd frontend && npx vitest run src/sesion`. Las pruebas nuevas deben fallar.
- [ ] **Paso 4: implementar.**
  - Escribir `nivelDeSesion.ts`.
  - `aEstado`:
    - con sesión, usa `nivelDeSesion`: `aal2` → `con_sesion`;
    - si no, `falta_segundo_paso` con `paso = siguiente === "aal2" ? "verificar" : "inscribir"`.
  - Acciones:
    - `verificarCodigo` toma el primer factor TOTP verificado de `listFactors` y llama
      `challengeAndVerify({ factorId, code })`;
    - `confirmarInscripcion` y `confirmarDispositivo` usan `challengeAndVerify` con el id
      inscrito. El proveedor guarda en un `useRef` el id de la inscripción en curso.
  - La sesión `aal2` llega por `onAuthStateChange`. No hace falta tocar el estado a mano.
  - En `supabase/config.toml`, `[auth.mfa.totp]`: `enroll_enabled = true` y
    `verify_enabled = true`.
- [ ] **Paso 5:** `npx vitest run src/sesion` en verde. Revertir la línea de `aEstado` que
  mira el nivel y comprobar que las pruebas del proveedor fallan. Restaurarla.
- [ ] **Paso 6:** commit «Estado y acciones de la verificación en dos pasos».

### Tarea 4: pantallas del segundo paso y orden de las rutas

**Files:**
- Create: `frontend/src/paginas/CodigoVerificacion.tsx`
- Create: `frontend/src/paginas/ConfigurarVerificacion.tsx`
- Create: `frontend/src/componentes/comunes/CampoCodigo.tsx`, el campo de 6 dígitos que comparten las dos pantallas y Ajustes
- Create: `frontend/src/componentes/comunes/AltaTotp.tsx`, con el QR, la clave en grupos de 4 y «Copiar»
- Create: `frontend/src/paginas/SegundoPaso.prueba.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/componentes/comunes/RutaProtegida.tsx`, sin cambio de lógica (ver el paso 3)
- Modify: `frontend/src/paginas/DefinirContrasena.tsx`
- Modify: `frontend/src/paginas/Panel.tsx`

**Interfaces:**
- Consumes: la tarea 3 completa.
- Produces:
  - `CampoCodigo({ valor, onCambio, onCompleto, deshabilitado, error })`. `onCambio` recibe
    solo los dígitos, como máximo 6. `onCompleto(codigo)` se llama **una vez** por cada
    código de 6 dígitos distinto.
  - `AltaTotp({ qr, clave })`.
  - `marcarAvisoDeActivacion(): void` y `leerAvisoDeActivacion(): boolean`, en
    `ConfigurarVerificacion.tsx`, con la clave `finanzas.aviso_dos_pasos` en
    `sessionStorage` y try/catch.

- [ ] **Paso 1: pruebas que fallan en `SegundoPaso.prueba.tsx` (jsdom).** Simular `useSesion` con un
  `ContextoSesion.Provider` de prueba.
  - «Código de verificación»:
    - escribir `123456` llama `verificarCodigo("123456")` una sola vez;
    - pegar `"123 456"` llama `verificarCodigo("123456")` una sola vez (Review Focus 4);
    - con `verificarCodigo` devolviendo el texto de código incorrecto, el texto aparece
      en un `role="alert"` y el campo queda vacío y con foco (Review Focus 5);
    - «Usar otra cuenta» llama `cerrarSesion`.
  - «Configura…»:
    - muestra un `img` con el `src` del QR y la clave en grupos de 4
      (`"ABCD EFGH IJKL"` para `"ABCDEFGHIJKL"`);
    - «Activar» con 6 dígitos llama `confirmarInscripcion`.
  - App:
    - con `enlace: "recuperacion"` y estado `falta_segundo_paso`, la ruta `/` lleva a
      «Define tu contraseña» (Review Focus 2);
    - sin enlace, `/gastos` muestra «Código de verificación» y no la pantalla de Gastos.
- [ ] **Paso 2:** `npx vitest run src/paginas/SegundoPaso.prueba.tsx`. Debe fallar.
- [ ] **Paso 3: implementar.**
  - **App:** después del bloque del enlace y antes de `<Routes>`, si
    `estado === "falta_segundo_paso"` y la ruta no es `RUTA_DEFINIR_CONTRASENA` con enlace
    pendiente, mostrar `paso === "verificar" ? <CodigoVerificacion/> : <ConfigurarVerificacion/>`.
    No se cambia la URL. Así `/iniciar-sesion?volver=…` lleva a su destino al pasar a
    `con_sesion`, porque `IniciarSesion` ya redirige.
  - **`RutaProtegida`:** queda igual. El estado nuevo nunca llega a ella porque App lo
    atiende antes. Agregar un comentario de una línea que lo diga.
  - **`DefinirContrasena`:** mostrar el correo cuando `"correo" in sesion`, no solo con
    `con_sesion`.
  - **Textos** (tal cual la spec, §4):
    - título de verificar: «Código de verificación»;
    - descripción: «Abre tu app autenticadora y escribe el código de 6 dígitos de Control
      de Gastos.»;
    - botón «Verificar»;
    - pie «Usar otra cuenta».
    - En «Configura la verificación en dos pasos», la descripción: «Protege tus finanzas
      aunque alguien conozca tu contraseña: además de ella pediremos un código de tu
      celular.»
    - Bajo el QR: «¿No puedes escanearlo? Escribe esta clave:».
    - Botón «Activar».
  - **Al activarse:** `marcarAvisoDeActivacion()`. El Panel, al montar, si
    `leerAvisoDeActivacion()`, muestra `AvisoGuardado` con «Verificación en dos pasos
    activada. Agrega un dispositivo de respaldo en Ajustes.»
  - **El campo:** `inputMode="numeric"`, `autoComplete="one-time-code"`,
    `maxLength` no (se recorta al pegar) y `aria-label="Código de 6 dígitos"`.
  - **Mientras verifica:** el botón se deshabilita y dice «Verificando…».
- [ ] **Paso 4:** la prueba en verde. Revertir el bloque de App y comprobar que fallan las
  dos pruebas de App. Restaurarlo.
- [ ] **Paso 5:** `npm run pruebas` y `npm run build` en verde.
- [ ] **Paso 6:** commit «Pantallas del segundo paso al iniciar sesión».

### Tarea 5: sección «Verificación en dos pasos» en Ajustes

**Files:**
- Create: `frontend/src/paginas/ajustes/SeccionDosPasos.tsx`, o en `Ajustes.tsx` si ahí
  viven las demás secciones como funciones locales (seguir el patrón existente)
- Test: `frontend/src/paginas/Ajustes.prueba.tsx`

**Interfaces:**
- Consumes:
  - `listarDispositivos`, `agregarDispositivo`, `confirmarDispositivo` y `quitarDispositivo`
    (de la tarea 3);
  - `CampoCodigo` y `AltaTotp` (de la tarea 4);
  - `Modal` y `DialogoConfirmacion` de `componentes/comunes/Modal.tsx`.

- [ ] **Paso 1: pruebas que fallan en `Ajustes.prueba.tsx`.**
  - Con un dispositivo:
    - el botón «Quitar» está deshabilitado;
    - se ve el texto «Es tu único dispositivo; agrega otro antes de quitar este.»;
    - se ve un aviso con el texto «Agrega un dispositivo de respaldo por si pierdes tu
      celular.».
  - Con dos dispositivos:
    - «Quitar» de «Celular» abre una confirmación cuyo texto incluye «Celular»;
    - al confirmar se llama `quitarDispositivo(id)`.
  - «Agregar dispositivo de respaldo»:
    - pide el nombre (vacío → «Escribe un nombre para reconocerlo.»);
    - luego muestra el QR y el código;
    - al terminar se recarga la lista.
  - Fecha visible en `dd/mm/aaaa`, con `src/utilidades/fechas.ts`.
- [ ] **Paso 2:** `npx vitest run src/paginas/Ajustes.prueba.tsx`. Debe fallar.
- [ ] **Paso 3: implementar** la sección, colocada justo después de «Contraseña».
  - La lista se pide con React Query, clave `["dispositivos_dos_pasos"]`. Va a Supabase,
    no al contenedor.
  - El aviso de un solo dispositivo usa el token `text-atencion` y lleva texto.
- [ ] **Paso 4:** en verde. Revertir el `disabled` del último dispositivo y comprobar que
  falla. Restaurarlo.
- [ ] **Paso 5:** `npm run pruebas` y `npm run build` en verde.
- [ ] **Paso 6:** commit «Dispositivos de verificación en Ajustes».

### Tarea 6: documentación y prueba manual en local

**Files:**
- Modify: `docs/despliegue.md`
- Modify: `docs/desarrollo-local.md`

- [ ] **Paso 1:** en `docs/despliegue.md`:
  - una sección «Perdí mi app autenticadora», con los tres pasos de la spec §5;
  - en la lista de publicación, «Antes de publicar: en el panel de Supabase,
    Authentication → Multi-Factor, TOTP habilitado».
- [ ] **Paso 2:** en `docs/desarrollo-local.md`, cómo probarlo en local:
  1. reiniciar Supabase (`npx supabase stop` y `npx supabase start`);
  2. dar de alta con la clave y un generador TOTP;
  3. recuperar la contraseña por Mailpit.
- [ ] **Paso 3: prueba manual en local** con el usuario ficticio `revision@pruebas.invalid`:
  1. alta;
  2. salir y entrar con código;
  3. recuperar la contraseña y comprobar que pide el código;
  4. agregar y quitar un respaldo;
  5. revisar claro, oscuro y 375 px.

  Los códigos se generan con un script de pruebas en Python que use `hmac` de la
  biblioteca estándar sobre la clave. El script no se versiona.
- [ ] **Paso 4:** suites completas: backend, `frontend npm run pruebas`, `nube npm run
  pruebas` y `npm run build`.
- [ ] **Paso 5:** commit «Documentación de la verificación en dos pasos».
