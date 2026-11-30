import { describe, expect, it } from 'vitest';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { Connection, VoiceLocalError, newNoteId, notSupported, sendVoiceNote, toBase64, voiceErrorWords, type Negotiated, type VoiceCall } from '../src/index.ts';

const E = VOICE_NOTES.copy.errors;

describe('IDX-1247 voice notes (phone side)', () => {
  it('base64 matches Node for every tail length', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 255, 1000]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
  });

  it('IDX-1113 sends the language list with every piece (and none for an old phone)', async () => {
    const seen: Array<{ lang?: string | undefined; langs?: string[] | undefined }> = [];
    const call: VoiceCall = async (_m, p) => { seen.push({ lang: p.lang, langs: p.langs }); return p.part === p.parts - 1 ? { text: 'hi', engine: 'local' } : { text: null, engine: null }; };
    const bytes = new Uint8Array(VOICE_NOTES.chunkBytes + 5);
    await sendVoiceNote(call, { bytes, mime: 'audio/mp4', durationMs: 1000, lang: 'en-IN', langs: ['en-IN', 'hi-IN'] }, 'note-test-2');
    expect(seen).toEqual([{ lang: 'en-IN', langs: ['en-IN', 'hi-IN'] }, { lang: 'en-IN', langs: ['en-IN', 'hi-IN'] }]);
    seen.length = 0;
    await sendVoiceNote(call, { bytes: new Uint8Array(10), mime: 'audio/mp4', durationMs: 1000, lang: 'en-US' }, 'note-test-3');
    expect(seen).toEqual([{ lang: 'en-US', langs: undefined }]);
  });

  it('sends a note in pieces, in order, one id, and only the last waits long', async () => {
    const seen: Array<{ part: number; parts: number; noteId: string; bytes: number; timeout?: number | undefined }> = [];
    const call: VoiceCall = async (_m, p, opts) => {
      seen.push({ part: p.part, parts: p.parts, noteId: p.noteId, bytes: Buffer.from(p.data, 'base64').length, timeout: opts?.timeoutMs });
      return p.part === p.parts - 1 ? { text: 'hello', engine: 'local' } : { text: null, engine: null };
    };
    const bytes = new Uint8Array(VOICE_NOTES.chunkBytes * 2 + 10);
    expect(await sendVoiceNote(call, { bytes, mime: 'audio/mp4;codecs=mp4a.40.2', durationMs: 9000, lang: 'en-US' }, 'note-test-1')).toEqual({ text: 'hello', engine: 'local' });
    expect(seen.map((s) => [s.part, s.parts, s.bytes, s.timeout])).toEqual([
      [0, 3, VOICE_NOTES.chunkBytes, undefined], [1, 3, VOICE_NOTES.chunkBytes, undefined], [2, 3, 10, VOICE_NOTES.transcribeTimeoutMs],
    ]);
    expect(new Set(seen.map((s) => s.noteId))).toEqual(new Set(['note-test-1']));
  });

  it('refuses locally what the Mac would refuse: too big, unknown type, empty', async () => {
    const call: VoiceCall = async () => { throw new Error('must not be called'); };
    await expect(sendVoiceNote(call, { bytes: new Uint8Array(VOICE_NOTES.maxBytes + 1), mime: 'audio/mp4', durationMs: 1 })).rejects.toBeInstanceOf(VoiceLocalError);
    await expect(sendVoiceNote(call, { bytes: new Uint8Array(4), mime: 'video/quicktime', durationMs: 1 })).rejects.toBeInstanceOf(VoiceLocalError);
    await expect(sendVoiceNote(call, { bytes: new Uint8Array(0), mime: 'audio/mp4', durationMs: 1 })).rejects.toBeInstanceOf(VoiceLocalError);
  });

  it('note ids pass the Mac schema', () => {
    for (let i = 0; i < 20; i += 1) expect(newNoteId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('every failure is one plain sentence', () => {
    expect(voiceErrorWords(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toEqual({ kind: 'micDenied', text: E.micDenied });
    expect(voiceErrorWords(Object.assign(new Error('x'), { name: 'NotAllowedError' }), { web: true }).text).toBe(E.micDeniedWeb);
    expect(voiceErrorWords(new Error('offline'))).toEqual({ kind: 'unreachable', text: E.unreachable });
    expect(voiceErrorWords(new RpcError(RpcErrorCode.Closed, 'Connection closed')).kind).toBe('unreachable');
    expect(voiceErrorWords(new RpcError(RpcErrorCode.Conflict, E.noSpeech, { reason: 'noSpeech' }))).toEqual({ kind: 'noSpeech', text: E.noSpeech });
    expect(voiceErrorWords(new RpcError(RpcErrorCode.Conflict, E.off, { reason: 'off' }))).toEqual({ kind: 'mac', text: E.off });
    expect(voiceErrorWords(new RpcError(RpcErrorCode.Forbidden, 'This is not available from a phone.'))).toEqual({ kind: 'macOld', text: E.macOld('0.1.89') });
    expect(voiceErrorWords(new VoiceLocalError('empty')).kind).toBe('noSpeech');
  });

  it('the compat gate: a Mac without voice.notes gets NotSupported before anything is sent, in plain words', async () => {
    const old: Negotiated = { source: 'hello', hostVersion: '0.1.88', protocol: { ...PHONE_COMPAT.protocol }, features: new Set(['chat.core']), phoneMin: null, phoneLatest: null, verdict: 'ok' };
    const err = notSupported(old, 'voice.transcribe');
    expect(err?.code).toBe(PHONE_COMPAT.notSupportedCode);
    expect(voiceErrorWords(err)).toEqual({ kind: 'macOld', text: E.macOld('0.1.89') });
    expect(notSupported({ ...old, features: new Set(['voice.notes']) }, 'voice.transcribe')).toBeNull();
    expect(typeof Connection.prototype.call).toBe('function');
  });
});
