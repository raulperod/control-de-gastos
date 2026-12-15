# Seguridad

## Cómo reportar una vulnerabilidad

No abras un issue público. Usa el reporte privado de GitHub: pestaña **Security** →
**Report a vulnerability**. Describe qué encontraste, cómo reproducirlo y qué alcance
tiene. Solo el dueño del repositorio ve el reporte.

Respondo en cuanto pueda. Es un proyecto personal sin plazos garantizados.

## Qué está en alcance

- El código de este repositorio: backend (`backend/`), interfaz (`frontend/`) y Worker de
  Cloudflare (`nube/`).
- En especial, cualquier forma de que una persona vea o cambie datos de otra, de saltarse
  la autenticación o de leer un respaldo cifrado sin su contraseña.

Fuera de alcance: ataques de denegación de servicio, pruebas automatizadas contra la
instancia en producción e ingeniería social.

## Diseño de seguridad

- Cada persona ve solo sus datos: toda tabla de `finanzas` lleva `usuario_id` y RLS, y la
  aplicación se conecta con un rol que no salta RLS ni cambia el esquema.
- Las conexiones a Postgres verifican el certificado de Supabase (`verify-full`).
- Los respaldos de la aplicación se cifran en el navegador (PBKDF2-SHA256 y AES-256-GCM);
  la contraseña nunca llega al servidor.
- Los secretos no se guardan en el repositorio.
