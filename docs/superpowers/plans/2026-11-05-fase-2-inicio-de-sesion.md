# Fase 2: inicio de sesión — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que cada persona entre con su correo y contraseña de Supabase Auth, que el backend identifique al usuario por el token y no por una variable de desarrollo, y que el frontend tenga las pantallas de sesión, las rutas protegidas y «Cambiar contraseña».

**Architecture:** El backend verifica en cada petición el token `Bearer` contra las llaves públicas (JWKS) de Supabase, revisando firma, vigencia, emisor y audiencia, y entrega el `sub` como `usuario_id` a la sesión de base de datos que ya existe. El frontend usa `supabase-js` solo para la sesión; `api/cliente.ts` agrega el token a cada llamada y, ante un 401, cierra la sesión y lleva a «Iniciar sesión». Supabase local (Auth y Mailpit) permite probar invitaciones y recuperación sin correo real.

**Tech Stack:** Python 3.14, FastAPI, PyJWT con `cryptography`; React 18 + TypeScript, `@supabase/supabase-js` 2, React Router 6, TanStack Query 5, Vitest + Testing Library; Supabase CLI 3.

**Spec:** `docs/superpowers/specs/2026-11-04-despliegue-cloudflare-supabase-design.md` (revisión 2: secciones 4 y 6). Informe de la fase anterior: `docs/superpowers/informes/2026-11-05-fase-1-cierre.md`.

## Global Constraints

- Todo en español: código, mensajes, textos de interfaz, pruebas, commits. Tuteo; sin anglicismos en la interfaz.
- Trabajo en la rama `nube`, en el worktree `F:/CLAUDE/CONTROL_GASTOS-nube`. `master` no se toca.
- Registro público desactivado; solo se entra por invitación.
- El frontend usa `supabase-js` **solo para la sesión**: los datos siguen pasando por `/api`.
- La llave pública (`VITE_SUPABASE_PUBLISHABLE_KEY`) es la única llave de Supabase en el frontend. Las llaves `service_role` o `secret` nunca entran al frontend ni al repositorio.
- Verificación del token: firma con JWKS, `exp`, `iss = <URL de Supabase>/auth/v1`, `aud = authenticated`, algoritmos permitidos `ES256` y `RS256` solamente.
- Mensajes exactos:
  - sin token: `"Inicia sesión para continuar."`;
  - token inválido o vencido: `"Tu sesión expiró. Inicia sesión de nuevo."`;
  - llaves inalcanzables: `"No se pudo verificar tu sesión. Intenta de nuevo en un momento."` (503);
  - credenciales: `"Correo o contraseña incorrectos."`.
- Contraseñas: mínimo **8** caracteres, visible en la pantalla.
- Pantallas nuevas según `.interface-design/system.md`: tokens de color, claro y oscuro, 375 px, foco visible, errores junto al campo.
- Las pruebas del backend corren contra Supabase local (`127.0.0.1:54321` API, `127.0.0.1:54322` Postgres). Docker en `%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin`, fuera del `PATH`.
- Antes de cerrar la fase: `pytest -q` en verde, `npm run pruebas` y `npm run build` en verde.

## Review Focus

1. **Tokens sin firma o con algoritmo cambiado.** Un token con `alg: none`, o firmado con HS256 usando la llave pública como secreto, debe rechazarse con 401. Prueba: `test_rechaza_alg_none_y_hs256` (Task 1).
2. **Token de otro proyecto de Supabase.** Firmado de verdad pero con otro `iss` u otra `aud`: debe dar 401. Prueba: `test_rechaza_otro_emisor_y_otra_audiencia` (Task 1).
3. **Rotación de llaves y Supabase caído.** Un `kid` desconocido debe volver a pedir las llaves una vez antes de rechazar; si el JWKS no responde, 503 con mensaje en español, nunca 500 ni un 401 que expulse a la persona. Pruebas: `test_kid_desconocido_vuelve_a_pedir_llaves` y `test_jwks_caido_responde_503` (Task 1).
4. **Datos de la persona anterior.** Tras cerrar sesión, o si otra pestaña la cierra, no debe quedar nada de React Query en memoria. Prueba: `test_cerrar_sesion_vacia_la_cache` y `test_cierre_en_otra_pestana_vacia_la_cache` (Task 3).
5. **Redirección abierta.** `?volver=` solo acepta rutas internas: `https://otro.sitio` o `//otro.sitio` llevan al Panel. Prueba: `test_volver_solo_acepta_rutas_internas` (Task 4).

---

## Estructura de archivos

```
backend/app/sesion.py                      verificar_token, ProveedorLlaves, errores de sesión
backend/app/rutas/dependencias.py          usuario_actual lee el encabezado Authorization
backend/app/config.py                      SUPABASE_URL; sale USUARIO_DESARROLLO
backend/requirements.txt                   + PyJWT[crypto]
backend/pruebas/test_sesion.py             verificación con llaves propias de prueba
backend/pruebas/test_sesion_supabase.py    token real de Supabase local
supabase/config.toml                       registro cerrado, URLs, contraseña mínima, plantillas
supabase/plantillas/invitacion.html        correo de invitación en español
supabase/plantillas/recuperacion.html      correo de recuperación en español
frontend/.env.example                      variables públicas de Supabase
frontend/src/sesion/clienteSupabase.ts     cliente de supabase-js
frontend/src/sesion/ProveedorSesion.tsx    contexto: estado, cerrarSesion, vaciado de caché
frontend/src/sesion/rutas.ts               destinoSeguro(volver)
frontend/src/api/cliente.ts                token en cada petición; aviso de 401
frontend/src/paginas/IniciarSesion.tsx
frontend/src/paginas/RecuperarContrasena.tsx
frontend/src/paginas/DefinirContrasena.tsx
frontend/src/componentes/comunes/RutaProtegida.tsx
frontend/src/App.tsx                       rutas fuera del marco; correo y «Cerrar sesión»
frontend/src/paginas/Ajustes.tsx           sección «Cambiar contraseña»
```

---

### Task 1: Verificación del token en el backend

**Files:**
- Create: `backend/app/sesion.py`, `backend/pruebas/test_sesion.py`
- Modify: `backend/app/rutas/dependencias.py`, `backend/app/config.py`, `backend/requirements.txt`, `backend/pruebas/conftest.py` (solo si hace falta para las nuevas pruebas)

**Interfaces:**
- Produces:
  - `config.SUPABASE_URL: str`, de `FINANZAS_SUPABASE_URL`, sin `/` final; por omisión `""`.
  - `config.EMISOR_TOKENS = f"{SUPABASE_URL}/auth/v1"` y `config.URL_LLAVES = f"{EMISOR_TOKENS}/.well-known/jwks.json"`.
  - En `app/sesion.py`:
    - `class SesionInvalida(Exception)`;
    - `class LlavesInalcanzables(Exception)`;
    - `class ProveedorLlaves(Protocol)` con `llave_para(kid: str) -> Any`, que vuelve a pedir las llaves una sola vez si el `kid` no está en caché;
    - `proveedor_jwks(url: str) -> ProveedorLlaves`, basado en `jwt.PyJWKClient` con caché de 10 minutos;
    - `verificar_token(token: str, *, llaves: ProveedorLlaves, emisor: str, audiencia: str = "authenticated") -> UUID`, con algoritmos `["ES256", "RS256"]`, margen de 10 s y `sub` obligatorio y con forma de UUID.
  - `usuario_actual(peticion: Request) -> UUID`:
    - sin `Authorization: Bearer …` responde 401 «Inicia sesión para continuar.»;
    - con `SesionInvalida` responde 401 «Tu sesión expiró. Inicia sesión de nuevo.»;
    - con `LlavesInalcanzables` responde 503 «No se pudo verificar tu sesión. Intenta de nuevo en un momento.».

    El proveedor se crea una vez por proceso, de forma perezosa.
  - Se eliminan `USUARIO_DESARROLLO`, `_usuario_desarrollo` y la rama de desarrollo de `usuario_actual`. `MODO_DESARROLLO` se queda para el CORS de Vite.
  - `conftest.py` conserva su sustitución de `usuario_actual` con `X-Usuario-Prueba` para el resto de la suite.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_sesion.py`. Usan un par de llaves ES256 generado en la prueba y un `ProveedorLlaves` falso en memoria, sin red.
  - `test_token_valido_devuelve_el_usuario`: con `sub = UUID_A`, emisor `http://127.0.0.1:54321/auth/v1` y `aud = "authenticated"`, regresa `UUID_A`.
  - `test_token_vencido_es_invalido`: con `exp` de hace 60 s, lanza `SesionInvalida`.
  - `test_rechaza_otro_emisor_y_otra_audiencia`.
  - `test_rechaza_alg_none_y_hs256`: un token sin firma, y otro HS256 firmado con los bytes de la llave pública como secreto.
  - `test_rechaza_firma_de_otra_llave`.
  - `test_rechaza_sub_que_no_es_uuid`.
  - `test_kid_desconocido_vuelve_a_pedir_llaves`: el proveedor falso cuenta las recargas y debe haber exactamente una.
  - `test_jwks_caido_responde_503`: por la API, con un proveedor que lanza `LlavesInalcanzables`; respuesta 503 con el mensaje exacto.
  - `test_sin_encabezado_y_con_token_malo_responden_401`: por la API, **sin** la sustitución de `X-Usuario-Prueba`. Se usa un `TestClient` propio con `dependency_overrides` vacío para `usuario_actual`.
- [ ] **Step 2:** Ejecutar `pytest pruebas/test_sesion.py -q`. Debe fallar.
- [ ] **Step 3:** Implementar `sesion.py`, `usuario_actual` y `config`; agregar `PyJWT[crypto]>=2.10,<3.0`.
- [ ] **Step 4:** Ejecutar `pytest pruebas/test_sesion.py -q` (debe pasar) y `pytest -q` (debe pasar todo).
- [ ] **Step 5:** Hacer commit: `"El backend identifica al usuario por su token de Supabase"`.

### Task 2: Supabase Auth local con registro cerrado y correos en español

**Files:**
- Modify: `supabase/config.toml`
- Create: `supabase/plantillas/invitacion.html`, `supabase/plantillas/recuperacion.html`, `backend/pruebas/test_sesion_supabase.py`

**Interfaces:**
- Produces, en `[auth]` de `config.toml`:
  - `site_url = "http://127.0.0.1:5173"`;
  - `additional_redirect_urls = ["http://127.0.0.1:5173/definir-contrasena"]`;
  - `enable_signup = false`;
  - `minimum_password_length = 8`;
  - en `[auth.email.template.invite]` y `[auth.email.template.recovery]`, `subject` y `content_path` hacia las plantillas.
- Asuntos exactos: invitación, `"Te invitaron a Control de Gastos"`; recuperación, `"Restablece tu contraseña de Control de Gastos"`.
- Las plantillas usan `{{ .ConfirmationURL }}`, explican en dos frases qué hacer y no dicen nada del correo de quien invita.

- [ ] **Step 1:** Escribir las pruebas que fallan en `test_sesion_supabase.py`. Se conectan a la API de Auth de Supabase local; la llave `service_role` se lee de `npx supabase status -o env` dentro de la prueba y nunca se escribe en el repositorio.
  - `test_el_registro_publico_esta_cerrado`: `GET /auth/v1/settings` trae `disable_signup` verdadero, y `POST /auth/v1/signup` con la llave pública falla.
  - `test_token_real_de_supabase_se_verifica`:
    - crea `real@pruebas.invalid` con la API de administración y contraseña `ficticia-1234`;
    - inicia sesión por `POST /auth/v1/token?grant_type=password`;
    - con ese `access_token`, `verificar_token(..., llaves=proveedor_jwks(URL_LLAVES), emisor=EMISOR_TOKENS)` devuelve el `id` del usuario;
    - al terminar borra al usuario.
  - `test_contrasena_corta_se_rechaza`: crear un usuario con `"corta1"` falla.
- [ ] **Step 2:** Ejecutar la prueba. Debe fallar, porque el registro sigue abierto.
- [ ] **Step 3:** Cambiar `config.toml`, escribir las plantillas y reiniciar con `npx supabase stop`, luego `npx supabase start`.
- [ ] **Step 4:** Ejecutar `pytest pruebas/test_sesion_supabase.py -q`. Debe pasar.
- [ ] **Step 5:** Hacer commit: `"Supabase local con registro cerrado y correos en español"`.

### Task 3: Sesión en el frontend y token en cada petición

**Files:**
- Create: `frontend/src/sesion/clienteSupabase.ts`, `frontend/src/sesion/ProveedorSesion.tsx`, `frontend/.env.example`, sus pruebas `*.prueba.tsx`
- Modify: `frontend/src/api/cliente.ts`, `frontend/src/main.tsx`, `frontend/package.json`

**Interfaces:**
- Produces:
  - `clienteSupabase`: `createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)` con `persistSession`, `autoRefreshToken` y `detectSessionInUrl` activados.
  - `type EstadoSesion = { estado: "cargando" } | { estado: "sin_sesion" } | { estado: "con_sesion"; correo: string }`.
  - `ProveedorSesion` y `useSesion(): EstadoSesion & { cerrarSesion(): Promise<void> }`.
    - `cerrarSesion` llama a `signOut()` y a `clienteConsultas.clear()`.
    - Un evento `SIGNED_OUT` de `onAuthStateChange`, también si viene de otra pestaña, vacía la caché.
  - En `api/cliente.ts`:
    - `obtenerToken: () => Promise<string | null>` inyectable, que por omisión lee `clienteSupabase.auth.getSession()`;
    - cada `fetch` lleva `Authorization: Bearer <token>` si hay token;
    - ante 401 se llama una sola vez al oyente registrado con `alSesionExpirada(oyente)` y se lanza `ErrorApi`. Aunque lleguen varias 401 seguidas, el aviso sale una sola vez hasta que la sesión cambie.
  - `.env.example` con `VITE_SUPABASE_URL=http://127.0.0.1:54321` y `VITE_SUPABASE_PUBLISHABLE_KEY=<llave pública de «npx supabase status»>`. `.env.local` queda ignorado por git.
  - `@supabase/supabase-js` ^2 en `dependencies`.

- [ ] **Step 1:** Escribir las pruebas que fallan. En jsdom, `clienteSupabase` se reemplaza con `vi.mock` por uno falso.
  - `test_agrega_el_token_a_cada_peticion`.
  - `test_sin_token_no_manda_encabezado`.
  - `test_varias_401_avisan_una_sola_vez`.
  - `test_cerrar_sesion_vacia_la_cache`: una consulta en caché desaparece tras `cerrarSesion()`.
  - `test_cierre_en_otra_pestana_vacia_la_cache`: el falso emite `SIGNED_OUT`.
  - `test_estado_pasa_de_cargando_a_con_sesion`.
- [ ] **Step 2:** Ejecutar `npm run pruebas`. Las nuevas deben fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm run pruebas` y `npm run build` deben pasar.
- [ ] **Step 5:** Hacer commit: `"Sesión de Supabase en el frontend y token en cada petición"`.

### Task 4: Pantallas de sesión y rutas protegidas

**Files:**
- Create: `frontend/src/paginas/IniciarSesion.tsx`, `RecuperarContrasena.tsx`, `DefinirContrasena.tsx`, `frontend/src/componentes/comunes/RutaProtegida.tsx`, `frontend/src/sesion/rutas.ts`, sus pruebas
- Modify: `frontend/src/App.tsx`, `frontend/src/App.prueba.tsx`

**Interfaces:**
- Consumes: `useSesion`, `clienteSupabase` y `alSesionExpirada` de la Task 3.
- Produces:
  - Rutas fuera del marco con barra lateral: `/iniciar-sesion`, `/recuperar-contrasena`, `/definir-contrasena`. Todas las demás van dentro de `RutaProtegida`.
  - `destinoSeguro(volver: string | null) -> string`: devuelve `volver` solo si empieza con `/` y no con `//`, y no es una de las tres rutas de sesión; si no, `"/"`.
  - `RutaProtegida`:
    - con `cargando` muestra el estado de carga existente;
    - con `sin_sesion` navega a `/iniciar-sesion?volver=<ruta actual con búsqueda>`.
  - Al recibir el aviso de 401 se navega a `/iniciar-sesion?volver=…&motivo=expirada`, y la pantalla muestra «Tu sesión expiró. Inicia sesión de nuevo.».
  - **Iniciar sesión:**
    - campos «Correo» y «Contraseña», botón «Entrar» y enlace «¿Olvidaste tu contraseña?»;
    - error de credenciales: «Correo o contraseña incorrectos.»;
    - al entrar, navega a `destinoSeguro(volver)`.
  - **Recuperar contraseña:**
    - campo «Correo» y botón «Enviar enlace»;
    - llama a `resetPasswordForEmail(correo, { redirectTo: <origen>/definir-contrasena })`;
    - responde siempre «Si el correo tiene una cuenta, te enviamos un enlace para restablecer la contraseña.», haya o no cuenta y aunque Supabase dé error.
  - **Define tu contraseña:**
    - destino de invitación y recuperación;
    - campos «Contraseña nueva» y «Repite la contraseña», con la ayuda visible «Al menos 8 caracteres.»;
    - errores «Debe tener al menos 8 caracteres.» y «Las contraseñas no coinciden.»;
    - llama a `updateUser({ password })` y lleva al Panel;
    - si no hay sesión (enlace vencido o ya usado), muestra «El enlace ya no es válido. Pide uno nuevo.» con enlace a recuperar.
  - En la barra lateral, «Datos guardados solo en este equipo» se reemplaza por el correo de la sesión y el botón «Cerrar sesión». En el menú compacto, «Cerrar sesión» queda alcanzable al final de la lista.

- [ ] **Step 1:** Escribir las pruebas que fallan:
  - `test_sin_sesion_redirige_y_al_entrar_regresa`: la ruta pedida es `/gastos?nuevo`.
  - `test_volver_solo_acepta_rutas_internas`: con `https://otro.sitio`, `//otro.sitio`, `/iniciar-sesion` y `null`, regresa `"/"`; con `/tarjetas/3`, la deja igual.
  - `test_error_de_credenciales_no_dice_cual_fallo`.
  - `test_recuperar_responde_igual_exista_o_no`.
  - `test_definir_valida_largo_y_coincidencia`.
  - `test_enlace_vencido_ofrece_pedir_otro`.
  - `test_401_lleva_a_iniciar_sesion_con_aviso`.
  - `test_barra_muestra_correo_y_cerrar_sesion`.

  Las pruebas existentes de `App.prueba.tsx` se adaptan envolviendo con una sesión falsa activa; ninguna aserción se debilita.
- [ ] **Step 2:** Ejecutar `npm run pruebas`. Las nuevas deben fallar.
- [ ] **Step 3:** Implementar siguiendo `.interface-design/system.md`.
- [ ] **Step 4:** `npm run pruebas` y `npm run build` deben pasar.
- [ ] **Step 5:** Hacer commit: `"Pantallas de sesión y rutas protegidas"`.

### Task 5: «Cambiar contraseña» en Ajustes

**Files:**
- Modify: `frontend/src/paginas/Ajustes.tsx`
- Test: `frontend/src/paginas/Ajustes.prueba.tsx`

**Interfaces:**
- Consumes: `clienteSupabase`.
- Produces:
  - En Ajustes, una sección nueva «Contraseña», después de «Apariencia», con «Contraseña nueva», «Repite la contraseña» (mínimo 8) y el botón «Cambiar contraseña».
  - Las mismas validaciones y mensajes que «Define tu contraseña», compartiendo la función de validación en `src/sesion/validacion.ts`: `validarContrasena(nueva, repetida): string | null`.
  - Al terminar, se muestra el `AvisoGuardado` existente con «Contraseña cambiada.».
  - La descripción de la página de Ajustes incluye «contraseña».

- [ ] **Step 1:** Escribir las pruebas que fallan:
  - `test_cambia_la_contrasena_y_avisa`;
  - `test_no_envia_si_no_coinciden`;
  - `test_muestra_el_error_de_supabase_en_espanol`: un error de contraseña débil o igual a la anterior se muestra como «No se pudo cambiar la contraseña. Usa una distinta a la anterior.».
- [ ] **Step 2:** Ejecutar `npm run pruebas`. Deben fallar.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm run pruebas` y `npm run build` deben pasar.
- [ ] **Step 5:** Hacer commit: `"Cambiar contraseña desde Ajustes"`.

### Task 6: Recorrido completo en local

**Files:**
- Create: `scripts/invitar_local.py`, que invita a un correo ficticio con la API de administración de Supabase local y lee la llave `service_role` de `npx supabase status -o env`.
- Modify: `backend/README` o una sección nueva `docs/desarrollo-local.md` con los comandos para levantar Supabase local, el backend y Vite con sus variables.

**Interfaces:**
- Consumes: todo lo anterior.

- [ ] **Step 1:** Levantar Supabase local, el backend (`FINANZAS_URL_BASE_DATOS` como `api_finanzas` local, `FINANZAS_SUPABASE_URL=http://127.0.0.1:54321` y `FINANZAS_DESARROLLO=1` para el CORS) y Vite con `frontend/.env.local`.
- [ ] **Step 2:** Invitar a `prueba@pruebas.invalid` con el script. En Mailpit (`http://127.0.0.1:54324`), abrir el correo: el asunto está en español y el enlace lleva a `/definir-contrasena`.
- [ ] **Step 3:** En el navegador del panel:
  - definir la contraseña;
  - llegar al Panel vacío, con las 10 etiquetas;
  - registrar un gasto;
  - cerrar sesión;
  - entrar de nuevo;
  - ver el gasto.

  Probar también «¿Olvidaste tu contraseña?» de punta a punta. Revisar las tres pantallas en claro y oscuro, a 1280 y a 375 px.
- [ ] **Step 4:** Invitar a un segundo usuario ficticio y comprobar que no ve el gasto del primero.
- [ ] **Step 5:** Hacer commit: `"Recorrido local de invitación y sesión documentado"`. Borrar los usuarios ficticios de Supabase local.
