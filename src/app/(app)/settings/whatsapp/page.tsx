import { WhatsappWizard } from "@/components/settings/whatsapp-wizard";
import { SoloConfig } from "@/components/solo-config";

export const dynamic = "force-dynamic";

export default function WhatsappSettingsPage() {
  return (
    <SoloConfig>
      <WhatsappWizard />
    </SoloConfig>
  );
}
