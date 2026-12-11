import { and, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { chatJson } from "@/lib/ai";
import { transcribeAudio } from "@/lib/ai/transcribe";
import { publish } from "@/server/events/bus";
import { serializeMessage } from "@/server/inbox/ingest";
import { deleteMediaFile, readMediaFile, saveMediaFile } from "@/server/whatsapp/media";
import { llamadasEnabled } from "./flag";

/**
 * 904 — Grabación, transcripción y resumen de las llamadas del CRM.
 *
 * El navegador del asesor mezcla su micrófono con la voz del cliente y sube
 * UN archivo al colgar. Aquí se guarda en MEDIA_DIR, se transcribe por el
 * proveedor OpenRouter-compatible y el resumen queda como renglón en el chat.
 * El audio se borra a los 90 días; transcripción y resumen quedan.
 */

const ON = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function grabacionEnabled(): boolean {
  return llamadasEnabled() && ON.has((process.env.LLAMADAS_GRABACION ?? "").trim().toLowerCase());
}

export const RETENCION_DIAS = 90;
/** ~100 min de opus a 32 kbps; por encima, Whisper tampoco lo acepta (25 MB). */
export const MAX_BYTES = 25 * 1024 * 1024;
const MIMES = ["audio/webm", "audio/ogg", "audio/mp4"];

type Call = typeof schema.waCall.$inferSelect;

export class RecordingError extends Error {
  constructor(
    public code: "not_found" | "forbidden" | "duplicate" | "invalid",
    message: string
  ) {
    super(message);
  }
}

export function mimeAceptado(mime: string): string | null {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  return MIMES.includes(base) ? base : null;
}

/** Solo el asesor que llamó, una vez, y solo si la llamada se contestó. */
export async function saveRecording(input: {
  organizationId: string;
  userId: string;
  callId: string;
  data: Buffer;
  mime: string;
}): Promise<void> {
  const mime = mimeAceptado(input.mime);
  if (!mime) throw new RecordingError("invalid", "Formato de audio no soportado.");
  if (input.data.length === 0 || input.data.length > MAX_BYTES) {
    throw new RecordingError("invalid", "La grabación está vacía o pasa de 25 MB.");
  }
  const db = getDb();
  const [call] = await db
    .select()
    .from(schema.waCall)
    .where(scoped(schema.waCall.organizationId, input.organizationId, eq(schema.waCall.id, input.callId)))
    .limit(1);
  if (!call) throw new RecordingError("not_found", "Llamada no encontrada");
  if (call.userId !== input.userId) throw new RecordingError("forbidden", "Solo quien llamó sube la grabación.");
  if (!call.acceptedAt) throw new RecordingError("invalid", "La llamada no se contestó.");
  if (call.recordingPath || call.transcriptStatus) throw new RecordingError("duplicate", "Esta llamada ya tiene grabación.");

  const path = await saveMediaFile(call.organizationId, `${call.id}.rec`, input.data);
  // El UPDATE condicionado es el candado contra dos subidas a la vez.
  const [updated] = await db
    .update(schema.waCall)
    .set({ recordingPath: path, recordingMime: mime, transcriptStatus: "pending", updatedAt: new Date() })
    .where(and(eq(schema.waCall.id, call.id), isNull(schema.waCall.transcriptStatus)))
    .returning();
  if (!updated) throw new RecordingError("duplicate", "Esta llamada ya tiene grabación.");
  void processRecording(call.id);
}

const summarySchema = z.object({
  resumen: z.string().min(1).max(1200),
  puntos: z.array(z.string().max(300)).max(8).default([]),
  proximoPaso: z.string().max(300).nullish(),
});
export type CallSummary = z.infer<typeof summarySchema>;

const SUMMARY_PROMPT = `Eres el asistente comercial de una empresa de logística. Te paso la transcripción de una llamada de WhatsApp entre un asesor y un cliente (sin marcar quién habla).
Devuelve SOLO un JSON: {"resumen": "2-3 frases: qué necesita el cliente y en qué quedaron", "puntos": ["datos concretos: volumen, ciudades, tipo de mercancía, precios mencionados, objeciones"], "proximoPaso": "lo acordado, o null"}.
No inventes datos que no estén en la transcripción. Español neutro.`;

export function formatSummary(s: z.input<typeof summarySchema>): string {
  const lineas = [`Resumen de la llamada`, s.resumen.trim()];
  for (const p of s.puntos ?? []) if (p.trim()) lineas.push(`• ${p.trim()}`);
  if (s.proximoPaso?.trim()) lineas.push(`Próximo paso: ${s.proximoPaso.trim()}`);
  return lineas.join("\n");
}

/** Transcribe y resume. Nunca lanza: un fallo deja el estado y un aviso en el chat. */
export async function processRecording(callId: string): Promise<void> {
  const db = getDb();
  try {
    const [call] = await db.select().from(schema.waCall).where(eq(schema.waCall.id, callId)).limit(1);
    if (!call?.recordingPath || call.transcriptStatus !== "pending") return;
    const audio = await readMediaFile(call.organizationId, `${call.id}.rec`);
    const tr = await transcribeAudio(audio, call.recordingMime ?? "audio/webm");
    if (!tr.ok) {
      console.warn(`[llamadas] transcripción de ${call.id} falló: ${tr.detail}`);
      await finish(call, { transcriptStatus: "failed" }, "No se pudo transcribir la llamada. El audio quedó guardado.");
      return;
    }
    const sum = await chatJson(summarySchema, [
      { role: "system", content: SUMMARY_PROMPT },
      { role: "user", content: tr.text.slice(0, 60_000) },
    ]);
    if (!sum.ok) console.warn(`[llamadas] resumen de ${call.id} falló: ${sum.detail}`);
    await finish(
      call,
      { transcriptStatus: "done", transcript: tr.text, summary: sum.ok ? sum.data : null },
      sum.ok ? formatSummary(sum.data) : "Transcripción de la llamada lista (no se pudo resumir)."
    );
  } catch (err) {
    console.error(`[llamadas] procesando grabación ${callId}:`, err);
  }
}

async function finish(
  call: Call,
  patch: Partial<Pick<Call, "transcriptStatus" | "transcript" | "summary">>,
  texto: string
): Promise<void> {
  const db = getDb();
  const [message] = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId: call.organizationId,
      conversationId: call.conversationId,
      direction: "out",
      type: "call_summary",
      text: texto,
      status: "sent",
      origin: "operator",
    })
    .returning();
  await db
    .update(schema.waCall)
    .set({ ...patch, summaryMessageId: message!.id, updatedAt: new Date() })
    .where(eq(schema.waCall.id, call.id));
  publish(call.organizationId, {
    type: "message.new",
    data: { conversationId: call.conversationId, message: serializeMessage(message!) },
  });
}

export type CallTranscriptDto = {
  callId: string;
  status: Call["transcriptStatus"];
  transcript: string | null;
  summary: CallSummary | null;
  /** Solo el dueño escucha el audio; null si no es dueño o ya se borró. */
  audioUrl: string | null;
  audioDeletedAt: string | null;
};

export async function getTranscriptByMessage(
  organizationId: string,
  messageId: string,
  isOwner: boolean
): Promise<CallTranscriptDto | null> {
  const [call] = await getDb()
    .select()
    .from(schema.waCall)
    .where(scoped(schema.waCall.organizationId, organizationId, eq(schema.waCall.summaryMessageId, messageId)))
    .limit(1);
  if (!call) return null;
  return {
    callId: call.id,
    status: call.transcriptStatus,
    transcript: call.transcript,
    summary: (call.summary as CallSummary | null) ?? null,
    audioUrl: isOwner && call.recordingPath ? `/api/calls/${call.id}/recording` : null,
    audioDeletedAt: call.recordingDeletedAt?.toISOString() ?? null,
  };
}

export async function readRecording(
  organizationId: string,
  callId: string
): Promise<{ data: Buffer; mime: string } | null> {
  const [call] = await getDb()
    .select()
    .from(schema.waCall)
    .where(scoped(schema.waCall.organizationId, organizationId, eq(schema.waCall.id, callId)))
    .limit(1);
  if (!call?.recordingPath) return null;
  const data = await readMediaFile(call.organizationId, `${call.id}.rec`).catch(() => null);
  return data ? { data, mime: call.recordingMime ?? "audio/webm" } : null;
}

/**
 * Retención + rescate: borra audios de más de 90 días y retoma las
 * transcripciones que un reinicio dejó a medias. Nunca lanza.
 */
export async function purgeAndResume(now = new Date()): Promise<{ borrados: number; retomadas: number }> {
  const db = getDb();
  const limite = new Date(now.getTime() - RETENCION_DIAS * 86_400_000);
  const viejas = await db
    .select({ id: schema.waCall.id, organizationId: schema.waCall.organizationId })
    .from(schema.waCall)
    .where(and(isNotNull(schema.waCall.recordingPath), lt(schema.waCall.createdAt, limite)));
  for (const c of viejas) {
    await deleteMediaFile(c.organizationId, `${c.id}.rec`).catch(() => {});
    await db
      .update(schema.waCall)
      .set({ recordingPath: null, recordingDeletedAt: now, updatedAt: now })
      .where(eq(schema.waCall.id, c.id));
  }
  const colgadas = await db
    .select({ id: schema.waCall.id })
    .from(schema.waCall)
    .where(
      and(
        eq(schema.waCall.transcriptStatus, "pending"),
        lt(schema.waCall.updatedAt, new Date(now.getTime() - 15 * 60_000))
      )
    );
  for (const c of colgadas) await processRecording(c.id);
  return { borrados: viejas.length, retomadas: colgadas.length };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startRecordingScheduler(): void {
  if (timer || !grabacionEnabled()) return;
  const run = () =>
    void purgeAndResume().catch((err) => console.warn(`[llamadas] retención falló: ${(err as Error).message}`));
  setTimeout(run, 90_000);
  timer = setInterval(run, 6 * 3_600_000);
  timer.unref?.();
}
