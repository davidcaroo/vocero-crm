# 904 — Grabación, transcripción y resumen de las llamadas del CRM

> Módulo propio de David Caro (serie 900), extiende [903](../903-llamadas-whatsapp/spec.md).
> Bandera `LLAMADAS_GRABACION`, apagada por defecto (necesita además `LLAMADAS`).
> No se reporta a upstream. **Estado: código escrito y probado con los simuladores (11-dic-2026).**

## Decisiones del dueño (11-dic-2026)

1. **Qué se guarda:** audio, transcripción y resumen.
2. **Cuáles llamadas:** todas las que se contestan desde el CRM.
3. **Aviso legal:** el asesor avisa al cliente; la barra de la llamada le muestra el texto
   («Esta llamada se graba para darle un mejor servicio») mientras graba.
4. **Quién ve qué:** todo el equipo ve resumen y transcripción; solo el dueño escucha el audio.
5. **Retención:** el audio se borra a los 90 días; resumen y transcripción quedan.

## Cómo funciona

- El navegador del asesor mezcla su micrófono con la voz del cliente (Web Audio) y graba
  con `MediaRecorder` (opus, 32 kbps: ~100 min caben en 25 MB) desde que el cliente contesta.
- Al colgar sube un archivo a `POST /api/calls/{id}/recording`. Solo quien llamó, una vez,
  y solo si la llamada se contestó (409 / 422 / 403 si no).
- El servidor lo guarda en `MEDIA_DIR`, lo transcribe por el mismo proveedor
  OpenRouter-compatible (`/v1/audio/transcriptions`, modelo `LLAMADAS_TRANSCRIBE_MODEL`;
  en Login: OmniRoute → `groq/whisper-large-v3-turbo`) y lo resume con `chatJson`.
- En el chat queda un renglón `call_summary` («Resumen de la llamada…» con puntos y
  próximo paso) con «Ver transcripción» y, para el dueño, el reproductor.
- Cada 6 h: borra audios de más de 90 días y retoma transcripciones que un reinicio dejó
  a medias (`pending` de más de 15 min).

## Degradación

- El proveedor no transcribe (3 intentos) → «No se pudo transcribir la llamada. El audio
  quedó guardado.» No bloquea nada más.
- Transcribe pero no resume → «Transcripción de la llamada lista (no se pudo resumir).»
- El navegador sin `MediaRecorder`, o la pestaña cerrada a mitad de la llamada → no hay
  grabación; la llamada igual queda registrada (903).
- Sin la pista del cliente → se graba al menos al asesor.
- Bandera apagada → las tres rutas responden 404 y la llamada funciona como en 903.

## Fuera

Llamadas hechas desde el celular (no pasan por el CRM), diarización (quién habla),
llevar datos del resumen a la ficha automáticamente, reintento manual de una transcripción.

## Verificación

- `tests/unit/call-recording.test.ts` (formato del renglón, tipos de audio).
- `scripts/e2e-llamadas.mjs` con `LLAMADAS_GRABACION=on`: llamada desde el navegador →
  resumen en el chat, transcripción, audio para el dueño, 409 a una segunda subida, 422 sin
  contestar, aviso si el proveedor falla. Con la bandera apagada: todo el 903 verde y 404.
