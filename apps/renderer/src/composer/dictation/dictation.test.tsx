import { PRODUCT_NAME } from '#config';
import { DICTATION, VOICE_NOTES, insertDictation } from '@idx/protocol/config-voice';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../Composer';
import { createFakeHost } from '../../test/fakeHost';
import { makeSession } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { DictationController, reasonOf, type DictationDeps, type DictationRecorder } from './controller';
import { setDictationDeps } from './DictationButton';
import { base64Of, encodeWav, transcribeOnHost, type Recording } from './recorder';

/** A clock and timers the test moves by hand. */
function clock() {
  let t = 0;
  const ticks = new Set<{ ms: number; f: () => void; next: number }>();
  const laters = new Set<{ at: number; f: () => void }>();
  return {
    now: () => t,
    every: (ms: number, f: () => void) => { const x = { ms, f, next: t + ms }; ticks.add(x); return () => { ticks.delete(x); }; },
    after: (ms: number, f: () => void) => { const x = { at: t + ms, f }; laters.add(x); return () => { laters.delete(x); }; },
    advance(ms: number) {
      const end = t + ms;
      while (t < end) {
        t = Math.min(end, t + 100);
        for (const x of [...ticks]) if (x.next <= t) { x.next += x.ms; x.f(); }
        for (const x of [...laters]) if (x.at <= t) { laters.delete(x); x.f(); }
      }
    },
  };
}

function fakeRecorder(c: { now(): number }, level = 0.5) {
  const started = c.now();
  const r: DictationRecorder & { cancelled: boolean } = {
    cancelled: false,
    level: () => level,
    stop: async (): Promise<Recording> => ({ bytes: new Uint8Array([1, 2, 3]), mime: 'audio/wav', durationMs: c.now() - started }),
    cancel: () => { r.cancelled = true; },
  };
  return r;
}

function setup(over: Partial<DictationDeps> = {}, box = { value: 'hello world', start: 6, end: 6 }) {
  const c = clock();
  const writes: { text: string; caret: number }[] = [];
  const recs: ReturnType<typeof fakeRecorder>[] = [];
  const announced: string[] = [];
  const deps: DictationDeps = {
    permission: async () => 'granted',
    askPermission: async () => 'granted',
    open: async () => { const r = fakeRecorder(c); recs.push(r); return r; },
    transcribe: async () => 'big',
    now: c.now, every: c.every, after: c.after,
    announce: (t) => announced.push(t),
    ...over,
  };
  const ctl = new DictationController(deps, { read: () => box, write: (text, caret) => { writes.push({ text, caret }); box.value = text; box.start = caret; box.end = caret; } }, 'TheApp');
  return { c, ctl, writes, recs, announced, box };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('dictation state machine', () => {
  it('idle → recording (clock + levels) → working → done, text at the caret, never sent', async () => {
    const t = setup();
    expect(t.ctl.get().phase).toBe('idle');
    await t.ctl.start();
    expect(t.ctl.get().phase).toBe('recording');
    expect(t.announced).toContain(DICTATION.copy.announceStart);
    t.c.advance(1500);
    const s = t.ctl.get();
    expect(s.phase === 'recording' && s.elapsedMs).toBe(1500);
    expect(s.phase === 'recording' && s.levels.at(-1)).toBe(0.5);
    expect(s.phase === 'recording' && s.levels).toHaveLength(DICTATION.bars);
    const done = t.ctl.stop(false);
    expect(t.ctl.get().phase).toBe('working');
    await done;
    expect(t.ctl.get()).toEqual({ phase: 'done', atLimit: false });
    expect(t.writes).toEqual([{ text: 'hello big world', caret: 9 }]);
    t.c.advance(DICTATION.doneMs);
    expect(t.ctl.get().phase).toBe('idle');
  });

  it('toggle starts and stops; a second start while recording is ignored', async () => {
    const t = setup();
    t.ctl.toggle();
    await flush();
    expect(t.ctl.get().phase).toBe('recording');
    await t.ctl.start();
    expect(t.recs).toHaveLength(1);
    t.c.advance(1000);
    t.ctl.toggle();
    await flush(); await flush();
    expect(t.ctl.get().phase).toBe('done');
  });

  it('cancel while recording drops the audio: no text, no call to the Mac', async () => {
    const transcribe = vi.fn(async () => 'x');
    const t = setup({ transcribe });
    await t.ctl.start();
    t.c.advance(2000);
    t.ctl.cancel();
    expect(t.ctl.get().phase).toBe('idle');
    expect(t.recs[0]!.cancelled).toBe(true);
    expect(transcribe).not.toHaveBeenCalled();
    expect(t.writes).toEqual([]);
    expect(t.announced).toContain(DICTATION.copy.announceCancel);
  });

  it('cancel while turning into text aborts and drops the late answer', async () => {
    let release: (s: string) => void = () => undefined;
    let signal: AbortSignal | null = null;
    const t = setup({ transcribe: (_r, s) => { signal = s; return new Promise((res) => { release = res; }); } });
    await t.ctl.start();
    t.c.advance(1000);
    const p = t.ctl.stop(false);
    await flush();
    expect(t.ctl.get().phase).toBe('working');
    t.ctl.cancel();
    expect(signal!.aborted).toBe(true);
    release('late');
    await p;
    expect(t.ctl.get().phase).toBe('idle');
    expect(t.writes).toEqual([]);
  });

  it('stops by itself at the 5-minute limit and says so', async () => {
    const transcribe = vi.fn(async () => 'long talk');
    const t = setup({ transcribe });
    await t.ctl.start();
    t.c.advance(VOICE_NOTES.maxDurationMs + 200);
    await flush(); await flush();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(t.ctl.get()).toEqual({ phase: 'done', atLimit: true });
    expect(t.announced).toContain(DICTATION.copy.stoppedAtLimit);
  });

  it('a tap shorter than the minimum is a slip: nothing is sent', async () => {
    const transcribe = vi.fn(async () => 'x');
    const t = setup({ transcribe });
    await t.ctl.start();
    t.c.advance(200);
    await t.ctl.stop(false);
    expect(transcribe).not.toHaveBeenCalled();
    expect(t.ctl.get().phase).toBe('idle');
  });

  it('denied microphone: error with the System Settings steps, the recorder never opens', async () => {
    const open = vi.fn();
    const t = setup({ permission: async () => 'denied', open });
    await t.ctl.start();
    const s = t.ctl.get();
    expect(s.phase).toBe('error');
    expect(s.phase === 'error' && s.reason).toBe('micDenied');
    expect(s.phase === 'error' && s.text).toBe(DICTATION.copy.errors.micDenied('TheApp'));
    expect(s.phase === 'error' && s.text).toMatch(/System Settings ▸ Privacy & Security ▸ Microphone/);
    expect(open).not.toHaveBeenCalled();
  });

  it('never asked: the system question is shown first, then recording starts on yes', async () => {
    const ask = vi.fn(async () => 'granted' as const);
    const t = setup({ permission: async () => 'not-asked', askPermission: ask });
    await t.ctl.start();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(t.ctl.get().phase).toBe('recording');
  });

  it('never asked and the person says no: denied error', async () => {
    const t = setup({ permission: async () => 'not-asked', askPermission: async () => 'denied' });
    await t.ctl.start();
    expect(t.ctl.get()).toMatchObject({ phase: 'error', reason: 'micDenied' });
  });

  it('the browser refusing the microphone is the same denied error', async () => {
    const t = setup({ open: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } });
    await t.ctl.start();
    expect(t.ctl.get()).toMatchObject({ phase: 'error', reason: 'micDenied' });
  });

  it('the Mac\'s own reasons become plain sentences', async () => {
    expect(reasonOf(new RpcError(RpcErrorCode.Conflict, 'x', { reason: 'noEngine' }))).toBe('noEngine');
    expect(reasonOf(new RpcError(RpcErrorCode.Conflict, 'x', { reason: 'off' }))).toBe('off');
    expect(reasonOf(new RpcError(RpcErrorCode.InvalidParams, 'x', { reason: 'tooBig' }))).toBe('failed');
    expect(reasonOf(Object.assign(new Error('m'), { name: 'NotFoundError' }))).toBe('micMissing');
    expect(reasonOf(Object.assign(new Error('m'), { name: 'NotReadableError' }))).toBe('micBusy');
    const t = setup({ transcribe: async () => { throw new RpcError(RpcErrorCode.Conflict, 'x', { reason: 'noSpeech' }); } });
    await t.ctl.start();
    t.c.advance(1000);
    await t.ctl.stop(false);
    expect(t.ctl.get()).toEqual({ phase: 'error', reason: 'noSpeech', text: DICTATION.copy.errors.noSpeech });
    t.ctl.dismiss();
    expect(t.ctl.get().phase).toBe('idle');
  });

  it('only one box records at a time: starting a second cancels the first', async () => {
    const a = setup();
    const b = setup();
    await a.ctl.start();
    await b.ctl.start();
    expect(a.ctl.get().phase).toBe('idle');
    expect(a.recs[0]!.cancelled).toBe(true);
    expect(b.ctl.get().phase).toBe('recording');
    b.ctl.cancel();
  });
});

describe('insertion at the caret', () => {
  it('inserts at a caret with one space each side, never doubled', () => {
    expect(insertDictation('', 0, 0, ' hi ')).toEqual({ text: 'hi', caret: 2 });
    expect(insertDictation('hello', 5, 5, 'there')).toEqual({ text: 'hello there', caret: 11 });
    expect(insertDictation('hello ', 6, 6, 'there')).toEqual({ text: 'hello there', caret: 11 });
    expect(insertDictation('world', 0, 0, 'hello')).toEqual({ text: 'hello world', caret: 5 });
    expect(insertDictation('say.', 3, 3, 'more')).toEqual({ text: 'say more.', caret: 8 });
  });
  it('replaces a selection', () => {
    expect(insertDictation('fix the bug now', 4, 11, 'that crash')).toEqual({ text: 'fix that crash now', caret: 14 });
  });
  it('keeps the text when nothing was said, and clamps a stale selection', () => {
    expect(insertDictation('abc', 1, 1, '   ')).toEqual({ text: 'abc', caret: 1 });
    expect(insertDictation('abc', 10, 20, 'd')).toEqual({ text: 'abc d', caret: 5 });
  });
});

describe('sending to the Mac', () => {
  it('cuts a long recording into the Mac\'s pieces, in order, with a long wait on the last', async () => {
    const calls: { params: Record<string, unknown>; options?: unknown }[] = [];
    const client = { call: vi.fn(async (_m: string, params: unknown, options?: unknown) => {
      calls.push({ params: params as Record<string, unknown>, options });
      const p = params as { part: number; parts: number };
      return p.part === p.parts - 1 ? { text: 'done talking', engine: 'local' } : { text: null, engine: null };
    }) };
    const bytes = new Uint8Array(VOICE_NOTES.chunkBytes * 2 + 10).fill(7);
    const text = await transcribeOnHost(client as never, { bytes, mime: 'audio/wav', durationMs: 61_000 }, new AbortController().signal, 'en-GB');
    expect(text).toBe('done talking');
    expect(calls.map((c) => [c.params.part, c.params.parts])).toEqual([[0, 3], [1, 3], [2, 3]]);
    expect(new Set(calls.map((c) => c.params.noteId)).size).toBe(1);
    expect(calls[0]!.params).toMatchObject({ mime: 'audio/wav', durationMs: 61_000, lang: 'en-GB' });
    expect(calls[0]!.options).toBeUndefined();
    expect(calls[2]!.options).toEqual({ timeoutMs: VOICE_NOTES.transcribeTimeoutMs });
    expect(atob(calls[2]!.params.data as string)).toHaveLength(10);
  });
  it('refuses a recording past the Mac\'s size limit before sending anything', async () => {
    const client = { call: vi.fn() };
    await expect(transcribeOnHost(client as never, { bytes: new Uint8Array(VOICE_NOTES.maxBytes + 1), mime: 'audio/wav', durationMs: 1 }, new AbortController().signal)).rejects.toMatchObject({ reason: 'failed' });
    expect(client.call).not.toHaveBeenCalled();
  });
  it('writes a valid 16 kHz mono WAV, 5 minutes of which fits the Mac\'s limit', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]), DICTATION.sampleRate);
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getInt16(46, true)).toBe(0x7fff);
    expect(v.getInt16(48, true)).toBe(-0x8000);
    expect(44 + (VOICE_NOTES.maxDurationMs / 1000) * DICTATION.sampleRate * 2).toBeLessThanOrEqual(VOICE_NOTES.maxBytes);
    expect(base64Of(new Uint8Array([104, 105]))).toBe('aGk=');
  });
});

describe('the mic in the message box (fake recorder)', () => {
  afterEach(() => setDictationDeps(null));
  const state = () => ({ activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } });

  it('records, shows the clock, Enter stops without sending, the text lands at the caret and focus returns', async () => {
    const transcribe = vi.fn(async () => 'from my voice');
    let rec: DictationRecorder | null = null;
    let t = 0;
    setDictationDeps({ permission: async () => 'granted', open: async () => { rec = { level: () => 0.4, stop: async () => ({ bytes: new Uint8Array([1]), mime: 'audio/wav', durationMs: 2000 }), cancel: () => undefined }; return rec; }, transcribe, now: () => t });
    const client = createFakeHost({ 'voice.status': () => ({ ready: true, engine: 'local', reason: null, maxSeconds: 300, maxBytes: 1, chunkBytes: 1 }) });
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await user.type(box, 'please  now');
    box.setSelectionRange(7, 7);
    const mic = screen.getByRole('button', { name: DICTATION.copy.label });
    await user.click(mic);
    await waitFor(() => expect(client.calls.some((c) => c.method === 'voice.status')).toBe(true));
    await waitFor(() => expect(document.querySelector('[data-dictation]')).toHaveAttribute('data-phase', 'recording'));
    expect(screen.getByRole('button', { name: DICTATION.copy.stop })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-rec-clock]')).toHaveTextContent('0:00');
    t = 2000;
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(document.querySelector('[data-rec-clock]')).toHaveTextContent('0:02');
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box.value).toBe('please from my voice now'));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(transcribe).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.selectionStart).toBe('please from my voice'.length);
    expect(document.querySelector('[data-dictation-pill]')).toHaveTextContent(DICTATION.copy.added);
    expect(document.querySelector('[data-dictation] [aria-live]')).toHaveTextContent(DICTATION.copy.added);
  });

  it('with no speech key the box is text only: the mic is not drawn, and nothing is said about it', async () => {
    setDictationDeps({ permission: async () => 'granted', open: async () => { throw new Error('unused'); }, transcribe: vi.fn() });
    const client = createFakeHost({ 'voice.status': () => ({ ready: false, engine: null, reason: 'noEngine', maxSeconds: 300, maxBytes: 1, chunkBytes: 1 }) });
    renderWithIdx(<Composer />, { client, state: state() });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'voice.status')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: DICTATION.copy.label })).toBeNull());
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
  });

  it('IDX-1680: with dictation switched off the mic is not drawn either; it appears once dictation is set up', async () => {
    setDictationDeps({ permission: async () => 'granted', open: async () => { throw new Error('unused'); }, transcribe: vi.fn() });
    const client = createFakeHost({ 'voice.status': () => ({ ready: false, engine: null, reason: 'off', maxSeconds: 300, maxBytes: 1, chunkBytes: 1 }) });
    renderWithIdx(<Composer />, { client, state: state() });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'voice.status')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: DICTATION.copy.label })).toBeNull());
  });

  it('Esc cancels a recording and keeps the draft (the box is not cleared)', async () => {
    setDictationDeps({ permission: async () => 'granted', open: async () => ({ level: () => 0, stop: async () => ({ bytes: new Uint8Array(), mime: 'audio/wav', durationMs: 0 }), cancel: () => undefined }), transcribe: vi.fn() });
    const { user } = renderWithIdx(<Composer />, { state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await user.type(box, 'keep me');
    await user.click(screen.getByRole('button', { name: DICTATION.copy.label }));
    await waitFor(() => expect(document.querySelector('[data-dictation]')).toHaveAttribute('data-phase', 'recording'));
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-dictation]')).toHaveAttribute('data-phase', 'idle'));
    expect(box.value).toBe('keep me');
  });

  it('the shortcut starts dictation from the box; the tooltip says where the speech goes', async () => {
    setDictationDeps({ permission: async () => 'granted', open: async () => ({ level: () => 0, stop: async () => ({ bytes: new Uint8Array(), mime: 'audio/wav', durationMs: 0 }), cancel: () => undefined }) });
    const client = createFakeHost({ 'voice.status': () => ({ ready: true, engine: 'assemblyai', reason: null, maxSeconds: 300, maxBytes: 1, chunkBytes: 1 }) });
    renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.keyDown(box, { key: ' ', code: 'Space', metaKey: true, shiftKey: true });
    await waitFor(() => expect(document.querySelector('[data-dictation]')).toHaveAttribute('data-phase', 'recording'));
    fireEvent.keyDown(box, { key: 'Escape' });
    const mic = screen.getByRole('button', { name: DICTATION.copy.label });
    fireEvent.pointerEnter(mic.parentElement ?? mic);
    fireEvent.focus(mic);
    await waitFor(() => expect(document.body.textContent).toContain(DICTATION.copy.whereCloud));
  });

  it('a denied microphone shows the plain sentence and a button to the Privacy settings', async () => {
    setDictationDeps({ permission: async () => 'denied' });
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.click(screen.getByRole('button', { name: DICTATION.copy.label }));
    await waitFor(() => expect(document.querySelector('[data-dictation-error]')).toBeInTheDocument());
    expect(document.querySelector('[data-dictation-brief]')).toHaveTextContent(DICTATION.copy.brief.micDenied(PRODUCT_NAME));
    // The full steps are read aloud and sit in the tooltip of the short words.
    expect(document.querySelector('[data-dictation] [aria-live]')!.textContent).toMatch(/System Settings ▸ Privacy & Security ▸ Microphone/);
    expect(screen.getByRole('button', { name: DICTATION.copy.openPrivacy })).toBeInTheDocument();
  });

  it('the mic sits just before the send family, outside it (the send slot keeps its place)', () => {
    renderWithIdx(<Composer />, { state: state() });
    const actions = document.querySelector('.composer-surface [data-actions]')!;
    const mic = document.querySelector('[data-dictate]')!;
    expect(mic.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(actions.contains(mic)).toBe(false);
  });
});

describe('Settings search finds the dictation card', () => {
  it('"dictation", "voice" and "microphone" find Settings ▸ General ▸ Dictation', async () => {
    const { searchSettings, settingEntries } = await import('../../settings/settingsIndex');
    for (const q of ['dictation', 'voice', 'microphone']) {
      const hits = searchSettings(settingEntries(), q, 20).map((h) => h.entry.id);
      expect(hits, q).toContain('section:dictation');
    }
  });
});
