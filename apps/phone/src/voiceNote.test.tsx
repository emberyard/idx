import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import type { Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';
import { useV2 } from './v2';
import { writeSendStraightAway } from './parts/VoiceNote';

const V = VOICE_NOTES.copy;
const session = { id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, permissionMode: 'ask', model: 'claude-sonnet-4-5' } as Session;
const project = { id: 'p1', name: 'App', path: '/tmp/app', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;

/** A fake browser recorder: microphone input cannot be simulated, so the test build records nothing real. */
const tracks = { stopped: 0 };
class FakeRecorder {
  static isTypeSupported = (t: string) => t === 'audio/mp4';
  mimeType = 'audio/mp4';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() { /* recording */ }
  stop() { this.ondataavailable?.({ data: new Blob([new Uint8Array(4096).fill(7)], { type: 'audio/mp4' }) }); this.onstop?.(); }
}

let denied = false;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  denied = false;
  tracks.stopped = 0;
  (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => { if (denied) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); return { getTracks: () => [{ stop: () => { tracks.stopped += 1; } }] }; }) },
  });
  usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session }, profiles: [{ id: 'personal', provider: 'claude', label: 'Personal' }] as Profile[], chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } });
  useV2.setState({ voice: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  writeSendStraightAway(false);
  usePhone.setState({ conn: 'online', projects: [], sessions: {}, chats: {}, safety: NO_SAFETY, profiles: [], results: {} });
  useV2.setState({ voice: null });
});

function mount(answer: (m: string, p: Record<string, unknown>) => unknown) {
  const calls: Array<{ m: string; p: Record<string, unknown> }> = [];
  const conn = { call: vi.fn(async (m: string, p: Record<string, unknown>) => { calls.push({ m, p }); return answer(m, p); }) } as unknown as Connection;
  render(<ConnContext.Provider value={conn}><ChatScreen id="s1" /></ConnContext.Provider>);
  // Typed text is kept per chat (ticket 1961), so each case empties the box it opens.
  fireEvent.change(screen.getByTestId('composer'), { target: { value: '' } });
  return calls;
}
const ready = { ready: true, engine: 'assemblyai', reason: null, maxSeconds: 300, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes };
const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
const tap = async (el: HTMLElement) => { fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 }); fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 }); await flush(); };
const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

describe('IDX-1247 phone web: voice notes in the message box', () => {
  it('tap to record shows the clock, level and Cancel/Done; Done puts the text in the box (not sent)', async () => {
    const calls = mount((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'Run the tests again', engine: 'assemblyai' } : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}));
    const mic = await screen.findByTestId('voice-mic');
    expect(mic).toHaveAccessibleName(V.record);
    await tap(mic);
    const lane = screen.getByTestId('voice-lane');
    expect(lane).toHaveAttribute('data-phase', 'recording');
    await advance(3200);
    expect(screen.getByTestId('voice-clock')).toHaveTextContent('0:03');
    expect(screen.getByTestId('voice-level').children).toHaveLength(24);
    expect(screen.getByTestId('voice-cancel')).toHaveTextContent(V.cancel);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(screen.queryByTestId('voice-lane')).toBeNull();
    expect(screen.getByTestId('composer')).toHaveValue('Run the tests again');
    expect(calls.some((c) => c.m === 'session.send')).toBe(false);
    const piece = calls.find((c) => c.m === 'voice.transcribe')!.p;
    expect(piece).toMatchObject({ part: 0, parts: 1, mime: 'audio/mp4' });
    expect(tracks.stopped).toBe(1);
  });

  it('text is added after what was already typed', async () => {
    mount((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'and the docs', engine: 'local' } : {}));
    fireEvent.change(await screen.findByTestId('composer'), { target: { value: 'Fix the login' } });
    await tap(screen.getByTestId('voice-mic'));
    await advance(1500);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(screen.getByTestId('composer')).toHaveValue('Fix the login and the docs');
  });

  it('"Send voice notes straight away" sends it when the box is empty', async () => {
    writeSendStraightAway(true);
    const calls = mount((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'Ship it', engine: 'local' } : m === 'session.send' ? { messageId: 'm1' } : {}));
    await tap(await screen.findByTestId('voice-mic'));
    await advance(1500);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(calls.find((c) => c.m === 'session.send')?.p).toMatchObject({ id: 's1', input: { text: 'Ship it' } });
  });

  it('hold to talk: release finishes; slide left then release cancels and sends nothing', async () => {
    const calls = mount((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'held', engine: 'local' } : {}));
    const mic = await screen.findByTestId('voice-mic');
    fireEvent.pointerDown(mic, { clientX: 200, pointerId: 1 });
    await flush();
    await advance(1000);
    expect(screen.getByTestId('voice-hint')).toHaveTextContent(V.holdHint);
    fireEvent.pointerMove(mic, { clientX: 100, pointerId: 1 });
    expect(screen.getByTestId('voice-hint')).toHaveTextContent(V.slideCancel);
    fireEvent.pointerUp(mic, { clientX: 100, pointerId: 1 });
    await flush();
    expect(screen.queryByTestId('voice-lane')).toBeNull();
    expect(calls.some((c) => c.m === 'voice.transcribe')).toBe(false);
    fireEvent.pointerDown(mic, { clientX: 200, pointerId: 1 });
    await flush();
    await advance(1000);
    fireEvent.pointerUp(mic, { clientX: 200, pointerId: 1 });
    await flush();
    expect(screen.getByTestId('composer')).toHaveValue('held');
  });

  it('errors in plain words: no microphone permission, Mac not set up, nothing heard, Mac unreachable (with Try again)', async () => {
    denied = true;
    mount((m) => (m === 'voice.status' ? ready : {}));
    await tap(await screen.findByTestId('voice-mic'));
    expect(screen.getByTestId('voice-lane')).toHaveTextContent(V.errors.micDeniedWeb);
    cleanup();

    denied = false;
    mount((m) => (m === 'voice.status' ? { ...ready, ready: false, engine: null, reason: 'off' } : {}));
    await tap(await screen.findByTestId('voice-mic'));
    expect(screen.getByTestId('voice-lane')).toHaveTextContent(V.errors.off);
    cleanup();

    mount((m) => { if (m === 'voice.status') return ready; if (m === 'voice.transcribe') throw new RpcError(RpcErrorCode.Conflict, V.errors.noSpeech, { reason: 'noSpeech' }); return {}; });
    await tap(await screen.findByTestId('voice-mic'));
    await advance(1500);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(screen.getByTestId('voice-lane')).toHaveTextContent(V.errors.noSpeech);
    expect(screen.queryByTestId('voice-retry')).toBeNull();
    cleanup();

    let fail = true;
    mount((m) => { if (m === 'voice.status') return ready; if (m === 'voice.transcribe') { if (fail) throw new Error('offline'); return { text: 'second time', engine: 'local' }; } return {}; });
    await tap(await screen.findByTestId('voice-mic'));
    await advance(1500);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(screen.getByTestId('voice-lane')).toHaveTextContent(V.errors.unreachable);
    fail = false;
    fireEvent.click(screen.getByTestId('voice-retry'));
    await flush();
    expect(screen.getByTestId('composer')).toHaveValue('second time');
  });

  it('an older Mac (no voice.notes) is told in plain words, never a raw refusal', async () => {
    useV2.setState({ voice: null });
    mount((m) => { if (m === 'voice.status') throw new RpcError(PHONE_COMPAT.notSupportedCode, 'Your Mac does not have voice.notes yet.'); return {}; });
    await tap(await screen.findByTestId('voice-mic'));
    expect(screen.getByTestId('voice-lane')).toHaveTextContent(V.errors.macOld('0.1.89'));
  });

  it('a slip of the finger (under the minimum) sends nothing', async () => {
    const calls = mount((m) => (m === 'voice.status' ? ready : {}));
    await tap(await screen.findByTestId('voice-mic'));
    await advance(200);
    fireEvent.click(screen.getByTestId('voice-done'));
    await flush();
    expect(screen.queryByTestId('voice-lane')).toBeNull();
    expect(calls.some((c) => c.m === 'voice.transcribe')).toBe(false);
  });
});
