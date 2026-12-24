import { Lock } from "lucide-react";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { cn } from "@/lib/utils";

/**
 * Pantalla de configuración en solo lectura para quien no puede configurar
 * (rol `member`). `fieldset disabled` apaga de una vez todos los controles de
 * adentro. El servidor contesta 403 igual (`withConfigAuth`): esto solo evita
 * ofrecer botones que no van a funcionar.
 */
export async function SoloConfig({
  className,
  children,
}: {
  /** Margen del aviso: Ajustes ya trae el suyo; Agente no. */
  className?: string;
  children: React.ReactNode;
}) {
  const session = await getSessionOrNull();
  if (canConfigure(session?.role)) return children;
  return (
    <div className="flex h-full flex-col">
      <p
        role="note"
        data-solo-lectura
        className={cn(
          "mb-4 flex shrink-0 items-center gap-2 rounded-lg border bg-subtle px-3 py-2 text-sm text-text-2",
          className
        )}
      >
        <Lock aria-hidden className="h-4 w-4 shrink-0 text-text-3" strokeWidth={1.7} />
        Solo el propietario o un administrador puede cambiar esta configuración
      </p>
      <fieldset disabled className="min-h-0 min-w-0 flex-1">
        {children}
      </fieldset>
    </div>
  );
}
