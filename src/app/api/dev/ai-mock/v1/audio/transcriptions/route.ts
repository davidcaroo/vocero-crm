import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

/** 904 — Whisper simulado para el self-test. Un archivo con "FALLA" devuelve 500. */
export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const text = file instanceof File ? await file.text() : "";
  if (text.includes("FALLA")) return new Response("mock caído", { status: 500 });
  return Response.json({ text: "Cliente: necesito enviar 40 cajas por semana a Cartagena. Asesor: le envío la tarifa hoy." });
}
