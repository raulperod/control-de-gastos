const ENCABEZADOS_FIJOS = {
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // Un año: tras la primera visita el navegador ya no intenta http://, ni siquiera
  // para redirigir. Sin `includeSubDomains` ni `preload`, que alcanzarían a otros
  // sitios del dominio propio. Por http:// (en local) el navegador lo ignora.
  "Strict-Transport-Security": "max-age=31536000",
} as const;

export function politicaDeContenido(urlSupabase: string): string {
  // `new URL` lanza con una URL inválida: mejor fallar que emitir una política abierta.
  const origenSupabase = new URL(urlSupabase).origin;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${origenSupabase}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function encabezadosDeSeguridad(urlSupabase: string): Record<string, string> {
  return {
    "Content-Security-Policy": politicaDeContenido(urlSupabase),
    ...ENCABEZADOS_FIJOS,
  };
}

export function conEncabezadosDeSeguridad(respuesta: Response, urlSupabase: string): Response {
  const encabezados = new Headers(respuesta.headers);
  for (const [nombre, valor] of Object.entries(encabezadosDeSeguridad(urlSupabase))) {
    encabezados.set(nombre, valor);
  }
  return new Response(respuesta.body, {
    status: respuesta.status,
    statusText: respuesta.statusText,
    headers: encabezados,
  });
}

// Los archivos estáticos los sirve Cloudflare sin ejecutar el Worker; solo este archivo
// les aplica los encabezados.
export function archivoDeEncabezados(urlSupabase: string): string {
  const cabeceras = Object.entries(encabezadosDeSeguridad(urlSupabase)).map(
    ([nombre, valor]) => `  ${nombre}: ${valor}`,
  );
  return ["/*", ...cabeceras].join("\n") + "\n";
}
