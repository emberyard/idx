import { plainFailure } from '@idx/protocol/config-plain-failure';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { VOICE_NOTES, voiceMime, voiceParts, type VoiceMime } from '@idx/protocol/config-voice';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

/**
 * IDX-1247: the phone side of voice notes, shared by the iPhone app and the phone web app (no UI, no platform code).
 * `sendVoiceNote` cuts a recorded note into pieces and sends them over the paired socket; `voiceErrorWords` turns any failure
 * (no permission, nothing heard, Mac unreachable, Mac too old, the Mac's own reason) into one plain sentence.
 */

const E = VOICE_NOTES.copy.errors;

export type VoiceCall = (method: 'voice.transcribe', params: {
  noteId: string; part: number; parts: number; mime: VoiceMime; data: string; durationMs?: number; lang?: string; langs?: string[];
}, opts?: { timeoutMs?: number }) => Promise<{ text: string | null; engine: 'assemblyai' | 'local' | null }>;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Base64 without `btoa` / `Buffer` (works the same in Safari, Hermes and Node). */
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) { const n = bytes[i]! << 16; out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}==`; }
  else if (rest === 2) { const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8); out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}${B64[(n >> 6) & 63]!}=`; }
  return out;
}

/** A random note id (not a secret: it only ties the pieces of one note together). */
export function newNoteId(rand: () => number = Math.random): string {
  let s = 'n';
  for (let i = 0; i < 20; i += 1) s += B64[Math.floor(rand() * 62)]!;
  return s;
}

export class VoiceLocalError extends Error {
  constructor(readonly reason: 'tooBig' | 'badType' | 'empty') { super(reason === 'tooBig' ? E.tooBig : reason === 'badType' ? E.micMissing : E.noSpeech); }
}

/** Sends one recorded note and returns its text. Throws (RpcError from the Mac, or VoiceLocalError) on anything else. */
export async function sendVoiceNote(call: VoiceCall, note: { bytes: Uint8Array; mime: string; durationMs: number; lang?: string | undefined; langs?: readonly string[] | undefined }, noteId: string = newNoteId()): Promise<{ text: string; engine: 'assemblyai' | 'local' }> {
  const mime = voiceMime(note.mime);
  if (!mime) throw new VoiceLocalError('badType');
  if (note.bytes.length === 0) throw new VoiceLocalError('empty');
  if (note.bytes.length > VOICE_NOTES.maxBytes) throw new VoiceLocalError('tooBig');
  const parts = voiceParts(note.bytes.length);
  const durationMs = Math.min(Math.round(note.durationMs), VOICE_NOTES.maxDurationMs);
  for (let part = 0; part < parts; part += 1) {
    const slice = note.bytes.subarray(part * VOICE_NOTES.chunkBytes, Math.min(note.bytes.length, (part + 1) * VOICE_NOTES.chunkBytes));
    const last = part === parts - 1;
    const r = await call('voice.transcribe', {
      noteId, part, parts, mime, data: toBase64(slice), durationMs, ...(note.lang ? { lang: note.lang } : {}), ...(note.langs && note.langs.length > 0 ? { langs: note.langs.slice(0, 4) } : {}),
    }, last ? { timeoutMs: VOICE_NOTES.transcribeTimeoutMs } : undefined);
    if (last) {
      if (!r.text || !r.engine) throw new VoiceLocalError('empty');
      return { text: r.text, engine: r.engine };
    }
  }
  throw new VoiceLocalError('empty');
}

export type VoiceErrorKind = 'micDenied' | 'noSpeech' | 'unreachable' | 'macOld' | 'mac' | 'failed';

/** One plain sentence for a failure, and its kind (`unreachable` keeps the recording for Try again). */
export function voiceErrorWords(err: unknown, opts: { web?: boolean } = {}): { kind: VoiceErrorKind; text: string } {
  if (err instanceof VoiceLocalError) return { kind: err.reason === 'empty' ? 'noSpeech' : 'failed', text: err.message };
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDenied') return { kind: 'micDenied', text: opts.web ? E.micDeniedWeb : E.micDenied };
  if (name === 'NotFoundError' || name === 'NotSupportedError') return { kind: 'failed', text: E.micMissing };
  if (err instanceof RpcError) {
    if (err.code === PHONE_COMPAT.notSupportedCode) return { kind: 'macOld', text: E.macOld(featureSince('voice.notes')) };
    if (err.code === RpcErrorCode.Closed || err.code === RpcErrorCode.Timeout) return { kind: 'unreachable', text: err.code === RpcErrorCode.Timeout ? E.failed : E.unreachable };
    // A Mac from before voice notes that was not caught by the handshake refuses the method by policy.
    if (err.code === RpcErrorCode.Forbidden || err.code === RpcErrorCode.MethodNotFound) return { kind: 'macOld', text: E.macOld(featureSince('voice.notes')) };
    const reason = (err.data as { reason?: unknown } | undefined)?.reason;
    if (reason === 'noSpeech') return { kind: 'noSpeech', text: E.noSpeech };
    return { kind: 'mac', text: plainFailure(err.message) ?? (err.message || E.failed) };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/offline|closed|network|socket/i.test(msg)) return { kind: 'unreachable', text: E.unreachable };
  return { kind: 'failed', text: E.failed };
}

/** Why the Mac cannot take a note right now (`voice.status().reason`), in words. */
export function voiceStatusWords(reason: 'off' | 'noEngine' | 'locked' | null | undefined): string {
  return reason === 'off' ? E.off : reason === 'locked' ? E.locked : reason === 'noEngine' ? E.noEngine : E.failed;
}
