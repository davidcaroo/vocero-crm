import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody } from "@/lib/api";
import { deliverToWebhook } from "@/server/dev/wa-mock-inbound";

export const dynamic = "force-dynamic";

/**
 * 903 — Simula lo que Meta manda por el campo `calls` del webhook. Un self-test
 * lo usa para recorrer: timbra, contesta (con respuesta SDP), cuelga, rechaza,
 * o el cliente llama (entrante).
 */
const schema = z.object({
  phoneNumberId: z.string().min(1),
  waCallId: z.string().min(1),
  event: z.enum(["ringing", "accepted", "rejected", "connect", "terminate", "inbound"]),
  sdp: z.string().optional(),
  duration: z.number().optional(),
  from: z.string().optional(),
  fromUserId: z.string().optional(),
});

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const e = body.data;
  const ts = String(Math.floor(Date.now() / 1000));

  let value: Record<string, unknown>;
  if (e.event === "ringing" || e.event === "accepted" || e.event === "rejected") {
    value = { statuses: [{ id: e.waCallId, type: "call", status: e.event.toUpperCase(), timestamp: ts }] };
  } else if (e.event === "inbound") {
    value = {
      contacts: [{ profile: { name: "Cliente que llama" }, ...(e.from ? { wa_id: e.from } : {}), ...(e.fromUserId ? { user_id: e.fromUserId } : {}) }],
      calls: [{ id: e.waCallId, event: "connect", direction: "USER_INITIATED", from: e.from, from_user_id: e.fromUserId, timestamp: ts, session: { sdp_type: "offer", sdp: "v=0 mock" } }],
    };
  } else {
    value = {
      calls: [
        {
          id: e.waCallId,
          event: e.event,
          direction: "BUSINESS_INITIATED",
          timestamp: ts,
          ...(e.event === "connect" ? { session: { sdp_type: "answer", sdp: e.sdp ?? "v=0 mock-answer" } } : {}),
          ...(e.event === "terminate" ? { status: e.duration ? "COMPLETED" : "FAILED", duration: e.duration ?? 0 } : {}),
        },
      ],
    };
  }

  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA-MOCK",
        changes: [
          {
            field: "calls",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "+57 300 000 0000", phone_number_id: e.phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  };
  const res = await deliverToWebhook(payload);
  if (!res.ok) return apiError(502, "webhook_error", `El webhook respondió ${res.status}`);
  return Response.json({ delivered: true });
}
