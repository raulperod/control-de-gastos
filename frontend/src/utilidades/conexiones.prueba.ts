import { describe, expect, it } from "vitest";

import { destinoDe, fraseDeActividad, mismoDestino, PERMISOS_CONEXION, TITULO_PERMISO } from "./conexiones";

describe("destinoDe", () => {
  it.each([
    ["https://cliente.ejemplo.test/oauth/volver", "https://cliente.ejemplo.test", "segura"],
    ["https://cliente.ejemplo.test:8443/x", "https://cliente.ejemplo.test:8443", "segura"],
    ["http://127.0.0.1:47321/cb", "http://127.0.0.1:47321", "app_local"],
    ["http://localhost:3000/cb", "http://localhost:3000", "app_local"],
    ["http://[::1]:8080/cb", "http://[::1]:8080", "app_local"],
    ["cursor://anysphere.cursor-retrieval/oauth", "cursor://anysphere.cursor-retrieval", "app_local"],
    ["http://cliente.ejemplo.test/volver", "http://cliente.ejemplo.test", "sin_cifrar"],
  ])("%s → %s (%s)", (direccion, texto, seguridad) => {
    expect(destinoDe(direccion)).toEqual({ texto, seguridad });
  });
});

describe("mismoDestino", () => {
  const mostrado = "https://cliente.ejemplo.test/oauth/volver";

  it("acepta el mismo protocolo y anfitrión aunque cambien la ruta y la consulta", () => {
    expect(mismoDestino("https://cliente.ejemplo.test/oauth/volver?code=x&state=y", mostrado)).toBe(true);
  });

  it.each([
    "http://cliente.ejemplo.test/oauth/volver?code=x",
    "https://otro.ejemplo.test/oauth/volver?code=x",
    "https://cliente.ejemplo.test:444/oauth/volver?code=x",
    "https://cliente.ejemplo.test.atacante.test/oauth/volver",
    "javascript:alert(1)",
    "no es una dirección",
  ])("rechaza %s", (redireccion) => {
    expect(mismoDestino(redireccion, mostrado)).toBe(false);
  });

  it("compara también los esquemas propios de una app instalada", () => {
    expect(mismoDestino("cursor://anysphere.cursor-retrieval/oauth?code=x", "cursor://anysphere.cursor-retrieval/oauth")).toBe(
      true,
    );
    expect(mismoDestino("otra://anysphere.cursor-retrieval/oauth?code=x", "cursor://anysphere.cursor-retrieval/oauth")).toBe(
      false,
    );
  });
});

describe("vocabulario de permisos", () => {
  it("es el mismo en las dos pantallas: Consultar, Capturar y editar, Borrar", () => {
    expect(TITULO_PERMISO).toEqual({
      "gastos:leer": "Consultar",
      "gastos:escribir": "Capturar y editar",
      "gastos:borrar": "Borrar",
    });
    expect(PERMISOS_CONEXION.filter((p) => p.irreversible).map((p) => p.permiso)).toEqual(["gastos:borrar"]);
  });
});

describe("fraseDeActividad", () => {
  it.each([
    [{ herramienta: "registrar_gasto", metodo: "POST", tipo: "gasto" }, "Registró un gasto"],
    [{ herramienta: "editar_ingreso", metodo: "PUT", tipo: "ingreso" }, "Modificó un ingreso"],
    [{ herramienta: "eliminar", metodo: "DELETE", tipo: "meta" }, "Borró una meta"],
    [{ herramienta: "confirmar_recurrente", metodo: "POST", tipo: "recurrente" }, "Confirmó un recurrente"],
    [{ herramienta: "guardar_preferencias", metodo: "PUT", tipo: "configuracion" }, "Cambió las preferencias"],
    [{ herramienta: "nueva_herramienta", metodo: "POST", tipo: "desconocido" }, "Registró un dato"],
  ] as const)("%o → %s", (fila, frase) => {
    expect(fraseDeActividad(fila)).toBe(frase);
  });
});
