import { notFound } from "next/navigation";
import { MessengerClient } from "@/components/settings/messenger-client";
import { isChannelEnabled } from "@/server/channels/enabled";
import { SoloConfig } from "@/components/solo-config";

export const dynamic = "force-dynamic";

export default function MessengerSettingsPage() {
  // Sin el canal encendido esta pantalla no existe en esta instancia (ADR-001).
  if (!isChannelEnabled("messenger")) notFound();
  return (
    <SoloConfig>
      <MessengerClient />
    </SoloConfig>
  );
}
