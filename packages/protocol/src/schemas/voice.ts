/** IDX-1247 voice notes: wire types. Spread into `methods` from one line. */
import { z } from 'zod';
import { VOICE_NOTES } from '../config-voice.js';

const VoiceEngineWire = z.enum(VOICE_NOTES.engines);
/** The engine that actually ran (`auto` resolved). */
const VoiceRanWire = z.enum(['assemblyai', 'local']);

/** Can this Mac turn a note into text right now, and with what. `reason` says why not (`off` = the Labs switch). */
export const VoiceStatus = z.object({
  ready: z.boolean(),
  engine: VoiceRanWire.nullable(),
  reason: z.enum(['off', 'noEngine', 'locked']).nullable(),
  maxSeconds: z.number().int(),
  maxBytes: z.number().int(),
  chunkBytes: z.number().int(),
});
export type VoiceStatus = z.infer<typeof VoiceStatus>;

/**
 * One piece of a note. `noteId` is made by the phone; pieces `0 … parts-1` arrive in order over the same socket. The reply to the
 * last piece carries the text; earlier pieces answer `text: null`.
 */
export const VoiceTranscribeParams = z.object({
  noteId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  part: z.number().int().min(0),
  parts: z.number().int().min(1).max(Math.ceil(VOICE_NOTES.maxBytes / VOICE_NOTES.chunkBytes)),
  mime: z.enum(VOICE_NOTES.mimes),
  /** base64 of at most `chunkBytes` bytes. */
  data: z.string().max(Math.ceil((VOICE_NOTES.chunkBytes * 4) / 3) + 4),
  /** How long the phone says the note is (ms); the Mac refuses more than `maxSeconds`. */
  durationMs: z.number().int().min(0).max(VOICE_NOTES.maxDurationMs + VOICE_NOTES.durationSlackMs).optional(),
  /** BCP-47 hint from the phone (e.g. en-US); the engine detects the language when absent. */
  lang: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).optional(),
  /** The phone's languages in order of preference (`lang` stays the first); lets a mixed English and Hindi note stay as spoken. */
  langs: z.array(z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)).max(4).optional(),
});
export type VoiceTranscribeParams = z.infer<typeof VoiceTranscribeParams>;
export const VoiceTranscribeResult = z.object({ text: z.string().nullable(), engine: VoiceRanWire.nullable() });
export type VoiceTranscribeResult = z.infer<typeof VoiceTranscribeResult>;

/** Mac Settings ▸ Phone ▸ Voice notes. Never carries the key back (only its masked hint). */
export const VoiceConfig = z.object({
  enabled: z.boolean(),
  engine: VoiceEngineWire,
  keyHint: z.string().nullable(),
  modelPath: z.string().nullable(),
  /** What `auto` (or the chosen engine) would use now. */
  status: VoiceStatus,
  /** whisper.cpp found on this Mac, and the model it would use. */
  local: z.object({ binary: z.string().nullable(), model: z.string().nullable() }),
});
export type VoiceConfig = z.infer<typeof VoiceConfig>;
export const VoiceSaveParams = z.object({
  engine: VoiceEngineWire.optional(),
  /** A new key; empty or absent keeps the saved one. */
  key: z.string().max(VOICE_NOTES.assemblyai.maxKeyChars).optional(),
  /** `null` clears it (search the usual folders). */
  modelPath: z.string().max(VOICE_NOTES.local.maxPathChars).nullable().optional(),
});

/** The Settings "Test" button: one short spoken clip turned into text, or the provider's reason in plain words. */
export const VoiceTestResult = z.object({
  ok: z.boolean(),
  text: z.string().nullable(),
  engine: VoiceRanWire.nullable(),
  ms: z.number().int().min(0),
  /** Plain words for a failure; null when `ok`. */
  message: z.string().nullable(),
});
export type VoiceTestResult = z.infer<typeof VoiceTestResult>;

export const voiceMethods = {
  /** Phone and Mac: can the Mac turn a note into text now. Read-only. */
  'voice.status': { params: z.object({}), result: VoiceStatus },
  /** Phone: one piece of a note; the last piece's reply is the text. The audio is kept in memory only and deleted after. */
  'voice.transcribe': { params: VoiceTranscribeParams, result: VoiceTranscribeResult },
  /** Mac only (never on PHONE_REMOTE.methods): Settings ▸ Phone ▸ Voice notes. */
  'voice.config': { params: z.object({}), result: VoiceConfig },
  'voice.save': { params: VoiceSaveParams, result: VoiceConfig },
  'voice.clearKey': { params: z.object({}), result: VoiceConfig },
  /** Mac only: speak a short phrase, turn it into text with the saved key and say what came back. Sends a few seconds of audio to the provider. */
  'voice.test': { params: z.object({}), result: VoiceTestResult },
} as const;
