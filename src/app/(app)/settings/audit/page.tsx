import { notFound } from "next/navigation";
import { AuditClient } from "@/components/settings/audit-client";
import { getSessionOrNull } from "@/lib/auth/session";
import { canSeeAudit } from "@/server/audit/flag";

export const dynamic = "force-dynamic";

/** 900 — Solo el dueño y con la bandera encendida; para el resto no existe. */
export default async function AuditSettingsPage() {
  const session = await getSessionOrNull();
  if (!session || !canSeeAudit(session.role)) notFound();
  return <AuditClient />;
}
