import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { reintentarConsulta } from "./api/cliente";
import "./estilos.css";
import { iniciarApariencia } from "./utilidades/apariencia";

// `index.html` ya dejó puesto el tema antes del primer cuadro. Esto reaplica la
// preferencia —ahora sí con la hoja de estilos cargada, para ajustar la barra del
// navegador— y se queda escuchando a Windows mientras la apariencia sea automática.
iniciarApariencia();

// Los datos de cada usuario solo cambian por sus propias acciones, que ya
// invalidan lo que tocan: no hace falta revalidar al volver a la ventana. Al
// cerrar la sesión, ProveedorSesion vacía la caché.
const clienteConsultas = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: reintentarConsulta,
      staleTime: 30_000,
    },
  },
});

const contenedor = document.getElementById("raiz");
if (!contenedor) {
  throw new Error("No se encontró el contenedor raíz de la aplicación.");
}

// El proveedor se importa al vuelo: si falta la configuración de Supabase, el
// módulo del cliente lanza al cargarse y, con un import estático, la página
// quedaría en blanco en lugar de decir qué falta.
async function arrancar(raiz: HTMLElement): Promise<void> {
  try {
    const { ProveedorSesion } = await import("./sesion/ProveedorSesion");
    createRoot(raiz).render(
      <StrictMode>
        <QueryClientProvider client={clienteConsultas}>
          <ProveedorSesion>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </ProveedorSesion>
        </QueryClientProvider>
      </StrictMode>,
    );
  } catch (error) {
    console.error(error);
    const aviso = document.createElement("p");
    aviso.setAttribute("role", "alert");
    aviso.style.padding = "2rem";
    // El mensaje propio de la configuración se muestra tal cual; cualquier otro
    // (p. ej. un fragmento que no descargó) llega en inglés del navegador.
    aviso.textContent =
      error instanceof Error && error.message.startsWith("Falta la configuración de Supabase")
        ? error.message
        : "No se pudo cargar la aplicación. Recarga la página.";
    raiz.replaceChildren(aviso);
  }
}

void arrancar(contenedor);
