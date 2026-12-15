/**
 * Pruebas de la lógica pura de la sesión: adónde se vuelve tras entrar, qué
 * enlace de correo abrió la aplicación, qué se le pide a una contraseña y qué
 * se le dice a la persona cuando Supabase responde con un error.
 */

import { describe, expect, it } from "vitest";

import { confirmarEnlace, enlaceDeCorreo, enlacePendienteDe, usuarioDelToken } from "./enlaceDeCorreo";
import {
  mensajeAlCambiar,
  mensajeAlDefinir,
  mensajeAlEntrar,
  mensajeAlVerificar,
  MENSAJES_SESION,
} from "./errores";
import { destinoSeguro, rutaParaIniciarSesion } from "./rutas";
import { validarContrasena } from "./validacion";

describe("destinoSeguro", () => {
  it("test_volver_solo_acepta_rutas_internas", () => {
    expect(destinoSeguro("https://otro.sitio")).toBe("/");
    expect(destinoSeguro("//otro.sitio")).toBe("/");
    expect(destinoSeguro("/iniciar-sesion")).toBe("/");
    expect(destinoSeguro(null)).toBe("/");
    expect(destinoSeguro("/tarjetas/3")).toBe("/tarjetas/3");
  });

  it("rechaza las demás rutas de sesión y los trucos del navegador", () => {
    expect(destinoSeguro("/recuperar-contrasena")).toBe("/");
    expect(destinoSeguro("/definir-contrasena?x=1")).toBe("/");
    expect(destinoSeguro("/iniciar-sesion#arriba")).toBe("/");
    // El navegador lee `/\` como `//`: otro sitio.
    expect(destinoSeguro("/\\otro.sitio")).toBe("/");
    expect(destinoSeguro("")).toBe("/");
    expect(destinoSeguro("gastos")).toBe("/");
  });

  it("conserva la búsqueda de una ruta interna", () => {
    expect(destinoSeguro("/gastos?nuevo")).toBe("/gastos?nuevo");
    expect(destinoSeguro("/tarjetas/3")).toBe("/tarjetas/3");
  });

  it("rechaza lo que el navegador leería como otro sitio", () => {
    // El analizador de direcciones quita tabuladores y saltos de línea antes de
    // leerla: las tres primeras son `//otro.sitio` para el navegador.
    for (const volver of [
      "/\t/otro.sitio",
      "/\n/otro.sitio",
      "/\r/otro.sitio",
      "/\\otro.sitio",
      "/%2F%2Fotro.sitio",
      "/%5Cotro.sitio",
      "javascript:alert(1)",
      "https://otro.sitio",
      "//otro.sitio",
      "/gastos\u0000",
    ]) {
      expect(destinoSeguro(volver), JSON.stringify(volver)).toBe("/");
    }
  });
});

describe("rutaParaIniciarSesion", () => {
  it("lleva la ruta de regreso codificada y, si se pide, el motivo", () => {
    expect(rutaParaIniciarSesion("/gastos?nuevo")).toBe("/iniciar-sesion?volver=%2Fgastos%3Fnuevo");
    expect(rutaParaIniciarSesion("/gastos", "expirada")).toBe(
      "/iniciar-sesion?volver=%2Fgastos&motivo=expirada",
    );
  });
});

describe("enlaceDeCorreo", () => {
  const ORIGEN = "http://127.0.0.1:5173";

  it("reconoce la invitación y la recuperación en el fragmento", () => {
    expect(
      enlaceDeCorreo(`${ORIGEN}/#access_token=abc&expires_in=3600&refresh_token=r&token_type=bearer&type=invite`),
    ).toBe("invitacion");
    expect(enlaceDeCorreo(`${ORIGEN}/definir-contrasena#access_token=abc&type=recovery`)).toBe(
      "recuperacion",
    );
  });

  it("también en la búsqueda", () => {
    expect(enlaceDeCorreo(`${ORIGEN}/?token_hash=abc&type=invite`)).toBe("invitacion");
    expect(enlaceDeCorreo(`${ORIGEN}/?token_hash=abc&type=recovery`)).toBe("recuperacion");
  });

  it("un enlace vencido o ya usado llega con un error", () => {
    expect(
      enlaceDeCorreo(
        `${ORIGEN}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`,
      ),
    ).toBe("invalido");
    expect(enlaceDeCorreo(`${ORIGEN}/?error=access_denied&error_code=otp_expired`)).toBe("invalido");
  });

  it("una dirección normal no es un enlace de correo", () => {
    expect(enlaceDeCorreo(`${ORIGEN}/`)).toBeNull();
    expect(enlaceDeCorreo(`${ORIGEN}/gastos?nuevo`)).toBeNull();
    expect(enlaceDeCorreo(`${ORIGEN}/#contenido`)).toBeNull();
    // Un código de PKCE no dice de qué tipo es: lo avisa el evento PASSWORD_RECOVERY.
    expect(enlaceDeCorreo(`${ORIGEN}/?code=abc`)).toBeNull();
  });
});

describe("validarContrasena", () => {
  it("pide al menos 8 caracteres antes que nada", () => {
    expect(validarContrasena("corta", "corta")).toBe("Debe tener al menos 8 caracteres.");
    expect(validarContrasena("1234567", "otra")).toBe("Debe tener al menos 8 caracteres.");
  });

  it("pide que las dos coincidan", () => {
    expect(validarContrasena("larga-larga", "larga-largo")).toBe("Las contraseñas no coinciden.");
    expect(validarContrasena("larga-larga", "")).toBe("Las contraseñas no coinciden.");
  });

  it("acepta exactamente 8 caracteres iguales", () => {
    expect(validarContrasena("12345678", "12345678")).toBeNull();
  });
});

describe("los mensajes de error de Supabase", () => {
  const credenciales = {
    name: "AuthApiError",
    status: 400,
    code: "invalid_credentials",
    message: "Invalid login credentials",
  };
  const sinRed = { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" };

  it("al entrar, cualquier error de credenciales dice lo mismo", () => {
    expect(mensajeAlEntrar(credenciales)).toBe("Correo o contraseña incorrectos.");
    expect(
      mensajeAlEntrar({ name: "AuthApiError", status: 400, code: "email_not_confirmed", message: "Email not confirmed" }),
    ).toBe("Correo o contraseña incorrectos.");
    expect(mensajeAlEntrar({ name: "AuthApiError", status: 400, message: "x" })).toBe(
      "Correo o contraseña incorrectos.",
    );
  });

  it("sin red, lo dice en español", () => {
    expect(mensajeAlEntrar(sinRed)).toBe(MENSAJES_SESION.sinConexion);
    expect(mensajeAlEntrar(new TypeError("Failed to fetch"))).toBe(MENSAJES_SESION.sinConexion);
    expect(mensajeAlDefinir(sinRed)).toBe(MENSAJES_SESION.sinConexion);
  });

  it("nunca deja pasar el texto en inglés", () => {
    const casos = [
      credenciales,
      sinRed,
      { name: "AuthApiError", status: 429, message: "Request rate limit reached" },
      { name: "AuthApiError", status: 422, code: "same_password", message: "New password should be different" },
      { name: "AuthApiError", status: 422, code: "weak_password", message: "Password is too weak" },
      { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" },
      new Error("Something exploded"),
      "cadena suelta",
    ];
    for (const caso of casos) {
      for (const mensaje of [mensajeAlEntrar(caso), mensajeAlDefinir(caso), mensajeAlCambiar(caso)]) {
        expect(mensaje).not.toMatch(/invalid|missing|password|rate|fetch|exploded|cadena/i);
      }
    }
  });

  it("al definir, una sesión que ya no existe es un enlace vencido", () => {
    expect(mensajeAlDefinir({ name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" })).toBe(
      "El enlace ya no es válido. Pide uno nuevo.",
    );
  });

  it("al definir con la cuenta protegida y sin el código, pide el código y no otro enlace", () => {
    const sinCodigo = {
      name: "AuthApiError",
      status: 401,
      code: "insufficient_aal",
      message: "AAL2 session is required to update email or password when MFA is enabled.",
    };
    expect(mensajeAlDefinir(sinCodigo)).toBe(MENSAJES_SESION.faltaCodigo);
    expect(mensajeAlDefinir(sinCodigo)).not.toBe(MENSAJES_SESION.enlaceInvalido);
  });
});

describe("mensajeAlVerificar", () => {
  it("un código equivocado o mal escrito dice que no coincide", () => {
    for (const caso of [
      { name: "AuthApiError", status: 422, code: "mfa_verification_failed", message: "x" },
      { name: "AuthApiError", status: 400, code: "invalid_credentials", message: "x" },
      { name: "AuthApiError", status: 400, code: "validation_failed", message: "x" },
      { name: "AuthApiError", status: 400, message: "x" },
      { name: "AuthApiError", status: 422, message: "x" },
    ]) {
      expect(mensajeAlVerificar(caso)).toBe(MENSAJES_SESION.codigoIncorrecto);
    }
  });

  it("sin red, lo dice en español", () => {
    expect(mensajeAlVerificar({ name: "AuthRetryableFetchError", status: 0, message: "x" })).toBe(
      MENSAJES_SESION.sinConexion,
    );
    expect(mensajeAlVerificar(new TypeError("Failed to fetch"))).toBe(MENSAJES_SESION.sinConexion);
  });

  it("lo que no es un código equivocado no manda a revisar la hora del celular", () => {
    for (const caso of [
      { name: "AuthApiError", status: 500, message: "x" },
      { name: "AuthApiError", status: 404, code: "mfa_factor_not_found", message: "x" },
      { name: "AuthApiError", status: 422, code: "mfa_challenge_expired", message: "x" },
      new Error("algo"),
      "cadena suelta",
    ]) {
      expect(mensajeAlVerificar(caso)).toBe(MENSAJES_SESION.noSeVerifico);
    }
  });
});

describe("mensajeAlCambiar", () => {
  const igual = "No se pudo cambiar la contraseña. Usa una distinta a la anterior.";

  it("una contraseña igual o débil pide usar una distinta", () => {
    expect(mensajeAlCambiar({ name: "AuthApiError", status: 422, code: "same_password", message: "x" })).toBe(igual);
    expect(mensajeAlCambiar({ name: "AuthApiError", status: 422, code: "weak_password", message: "x" })).toBe(igual);
  });

  it("sin red, lo dice en español", () => {
    expect(mensajeAlCambiar({ name: "AuthRetryableFetchError", status: 0, message: "x" })).toBe(
      MENSAJES_SESION.sinConexion,
    );
    expect(mensajeAlCambiar(new TypeError("Failed to fetch"))).toBe(MENSAJES_SESION.sinConexion);
  });

  it("una sesión vencida pide volver a entrar", () => {
    const vencida = MENSAJES_SESION.sesionVencida;
    expect(mensajeAlCambiar({ name: "AuthSessionMissingError", status: 400, message: "x" })).toBe(vencida);
    expect(mensajeAlCambiar({ name: "AuthApiError", status: 401, message: "x" })).toBe(vencida);
    expect(mensajeAlCambiar({ name: "AuthApiError", status: 403, message: "x" })).toBe(vencida);
  });

  it("demasiados intentos y cualquier otro error", () => {
    expect(mensajeAlCambiar({ name: "AuthApiError", status: 429, message: "x" })).toBe(
      MENSAJES_SESION.demasiadosIntentos,
    );
    expect(mensajeAlCambiar(new Error("algo"))).toBe(MENSAJES_SESION.noSeCambio);
    expect(mensajeAlCambiar("cadena suelta")).toBe(MENSAJES_SESION.noSeCambio);
  });
});

describe("el enlace atado a su usuario", () => {
  const token = (carga: object) =>
    `e.${btoa(JSON.stringify(carga)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.f`;

  it("lee el sub del token sin verificarlo", () => {
    expect(usuarioDelToken(token({ sub: "usuario-ana" }))).toBe("usuario-ana");
    expect(usuarioDelToken("token-de-ana")).toBeNull();
    expect(usuarioDelToken(token({ sub: 7 }))).toBeNull();
    expect(usuarioDelToken("a.%%%.b")).toBeNull();
  });

  it("solo vale si la sesión que llega es la del token", () => {
    const pendiente = enlacePendienteDe(
      `http://127.0.0.1:5173/#access_token=${token({ sub: "usuario-ana" })}&type=invite`,
    );
    expect(pendiente).toEqual({ tipo: "invitacion", usuario: "usuario-ana", confirmado: false });
    expect(confirmarEnlace(pendiente, "usuario-ana")?.tipo).toBe("invitacion");
    expect(confirmarEnlace(pendiente, "usuario-beto")?.tipo).toBe("invalido");
    expect(confirmarEnlace(pendiente, null)?.tipo).toBe("invalido");
    expect(confirmarEnlace(null, "usuario-ana")).toBeNull();
  });
});
