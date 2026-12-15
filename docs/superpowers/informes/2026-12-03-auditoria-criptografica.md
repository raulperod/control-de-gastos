# Auditoría criptográfica — lista de seguimiento

Origen: auditoría del 3 de diciembre de 2026, tras el comunicado de ONCD, NSA y CISA del
2 de diciembre. Se avanza en orden. Un punto terminado se tacha y se marca `[x]`.

Quién lo hace: **(Claude)** cambia el repositorio y corre las pruebas; **(tú)** lo revisas
en un panel o cambias un secreto. Los secretos nunca pasan por el chat.

## Prioridad 1 — TLS verificado hacia Postgres (H1, H2) · CRÍTICO

- [x] ~~1.1 **(tú)** Supabase → Database → Settings → SSL Configuration: confirmar que
      «Enforce SSL» está activo y descargar el certificado raíz.~~
      Resultado: «Enforce SSL» está **desactivado**. Certificado guardado: «Supabase Root
      2021 CA», vigente hasta abril de 2031. El proyecto está en el pooler `aws-1`. Se
      probó con un usuario inventado: con esa raíz el TLS pasa y con una raíz ajena se
      rechaza.
- [x] ~~1.2 **(tú)** Revisar si `FINANZAS_URL_BASE_DATOS` (Cloudflare) y
      `FINANZAS_URL_RESPALDO` (GitHub) ya llevan `sslmode=verify-full`.~~
      Resultado: ninguna trae `sslmode`, así que hoy rige `prefer` (sin verificar).
- [x] ~~1.3 **(Claude)** El backend exige `verify-full` con la raíz de Supabase en todo host
      que no sea local, aunque la cadena diga otra cosa. Cubre la API y las migraciones.
      Archivos: `backend/app/base_datos.py`, `backend/app/config.py`, `backend/Dockerfile`,
      `backend/certificados/supabase-raiz.crt`, `backend/pruebas/test_tls_base_datos.py`,
      `backend/pruebas/test_imagen.py`.~~
      Resultado: probado contra el pooler con usuario inventado; suite del backend
      1149/1149 en verde.
- [x] ~~1.4 **(Claude)** El flujo de respaldo verifica `sslmode` antes de volcar.
      Archivo: `.github/workflows/respaldo.yml`.~~
      Resultado: el flujo escribe la raíz y fija `PGSSLMODE=verify-full` y
      `PGSSLROOTCERT`, y se detiene si la cadena trae `sslmode` o `sslrootcert`. Se
      probó contra el pooler: con la raíz de Supabase pasa y con una ajena se rechaza.
      Archivos: `.github/workflows/respaldo.yml`, `backend/pruebas/test_respaldo.py`
      (2 pruebas nuevas; 11/11 del flujo en verde). El secreto no cambia.
- [x] ~~1.5 **(Claude)** Documentar el certificado y la cadena. Archivo: `docs/despliegue.md`.~~
      Resultado: paso 13, «TLS verificado». `FINANZAS_URL_MIGRACION` (scripts con psycopg
      directo) sí debe llevar `sslmode` en la cadena.
- [x] ~~1.5b **(Claude)** Correcciones de la revisión de seguridad.~~
      Resultado: `ajustes_tls` lee la cadena como libpq, así que un `host`, `hostaddr` o
      `service` en el query, o varios hosts, ya no esquivan `verify-full`.
      `migrar_datos.py` y `restaurar_usuario.py` se conectan con `copia_de_datos.conectar`
      y también verifican. El respaldo rechaza cualquier parámetro en la cadena, porque
      `ssl%6Dode` esquivaba la guardia anterior, y lo comprueba también antes de
      `pg_dump`.
- [x] ~~1.6 **(tú)** Pedir el commit y publicar. Ningún secreto cambia.~~
      Resultado (5 dic 2026): publicado `5ae1424` con `desplegar.py` (incluye
      react-router 7, HSTS, dependencias e imagen fijada); el Panel carga los datos, así
      que la API ya se conecta a Supabase con `verify-full`.
- [x] ~~1.7 **(tú)** Después de publicar y comprobar que la app responde, activar
      «Enforce SSL» en Supabase: así nadie puede conectarse sin TLS.~~
      Resultado (5 dic 2026): activado. El respaldo 47569846923 pasó en verde con la
      exigencia activa (16 filas de control, 141102 bytes). **Prioridad 1 cerrada.**

## Prioridad 2 — Respaldos con `age` poscuántico (H3) · CLAVE PÚBLICA

- [x] ~~2.1 **(Claude)** Instalar `age` ≥ 1.3 desde su versión publicada, con checksum.
      Archivos: `.github/workflows/respaldo.yml`, `backend/pruebas/test_respaldo.py`.~~
      Resultado: `age` v1.4.0 (1 dic 2026) con el SHA-256 que publica GitHub, verificado
      antes de desempacar. El flujo se detiene si `LLAVE_PUBLICA_AGE` no empieza con
      `age1pq1`. La nota de la versión 1.4.0 dice que las llaves X25519 ya no bastan y
      pide volver a cifrar lo cifrado con ellas.
- [x] ~~2.2 **(Claude)** Documentar `age-keygen -pq` y la transición. Archivo: `docs/despliegue.md`.~~
      Resultado: paso 22 actualizado y sección nueva «Cambiar a la llave `age`
      poscuántica».
- [x] ~~2.3 **(tú)** Instalar `age` 1.4.0 en tu equipo, generar la llave híbrida y cambiar
      `LLAVE_PUBLICA_AGE` **antes** del push del flujo nuevo. Guardar la llave anterior
      mientras haya respaldos viejos que quieras abrir.~~
      Resultado: variable con prefijo `age1pq1`; commit `b91aeb0` en GitHub (5 dic 2026).
- [x] ~~2.4 **(tú)** Correr el flujo a mano y probar que el respaldo nuevo se descifra.~~
      Resultado: ejecución 47553016743 en verde (age v1.4.0 con resumen OK, TLS
      `verify-full` contra el pooler, 16 filas de control, 141102 bytes) y descifrado
      con la llave poscuántica el 5 dic 2026. También valida en producción el paso 1.4.
- [ ] 2.5 **(tú)** Volver a cifrar o borrar las copias de respaldos viejos fuera de
      GitHub (por ejemplo `F:\Respaldos`, si los hay), sin pasar por un archivo en claro
      (el comando está en `docs/despliegue.md`), y borrar los originales X25519 una vez
      comprobados. Es manejar datos ya cifrados: no lo hago yo.
- [x] ~~2.6 **(Claude)** Correcciones de la revisión de seguridad.~~
      Resultado: volver a cifrar sin dejar nada en claro (en cmd, sin archivo intermedio),
      borrar los originales y el aviso del orden inverso en `docs/despliegue.md`.
      `/usr/local/bin/age --version` en el flujo. Queda pendiente, opcional: contrastar
      a mano el resumen fijado con el `.proof` de la versión.

## Prioridad 3 — react-router vulnerable (H5) · ACTUALIZAR

- [x] ~~3.1 **(Claude)** `npm audit fix` dentro de la rama 6.x y suite del frontend.
      Archivos: `frontend/package.json`, `frontend/package-lock.json`.~~
      Resultado: la rama 6 (6.30.6) solo corregía 1 de 5 avisos; por decisión del dueño
      se pasó a react-router-dom **7.18.7**, con 0 vulnerabilidades en producción. La v7
      navega como transición de React: la entrada tras activar el segundo paso iba a
      `volver` en lugar del Panel (lo detectó `SegundoPaso.prueba.tsx`). Se corrigió en
      `src/paginas/IniciarSesion.tsx` con `hayAvisoDeActivacion()` en
      `src/sesion/avisoDeActivacion.ts`. No hay enlaces relativos que cambien con la v7.
      Tras la revisión de `revisor-frontend`: la entrada sin sesión descarta un aviso
      que quedó de una activación interrumpida (con prueba que falla sin la corrección),
      y `DetalleTarjeta` y `Msi` marcan como atendido el `?pagar` o `?nueva` para no
      reabrir el diálogo mientras la v7 termina de quitarlo (sin prueba: la ventana no
      se reproduce en jsdom). Frontend 849/849 y compilación sin errores.
- [ ] 3.2 **(tú)** Revisar a mano en el navegador: entrar desde un enlace con `?volver=`,
      los filtros de Gastos, Ingresos y MSI, y «Pagar» desde el Panel.

## Prioridad 4 — HSTS (H9) · AGILIDAD

- [x] ~~4.1 **(tú)** Cloudflare → SSL/TLS → Edge Certificates: revisar si HSTS ya está
      activo y cuál es la versión mínima de TLS.~~
      Resultado, medido desde fuera el 5 dic 2026: TLS mínimo 1.2 (1.0 y 1.1 se
      rechazan); TLS 1.3 negocia **X25519MLKEM768** (híbrido poscuántico); http:// hace
      301 a https://; ninguna respuesta trae `Strict-Transport-Security`. El dominio
      está detrás de **Cloudflare Access** (todo responde 302 a su pantalla de acceso),
      algo que `docs/despliegue.md` no menciona.
- [x] ~~4.2 **(Claude)** Solo si 4.1 dice que no: agregar el encabezado en el Worker.
      Archivos: `nube/src/encabezados.ts`, `nube/pruebas/encabezados.prueba.ts`.~~
      Resultado: `Strict-Transport-Security: max-age=31536000`, sin `includeSubDomains`
      ni `preload`, en la API y en los estáticos (`_headers`). Worker 124/124 y tipos
      sin errores. Llega a producción al publicar.
- [x] ~~4.3 **(tú)** Opcional: activar también HSTS de la zona en Cloudflare (Edge
      Certificates), que cubre las respuestas de Access que el Worker no ve.~~
      Resultado (5 dic 2026): activo en la zona `raulperod.com` con 12 meses, sin
      subdominios ni precarga, y con No-Sniff. Comprobado desde fuera: el `302` de Access
      ya trae `Strict-Transport-Security: max-age=31536000` y
      `X-Content-Type-Options: nosniff`.
- [x] ~~4.4 **(tú)** Documentar Cloudflare Access en `docs/despliegue.md` (quién entra,
      con qué método) o confirmar que es intencional.~~
      Resultado (5 dic 2026): intencional. Solo entra el correo del dueño y la sesión de
      Access dura un mes. Documentado en `docs/despliegue.md`, paso 20b, junto con el
      `302` que ahora da la comprobación con `curl` y el aviso para futuras invitaciones.

## Prioridad 5 — Dependencias atrasadas (H6, H7) · ACTUALIZAR

- [x] ~~5.2 **(Claude)** Herramientas de desarrollo con avisos moderados (vite ≤ 6.4.3,
      esbuild ≤ 0.24.2, vitest ≤ 4.1.10): solo afectan al servidor de desarrollo y a las
      pruebas, no a lo que se publica. El arreglo es vitest 5 y vite 7, ambas versiones
      mayores. Archivos: `frontend/package.json`, `frontend/package-lock.json`.~~
      Resultado: vitest 2 → **5.1.2** en `frontend` y `nube` (en `nube` había además dos
      críticos de vitest UI y tinypool). vite se queda en la rama 6 (**6.4.6** corrige los
      suyos, y vite 7/8 obligaría a cambiar el plugin de React); `ws` y `source-map-js`
      con `npm audit fix`; jsdom sigue en 25.0.1. `poolOptions` pasó a `test.execArgv`
      en `frontend/vite.config.ts` (vitest 4+ lo ignoraba). `nube` suma `vite` y
      `@types/node` 22 como dependencias de desarrollo, que pide vitest 5. `npm audit`:
      0 avisos en los dos proyectos.
- [x] ~~5.1 **(Claude)** jose 5 → 6, wrangler y supabase-js.~~
      Resultado: jose **6.3.0** (el paquete usa `jose/dist/webapi`, sin módulos de Node),
      wrangler 4.171.0, supabase-js 2.120.0. Frontend 849/849, compilación y tipos sin
      errores; Worker 124/124 y tipos sin errores. Archivos:
      `nube/package.json`, `nube/package-lock.json`, `frontend/package.json`,
      `frontend/package-lock.json`.

## Prioridad 6 — Imagen reproducible (H8) · ACTUALIZAR / AGILIDAD

- [x] ~~6.1 **(tú)** Con Docker abierto, ver la OpenSSL de la imagen:
      `docker run --rm python:3.12-slim python -c "import ssl;print(ssl.OPENSSL_VERSION)"`.~~
      Resultado (5 dic 2026): Debian 13 «trixie», **OpenSSL 3.5.9** (`3.5.9-1~deb13u1`,
      con ML-KEM). En la imagen construida: cryptography 51.0.1, PyJWT 2.15.1, psycopg
      3.3.9 con libpq 18; el certificado está en `/srv/certificados` y una conexión
      verificada al pooler pasa el TLS desde el contenedor.
- [x] ~~6.3 **(Claude)** `scripts/probar_imagen.py` falla con 401 desde el 8 nov 2026: su
      usuario ficticio no pasa el segundo paso (`aal2`), que el backend exige desde
      entonces. Es anterior a esta auditoría; arreglarlo es aparte.~~
      Resultado (5 dic 2026): el usuario ficticio da de alta un TOTP y lo verifica;
      `codigo_totp()` en `scripts/invitar_local.py`, probada con los vectores de la RFC
      6238 (`backend/pruebas/test_invitar_local.py`). El Panel responde 200 en las 20
      peticiones. El arranque sale «fuera de lo esperado» (21.4 s contra 15 s) porque el
      script todavía simula `lite`, no el `standard-1` de producción.
- [x] ~~6.4 **(Claude)** Ajustar `probar_imagen.py` a `standard-1` (1/2 vCPU, 4 GiB) y a
      sus límites. No es de criptografía: queda para otra sesión.~~
      Resultado (5 dic 2026): el contenedor corre con `--memory 4g --cpus 0.5`. Umbrales,
      tomados del cierre de la fase 3: arranque < 5 s, p95 del Panel < 1 s (nuevo) y
      memoria < 512 MiB. Dos corridas, todo «ok»: arranque 2.3 y 2.2 s, Panel 200 en las
      20 peticiones, mediana 31 y 42 ms, p95 71 y 86 ms, memoria 81 MiB, parada 0.9 y
      1.1 s. `docs/despliegue.md` y el comentario de `nube/src/ajustesContenedor.ts`
      también dejan de hablar de `lite`.
- [x] ~~6.2 **(Claude)** Fijar el digest de la imagen y una cota mínima de `cryptography`.
      Archivos: `backend/Dockerfile`, `backend/requirements.txt`.~~
      Resultado: `python:3.12-slim@sha256:5b5fe805…` (Debian 13 «trixie», Python 3.12.16,
      24 nov 2026) con prueba en `test_imagen.py`, y `cryptography>=51.0,<52`. La imagen
      se construye; suite del backend 1166/1166 con cryptography 51.

## Prioridad 7 — Base SQLite heredada en claro (H10) · CRÍTICO local

- [x] ~~7.1 **(tú)** Revisar el cifrado del disco del equipo.~~
      Decisión del dueño (5 dic 2026): riesgo aceptado y documentado fuera del
      repositorio. Se revisa si cambia el uso del equipo.
- [x] ~~7.2 **(tú)** Decidir el retiro de `datos/`. Es un borrado: solo con confirmación
      expresa.~~
      Resultado (5 dic 2026): `datos/` (5 archivos SQLite) se empaquetó y cifró para la
      llave poscuántica en `datos-sqlite-2026-12-05.tar.age`, sin archivo intermedio en
      claro; se comprobó que abre y lista los 5 archivos, y se borró la carpeta en claro.
      `run.bat` ya no tiene base; la versión local sigue en la etiqueta `local-final`.

## Otras revisiones fuera del repositorio

- [x] ~~8.1 **(tú)** Algoritmo de firma de producción: el JWKS debe decir `"alg":"ES256"`
      (`docs/despliegue.md`, paso 6).~~
      Resultado (5 dic 2026, JWKS público): una sola llave, `ES256`, EC P-256, uso `sig`.
      Sin llave HS256 publicada.
- [x] ~~8.2 **(tú)** Supabase → Authentication: longitud mínima de contraseña, filtro de
      contraseñas filtradas y duración del JWT.~~
      Resultado (5 dic 2026): mínimo 8 caracteres; el filtro de contraseñas filtradas no
      está disponible en el plan gratuito; token de acceso de 3600 s. Suficiente con la
      verificación en dos pasos obligatoria (TOTP, `aal2`) y altas solo por invitación.
      Mejora opcional y barata: subir el mínimo a 12 en el panel.
- [x] ~~8.3 **(tú)** GitHub → Settings → General: el repositorio sigue privado.~~
      Resultado (5 dic 2026, `gh repo view`): `PRIVATE`.
- [x] ~~8.4 Cifrado en reposo de Supabase y de los artefactos de GitHub: lo garantizan los
      proveedores (AES-256); no hay nada que hacer, solo queda anotado.~~

## Sin cambios (ya están bien)

Cifrado del desbloqueo (AES-256-GCM + HKDF, registro con versión), WebAuthn,
aleatoriedad, secretos fuera del historial, contraseñas y MFA en Supabase, rotación de
llaves por `kid` y de la llave de `age` por variable. Firma ES256 de los tokens: se
revisa cuando Supabase ofrezca ML-DSA.
