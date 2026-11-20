import { useCallback, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { File } from 'expo-file-system';
import { VOICE_NOTES, type VoicePhase } from '@idx/protocol/config-voice';
import { sendVoiceNote, voiceErrorWords, type VoiceCall } from '@idx/phone-core';

/**
 * IDX-1247: voice notes in the iPhone app. Apple's speech recognition (expo-speech-recognition, SFSpeechRecognizer) runs ON the
 * iPhone when the language supports it: free, private, offline. The same session keeps a 16 kHz WAV copy of the note; when the
 * iPhone heard nothing it could write down (or cannot recognise this language on the device), that copy goes to the Mac, which
 * turns it into text (`voice.transcribe`). The WAV file is deleted in every case. The text lands in the message box for review.
 */

const E = VOICE_NOTES.copy.errors;
const SEND_KEY = 'idx.voiceSend';

/** What this file needs from expo-speech-recognition (a fake in tests; null in a build without the native module). */
export interface SpeechApi {
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  supportsOnDeviceRecognition(): boolean;
  start(options: Record<string, unknown>): void;
  stop(): void;
  abort(): void;
  addListener(event: string, fn: (e: never) => void): { remove(): void };
}

export function loadSpeech(): SpeechApi | null {
  try {
    // A build made before this module was added has no native side: requireNativeModule throws, and the Mac path still works.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-speech-recognition') as { ExpoSpeechRecognitionModule: SpeechApi };
    return mod.ExpoSpeechRecognitionModule ?? null;
  } catch { return null; }
}

// ---- "Send voice notes straight away" (this iPhone only, default off) -------------------------------------------------
let sendNow = false;
const subs = new Set<() => void>();
export async function loadVoicePrefs(): Promise<void> {
  try { sendNow = (await SecureStore.getItemAsync(SEND_KEY)) === '1'; for (const fn of subs) fn(); } catch { /* stays off */ }
}
export const sendStraightAway = (): boolean => sendNow;
export function setSendStraightAway(on: boolean): void {
  sendNow = on;
  for (const fn of subs) fn();
  void (on ? SecureStore.setItemAsync(SEND_KEY, '1') : SecureStore.deleteItemAsync(SEND_KEY)).catch(() => undefined);
}
export function useSendStraightAway(): boolean {
  const [v, setV] = useState(sendNow);
  useEffect(() => { const fn = () => setV(sendNow); subs.add(fn); return () => { subs.delete(fn); }; }, []);
  return v;
}

export interface VoiceState {
  phase: VoicePhase;
  ms: number;
  levels: number[];
  holding: boolean;
  cancelArmed: boolean;
  error: string | null;
  canRetry: boolean;
  /** Where the text is being made: on this iPhone, or on the Mac. */
  where: 'phone' | 'mac' | null;
}
const IDLE: VoiceState = { phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false, error: null, canRetry: false, where: null };
/** Simulator fixture shots only (src/shots.tsx): the state the next message box starts in. Microphone input cannot be simulated. */
let preview: VoiceState | null = null;
export function previewVoice(s: Partial<VoiceState> | null): void { preview = s ? { ...IDLE, ...s } : null; }
export const LEVEL_BARS = 24;
/** expo-speech-recognition's volume is -2 … 10 (below 0 is silence). */
export const levelOf = (v: number): number => Math.max(0, Math.min(1, v / 10));

export type ReadFile = (uri: string) => Promise<{ bytes: Uint8Array; remove: () => void }>;
const readFile: ReadFile = async (uri) => {
  const f = new File(uri);
  return { bytes: await f.bytes(), remove: () => { try { if (f.exists) f.delete(); } catch { /* the OS clears Caches */ } } };
};
const dropFile = (uri: string | null): void => { if (!uri) return; try { const f = new File(uri); if (f.exists) f.delete(); } catch { /* gone */ } };

/**
 * The recorder: idle → recording → (working) → idle with text, or error. `macReady` is the Mac fallback's check (null = this Mac
 * has no voice notes). Tap = record until Done; hold = record until release (slide left to cancel).
 */
export function useVoiceNote(o: {
  speech: SpeechApi | null; call: VoiceCall; macReady: () => Promise<{ ready: boolean; message?: string | undefined }>;
  onText: (text: string) => void; lang?: string | undefined; now?: (() => number) | undefined; read?: ReadFile | undefined;
}) {
  const now = o.now ?? (() => Date.now());
  const [st, setSt] = useState<VoiceState>(() => preview ?? IDLE);
  const cb = useRef(o);
  cb.current = o;
  const began = useRef(0);
  const heard = useRef('');
  const uri = useRef<string | null>(null);
  const live = useRef(false);
  const cancelled = useRef(false);
  const last = useRef<{ bytes: Uint8Array; durationMs: number } | null>(null);
  const subsRef = useRef<Array<{ remove(): void }>>([]);
  const settle = useRef<(() => void) | null>(null);

  const detach = () => { for (const s of subsRef.current) s.remove(); subsRef.current = []; };
  useEffect(() => () => { detach(); if (live.current) { try { cb.current.speech?.abort(); } catch { /* ended */ } } dropFile(uri.current); }, []);

  const fail = (e: unknown) => {
    const w = voiceErrorWords(e);
    const keep = (w.kind === 'unreachable' || w.kind === 'failed' || w.kind === 'mac') && last.current !== null;
    if (!keep) last.current = null;
    setSt((s) => ({ ...s, phase: 'error', holding: false, cancelArmed: false, error: w.text, canRetry: keep }));
  };

  const viaMac = async (note: { bytes: Uint8Array; durationMs: number }) => {
    setSt((s) => ({ ...s, phase: 'working', where: 'mac', holding: false, cancelArmed: false, error: null }));
    try {
      const ready = await cb.current.macReady();
      // The iPhone already heard nothing; a Mac that cannot help either leaves "no speech heard" as the honest answer.
      if (!ready.ready) { last.current = null; setSt((s) => ({ ...s, phase: 'error', error: E.noSpeech, canRetry: false })); return; }
      const { text } = await sendVoiceNote(cb.current.call, { bytes: note.bytes, mime: 'audio/wav', durationMs: note.durationMs, lang: cb.current.lang });
      if (cancelled.current) return;
      last.current = null;
      setSt(IDLE);
      cb.current.onText(text);
    } catch (e) {
      if (!cancelled.current) fail(e);
    }
  };

  /** The session ended (Done, release, 5 minutes, or the recognizer stopped on its own). */
  const ended = async (code: string | null) => {
    live.current = false;
    detach();
    settle.current?.();
    settle.current = null;
    const file = uri.current;
    uri.current = null;
    const durationMs = now() - began.current;
    if (cancelled.current) { dropFile(file); return; }
    if (code === 'not-allowed') { dropFile(file); fail(Object.assign(new Error('denied'), { name: 'PermissionDenied' })); return; }
    const said = heard.current.trim();
    if (said) { dropFile(file); setSt(IDLE); cb.current.onText(said); return; }
    if (durationMs < VOICE_NOTES.minMs) { dropFile(file); setSt(IDLE); return; }
    if (!file) { setSt((s) => ({ ...s, phase: 'error', holding: false, error: E.noSpeech, canRetry: false })); return; }
    // The iPhone wrote nothing down: let the Mac try the same recording.
    let bytes: Uint8Array;
    try {
      const f = await (cb.current.read ?? readFile)(file);
      bytes = f.bytes;
      f.remove();
    } catch { dropFile(file); setSt((s) => ({ ...s, phase: 'error', error: E.failed, canRetry: false })); return; }
    last.current = { bytes, durationMs };
    await viaMac(last.current);
  };

  const begin = useCallback(async (holding: boolean) => {
    if (live.current || st.phase === 'working') return;
    const speech = cb.current.speech;
    cancelled.current = false;
    heard.current = '';
    last.current = null;
    setSt({ ...IDLE, phase: 'recording', holding, where: 'phone' });
    if (!speech) {
      // No speech module in this build: nothing to record with here.
      setSt((s) => ({ ...s, phase: 'error', holding: false, error: E.micMissing, canRetry: false }));
      return;
    }
    try {
      const perm = await speech.requestPermissionsAsync();
      if (!perm.granted) { fail(Object.assign(new Error('denied'), { name: 'PermissionDenied' })); return; }
      const onDevice = speech.supportsOnDeviceRecognition();
      let code: string | null = null;
      subsRef.current = [
        speech.addListener('result', ((e: { results?: Array<{ transcript?: string }> }) => { const t = e.results?.[0]?.transcript; if (typeof t === 'string') heard.current = t; }) as (e: never) => void),
        speech.addListener('volumechange', ((e: { value: number }) => setSt((s) => (s.phase === 'recording' ? { ...s, levels: [...s.levels, levelOf(e.value)].slice(-LEVEL_BARS) } : s))) as (e: never) => void),
        speech.addListener('audiostart', ((e: { uri: string | null }) => { if (e.uri) uri.current = e.uri; }) as (e: never) => void),
        speech.addListener('audioend', ((e: { uri: string | null }) => { if (e.uri) uri.current = e.uri; }) as (e: never) => void),
        speech.addListener('error', ((e: { error: string }) => { code = e.error; }) as (e: never) => void),
        speech.addListener('end', (() => { void ended(code); }) as (e: never) => void),
      ];
      live.current = true;
      began.current = now();
      speech.start({
        lang: cb.current.lang ?? 'en-US', interimResults: true, continuous: true, addsPunctuation: true,
        // On the iPhone when it can (free, private, offline); otherwise Apple's own service, with the Mac as the fallback.
        requiresOnDeviceRecognition: onDevice,
        recordingOptions: { persist: true, outputEncoding: 'pcmFormatInt16', outputSampleRate: 16000 },
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth'], mode: 'measurement' },
      });
    } catch (e) {
      live.current = false;
      detach();
      fail(e);
    }
  }, [st.phase]);

  const finish = useCallback(() => {
    if (!live.current) return;
    setSt((s) => ({ ...s, phase: 'working', holding: false, cancelArmed: false }));
    try { cb.current.speech?.stop(); } catch { void ended(null); }
  }, []);

  const cancel = useCallback(() => {
    cancelled.current = true;
    last.current = null;
    if (live.current) { try { cb.current.speech?.abort(); } catch { /* ended */ } }
    // The aborted session's own end event is not waited for: its listeners go now, and its WAV copy is deleted.
    live.current = false;
    detach();
    dropFile(uri.current);
    uri.current = null;
    setSt(IDLE);
  }, []);

  // Clock and the 5-minute stop.
  useEffect(() => {
    if (st.phase !== 'recording') return undefined;
    const t = setInterval(() => {
      if (!live.current) return;
      const ms = now() - began.current;
      if (ms >= VOICE_NOTES.maxSeconds * 1000) { finish(); return; }
      setSt((s) => (s.phase === 'recording' ? { ...s, ms } : s));
    }, 200);
    return () => clearInterval(t);
  }, [st.phase, finish]);

  return {
    st, begin, finish, cancel,
    arm: (armed: boolean) => setSt((s) => (s.holding && s.cancelArmed !== armed ? { ...s, cancelArmed: armed } : s)),
    /** A short press: keep recording until Done (tap mode). */
    tapped: () => setSt((s) => (s.holding ? { ...s, holding: false, cancelArmed: false } : s)),
    retry: () => { if (last.current) { cancelled.current = false; void viaMac(last.current); } },
    dismiss: () => { last.current = null; setSt(IDLE); },
  };
}

export type VoiceNote = ReturnType<typeof useVoiceNote>;
