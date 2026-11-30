import { afterEach, describe, expect, it } from 'vitest';
import { LABS, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT, featureOfMethod } from '@idx/protocol/config-compat';
import { VOICE_NOTES, joinVoiceText, voiceMime, voiceParts } from '@idx/protocol/config-voice';
import { RpcError } from '@idx/protocol/rpc';
import { methods } from '@idx/protocol/schemas';
import { LabsService } from '../src/labs/labs-service.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { VoiceFailure, VoiceService, cleanTranscript, type Transcriber } from '../src/voice/voice-service.js';
import { assemblyaiTranscriber } from '../src/voice/assemblyai.js';
import { localTranscriber, whisperLang } from '../src/voice/local-whisper.js';
import { guardCall } from '../src/phone/guard.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => { env?.cleanup(); });

const KEY = 'aai_0123456789abcdef0123456789abcdef';
const NOTE = 'note-abcdef12';

/** A fake engine that records what it got and answers with a fixed text (or throws). */
function fakeEngine(answer: string | Error = 'Fix the login page please') {
  const got: Array<{ bytes: number; mime: string; lang?: string | undefined; langs?: readonly string[] | undefined; key?: string }> = [];
  const make = (key?: () => Promise<string>): Transcriber => ({
    async run(a) {
      got.push({ bytes: a.bytes.length, mime: a.mime, lang: a.lang, langs: a.langs, ...(key ? { key: await key() } : {}) });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { got, make };
}

function make(o: { lab?: 'on' | 'off'; local?: boolean; answer?: string | Error; clock?: { t: number }; clip?: Buffer | null } = {}) {
  env = makeTestEnv();
  const labs = new LabsService({ db: env.deps.db, log: () => undefined, features: LABS.features });
  labs.set({ id: VOICE_NOTES.labId, state: o.lab ?? 'on' });
  const secrets = new SecretStore(env.deps);
  secrets.provide({ key: Buffer.alloc(32, 7), state: 'keychain', fresh: true });
  // `local: true` = a ready engine without going through voice.save: a key is already sealed and referenced.
  if (o.local) {
    const ref = secrets.put(KEY, '••••cdef');
    env.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(VOICE_NOTES.settingsKey, JSON.stringify({ engine: 'auto', ref, modelPath: null }));
  }
  const engine = fakeEngine(o.answer);
  const logs: string[] = [];
  const clock = o.clock ?? { t: 1_000_000 };
  const voice = new VoiceService({
    db: env.deps.db, now: () => clock.t, log: (m) => logs.push(m), labs, secrets,
    assemblyai: (key) => engine.make(key), local: () => engine.make(),
    clip: async () => (o.clip === undefined ? Buffer.alloc(2000, 1) : o.clip),
    findLocal: () => (o.local ? { binary: '/opt/homebrew/bin/whisper-cli', model: '/models/ggml-base.bin' } : null),
  });
  return { voice, engine, logs, labs, secrets, clock };
}

const piece = (part: number, parts: number, bytes = 1000, id = NOTE) => ({ noteId: id, part, parts, mime: 'audio/mp4' as const, data: Buffer.alloc(bytes, part + 1).toString('base64'), durationMs: 4000 });
const reasonOf = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'ok'; } catch (e) { return e instanceof RpcError ? String((e.data as { reason?: string } | undefined)?.reason ?? e.message) : String(e); }
};

describe('IDX-1247 voice notes: the host method', () => {
  it('turns a note sent in pieces into text with the saved key, and never returns or logs the key', async () => {
    const { voice, engine, logs } = make();
    const cfg = await voice.save({ key: KEY });
    expect(cfg.keyHint).toBe('••••cdef');
    expect(JSON.stringify(cfg)).not.toContain(KEY);
    expect(voice.status()).toMatchObject({ ready: true, engine: 'assemblyai', reason: null });
    expect(await voice.transcribe(piece(0, 3))).toEqual({ text: null, engine: null });
    expect(await voice.transcribe(piece(1, 3))).toEqual({ text: null, engine: null });
    expect(await voice.transcribe(piece(2, 3, 500))).toEqual({ text: 'Fix the login page please', engine: 'assemblyai' });
    expect(engine.got).toEqual([{ bytes: 2500, mime: 'audio/mp4', lang: undefined, key: KEY }]);
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('IDX-1285: with no key, voice is off even when whisper.cpp is on this Mac', async () => {
    const { voice } = make();
    expect(voice.status()).toMatchObject({ ready: false, engine: null, reason: 'noEngine' });
  });

  it('says why it cannot before the phone uploads anything: Labs off, no engine', async () => {
    expect(await reasonOf(make({ lab: 'off', local: true }).voice.transcribe(piece(0, 2)))).toBe('off');
    expect(make({ lab: 'off' }).voice.status()).toMatchObject({ ready: false, reason: 'off' });
    expect(await reasonOf(make().voice.transcribe(piece(0, 2)))).toBe('noEngine');
    const { voice } = make();
    await voice.save({ engine: 'assemblyai' });
    expect(voice.status()).toMatchObject({ ready: false, reason: 'noEngine' });
  });

  it('Off takes effect at once, even in the middle of a note', async () => {
    const { voice, labs } = make({ local: true });
    await voice.transcribe(piece(0, 2));
    labs.set({ id: VOICE_NOTES.labId, state: 'off' });
    expect(await reasonOf(voice.transcribe(piece(1, 2)))).toBe('off');
  });

  it('refuses pieces out of order, a piece too large, a note over the limit, and an unknown note', async () => {
    const { voice } = make({ local: true });
    await voice.transcribe(piece(0, 3));
    expect(await reasonOf(voice.transcribe(piece(2, 3)))).toMatch(/out of order/);
    expect(await reasonOf(voice.transcribe(piece(1, 3, 10, 'never-started')))).toBe('expired');
    const big = { ...piece(0, 1), data: Buffer.alloc(VOICE_NOTES.chunkBytes + 1).toString('base64') };
    expect(await reasonOf(voice.transcribe(big))).toBe('tooBig');
    expect(await reasonOf(voice.transcribe({ ...piece(0, 1), durationMs: (VOICE_NOTES.maxSeconds + 10) * 1000 }))).toBe('tooBig');
  });

  it('drops a note whose pieces stopped arriving (nothing kept in memory)', async () => {
    const clock = { t: 0 };
    const { voice } = make({ local: true, clock });
    await voice.transcribe(piece(0, 2));
    clock.t += VOICE_NOTES.partIdleMs + 1;
    expect(await reasonOf(voice.transcribe(piece(1, 2)))).toBe('expired');
  });

  it('says "no speech heard" for an empty answer or only silence tags', async () => {
    expect(await reasonOf(make({ local: true, answer: '  [BLANK_AUDIO]  ' }).voice.transcribe(piece(0, 1)))).toBe('noSpeech');
    expect(await reasonOf(make({ local: true, answer: '' }).voice.transcribe(piece(0, 1)))).toBe('noSpeech');
  });

  it('an engine failure is plain words, and its message (which could hold a URL or header) is never logged', async () => {
    const { voice, logs } = make({ local: true, answer: new Error(`boom authorization: ${KEY}`) });
    const err = await voice.transcribe(piece(0, 1)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).message).toBe(VOICE_NOTES.copy.errors.failed);
    expect(logs.join('\n')).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain('boom');
  });

  it('caps notes per hour so a runaway phone cannot run up a bill', async () => {
    const clock = { t: 0 };
    const { voice } = make({ local: true, clock });
    for (let i = 0; i < VOICE_NOTES.perHour; i += 1) await voice.transcribe(piece(0, 1, 10, `note-${String(i).padStart(8, '0')}`));
    expect(await reasonOf(voice.transcribe(piece(0, 1, 10, 'note-overflow')))).toBe('tooMany');
    clock.t += 60 * 60_000 + 1;
    expect(await reasonOf(voice.transcribe(piece(0, 1, 10, 'note-later01')))).toBe('ok');
  });

  it('Remove key forgets it; a bad key or model path is refused in words', async () => {
    const { voice, secrets } = make();
    await voice.save({ key: KEY });
    expect(voice.clearKey().keyHint).toBeNull();
    expect(voice.status().reason).toBe('noEngine');
    await expect(voice.save({ key: 'not a key!' })).rejects.toThrow(VOICE_NOTES.copy.settings.badKey);
    await expect(voice.save({ modelPath: '/etc/passwd' })).rejects.toThrow(VOICE_NOTES.copy.settings.badModel);
    expect(secrets.status().state).toBe('keychain');
  });

  it('cleans engine tags without losing words', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]\n Hello there. (silence) Ship it. ')).toBe('Hello there. Ship it.');
    expect(cleanTranscript('Line one.\n\n Line two.')).toBe('Line one.\nLine two.');
  });
});

describe('IDX-1247 voice notes: the phone wire and the compat gate', () => {
  it('a phone may ask for status and send a note, never change the config or the key', async () => {
    for (const m of ['voice.status', 'voice.transcribe']) expect((PHONE_REMOTE.methods as readonly string[]).includes(m)).toBe(true);
    for (const m of ['voice.config', 'voice.save', 'voice.clearKey']) {
      expect((PHONE_REMOTE.methods as readonly string[]).includes(m)).toBe(false);
      expect(await guardCall(m, {}, { folders: async () => [] })).toEqual({ ok: false, message: 'This is not available from a phone.' });
    }
    expect((await guardCall('voice.transcribe', piece(0, 1), { folders: async () => [] })).ok).toBe(true);
  });

  it('both phone methods belong to one compat feature, so an older Mac is NotSupported, never a raw refusal', () => {
    expect(featureOfMethod('voice.status')?.id).toBe(VOICE_NOTES.featureId);
    expect(featureOfMethod('voice.transcribe')?.id).toBe(VOICE_NOTES.featureId);
    expect(PHONE_COMPAT.features.find((f) => f.id === VOICE_NOTES.featureId)?.since).toBe('0.1.89');
  });

  it('one piece fits in a phone frame, and the schema refuses an oversized piece', () => {
    const maxPiece = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'voice.transcribe', params: piece(0, 20, VOICE_NOTES.chunkBytes) }).length;
    expect(maxPiece).toBeLessThan(PHONE_REMOTE.limits.maxFrameBytes);
    expect(voiceParts(VOICE_NOTES.maxBytes)).toBe(20);
    expect(methods['voice.transcribe'].params.safeParse(piece(0, 1, VOICE_NOTES.chunkBytes)).success).toBe(true);
    expect(methods['voice.transcribe'].params.safeParse(piece(0, 1, VOICE_NOTES.chunkBytes + 3)).success).toBe(false);
    expect(methods['voice.transcribe'].params.safeParse({ ...piece(0, 1), noteId: '../../etc' }).success).toBe(false);
    expect(methods['voice.transcribe'].params.safeParse({ ...piece(0, 1), mime: 'text/html' }).success).toBe(false);
  });

  it('shared helpers: mime, joining text into the message box', () => {
    expect(voiceMime('audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4');
    expect(voiceMime('video/mp4')).toBeNull();
    expect(joinVoiceText('', ' hello ')).toBe('hello');
    expect(joinVoiceText('Fix this', 'and that')).toBe('Fix this and that');
    expect(joinVoiceText('List:\n', 'one')).toBe('List:\none');
    expect(joinVoiceText('kept', '   ')).toBe('kept');
  });
});

describe('IDX-1247 voice notes: engines (fakes only, never a real request or process)', () => {
  it('AssemblyAI: upload, submit, poll, then delete; the key only in the authorization header; no redirect followed', async () => {
    const seen: Array<{ method: string; url: string; auth: string | undefined; redirect: string; body?: string }> = [];
    let polls = 0;
    const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array | string; redirect: string }) => {
      seen.push({ method: init.method, url, auth: init.headers.authorization, redirect: init.redirect, ...(typeof init.body === 'string' ? { body: init.body } : {}) });
      if (url.endsWith('/v2/upload')) return { status: 200, json: async () => ({ upload_url: 'https://cdn.assemblyai.com/upload/abc' }) };
      if (init.method === 'POST') return { status: 200, json: async () => ({ id: 'tr-1', status: 'queued' }) };
      if (init.method === 'DELETE') return { status: 200, json: async () => ({}) };
      polls += 1;
      return { status: 200, json: async () => (polls < 2 ? { status: 'processing' } : { status: 'completed', text: 'Hello Mac.' }) };
    };
    const t = assemblyaiTranscriber(async () => KEY, { fetch, sleep: async () => undefined });
    expect(await t.run({ bytes: Buffer.from('abc'), mime: 'audio/mp4' })).toBe('Hello Mac.');
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'POST https://api.assemblyai.com/v2/upload', 'POST https://api.assemblyai.com/v2/transcript',
      'GET https://api.assemblyai.com/v2/transcript/tr-1', 'GET https://api.assemblyai.com/v2/transcript/tr-1', 'DELETE https://api.assemblyai.com/v2/transcript/tr-1',
    ]);
    expect(seen.every((s) => s.auth === KEY && s.redirect === 'manual')).toBe(true);
    const submitted = JSON.parse(seen[1]!.body!) as Record<string, unknown>;
    expect(submitted).toMatchObject({ audio_url: 'https://cdn.assemblyai.com/upload/abc', language_detection: true, speech_models: VOICE_NOTES.assemblyai.speechModels });
  });

  it('AssemblyAI: a refused key and "no spoken audio" are their own plain reasons; the transcript is still deleted', async () => {
    const refused = assemblyaiTranscriber(async () => KEY, { fetch: async () => ({ status: 401, json: async () => ({}) }), sleep: async () => undefined });
    await expect(refused.run({ bytes: Buffer.from('a'), mime: 'audio/mp4' })).rejects.toMatchObject({ reason: 'keyRefused' });
    const deleted: string[] = [];
    const silent = assemblyaiTranscriber(async () => KEY, {
      sleep: async () => undefined,
      fetch: async (url, init) => {
        if (url.endsWith('/v2/upload')) return { status: 200, json: async () => ({ upload_url: 'https://cdn.assemblyai.com/upload/x' }) };
        if (init.method === 'POST') return { status: 200, json: async () => ({ id: 'tr-2' }) };
        if (init.method === 'DELETE') { deleted.push(url); return { status: 200, json: async () => ({}) }; }
        return { status: 200, json: async () => ({ status: 'error', error: 'Audio file does not appear to contain audio' }) };
      },
    });
    const err = await silent.run({ bytes: Buffer.from('a'), mime: 'audio/mp4', lang: 'en-US' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VoiceFailure);
    expect((err as VoiceFailure).reason).toBe('noSpeech');
    expect(deleted).toEqual(['https://api.assemblyai.com/v2/transcript/tr-2']);
  });

  it('whisper.cpp: converts, runs whisper-cli with the model, and deletes its temporary folder', async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    let folder = '';
    const { existsSync, writeFileSync } = await import('node:fs');
    const run = async (file: string, args: readonly string[]) => {
      calls.push({ file, args });
      if (file.endsWith('whisper-cli')) {
        const out = args[args.indexOf('-of') + 1]!;
        folder = out.slice(0, out.lastIndexOf('/'));
        writeFileSync(`${out}.txt`, ' Hello from whisper.\n');
      }
      return '';
    };
    const t = localTranscriber({ binary: '/opt/homebrew/bin/whisper-cli', model: '/m/ggml-large-v3-turbo.bin' }, run);
    expect(await t.run({ bytes: Buffer.from('m4a bytes'), mime: 'audio/mp4', lang: 'en-GB' })).toBe(' Hello from whisper.\n');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args).toEqual(expect.arrayContaining(['-m', '/m/ggml-large-v3-turbo.bin', '-l', 'en']));
    expect(folder).not.toBe('');
    expect(existsSync(folder)).toBe(false);
    expect(whisperLang('/m/ggml-base.en.bin', 'fr-FR')).toBe('en');
    expect(whisperLang('/m/ggml-base.bin', undefined)).toBe('auto');
  });
});

describe('IDX-1113 voice notes: the phone language list reaches the engines (mixed English and Hindi kept, never translated)', () => {
  const submitBodies = async (o: { lang?: string; langs?: string[]; rejectLanguageCodes?: boolean }) => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetch = async (url: string, init: { method: string; body?: Uint8Array | string }) => {
      if (url.endsWith('/v2/upload')) return { status: 200, json: async () => ({ upload_url: 'https://cdn.assemblyai.com/upload/a' }) };
      if (init.method === 'POST') {
        const b = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(b);
        if (o.rejectLanguageCodes && 'language_codes' in b) return { status: 400, json: async () => ({ error: 'bad' }) };
        return { status: 200, json: async () => ({ id: 'tr-9' }) };
      }
      if (init.method === 'DELETE') return { status: 200, json: async () => ({}) };
      return { status: 200, json: async () => ({ status: 'completed', text: 'ok' }) };
    };
    const t = assemblyaiTranscriber(async () => KEY, { fetch, sleep: async () => undefined });
    await t.run({ bytes: Buffer.from('a'), mime: 'audio/mp4', lang: o.lang, langs: o.langs });
    return bodies;
  };
  const langFields = (b: Record<string, unknown>) => Object.keys(b).filter((k) => k.startsWith('language'));

  it('AssemblyAI: one language pins language_code; none detects', async () => {
    const one = await submitBodies({ lang: 'en-US', langs: ['en-US', 'en-GB'] });
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ language_code: 'en' });
    expect(langFields(one[0]!)).toEqual(['language_code']);
    const old = await submitBodies({ lang: 'fr-FR' });
    expect(old[0]).toMatchObject({ language_code: 'fr' });
    const none = await submitBodies({});
    expect(none[0]).toMatchObject({ language_detection: true });
    expect(langFields(none[0]!)).toEqual(['language_detection']);
  });

  it('AssemblyAI: English and Hindi send language_codes only; three languages send the first two; never a translation option', async () => {
    const mixed = await submitBodies({ lang: 'en-IN', langs: ['en-IN', 'hi-IN'] });
    expect(mixed).toHaveLength(1);
    expect(mixed[0]).toMatchObject({ language_codes: ['en', 'hi'] });
    expect(langFields(mixed[0]!)).toEqual(['language_codes']);
    const three = await submitBodies({ langs: ['hi-IN', 'en-US', 'fr-FR'] });
    expect(three[0]).toMatchObject({ language_codes: ['hi', 'en'] });
    for (const b of [...mixed, ...three]) expect(JSON.stringify(b)).not.toMatch(/translat/i);
  });

  it('AssemblyAI: a 400 on language_codes retries once with code-switching detection and no other language field', async () => {
    const bodies = await submitBodies({ langs: ['en-IN', 'hi-IN'], rejectLanguageCodes: true });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ language_detection: true, language_detection_options: { code_switching: true } });
    expect(langFields(bodies[1]!).sort()).toEqual(['language_detection', 'language_detection_options']);
  });

  it('whisper.cpp: one language is forced, two or more are auto, .en stays en, and the arguments carry no translate flag', async () => {
    expect(whisperLang('/m/ggml-base.bin', 'en-US', ['en-US'])).toBe('en');
    expect(whisperLang('/m/ggml-base.bin', 'en-IN', ['en-IN', 'hi-IN'])).toBe('auto');
    expect(whisperLang('/m/ggml-base.bin', undefined, ['en', 'hi', 'fr'])).toBe('auto');
    expect(whisperLang('/m/ggml-base.bin', undefined, undefined)).toBe('auto');
    expect(whisperLang('/m/ggml-base.bin', 'hi-IN', undefined)).toBe('hi');
    expect(whisperLang('/m/ggml-base.en.bin', 'hi-IN', ['hi-IN', 'en-IN'])).toBe('en');
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const { writeFileSync } = await import('node:fs');
    const run = async (file: string, args: readonly string[]) => {
      calls.push({ file, args });
      if (file.endsWith('whisper-cli')) writeFileSync(`${args[args.indexOf('-of') + 1]!}.txt`, 'namaste hello');
      return '';
    };
    const t = localTranscriber({ binary: '/opt/homebrew/bin/whisper-cli', model: '/m/ggml-large-v3-turbo.bin' }, run);
    await t.run({ bytes: Buffer.from('m4a'), mime: 'audio/mp4', lang: 'en-IN', langs: ['en-IN', 'hi-IN'] });
    const args = calls.find((c) => c.file.endsWith('whisper-cli'))!.args;
    expect(args[args.indexOf('-l') + 1]).toBe('auto');
    expect(args).not.toContain('-tr');
    expect(args).not.toContain('--translate');
  });

  it('the service carries the list from the open note to the engine, and the schema accepts at most four', async () => {
    const { voice, engine } = make({ local: true });
    const p = { ...piece(0, 1, 100), lang: 'en-IN', langs: ['en-IN', 'hi-IN'] };
    expect(await voice.transcribe(p)).toMatchObject({ engine: 'assemblyai' });
    expect(engine.got[0]).toMatchObject({ lang: 'en-IN', langs: ['en-IN', 'hi-IN'] });
    const schema = methods['voice.transcribe'].params;
    expect(schema.safeParse({ ...p, langs: ['en', 'hi', 'fr', 'de'] }).success).toBe(true);
    expect(schema.safeParse({ ...p, langs: ['en', 'hi', 'fr', 'de', 'es'] }).success).toBe(false);
    expect(schema.safeParse({ ...p, langs: ['not a tag'] }).success).toBe(false);
  });
});

describe('IDX-1285 speech key: Test action and provider reasons', () => {
  it('no key: the test says so plainly and runs nothing', async () => {
    const { voice, engine } = make();
    const r = await voice.test();
    expect(r).toMatchObject({ ok: false, text: null, message: VOICE_NOTES.copy.errors.noEngine });
    expect(engine.got).toHaveLength(0);
  });

  it('a note with no key and no local engine is refused up front with the no-key reason', async () => {
    expect(await reasonOf(make().voice.transcribe(piece(0, 1)))).toBe('noEngine');
  });

  it('key present: the test returns the words (provider mocked) and the key never leaks', async () => {
    const { voice, engine, logs } = make({ answer: 'Testing one two three' });
    await voice.save({ key: KEY });
    const r = await voice.test();
    expect(r).toMatchObject({ ok: true, text: 'Testing one two three', engine: 'assemblyai', message: null });
    expect(engine.got).toMatchObject([{ mime: 'audio/wav', lang: 'en', key: KEY }]);
    expect(JSON.stringify(r) + logs.join('\n')).not.toContain(KEY);
  });

  it('bad key: the test and a phone note both carry the provider reason', async () => {
    const { voice } = make({ answer: new VoiceFailure('keyRefused') });
    await voice.save({ key: KEY });
    expect(await voice.test()).toMatchObject({ ok: false, message: VOICE_NOTES.copy.errors.keyRefused });
    await voice.transcribe(piece(0, 1)).catch(() => undefined);
    expect(await reasonOf(voice.transcribe(piece(0, 1)))).toBe('keyRefused');
  });

  it('no credit: AssemblyAI 402/429 reads as out of credit', async () => {
    for (const status of [402, 429]) {
      const t = assemblyaiTranscriber(async () => KEY, { fetch: async () => ({ status, json: async () => ({}) }), sleep: async () => undefined });
      const err = await t.run({ bytes: Buffer.from('a'), mime: 'audio/wav' }).catch((e: unknown) => e);
      expect((err as VoiceFailure).reason).toBe('noCredit');
    }
  });

  it('no clip could be made: plain words, nothing sent', async () => {
    const { voice, engine } = make({ clip: null });
    await voice.save({ key: KEY });
    expect(await voice.test()).toMatchObject({ ok: false, message: VOICE_NOTES.copy.settings.testNoClip });
    expect(engine.got).toHaveLength(0);
  });

  it('voice.test is a Mac-only method (never offered to a phone)', () => {
    expect((PHONE_REMOTE.methods as readonly string[]).includes('voice.test')).toBe(false);
    expect(Object.keys(methods)).toContain('voice.test');
  });
});
