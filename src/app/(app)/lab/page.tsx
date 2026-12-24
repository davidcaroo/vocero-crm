import { LabClient } from "@/components/lab/lab-client";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function LabPage() {
  const session = await getSessionOrNull();
  return <LabClient puedeConfigurar={canConfigure(session?.role)} />;
}
