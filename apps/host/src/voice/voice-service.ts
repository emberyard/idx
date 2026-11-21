import { SECRETS } from '@idx/protocol/config';
import { VOICE_NOTES, type VoiceEngine, type VoiceMime } from '@idx/protocol/config-voice';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { VoiceConfig, VoiceStatus, VoiceTestResult, VoiceTranscribeParams, VoiceTranscribeResult } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { invalid } from '../errors.js';
import { findLocalWhisper, type LocalWhisper } from './local-whisper.js';
import { makeTestClip } from './test-clip.js';

const E = VOICE_NOTES.copy.errors;
const S = VOICE_NOTES.copy.settings;

/** One note turned into text. Throws a `VoiceFailure` for anything the person should read. */
export interface Transcriber {
  run(audio: { bytes: Buffer; mime: VoiceMime; lang?: string | undefined; langs?: readonly string[] | undefined }): Promise<string>;
}

export type VoiceReason = 'off' | 'noEngine' | 'locked' | 'noSpeech' | 'keyRefused' | 'noCredit' | 'tooBig' | 'tooMany' | 'failed' | 'expired';

/** A failure with plain words; `reason` travels in the error's data so a phone can pick its own words (or retry). */
export class VoiceFailure extends Error {
  constructor(readonly reason: VoiceReason) { super(messageOf(reason)); }
}
function messageOf(reason: VoiceReason): string {
  switch (reason) {
    case 'off': return E.off;
    case 'noEngine': return E.noEngine;
    case 'locked': return E.locked;
    case 'noSpeech': return E.noSpeech;
    case 'keyRefused': return E.keyRefused;
    case 'noCredit': return E.noCredit;
    case 'tooBig': return E.tooBig;
    case 'tooMany': return E.tooMany;
    case 'expired': return E.expired;
    default: return E.failed;
  }
}
const rpcOf = (f: VoiceFailure): RpcError =>
  new RpcError(f.reason === 'tooBig' ? RpcErrorCode.InvalidParams : RpcErrorCode.Conflict, f.message, { reason: f.reason });

interface Stored { engine: VoiceEngine; ref: string | null; modelPath: string | null }
interface OpenNote { parts: Buffer[]; total: number; mime: VoiceMime; bytes: number; at: number; lang?: string | undefined; langs?: readonly string[] | undefined }

type Resolved =
  | { ok: true; engine: 'assemblyai'; key: () => Promise<string> }
  | { ok: true; engine: 'local'; whisper: LocalWhisper }
  | { ok: false; reason: 'off' | 'noEngine' | 'locked' };

export interface VoiceDeps {
  db: Db;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  labs: Pick<LabsService, 'state'>;
  secrets: Pick<SecretStore, 'put' | 'read' | 'remove' | 'hint' | 'whenUnlocked' | 'status'>;
  /** Engines. Injected so tests run a fake (never a real AssemblyAI call or process). */
  assemblyai: (key: () => Promise<string>) => Transcriber;
  local: (w: LocalWhisper) => Transcriber;
  /** whisper.cpp on this Mac (binary + model), or null. Injected for tests. */
  findLocal?: ((modelPath: string | null) => LocalWhisper | null) | undefined;
  /** The Settings Test clip (WAV bytes, or null when one cannot be made). Injected for tests. */
  clip?: (() => Promise<Buffer | null>) | undefined;
}

const mask = (v: string): string => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');
/** Speech engines mark silence with bracketed tags (whisper.cpp: `[BLANK_AUDIO]`, `(silence)`); those are not words. */
export const cleanTranscript = (raw: string): string =>
  raw.replace(/\[[^\]]{1,40}\]|\((?:silence|music|inaudible|blank_audio)\)/gi, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

/**
 * IDX-1247: voice notes. A phone sends a recorded note in pieces over its own paired socket (`voice.transcribe`); the last piece's
 * reply is the text. The audio lives in memory (and, for whisper.cpp, one temporary file) only until the text is back, then it is
 * dropped. The AssemblyAI key is sealed in the secret store, read for one note, never logged, never returned. Behind Labs
 * `phone.voice-notes` (Off = no engine runs, nothing is sent anywhere).
 */
export class VoiceService {
  private readonly open = new Map<string, OpenNote>();
  private readonly done: number[] = [];

  constructor(private readonly deps: VoiceDeps) {}

  // ---- status and settings (Mac) -----------------------------------------------------------------------------------

  status(): VoiceStatus {
    const r = this.resolve();
    return {
      ready: r.ok, engine: r.ok ? r.engine : null, reason: r.ok ? null : r.reason,
      maxSeconds: VOICE_NOTES.maxSeconds, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes,
    };
  }

  config(): VoiceConfig {
    const c = this.stored();
    const w = this.local(c.modelPath);
    return {
      enabled: this.enabled(), engine: c.engine,
      keyHint: c.ref ? this.deps.secrets.hint(c.ref) ?? null : null,
      modelPath: c.modelPath, status: this.status(),
      local: { binary: w?.binary ?? null, model: w?.model ?? null },
    };
  }

  async save(p: { engine?: VoiceEngine | undefined; key?: string | undefined; modelPath?: string | null | undefined }): Promise<VoiceConfig> {
    const c = this.stored();
    const key = p.key?.trim() ?? '';
    if (key !== '' && !/^[A-Za-z0-9_-]{16,200}$/.test(key)) throw invalid(S.badKey);
    let modelPath = c.modelPath;
    if (p.modelPath !== undefined) {
      const m = p.modelPath?.trim() ?? '';
      if (m !== '' && !/ggml-[^/]*\.bin$/.test(m)) throw invalid(S.badModel);
      modelPath = m === '' ? null : m;
    }
    let ref = c.ref;
    if (key !== '') {
      try { await this.deps.secrets.whenUnlocked(SECRETS.saveWaitMs); } catch { throw new RpcError(RpcErrorCode.Conflict, E.locked); }
      const old = ref;
      ref = this.deps.secrets.put(key, mask(key));
      if (old) this.deps.secrets.remove(old);
    }
    this.write({ engine: p.engine ?? c.engine, ref, modelPath });
    return this.config();
  }

  clearKey(): VoiceConfig {
    const c = this.stored();
    if (c.ref) this.deps.secrets.remove(c.ref);
    this.write({ ...c, ref: null });
    return this.config();
  }

  /** Settings ▸ Test: the engine in use turns one short spoken phrase into text. Never throws for an engine problem: it says why. */
  async test(): Promise<VoiceTestResult> {
    const started = this.deps.now();
    const fail = (message: string): VoiceTestResult => ({ ok: false, text: null, engine: null, ms: this.deps.now() - started, message });
    const r = this.resolve();
    if (!r.ok) return fail(messageOf(r.reason));
    const wav = await (this.deps.clip ?? makeTestClip)();
    if (!wav || wav.length === 0) return fail(S.testNoClip);
    const engine = r.engine === 'assemblyai' ? this.deps.assemblyai(r.key) : this.deps.local(r.whisper);
    try {
      const text = cleanTranscript(await engine.run({ bytes: wav, mime: 'audio/wav', lang: 'en', langs: ['en'] })).slice(0, VOICE_NOTES.maxTextChars);
      if (!text) return fail(messageOf('noSpeech'));
      return { ok: true, text, engine: r.engine, ms: this.deps.now() - started, message: null };
    } catch (e) {
      if (e instanceof VoiceFailure) return fail(e.message);
      this.deps.log(`voice: test with ${r.engine} failed (${e instanceof Error ? e.name : 'error'})`);
      return fail(E.failed);
    }
  }

  // ---- a note from the phone ---------------------------------------------------------------------------------------

  async transcribe(p: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
    try {
      return await this.take(p);
    } catch (e) {
      if (e instanceof VoiceFailure) throw rpcOf(e);
      throw e;
    }
  }

  private async take(p: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
    const now = this.deps.now();
    this.sweep(now);
    if (p.durationMs !== undefined && p.durationMs > VOICE_NOTES.maxDurationMs + VOICE_NOTES.durationSlackMs) throw new VoiceFailure('tooBig');
    let note = this.open.get(p.noteId);
    if (p.part === 0) {
      // Fail before the phone uploads the rest: the Mac must be able to do it, and the hourly cap must have room.
      const r = this.resolve();
      if (!r.ok) throw new VoiceFailure(r.reason);
      if (this.recent(now) >= VOICE_NOTES.perHour) throw new VoiceFailure('tooMany');
      if (note) this.open.delete(p.noteId);
      while (this.open.size >= VOICE_NOTES.maxOpenNotes) this.open.delete(this.open.keys().next().value!);
      note = { parts: [], total: p.parts, mime: p.mime, bytes: 0, at: now, lang: p.lang, langs: p.langs };
      this.open.set(p.noteId, note);
    }
    if (!note) throw new VoiceFailure('expired');
    if (p.part !== note.parts.length || p.parts !== note.total || p.mime !== note.mime) {
      this.open.delete(p.noteId);
      throw invalid('Voice note pieces arrived out of order. Record it again.');
    }
    const bytes = Buffer.from(p.data, 'base64');
    if (bytes.length > VOICE_NOTES.chunkBytes || note.bytes + bytes.length > VOICE_NOTES.maxBytes) {
      this.open.delete(p.noteId);
      throw new VoiceFailure('tooBig');
    }
    note.parts.push(bytes);
    note.bytes += bytes.length;
    note.at = now;
    if (note.parts.length < note.total) return { text: null, engine: null };

    this.open.delete(p.noteId);
    const audio = Buffer.concat(note.parts);
    note.parts.length = 0;
    const r = this.resolve();
    if (!r.ok) throw new VoiceFailure(r.reason);
    if (audio.length === 0) throw new VoiceFailure('noSpeech');
    this.done.push(now);
    const engine = r.engine === 'assemblyai' ? this.deps.assemblyai(r.key) : this.deps.local(r.whisper);
    const started = this.deps.now();
    let raw: string;
    try {
      raw = await engine.run({ bytes: audio, mime: note.mime, lang: note.lang, langs: note.langs });
    } catch (e) {
      if (e instanceof VoiceFailure) throw e;
      // Never the error text: an engine's message could carry a URL or a header. Only that it failed, which engine and how long.
      this.deps.log(`voice: ${r.engine} failed after ${this.deps.now() - started} ms (${e instanceof Error ? e.name : 'error'})`);
      throw new VoiceFailure('failed');
    } finally {
      audio.fill(0);
    }
    const text = cleanTranscript(raw).slice(0, VOICE_NOTES.maxTextChars);
    if (!text) throw new VoiceFailure('noSpeech');
    this.deps.log(`voice: ${r.engine} ${note.bytes} bytes in ${this.deps.now() - started} ms`);
    return { text, engine: r.engine };
  }

  // ---- internals ---------------------------------------------------------------------------------------------------

  private enabled(): boolean { return this.deps.labs.state(VOICE_NOTES.labId) !== 'off'; }

  private local(modelPath: string | null): LocalWhisper | null {
    try { return (this.deps.findLocal ?? findLocalWhisper)(modelPath); } catch { return null; }
  }

  private resolve(): Resolved {
    if (!this.enabled()) return { ok: false, reason: 'off' };
    const c = this.stored();
    const viaKey = (): Resolved => {
      if (!c.ref) return { ok: false, reason: 'noEngine' };
      // `locked` is the normal resting state (the key loads when first needed); only a store that cannot open is a problem.
      if (this.deps.secrets.status().state === 'unavailable') return { ok: false, reason: 'locked' };
      const ref = c.ref;
      return {
        ok: true, engine: 'assemblyai', key: async () => {
          try { await this.deps.secrets.whenUnlocked(SECRETS.unlockWaitMs); return this.deps.secrets.read(ref); } catch { throw new VoiceFailure('locked'); }
        },
      };
    };
    // IDX-1285: voice is available only with a speech key. No key = text only (the mic is hidden everywhere).
    return viaKey();
  }

  private recent(now: number): number {
    while (this.done.length > 0 && now - this.done[0]! > VOICE_NOTES.hourMs) this.done.shift();
    return this.done.length;
  }

  private sweep(now: number): void {
    for (const [id, n] of this.open) if (now - n.at > VOICE_NOTES.partIdleMs) this.open.delete(id);
  }

  private stored(): Stored {
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(VOICE_NOTES.settingsKey) as { value: string } | undefined;
    const fallback: Stored = { engine: 'auto', ref: null, modelPath: null };
    if (!row) return fallback;
    try {
      const v = JSON.parse(row.value) as Partial<Stored>;
      return {
        engine: (VOICE_NOTES.engines as readonly string[]).includes(v.engine as string) ? (v.engine as VoiceEngine) : 'auto',
        ref: typeof v.ref === 'string' ? v.ref : null,
        modelPath: typeof v.modelPath === 'string' ? v.modelPath : null,
      };
    } catch { return fallback; }
  }

  private write(s: Stored): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(VOICE_NOTES.settingsKey, JSON.stringify(s));
  }
}

/** The distinct primary language subtags of the phone's list (`en-US`, `hi-IN` → `en`, `hi`), in order; `lang` alone when there is no list. */
export function primaryLangs(lang: string | undefined, langs: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const l of langs && langs.length > 0 ? langs : lang ? [lang] : []) {
    const p = l.split('-')[0]?.toLowerCase();
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}
