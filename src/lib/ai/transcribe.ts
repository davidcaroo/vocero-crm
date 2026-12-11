import { getEnv, isAiConfigured } from "@/lib/env";

/**
 * 904 — Audio a texto por el mismo proveedor OpenRouter-compatible
 * (`/v1/audio/transcriptions`, formato Whisper). Nunca lanza: un hipo del
 * proveedor se reintenta y, si persiste, vuelve como error tipado.
 */
export type TranscribeResult = { ok: true; text: string } | { ok: false; detail: string };

const MAX_ATTEMPTS = 3;

export async function transcribeAudio(
  data: Buffer,
  mime: string,
  opts?: { model?: string; language?: string; timeoutMs?: number }
): Promise<TranscribeResult> {
  if (!isAiConfigured()) return { ok: false, detail: "Sin OPENROUTER_API_TOKEN configurado" };
  const env = getEnv();
  const model = opts?.model ?? env.LLAMADAS_TRANSCRIBE_MODEL;
  const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
  let detail = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(data)], { type: mime }), `llamada.${ext}`);
    form.set("model", model);
    form.set("language", opts?.language ?? "es");
    form.set("response_format", "json");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 180_000);
    try {
      const res = await fetch(`${env.OPENROUTER_BASE_URL}/v1/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.OPENROUTER_API_TOKEN}` },
        body: form,
        signal: controller.signal,
      });
      const raw = await res.text();
      if (!res.ok) {
        detail = `proveedor respondió ${res.status}: ${raw.slice(0, 200)}`;
      } else {
        let text = raw;
        try {
          const j = JSON.parse(raw) as { text?: unknown };
          text = typeof j.text === "string" ? j.text : "";
        } catch {
          // response_format ignorado: vino texto plano
        }
        if (text.trim()) return { ok: true, text: text.trim() };
        detail = "transcripción vacía";
      }
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
    if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
  return { ok: false, detail };
}
