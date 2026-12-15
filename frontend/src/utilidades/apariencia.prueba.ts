// @vitest-environment jsdom

/**
 * Pruebas de la apariencia: automática, clara u oscura.
 *
 * La resolución vive en dos lugares que no se ven entre sí: el script de
 * `public/apariencia-inicial.js`, que pone el tema antes del primer cuadro, y este módulo, que lo
 * mantiene después. Si dijeran cosas distintas, la aplicación se abriría en un
 * tema y saltaría al otro un instante después. Por eso aquí se ejecuta el script
 * real y se compara con el módulo en todas las combinaciones.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ATRIBUTO_ESQUEMA,
  CLAVE_APARIENCIA,
  guardarApariencia,
  iniciarApariencia,
  leerApariencia,
  resolverEsquema,
  type Apariencia,
} from "./apariencia";
// El HTML y el script reales, los mismos que se sirven, como texto: se prueba el script
// de verdad y no una copia.
import html from "../../index.html?raw";
import script from "../../public/apariencia-inicial.js?raw";

/** Un `matchMedia` falso cuyo modo de Windows se puede cambiar en vivo. */
function fingirWindows(oscuro: boolean) {
  const oyentes = new Set<() => void>();
  const estado = { oscuro };
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    get matches() {
      return consulta.includes("dark") && estado.oscuro;
    },
    addEventListener: (_: string, f: () => void) => oyentes.add(f),
    removeEventListener: (_: string, f: () => void) => oyentes.delete(f),
  }));
  return {
    cambiarA(nuevo: boolean) {
      estado.oscuro = nuevo;
      oyentes.forEach((f) => f());
    },
    oyentes,
  };
}

const esquema = () => document.documentElement.getAttribute(ATRIBUTO_ESQUEMA);

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(ATRIBUTO_ESQUEMA);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("leerApariencia", () => {
  it("sin nada guardado es automática, que es como estaba antes de la opción", () => {
    expect(leerApariencia()).toBe("automatico");
  });

  it("un valor que no reconoce cae en automática", () => {
    window.localStorage.setItem(CLAVE_APARIENCIA, "sepia");
    expect(leerApariencia()).toBe("automatico");
  });

  it("si el navegador bloquea el almacenamiento, no revienta", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(leerApariencia()).toBe("automatico");
    vi.restoreAllMocks();
  });
});

describe("resolverEsquema", () => {
  it("automática sigue a Windows", () => {
    fingirWindows(true);
    expect(resolverEsquema("automatico")).toBe("oscuro");
    vi.unstubAllGlobals();
    fingirWindows(false);
    expect(resolverEsquema("automatico")).toBe("claro");
  });

  it("claro y oscuro no le hacen caso a Windows", () => {
    fingirWindows(true);
    expect(resolverEsquema("claro")).toBe("claro");
    vi.unstubAllGlobals();
    fingirWindows(false);
    expect(resolverEsquema("oscuro")).toBe("oscuro");
  });
});

describe("guardarApariencia", () => {
  it("fija el tema claro aunque Windows esté en oscuro, y lo recuerda", () => {
    fingirWindows(true);
    guardarApariencia("claro");
    expect(esquema()).toBe("claro");
    expect(window.localStorage.getItem(CLAVE_APARIENCIA)).toBe("claro");
  });

  it("volver a automática borra la clave en vez de guardar «automatico»", () => {
    fingirWindows(false);
    guardarApariencia("oscuro");
    guardarApariencia("automatico");
    expect(window.localStorage.getItem(CLAVE_APARIENCIA)).toBeNull();
    expect(esquema()).toBe("claro");
  });

  it("hace el cambio dentro de una transición de vista, que funde la ventana", () => {
    // El esquema tiene que cambiar dentro de la función que recibe la transición:
    // el navegador fotografía la ventana antes y después de llamarla. Cambiarlo
    // fuera dejaría dos fotos iguales y nada que fundir.
    fingirWindows(false);
    const esquemaAlEntrar: (string | null)[] = [];
    const transicion = vi.fn((cambio: () => void) => {
      esquemaAlEntrar.push(esquema());
      cambio();
    });
    Object.defineProperty(document, "startViewTransition", {
      value: transicion,
      configurable: true,
    });

    guardarApariencia("oscuro");

    expect(transicion).toHaveBeenCalledTimes(1);
    expect(esquemaAlEntrar).toEqual([null]);
    expect(esquema()).toBe("oscuro");
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });

  it("donde no existe la API, aplica el cambio sin fundido", () => {
    fingirWindows(false);
    expect("startViewTransition" in document).toBe(false);
    guardarApariencia("oscuro");
    expect(esquema()).toBe("oscuro");
  });
});

describe("iniciarApariencia", () => {
  it("en automática acompaña a Windows cuando cambia de modo", () => {
    const windows = fingirWindows(false);
    const dejar = iniciarApariencia();
    expect(esquema()).toBe("claro");
    windows.cambiarA(true);
    expect(esquema()).toBe("oscuro");
    dejar();
  });

  it("con el tema fijado, no se mueve aunque Windows cambie", () => {
    const windows = fingirWindows(false);
    window.localStorage.setItem(CLAVE_APARIENCIA, "claro");
    const dejar = iniciarApariencia();
    windows.cambiarA(true);
    expect(esquema()).toBe("claro");
    dejar();
  });

  it("deja de escuchar al pedírselo", () => {
    const windows = fingirWindows(false);
    const dejar = iniciarApariencia();
    dejar();
    expect(windows.oyentes.size).toBe(0);
  });
});

describe("el script de la apariencia inicial", () => {
  const etiquetas = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);

  it("index.html no tiene ningún script en línea: la política de contenido lo bloquearía", () => {
    expect(etiquetas.length).toBeGreaterThan(0);
    for (const etiqueta of etiquetas) expect(etiqueta).toMatch(/\ssrc="/);
    expect(html).not.toMatch(/<script\b[^>]*>\s*[^\s<]/);
  });

  it("se carga síncrono, antes de la hoja de estilos y de la aplicación", () => {
    const etiqueta = etiquetas.find((e) => e.includes('src="/apariencia-inicial.js"')) ?? "";
    expect(etiqueta).not.toBe("");
    expect(etiqueta).not.toMatch(/type=|defer|async/);
    const posicionScript = html.indexOf(etiqueta);
    const posicionEstilos = html.search(/<link[^>]+stylesheet/);
    expect(posicionEstilos === -1 || posicionScript < posicionEstilos).toBe(true);
    expect(posicionScript).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });

  it("el archivo existe y no está vacío", () => {
    expect(script).not.toBe("");
  });

  const casos: [Apariencia, boolean][] = [
    ["automatico", false],
    ["automatico", true],
    ["claro", false],
    ["claro", true],
    ["oscuro", false],
    ["oscuro", true],
  ];

  it.each(casos)("con «%s» y Windows en oscuro=%s resuelve igual que el módulo", (preferencia, oscuro) => {
    fingirWindows(oscuro);
    if (preferencia !== "automatico") window.localStorage.setItem(CLAVE_APARIENCIA, preferencia);

    new Function(script)();

    expect(esquema()).toBe(resolverEsquema(leerApariencia()));
  });
});
