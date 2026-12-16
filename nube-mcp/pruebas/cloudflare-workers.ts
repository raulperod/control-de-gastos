// Vitest corre en Node, donde no existe el módulo virtual `cloudflare:workers` que importa el
// proveedor OAuth. Solo hace falta la clase para su comprobación `instanceof`.
export class WorkerEntrypoint {}
export class DurableObject {}
