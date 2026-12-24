import { TemplatesClient } from "@/components/settings/templates-client";
import { SoloConfig } from "@/components/solo-config";

export const dynamic = "force-dynamic";

export default function TemplatesSettingsPage() {
  return (
    <SoloConfig>
      <TemplatesClient />
    </SoloConfig>
  );
}
