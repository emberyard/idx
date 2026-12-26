import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { RpcError } from '@idx/protocol/rpc';
import type { Session } from '@idx/protocol/schemas';
import { ChatV2 } from '../src/screens/ChatV2';
import { setDraft } from '../src/drafts';
import { dropMac, liveMac } from './liveMac';
import { setSendStraightAway, setVoiceEngine } from '../src/chat/voice';
import { useApp } from '../src/store';

// The WAV copy the speech module keeps: a fake file that records its deletion (every path must delete it).
const deleted: string[] = [];
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = parts.map(String).join('/'); }
    get exists() { return true; }
    async bytes() { return new Uint8Array(32_044).fill(1); }
    async text() { return ''; }
    write() { /* outbox copy */ }
    delete() { deleted.push(this.uri); }
  }
  return { File, Directory: class { exists = false; create() {} list() { return []; } }, Paths: { cache: 'file:///cache', document: 'file:///doc' } };
});

/**
 * IDX-1247: voice notes in the iPhone message box. Microphone input cannot be simulated: expo-speech-recognition is a fake
 * (jest.setup.js, `global.__speech`) whose events the test fires, the way the native module would after a real recording.
 */
type FakeSpeech = { granted: boolean; onDevice: boolean; started: Record<string, unknown> | null; stopped: number; aborted: number; emit(ev: string, p: unknown): void; reset(): void };
const speech = (): FakeSpeech => (jest.requireMock('expo-speech-recognition') as { ExpoSpeechRecognitionModule: FakeSpeech }).ExpoSpeechRecognitionModule;
const V = VOICE_NOTES.copy;
const has = (t: string): RegExp => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = { id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as unknown as Session;

function fakeConn(answer: (m: string, p: Record<string, unknown>) => unknown = () => ({})) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const conn = { call: jest.fn(async (method: string, params: Record<string, unknown>) => {
    calls.push([method, params]);
    if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
    if (method === 'session.messages') return { messages: [], pendingPermissions: [] };
    return answer(method, params);
  }) } as unknown as Connection;
  return { conn, calls };
}
// Sending goes through the app's one sender, which needs the connection the app holds.
const view = async (conn: Connection) => render(<SafeAreaProvider initialMetrics={frame}><ChatV2 id="s" conn={liveMac(conn)} /></SafeAreaProvider>);
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
let clock = 1_000_000;
const tick = (ms: number) => { clock += ms; };
const tap = async () => {
  await fireEvent(screen.getByTestId('voice-mic'), 'pressIn', { nativeEvent: { pageX: 300 } });
  await fireEvent(screen.getByTestId('voice-mic'), 'pressOut', { nativeEvent: { pageX: 300 } });
  await flush();
};

describe('IDX-1247 iPhone: voice notes', () => {
  jest.setTimeout(30_000);
  beforeEach(() => {
    speech().reset();
    setDraft('s', ''); // each case starts with an empty message box (drafts are kept per chat)
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: session }, projects: [], attention: [], labs: [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }] as never,
      chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } }, safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null } });
  });
  afterEach(() => { cleanup(); dropMac(); setSendStraightAway(false); setVoiceEngineForTest(); jest.restoreAllMocks(); });

  it('on the iPhone: tap records on-device with a saved WAV copy, Done puts the heard text in the box (not sent)', async () => {
    const { conn, calls } = fakeConn();
    await view(conn);
    expect(screen.getByTestId('voice-mic')).toHaveProp('accessibilityLabel', V.record);
    await tap();
    expect(speech().started).toMatchObject({ requiresOnDeviceRecognition: true, continuous: true, interimResults: true, recordingOptions: { persist: true, outputEncoding: 'pcmFormatInt16', outputSampleRate: 16000 } });
    expect(speech().started?.contextualStrings).toEqual(expect.arrayContaining(['Claude', 'IDX']));
    expect(screen.getByTestId('voice-lane')).toBeTruthy();
    await act(async () => { speech().emit('volumechange', { value: 6 }); speech().emit('result', { results: [{ transcript: 'Run the tests again' }], isFinal: false }); });
    // 28 thin bars and one sliding in (the meter scrolls left on the native driver).
    expect(screen.getByTestId('voice-level-bars', { includeHiddenElements: true }).props.children).toHaveLength(29);
    tick(2000);
    await fireEvent.press(screen.getByTestId('voice-done'));
    expect(speech().stopped).toBe(1);
    await act(async () => { speech().emit('audioend', { uri: null }); speech().emit('end', null); });
    await flush();
    expect(screen.queryByTestId('voice-lane')).toBeNull();
    expect(screen.getByTestId('composer')).toHaveProp('value', 'Run the tests again');
    expect(calls.some(([m]) => m === 'voice.transcribe' || m === 'session.send')).toBe(false);
  });

  it('heard nothing on the iPhone: the recording goes to the Mac, and its text lands in the box', async () => {
    const { conn, calls } = fakeConn((m) => (m === 'voice.status' ? { ready: true, engine: 'local', reason: null, maxSeconds: 300, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes }
      : m === 'voice.transcribe' ? { text: 'From the Mac', engine: 'local' } : {}));
    await view(conn);
    await tap();
    await act(async () => { speech().emit('audiostart', { uri: 'file:///cache/audio_1.wav' }); });
    tick(3000);
    await fireEvent.press(screen.getByTestId('voice-done'));
    await act(async () => { speech().emit('error', { error: 'no-speech' }); speech().emit('end', null); });
    await flush();
    const piece = calls.find(([m]) => m === 'voice.transcribe')?.[1];
    expect(piece).toMatchObject({ mime: 'audio/wav', part: 0 });
    expect(screen.getByTestId('composer')).toHaveProp('value', 'From the Mac');
    expect(deleted).toContain('file:///cache/audio_1.wav');
  });

  const ready = { ready: true, engine: 'local', reason: null, maxSeconds: 300, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes };
  const speak = async (said: string) => {
    await tap();
    await act(async () => { speech().emit('audiostart', { uri: 'file:///cache/audio_2.wav' }); speech().emit('result', { results: [{ transcript: said }], isFinal: true }); });
    tick(3000);
    await fireEvent.press(screen.getByTestId('voice-done'));
    await act(async () => { speech().emit('end', null); });
    await flush();
  };

  it('IDX-1113: when the Mac reports a ready engine it writes the note down, even though the iPhone heard words; one muted line says so', async () => {
    const { conn, calls } = fakeConn((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'From the Mac, better', engine: 'local' } : {}));
    await view(conn);
    await speak('from the phone');
    expect(calls.find(([m]) => m === 'voice.transcribe')?.[1]).toMatchObject({ mime: 'audio/wav', part: 0 });
    expect(screen.getByTestId('composer')).toHaveProp('value', 'From the Mac, better');
    expect(screen.getByTestId('voice-wrote')).toHaveTextContent(V.wroteByMac);
  });

  it('IDX-1113: if the Mac cannot be reached the iPhone result is used and the line says it was written on this iPhone', async () => {
    const { conn } = fakeConn((m) => { if (m === 'voice.status') return ready; if (m === 'voice.transcribe') throw new RpcError(-32000, 'Closed'); return {}; });
    await view(conn);
    await speak('from the phone');
    expect(screen.getByTestId('composer')).toHaveProp('value', 'from the phone');
    expect(screen.getByTestId('voice-wrote')).toHaveTextContent(has(V.wroteOnPhone));
  });

  // Ticket 1946: the mic stays when this iPhone can listen, even if the Mac cannot.
  it('IDX-1285: a Mac with no speech key still leaves the mic for this iPhone, and nothing goes to the Mac', async () => {
    const { conn, calls } = fakeConn((m) => (m === 'voice.status' ? { ...ready, ready: false, engine: null, reason: 'noEngine' } : {}));
    await view(conn);
    await flush();
    expect(screen.getByTestId('voice-mic')).toBeTruthy();
    await speak('from the phone');
    expect(screen.getByTestId('composer')).toHaveProp('value', 'from the phone');
    expect(calls.some(([m]) => m === 'voice.transcribe')).toBe(false);
  });

  it('IDX-1285: a speech provider that refuses the key falls back to the iPhone and the line shows that reason', async () => {
    const { conn } = fakeConn((m) => { if (m === 'voice.status') return ready; if (m === 'voice.transcribe') throw new RpcError(-32000, V.errors.keyRefused, { reason: 'keyRefused' }); return {}; });
    await view(conn);
    await speak('from the phone');
    expect(screen.getByTestId('composer')).toHaveProp('value', 'from the phone');
    expect(screen.getByTestId('voice-wrote')).toHaveTextContent(has(V.errors.keyRefused));
  });

  it('IDX-1113: "This iPhone" keeps Apple first and never calls the Mac when it heard words', async () => {
    setVoiceEngine('phone');
    const { conn, calls } = fakeConn((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'Mac', engine: 'local' } : {}));
    await view(conn);
    await speak('from the phone');
    expect(calls.some(([m]) => m === 'voice.transcribe')).toBe(false);
    expect(screen.getByTestId('composer')).toHaveProp('value', 'from the phone');
  });

  it('IDX-1113: the phone\'s language list goes to the Mac with the note', async () => {
    const { conn, calls } = fakeConn((m) => (m === 'voice.status' ? ready : m === 'voice.transcribe' ? { text: 'x', engine: 'local' } : {}));
    await view(conn);
    await speak('hello');
    const piece = calls.find(([m]) => m === 'voice.transcribe')?.[1] as { lang?: string; langs?: string[] };
    expect(Array.isArray(piece.langs)).toBe(true);
    expect(piece.lang).toBe(piece.langs?.[0]);
  });

  it('"Send voice notes straight away" sends the heard text when the box is empty', async () => {
    setSendStraightAway(true);
    const { conn, calls } = fakeConn((m) => (m === 'session.send' ? { messageId: 'x' } : {}));
    await view(conn);
    await tap();
    await act(async () => { speech().emit('result', { results: [{ transcript: 'Ship it' }], isFinal: true }); });
    tick(1500);
    await fireEvent.press(screen.getByTestId('voice-done'));
    await act(async () => { speech().emit('end', null); });
    await flush();
    expect(calls.find(([m]) => m === 'session.send')?.[1]).toMatchObject({ id: 's', input: { text: 'Ship it' } });
  });

  it('hold to talk: release finishes; slide left then release cancels (aborts, nothing sent)', async () => {
    const { conn } = fakeConn();
    await view(conn);
    const mic = screen.getByTestId('voice-mic');
    await fireEvent(mic, 'pressIn', { nativeEvent: { pageX: 300 } });
    await flush();
    tick(1000);
    expect(screen.getByTestId('voice-hint')).toHaveTextContent(V.holdHint);
    await fireEvent(mic, 'touchMove', { nativeEvent: { pageX: 150 } });
    expect(screen.getByTestId('voice-hint')).toHaveTextContent(V.slideCancel);
    await fireEvent(mic, 'pressOut', { nativeEvent: { pageX: 150 } });
    await flush();
    expect(speech().aborted).toBe(1);
    expect(screen.queryByTestId('voice-lane')).toBeNull();
    await fireEvent(mic, 'pressIn', { nativeEvent: { pageX: 300 } });
    await flush();
    await act(async () => { speech().emit('result', { results: [{ transcript: 'held words' }], isFinal: true }); });
    tick(1000);
    await fireEvent(mic, 'pressOut', { nativeEvent: { pageX: 300 } });
    await act(async () => { speech().emit('end', null); });
    await flush();
    expect(screen.getByTestId('composer')).toHaveProp('value', 'held words');
  });

  it('error in plain words: the microphone is off for this app', async () => {
    speech().granted = false;
    await view(fakeConn().conn);
    await tap();
    expect(screen.getByTestId('voice-error')).toHaveTextContent(V.errors.micDenied);
    expect(speech().started).toBeNull();
  });

  it('error in plain words: nothing heard on the iPhone and the Mac is too old for voice notes', async () => {
    await view(fakeConn((m) => { if (m === 'voice.status') throw new RpcError(PHONE_COMPAT.notSupportedCode, 'no'); return {}; }).conn);
    await tap();
    await act(async () => { speech().emit('audiostart', { uri: 'file:///cache/audio_2.wav' }); });
    tick(2000);
    await fireEvent.press(screen.getByTestId('voice-done'));
    await act(async () => { speech().emit('end', null); });
    await flush();
    expect(screen.getByTestId('voice-error')).toHaveTextContent(V.errors.macOld('0.1.89'));
  });

  it('error in plain words: Mac unreachable keeps the recording for Try again', async () => {
    let down = true;
    await view(fakeConn((m) => {
      if (m === 'voice.status') return { ready: true, engine: 'assemblyai', reason: null, maxSeconds: 300, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes };
      if (m === 'voice.transcribe') { if (down) throw new Error('offline'); return { text: 'second try', engine: 'assemblyai' }; }
      return {};
    }).conn);
    await tap();
    await act(async () => { speech().emit('audiostart', { uri: 'file:///cache/audio_3.wav' }); });
    tick(2000);
    await fireEvent.press(screen.getByTestId('voice-done'));
    await act(async () => { speech().emit('end', null); });
    await flush();
    expect(screen.getByTestId('voice-error')).toHaveTextContent(V.errors.unreachable);
    down = false;
    await fireEvent.press(screen.getByTestId('voice-retry'));
    await flush();
    expect(screen.getByTestId('composer')).toHaveProp('value', 'second try');
  });
});

// The engine choice lives in the module: put it back to "unset" between tests.
function setVoiceEngineForTest(): void { (require('../src/chat/voice') as { __resetEngine?: () => void }).__resetEngine?.(); }
