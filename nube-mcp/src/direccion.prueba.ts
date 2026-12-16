// La dirección pública del Worker sale de `URL_MCP`.
import { describe, expect, it } from "vitest";
import { emisor, metadatosDelRecurso, recurso } from "./direccion";

describe("direccion", () => {
  it("el emisor es URL_MCP; el recurso y sus metadatos cuelgan de ella", () => {
    const env = { URL_MCP: "https://mcp.example.com" };
    expect(emisor(env)).toBe("https://mcp.example.com");
    expect(recurso(env)).toBe("https://mcp.example.com/mcp");
    expect(metadatosDelRecurso(env)).toBe("https://mcp.example.com/.well-known/oauth-protected-resource/mcp");
  });

  it("quita espacios y barras finales", () => {
    expect(recurso({ URL_MCP: " http://127.0.0.1:8788// " })).toBe("http://127.0.0.1:8788/mcp");
  });

  it("sin URL_MCP lanza: no hay recurso al que atar los tokens", () => {
    expect(() => emisor({ URL_MCP: "" })).toThrow("falta URL_MCP");
    expect(() => emisor({} as { URL_MCP: string })).toThrow("falta URL_MCP");
  });
});
