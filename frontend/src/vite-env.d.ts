/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Dirección del servidor MCP (`https://<dominio>/mcp`). La fija scripts/desplegar.py en producción. */
  readonly VITE_URL_MCP?: string;
}
