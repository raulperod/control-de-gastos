// Errores que las herramientas de `gastos-mcp` distinguen: el mensaje de uno llega al agente tal cual.

/** Un fallo que el agente puede corregir o contar al usuario; el mensaje va en español y sin trazas. */
export class ErrorDeHerramienta extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorDeHerramienta";
  }
}

/** La app rechazó la identidad (401): la conexión ya no vale y el cliente debe reconectar. */
export class ErrorDeConexion extends Error {
  constructor(mensaje = "La conexión ya no es válida; vuelve a conectar la app") {
    super(mensaje);
    this.name = "ErrorDeConexion";
  }
}
