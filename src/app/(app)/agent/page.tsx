import { AgentClient } from "@/components/agent/agent-client";
import { SoloConfig } from "@/components/solo-config";

export const dynamic = "force-dynamic";

export default function AgentPage() {
  return (
    <SoloConfig className="mx-4 mt-3 sm:mx-6">
      <AgentClient />
    </SoloConfig>
  );
}
