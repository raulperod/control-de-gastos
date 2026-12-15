# Desbloqueo con Face ID o huella — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la sesión guardada en un teléfono quede cifrada con una llave que solo se obtiene con Face ID o huella (WebAuthn PRF), y que al abrir la app se desbloquee con ella, de forma opcional y por equipo.

**Architecture:** Solo frontend. Un almacén propio (`SupportedStorage` de supabase-js) cifra la sesión con AES-GCM; la llave sale de HKDF sobre el secreto PRF de una llave de acceso. Bloqueado, el almacén hace esperar a Supabase hasta que se desbloquea o se elige la contraseña; `ProveedorSesion` expone el estado `bloqueada` y las acciones, y `App` muestra la pantalla de desbloqueo.

**Tech Stack:** React + TypeScript, supabase-js 2.119, WebAuthn (`navigator.credentials`) con extensión `prf`, Web Crypto (`crypto.subtle`), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-11-desbloqueo-face-id-design.md`

## Global Constraints

- Todo en español: nombres, comentarios, mensajes, commits (CLAUDE.md regla 1).
- Sin dependencias nuevas (D8). Sin cambios en `backend/`, `nube/` ni la base (D7).
- Activación nunca por omisión; por equipo (D4).
- Constantes: `INFO_HKDF = "control-gastos/desbloqueo/v1"`, `VERSION_REGISTRO = 1`, vector AES-GCM de 12 bytes, secreto PRF de 32 bytes, sal de 32 bytes, `LIMITE_SEGUNDO_PLANO_MS = 5 * 60 * 1000`.
- Claves de `localStorage`: `finanzas.sesion_cifrada` y `finanzas.llave_de_acceso.<usuarioId>`. La pregunta de D6 usa `sessionStorage` con `finanzas.pregunta_desbloqueo.<usuarioId>`.
- `userVerification: "required"` en `create` y en `get`.
- Textos fijos: sección «Desbloqueo con Face ID o huella»; «Este equipo no permite desbloquear con Face ID o huella»; aviso «Si Face ID falla, el teléfono ofrece su código de desbloqueo; quien lo conozca podrá abrir la app en este equipo»; botones «Desbloquear» e «Iniciar sesión con contraseña»; «No se pudo abrir la sesión guardada»; pregunta «¿Proteger esta sesión con Face ID?» con «Proteger» y «Ahora no».
- Pruebas: `*.prueba.ts(x)`; las de componentes llevan `// @vitest-environment jsdom` en la primera línea; cada prueba de componente se comprueba revirtiendo el cambio (CLAUDE.md).
- Colores solo con los tokens de `src/estilos.css`; revisar claro y oscuro.
- Antes de cerrar: `cd frontend && npm run pruebas`, `npm run build`; `cd nube && npm run pruebas`; suite del backend (no debe cambiar, pero se corre).

## Review Focus

1. Abrir un enlace de invitación o recuperación con el almacén bloqueado: Supabase guarda una sesión nueva con `setItem`; debe descartar el registro cifrado y guardar la nueva en claro, sin quedarse esperando (prueba en Task 3).
2. Otra pestaña renovó el token mientras esta estaba abierta: `getItem` debe devolver el vigente, no uno en memoria (prueba en Task 3).
3. Cerrar sesión con el desbloqueo activo: el registro cifrado se borra pero la llave recordada se conserva (prueba en Task 3 y Task 6).
4. La llave de acceso recordada ya no existe en el llavero: activar debe olvidarla y crear otra, no fallar para siempre (prueba en Task 6).
5. Volver del segundo plano antes de 5 minutos no recarga; varios ocultamientos cortos no se acumulan (prueba en Task 5).

---

### Task 1: Cifrado de la sesión

**Files:**
- Create: `frontend/src/sesion/desbloqueo/cifrado.ts`
- Create: `frontend/src/sesion/desbloqueo/base64url.ts`
- Test: `frontend/src/sesion/desbloqueo/cifrado.prueba.ts` (entorno `node`)

**Interfaces:**
- Produces:
  - `aBase64url(bytes: Uint8Array): string`, `deBase64url(texto: string): Uint8Array` (lanza con texto inválido).
  - `type ContextoCifrado = { usuarioId: string; credencialId: string }` (`credencialId` en base64url).
  - `type RegistroCifrado = { version: 1; usuarioId: string; credencialId: string; iv: string; cifrado: string }`.
  - `esRegistroCifrado(valor: unknown): valor is RegistroCifrado`.
  - `derivarLlave(prf: Uint8Array): Promise<CryptoKey>`. Lanza si `prf.length !== 32`.
  - `cifrar(llave: CryptoKey, texto: string, contexto: ContextoCifrado): Promise<RegistroCifrado>`.
  - `descifrar(llave: CryptoKey, registro: RegistroCifrado, contexto: ContextoCifrado): Promise<string>`. Lanza `ErrorDeDescifrado` si no abre o si el contexto del registro no es el dado.
  - `class ErrorDeDescifrado extends Error`.

- [ ] **Step 1: Escribir las pruebas que fallan**

```ts
it("ida y vuelta devuelve el mismo texto", ...)              // descifrar(cifrar(t)) === t
it("cada escritura usa un vector distinto", ...)             // dos cifrar del mismo texto → iv distinto y cifrado distinto
it("la llave no es extraíble", ...)                          // (await derivarLlave(prf)).extractable === false
it("el mismo secreto da la misma llave", ...)                // cifrar con llave(prf), descifrar con otra llave(prf) igual
it("rechaza un secreto de longitud distinta a 32", ...)      // derivarLlave(new Uint8Array(31)) rechaza
it.each(["usuarioId", "credencialId"])("no abre con otro %s", ...)   // ErrorDeDescifrado
it("no abre si se altera la versión, el vector o el cifrado", ...)   // cada alteración → ErrorDeDescifrado
it("no abre con la llave de otro secreto", ...)
it("esRegistroCifrado rechaza formas incompletas", ...)      // null, {}, version 2, iv no string
it("base64url ida y vuelta sin relleno ni + /", ...)
```

- [ ] **Step 2: Correr y ver que fallan** — `cd frontend && npx vitest run src/sesion/desbloqueo/cifrado.prueba.ts` → FAIL (módulo no existe).
- [ ] **Step 3: Implementar** con `crypto.subtle`: `importKey("raw", prf, "HKDF")` → `deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: INFO_HKDF }, ..., { name: "AES-GCM", length: 256 }, false, ["encrypt","decrypt"])`. Dato autenticado: `TextEncoder` de `` `${version}|${usuarioId}|${credencialId}` ``.
- [ ] **Step 4: Correr y ver que pasan.**
- [ ] **Step 5: Commit** — «Cifrado de la sesión para el desbloqueo con Face ID».

### Task 2: Llave de acceso con PRF

**Files:**
- Create: `frontend/src/sesion/desbloqueo/llaveDeAcceso.ts`
- Test: `frontend/src/sesion/desbloqueo/llaveDeAcceso.prueba.ts` (entorno `node`, con `navigator.credentials` y `PublicKeyCredential` falsos en `globalThis`)

**Interfaces:**
- Consumes: `aBase64url`, `deBase64url` (Task 1).
- Produces:
  - `type MotivoDesbloqueo = "no_disponible" | "cancelado" | "sin_prf" | "credencial_ajena" | "sin_verificacion"`.
  - `class ErrorDesbloqueo extends Error { motivo: MotivoDesbloqueo }`.
  - `soportaDesbloqueo(): Promise<boolean>` — `PublicKeyCredential` existe, `isUserVerifyingPlatformAuthenticatorAvailable()` es verdadero y, si existe `getClientCapabilities`, no dice `"extension:prf": false`.
  - `crearLlave(usuario: { id: string; correo: string }): Promise<{ credencialId: string }>` — `rp: { name: "Control de Gastos" }` (sin `id`: se usa el dominio), `user.id` = UTF-8 del id, `name`/`displayName` = correo, `pubKeyCredParams` ES256 (-7) y RS256 (-257), `authenticatorSelection: { residentKey: "preferred", userVerification: "required" }`, `extensions: { prf: {} }`. Si `getClientExtensionResults().prf?.enabled !== true` → `ErrorDesbloqueo("sin_prf")`.
  - `obtenerSecreto(credencialId: string, sal: Uint8Array): Promise<Uint8Array>` — `allowCredentials: [{ type: "public-key", id }]`, `userVerification: "required"`, `extensions: { prf: { eval: { first: sal } } }`. Comprueba: `rawId` igual a `credencialId` (si no, `credencial_ajena`); bit UV (`authenticatorData[32] & 0x04`, si no, `sin_verificacion`); resultado `prf.results.first` de 32 bytes (si no, `sin_prf`). Devuelve una copia y llena de ceros el buffer original.
  - `NotAllowedError` o `AbortError` del navegador → `ErrorDesbloqueo("cancelado")`; sin `navigator.credentials` → `no_disponible`.

- [ ] **Step 1: Pruebas que fallan**

```ts
it("crearLlave pide verificación del usuario y la extensión prf", ...)   // inspecciona las opciones pasadas a create
it("crearLlave falla con sin_prf si el autenticador no la habilita", ...)
it("obtenerSecreto pide solo la credencial registrada con la sal", ...)
it("obtenerSecreto rechaza una credencial distinta", ...)               // motivo credencial_ajena
it("obtenerSecreto rechaza si el bit de verificación está apagado", ...)  // motivo sin_verificacion
it("obtenerSecreto rechaza un resultado PRF ausente o de otra longitud", ...)  // sin_prf
it("obtenerSecreto deja en ceros el buffer original", ...)
it("cancelar en el navegador se reporta como cancelado", ...)           // DOMException NotAllowedError
it("soportaDesbloqueo es falso sin autenticador de plataforma o con prf:false", ...)
```

- [ ] **Step 2: Ver que fallan.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver que pasan.**
- [ ] **Step 5: Commit** — «Llave de acceso con PRF para el desbloqueo».

### Task 3: Almacén de la sesión

**Files:**
- Create: `frontend/src/sesion/desbloqueo/almacenSesion.ts`
- Test: `frontend/src/sesion/desbloqueo/almacenSesion.prueba.ts` (entorno `node`, con un `Storage` en memoria inyectado)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `type EstadoAlmacen = "sin_desbloqueo" | "bloqueado" | "abierto"`.
  - `type LlaveRecordada = { credencialId: string; sal: string }` (sal en base64url).
  - `crearAlmacenSesion(almacen: Storage): AlmacenSesion` con:
    - `getItem(clave)`, `setItem(clave, valor)`, `removeItem(clave)` (asíncronos; firma `SupportedStorage`).
    - `estado(): EstadoAlmacen`; `registro(): RegistroCifrado | null`.
    - `abrir(llave: CryptoKey, contexto: ContextoCifrado): Promise<string>` — descifra el registro, valida que el `user.id` del JSON sea `contexto.usuarioId` (si no, lanza `ErrorDeDescifrado`), queda `abierto` y resuelve la espera de `getItem` con ese texto.
    - `descartar(): void` — borra el registro, queda `sin_desbloqueo` y resuelve la espera con `null`.
    - `proteger(llave, contexto): Promise<void>` — toma la sesión en claro de la clave de Supabase, la cifra en `finanzas.sesion_cifrada`, borra la clara; queda `abierto`.
    - `desproteger(): Promise<void>` — escribe en claro lo descifrado, borra el registro; `sin_desbloqueo`.
    - `alCambiar(oyente: () => void): () => void`.
  - `leerLlaveRecordada(almacen: Storage, usuarioId: string): LlaveRecordada | null`, `recordarLlave(almacen, usuarioId, llave: LlaveRecordada): void`, `olvidarLlave(almacen, usuarioId): void`.
- Reglas:
  - Es clave de sesión la que termina en `-auth-token` (la de supabase-js); las demás pasan directo a `almacen`.
  - Estado inicial: `bloqueado` si hay un registro válido en `finanzas.sesion_cifrada`; si no, `sin_desbloqueo` (un registro corrupto se borra).
  - `abierto`: `getItem` descifra lo que haya **en ese momento** en el almacén; `setItem` cifra con el contexto guardado; `removeItem` borra el registro y queda `sin_desbloqueo` (cerrar sesión), sin tocar la llave recordada.
  - `bloqueado`: `getItem` de la clave de sesión devuelve una promesa que se resuelve con `abrir` o `descartar`; `setItem` de la clave de sesión (sesión nueva de un enlace) descarta el registro, guarda en claro y queda `sin_desbloqueo`.
  - Todo acceso a `almacen` va en `try/catch`; el comentario de cabecera explica que este módulo es la excepción a `utilidades/memoria.ts`.

- [ ] **Step 1: Pruebas que fallan**

```ts
it("sin registro se comporta como localStorage", ...)
it("con registro arranca bloqueado y getItem espera hasta abrir", ...)     // la promesa no resuelve antes de abrir
it("descartar resuelve la espera con null y borra el registro", ...)
it("abrir rechaza un registro de otro usuario", ...)                      // user.id distinto → ErrorDeDescifrado, sigue bloqueado
it("abierto: setItem cifra y nunca deja la sesión en claro", ...)         // almacen.getItem("sb-x-auth-token") === null
it("abierto: getItem lee lo que escribió otra pestaña", ...)             // Review Focus 2
it("abierto: removeItem borra el registro y conserva la llave recordada", ...)  // Review Focus 3
it("bloqueado: una sesión nueva de un enlace reemplaza al registro", ...)  // Review Focus 1
it("proteger cifra la sesión en claro y la borra", ...)
it("desproteger deja la sesión en claro y sin registro", ...)
it("un registro corrupto se borra y arranca sin desbloqueo", ...)
it("las claves que no son de sesión pasan sin cifrar", ...)
it("alCambiar avisa en cada cambio de estado", ...)
```

- [ ] **Step 2: Ver que fallan.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver que pasan.**
- [ ] **Step 5: Commit** — «Almacén cifrado de la sesión».

### Task 4: Proveedor de sesión y cliente

**Files:**
- Modify: `frontend/src/sesion/clienteSupabase.ts` (crea y exporta `almacenSesion = crearAlmacenSesion(window.localStorage)` y lo pasa como `auth.storage`; actualiza el comentario de cabecera)
- Modify: `frontend/src/sesion/contextoSesion.ts`, `frontend/src/sesion/ProveedorSesion.tsx`, `frontend/src/sesion/errores.ts`
- Test: `frontend/src/sesion/ProveedorSesion.prueba.tsx` (el falso de `./clienteSupabase` exporta también un `almacenSesion` falso; `./desbloqueo/llaveDeAcceso` se simula)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `EstadoSesion` gana `{ estado: "bloqueada"; mensaje?: string; irrecuperable?: boolean }`.
  - `ValorSesion` gana:
    - `desbloquear(): Promise<void>` — con el registro: `obtenerSecreto` → `derivarLlave` → `almacenSesion.abrir`. Cancelado: estado `bloqueada` con `mensaje: MENSAJES_SESION.desbloqueoCancelado`. Cualquier otro fallo: `{ estado: "bloqueada", mensaje: MENSAJES_SESION.sesionGuardadaNoAbre, irrecuperable: true }`.
    - `usarContrasena(): void` — `almacenSesion.descartar()`.
    - `estadoDesbloqueo(): Promise<{ soportado: boolean; activo: boolean }>`.
    - `activarDesbloqueo(): Promise<string | null>` — con la sesión `aal2`: si hay llave recordada, `obtenerSecreto`; si falla por algo distinto de `cancelado`, `olvidarLlave` y sigue como si no hubiera; sin llave: `crearLlave`, sal de 32 bytes al azar, `recordarLlave`, `obtenerSecreto`. Luego `derivarLlave` → `almacenSesion.proteger`.
    - `desactivarDesbloqueo(): Promise<string | null>` — `almacenSesion.desproteger()`.
    - `debePreguntarDesbloqueo: boolean` — `con_sesion`, almacén `sin_desbloqueo`, hay llave recordada del usuario y no hay marca en `sessionStorage`.
    - `noPreguntarDesbloqueo(): void` — pone la marca.
  - Estado inicial del proveedor: `bloqueada` si `almacenSesion.estado() === "bloqueado"`; se suscribe a `almacenSesion.alCambiar`.
  - `MENSAJES_SESION` gana: `desbloqueoCancelado: "No se confirmó tu identidad. Intenta de nuevo."`, `sesionGuardadaNoAbre: "No se pudo abrir la sesión guardada. Inicia sesión con tu contraseña."`, `sinDesbloqueo: "Este equipo no permite desbloquear con Face ID o huella."`, `noSeActivoDesbloqueo: "No se pudo activar el desbloqueo. Intenta de nuevo."`, `noSeDesactivoDesbloqueo: "No se pudo desactivar el desbloqueo. Intenta de nuevo."`.

- [ ] **Step 1: Pruebas que fallan** (en `ProveedorSesion.prueba.tsx`)

```ts
it("con el almacén bloqueado arranca en «bloqueada»", ...)
it("desbloquear con éxito pasa a la sesión que llega de Supabase", ...)
it("cancelar Face ID deja «bloqueada» con el mensaje de reintento", ...)
it("una credencial ajena deja «bloqueada» e irrecuperable", ...)
it("usarContrasena descarta el registro y lleva a sin sesión", ...)
it("activar sin llave recordada crea una y la recuerda", ...)
it("activar con llave recordada no crea otra", ...)
it("activar con llave recordada que ya no existe la olvida y crea otra", ...)  // Review Focus 4
it("debePreguntarDesbloqueo solo con llave recordada y sin «Ahora no»", ...)
```

- [ ] **Step 2: Ver que fallan.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver que pasan, junto con el resto de `ProveedorSesion.prueba.tsx` y `PantallasSesion.prueba.tsx`.**
- [ ] **Step 5: Commit** — «Proveedor de sesión con desbloqueo».

### Task 5: Pantalla de desbloqueo y bloqueo en segundo plano

**Files:**
- Create: `frontend/src/paginas/Desbloquear.tsx`
- Create: `frontend/src/sesion/desbloqueo/segundoPlano.ts`
- Modify: `frontend/src/App.tsx` (si `sesion.estado === "bloqueada"`, devuelve `<Desbloquear />` antes de cualquier otra regla)
- Modify: `frontend/src/sesion/ProveedorSesion.tsx` (con el almacén `abierto`, `vigilarSegundoPlano` con `alVencer: () => window.location.reload()`)
- Test: `frontend/src/paginas/Desbloquear.prueba.tsx` (jsdom), `frontend/src/sesion/desbloqueo/segundoPlano.prueba.ts` (jsdom)

**Interfaces:**
- Consumes: Task 4 (`useSesion().desbloquear`, `usarContrasena`, estado `bloqueada`).
- Produces: `vigilarSegundoPlano(opciones: { documento: Document; ahora: () => number; limiteMs: number; alVencer: () => void }): () => void` — anota la hora al pasar a `hidden`; al volver a `visible`, si pasó más de `limiteMs`, llama `alVencer`; cada ocultamiento se mide por separado.
- Pantalla: el mismo marco visual que `IniciarSesion` (marca de anillo, superficie, tokens). Botón primario «Desbloquear» (deshabilitado mientras espera); enlace o botón secundario «Iniciar sesión con contraseña». Con `mensaje`, un aviso con texto (no solo color). Con `irrecuperable`, se oculta «Desbloquear». No llama a Face ID al montar.

- [ ] **Step 1: Pruebas que fallan**

```ts
it("muestra «Desbloquear» y no pide Face ID hasta que se toca", ...)
it("tocar «Desbloquear» llama desbloquear una vez aunque se toque dos veces", ...)
it("«Iniciar sesión con contraseña» llama usarContrasena", ...)
it("con mensaje irrecuperable oculta «Desbloquear» y muestra el texto", ...)
it("App muestra la pantalla de desbloqueo en cualquier ruta", ...)          // en App.prueba.tsx
it("vuelve tras más de 5 minutos oculta → alVencer", ...)
it("vuelve antes de 5 minutos → nada", ...)
it("dos ocultamientos de 3 minutos no suman", ...)                          // Review Focus 5
```

- [ ] **Step 2: Ver que fallan.**
- [ ] **Step 3: Implementar.** Revisar la pantalla en claro y oscuro con datos ficticios en local.
- [ ] **Step 4: Ver que pasan.**
- [ ] **Step 5: Commit** — «Pantalla de desbloqueo y bloqueo tras 5 minutos».

### Task 6: Ajustes y pregunta tras entrar

**Files:**
- Modify: `frontend/src/paginas/Ajustes.tsx` (nueva `SeccionDesbloqueo` después de `SeccionDosPasos`)
- Create: `frontend/src/componentes/PreguntaDesbloqueo.tsx` (se monta en `Marco` de `App.tsx`)
- Test: `frontend/src/paginas/Ajustes.prueba.tsx`, `frontend/src/componentes/PreguntaDesbloqueo.prueba.tsx`

**Interfaces:**
- Consumes: Task 4 (`estadoDesbloqueo`, `activarDesbloqueo`, `desactivarDesbloqueo`, `debePreguntarDesbloqueo`, `noPreguntarDesbloqueo`).
- Sección (`Panel` titulado «Desbloqueo con Face ID o huella»):
  - Sin soporte: el texto «Este equipo no permite desbloquear con Face ID o huella» y ningún botón.
  - Inactivo: explicación corta, el aviso del código del teléfono y «Activar en este equipo».
  - Activo: «Activo en este equipo», «Desactivar» con confirmación que dice qué pasa («La sesión de este equipo dejará de estar protegida con Face ID») y una línea sobre borrar la llave de acceso desde los ajustes del teléfono.
  - Errores con el texto del proveedor.
- Pregunta: `Modal` «¿Proteger esta sesión con Face ID?», botones «Proteger» (llama `activarDesbloqueo`; con éxito cierra) y «Ahora no» (`noPreguntarDesbloqueo`).

- [ ] **Step 1: Pruebas que fallan**

```ts
it("sin soporte muestra el aviso y no ofrece activar", ...)
it("inactivo muestra el aviso del código del teléfono y activa", ...)
it("activo pide confirmación antes de desactivar", ...)
it("muestra el error si activar falla", ...)
it("la pregunta aparece con debePreguntarDesbloqueo y «Ahora no» la cierra", ...)
it("la pregunta no aparece sin debePreguntarDesbloqueo", ...)
```

- [ ] **Step 2: Ver que fallan.**
- [ ] **Step 3: Implementar.** Revisar a 375 px y en claro y oscuro.
- [ ] **Step 4: Ver que pasan.**
- [ ] **Step 5: Commit** — «Ajustes del desbloqueo y pregunta tras entrar».

### Task 7: Documentación y cierre

**Files:**
- Modify: `docs/despliegue.md` (sección «Equipo perdido con el desbloqueo activo»)
- Modify: `CLAUDE.md` (una línea en la regla 6: la sesión puede guardarse cifrada con el desbloqueo; el almacén es la excepción a `memoria.ts`)

- [ ] **Step 1:** Consultar la documentación de Supabase (herramienta `search_docs`) sobre cerrar las sesiones de un usuario desde el panel o la API de administración y sobre si cambiar la contraseña revoca los tokens de renovación. Escribir el procedimiento con lo confirmado; lo no confirmado se marca así.
- [ ] **Step 2:** Correr las cuatro verificaciones de Global Constraints y anotar resultados.
- [ ] **Step 3: Commit** — «Documentación del desbloqueo con Face ID».

Prueba real (D9): tras publicar, el dueño activa en su iPhone y su Android y prueba abrir, cancelar, 5 minutos en segundo plano, cerrar sesión y volver a proteger.
