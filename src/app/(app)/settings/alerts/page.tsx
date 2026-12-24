import { cookies } from "next/headers";
import { EsperandoCard } from "@/components/settings/esperando-card";
import { avisoEsperandoDeCookie, ESPERANDO_COOKIE } from "@/lib/esperando";

export const dynamic = "force-dynamic";

/** 077 — Ajustes → Avisos. Personal: lo ve y lo cambia cualquiera del equipo. */
export default async function AlertsSettingsPage() {
  const cookie = (await cookies()).get(ESPERANDO_COOKIE)?.value;
  return <EsperandoCard inicial={avisoEsperandoDeCookie(cookie)} />;
}
