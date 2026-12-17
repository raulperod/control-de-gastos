// Capturas de las pantallas para la documentación. Solo contra la app local, con una
// cuenta ficticia ya sembrada: se niega con cualquier dirección que no sea del equipo.
// Cómo correrlo: docs/desarrollo-local.md, «Capturas de la interfaz».
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const VARIABLES = {
  url: "FINANZAS_URL_CAPTURAS",
  correo: "FINANZAS_CORREO_PRUEBA",
  contrasena: "FINANZAS_CONTRASENA_PRUEBA",
  totp: "FINANZAS_TOTP_PRUEBA",
} as const;

// El correo de la cuenta no sale en las imágenes: se cambia por este antes de capturar.
const CORREO_VISIBLE = "ana@pruebas.invalid";
const CLAVE_APARIENCIA = "control-gastos:apariencia";
const CARPETA = resolve(import.meta.dirname, "../../docs/capturas");
const ESCRITORIO = { width: 1440, height: 900 };
const CELULAR = { width: 390, height: 844 };

type Esquema = "claro" | "oscuro";

interface Pantalla {
  archivo: string;
  ruta: string | ((pagina: Page) => Promise<string>);
  esquema?: Esquema;
  celular?: boolean;
}

const PANTALLAS: Pantalla[] = [
  { archivo: "panel-claro", ruta: "/" },
  { archivo: "panel-oscuro", ruta: "/", esquema: "oscuro" },
  { archivo: "gastos", ruta: "/gastos" },
  { archivo: "detalle-de-tarjeta", ruta: rutaDeLaPrimeraTarjeta },
  { archivo: "meses-sin-intereses", ruta: "/msi" },
  { archivo: "creditos", ruta: "/creditos" },
  { archivo: "cuentas", ruta: "/cuentas" },
  { archivo: "presupuestos", ruta: "/presupuestos" },
  { archivo: "recurrentes", ruta: "/recurrentes" },
  { archivo: "metas", ruta: "/metas" },
  { archivo: "proyeccion", ruta: "/proyeccion" },
  { archivo: "ajustes", ruta: "/ajustes" },
  { archivo: "panel-celular", ruta: "/", celular: true },
];

function leerEntorno() {
  const faltan = Object.values(VARIABLES).filter((nombre) => !process.env[nombre]);
  if (faltan.length > 0) throw new Error(`Faltan variables de entorno: ${faltan.join(", ")}.`);
  const url = new URL(process.env[VARIABLES.url] as string);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("Las capturas solo se toman contra la app local (127.0.0.1 o localhost).");
  }
  return {
    url: url.origin,
    correo: process.env[VARIABLES.correo] as string,
    contrasena: process.env[VARIABLES.contrasena] as string,
    totp: process.env[VARIABLES.totp] as string,
  };
}

/** RFC 6238 con SHA-1, pasos de 30 s y 6 dígitos, como una app autenticadora. */
function codigoTotp(secreto: string, ahoraMs = Date.now()): string {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const letra of secreto.replace(/=+$/, "").toUpperCase()) {
    const valor = alfabeto.indexOf(letra);
    if (valor < 0) throw new Error("La clave TOTP no es base32.");
    bits += valor.toString(2).padStart(5, "0");
  }
  const clave = Buffer.from((bits.match(/.{8}/g) ?? []).map((octeto) => parseInt(octeto, 2)));
  const paso = Buffer.alloc(8);
  paso.writeBigUInt64BE(BigInt(Math.floor(ahoraMs / 30_000)));
  const resumen = createHmac("sha1", clave).update(paso).digest();
  const desplazamiento = resumen[resumen.length - 1] & 0x0f;
  return String((resumen.readUInt32BE(desplazamiento) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function iniciarSesion(navegador: Browser, entorno: ReturnType<typeof leerEntorno>) {
  const contexto = await navegador.newContext({ viewport: ESCRITORIO, locale: "es-MX" });
  const pagina = await contexto.newPage();
  await pagina.goto(`${entorno.url}/`);
  await pagina.locator('input[type="email"]').fill(entorno.correo);
  await pagina.locator('input[type="password"]').fill(entorno.contrasena);
  await pagina.getByRole("button", { name: "Entrar" }).click();

  // Un código recién estrenado no se reutiliza: si quedan pocos segundos del paso, se espera al siguiente.
  const restante = 30_000 - (Date.now() % 30_000);
  if (restante < 4_000) await pagina.waitForTimeout(restante + 500);
  const campo = pagina.locator('input[autocomplete="one-time-code"]');
  await campo.waitFor();
  await campo.fill(codigoTotp(entorno.totp));
  await pagina.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });
  await esperarDatos(pagina);
  const estado = await contexto.storageState();
  await contexto.close();
  return estado;
}

/** Sin peticiones pendientes ni «Cargando…» a la vista, y con las animaciones de entrada terminadas. */
async function esperarDatos(pagina: Page) {
  await pagina.waitForLoadState("networkidle");
  await pagina.waitForFunction(() => !/Cargando…|Despertando el servidor…/.test(document.body.innerText), null, {
    timeout: 15_000,
  });
  await pagina.waitForTimeout(900);
}

async function rutaDeLaPrimeraTarjeta(pagina: Page): Promise<string> {
  await pagina.goto(new URL("/tarjetas", pagina.url()).href);
  await esperarDatos(pagina);
  const enlace = pagina.locator('a[href^="/tarjetas/"]').first();
  const destino = await enlace.getAttribute("href");
  if (!destino) throw new Error("No hay tarjetas para capturar su detalle.");
  return destino;
}

async function ocultarCorreo(pagina: Page, correo: string) {
  await pagina.evaluate(
    ([original, visible]) => {
      const recorrido = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let nodo = recorrido.nextNode(); nodo; nodo = recorrido.nextNode()) {
        if (nodo.nodeValue?.includes(original)) nodo.nodeValue = nodo.nodeValue.replaceAll(original, visible);
      }
      for (const campo of document.querySelectorAll("input")) {
        if (campo.value.includes(original)) campo.value = campo.value.replaceAll(original, visible);
      }
    },
    [correo, CORREO_VISIBLE],
  );
}

async function nuevoContexto(
  navegador: Browser,
  estado: Awaited<ReturnType<typeof iniciarSesion>>,
  pantalla: Pantalla,
): Promise<BrowserContext> {
  const contexto = await navegador.newContext({
    storageState: estado,
    viewport: pantalla.celular ? CELULAR : ESCRITORIO,
    deviceScaleFactor: pantalla.celular ? 2 : 1,
    isMobile: pantalla.celular ?? false,
    hasTouch: pantalla.celular ?? false,
    reducedMotion: "reduce",
    // Con `--lang` al lanzar, los campos de fecha salen en dd/mm/aaaa y no en el formato en inglés.
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
  });
  // La app lee la apariencia guardada antes del primer cuadro y la pone en `data-esquema`.
  await contexto.addInitScript(
    ([clave, esquema]) => window.localStorage.setItem(clave, esquema),
    [CLAVE_APARIENCIA, pantalla.esquema ?? "claro"],
  );
  return contexto;
}

async function main() {
  const entorno = leerEntorno();
  await mkdir(CARPETA, { recursive: true });
  const navegador = await chromium.launch({ args: ["--lang=es-MX"] });
  try {
    const estado = await iniciarSesion(navegador, entorno);
    for (const pantalla of PANTALLAS) {
      const contexto = await nuevoContexto(navegador, estado, pantalla);
      const pagina = await contexto.newPage();
      await pagina.goto(`${entorno.url}/`);
      await esperarDatos(pagina);
      const ruta = typeof pantalla.ruta === "string" ? pantalla.ruta : await pantalla.ruta(pagina);
      if (new URL(pagina.url()).pathname !== ruta) {
        await pagina.goto(`${entorno.url}${ruta}`);
        await esperarDatos(pagina);
      }
      const esquema = await pagina.evaluate(() => document.documentElement.getAttribute("data-esquema"));
      if (esquema !== (pantalla.esquema ?? "claro")) {
        throw new Error(`${pantalla.archivo}: la app quedó en «${esquema}», no en «${pantalla.esquema ?? "claro"}».`);
      }
      await ocultarCorreo(pagina, entorno.correo);
      await pagina.screenshot({ path: resolve(CARPETA, `${pantalla.archivo}.png`) });
      console.log(`Lista: ${pantalla.archivo}.png`);
      await contexto.close();
    }
  } finally {
    await navegador.close();
  }
}

main().catch((error: Error) => {
  console.error(`Fallaron las capturas: ${error.message}`);
  process.exit(1);
});
