import type { Cuenta } from "../../tipos";
import { Campo, CLASES_ENTRADA } from "./Basicos";

/**
 * De qué cuenta sale o a cuál entra el dinero de un movimiento.
 *
 * Ofrece solo las cuentas activas y «Sin cuenta» como opción explícita: el
 * movimiento puede existir sin que la persona lleve cuentas. Si no hay ninguna
 * activa el campo no estorba y no se pinta.
 */
export function CampoCuenta({
  valor,
  onCambio,
  cuentas,
  etiqueta = "Cuenta",
}: {
  valor: number | null;
  onCambio: (cuentaId: number | null) => void;
  cuentas: Cuenta[];
  etiqueta?: string;
}) {
  const activas = cuentas.filter((cuenta) => cuenta.activa);
  if (activas.length === 0) return null;

  return (
    <Campo etiqueta={etiqueta}>
      <select
        className={CLASES_ENTRADA}
        value={valor ?? ""}
        onChange={(evento) => onCambio(evento.target.value ? Number(evento.target.value) : null)}
      >
        <option value="">Sin cuenta</option>
        {/* La cuenta del registro ya no está activa: sin esta opción el campo
            mostraría «Sin cuenta» y no habría forma de elegirlo para quitarla. */}
        {valor !== null && !activas.some((cuenta) => cuenta.id === valor) && (
          <option value={valor}>Cuenta desactivada</option>
        )}
        {activas.map((cuenta) => (
          <option key={cuenta.id} value={cuenta.id}>
            {cuenta.banco ? `${cuenta.nombre} · ${cuenta.banco}` : cuenta.nombre}
          </option>
        ))}
      </select>
    </Campo>
  );
}
