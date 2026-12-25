import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { File } from 'expo-file-system';
import { VOICE_NOTES, type VoicePhase } from '@idx/protocol/config-voice';
import { voiceHints } from '@idx/protocol/voice-words';
import { sendVoiceNote, voiceErrorWords, type VoiceCall } from '@idx/phone-core';
import { flushDrafts } from '../drafts';
import { dropKept, fileSafe, openStoreOf, readKept, readKeptBytes, writeKept, writeKeptBytes } from '../phoneStore';
import { useApp } from '../store';

/**
 * IDX-1247: voice notes in the iPhone app. Apple's speech recognition (expo-speech-recognition, SFSpeechRecognizer) runs ON the
 * iPhone when the language supports it: free, private, offline. The same session keeps a 16 kHz WAV copy of the note; when the
 * iPhone heard nothing it could write down (or cannot recognise this language on the device), that copy goes to the Mac, which
 * turns it into text (`voice.transcribe`). The WAV file is deleted in every case. The text lands in the message box for review.
 */

const E = VOICE_NOTES.copy.errors;
const SEND_KEY = 'idx.voiceSend';
const ENGINE_KEY = 'idx.voiceEngine';
/** How long the "who wrote it down" line stays under the box. */
const WROTE_MS = 8000;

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
  // IDX-1285: the engine choice is no longer offered; voice goes through the Mac's speech key, so a stored 'phone' choice is ignored.
}
export const sendStraightAway = (): boolean => sendNow;
export function setSendStraightAway(on: boolean): void {
  sendNow = on;
  for (const fn of subs) fn();
  void (on ? SecureStore.setItemAsync(SEND_KEY, '1') : SecureStore.deleteItemAsync(SEND_KEY)).catch(() => undefined);
}
// ---- Which engine writes the note down (this iPhone only). Unset = the Mac when it reports a ready engine, else this iPhone. -----
export type VoiceEngine = 'phone' | 'mac';
let engine: VoiceEngine | null = null;
const engineSubs = new Set<() => void>();
export const getVoiceEngine = (): VoiceEngine | null => engine;
export function setVoiceEngine(next: VoiceEngine): void {
  engine = next;
  for (const fn of engineSubs) fn();
  void SecureStore.setItemAsync(ENGINE_KEY, next).catch(() => undefined);
}
/** Tests only: back to "unset". */
export const __resetEngine = (): void => { engine = null; };
export function useVoiceEngine(): VoiceEngine | null {
  const [v, setV] = useState(engine);
  useEffect(() => { const fn = () => setV(engine); engineSubs.add(fn); return () => { engineSubs.delete(fn); }; }, []);
  return v;
}

/** Is the Mac able to write notes down (it has a speech key)? Null until it answers; the mic is hidden only on a clear "no key". */
export function useMacVoice(status: () => Promise<{ ready: boolean; reason?: string | null | undefined }>): boolean | null {
  const [v, setV] = useState<boolean | null>(null);
  const ask = useRef(status);
  ask.current = status;
  useEffect(() => {
    let alive = true;
    ask.current().then((r) => { if (alive) setV(r.ready || r.reason !== 'noEngine'); }, () => undefined);
    return () => { alive = false; };
  }, []);
  return v;
}

/** The phone's languages in the order the person set them (iOS Settings ▸ Language & Region), as BCP-47 tags, at most four. */
export function localeList(): string[] {
  const raw: unknown[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NativeModules } = require('react-native') as { NativeModules: { SettingsManager?: { settings?: { AppleLanguages?: unknown[]; AppleLocale?: string } } } };
    const s = NativeModules.SettingsManager?.settings;
    if (Array.isArray(s?.AppleLanguages)) raw.push(...s.AppleLanguages);
    else if (typeof s?.AppleLocale === 'string') raw.push(s.AppleLocale);
  } catch { /* falls back below */ }
  try { raw.push(Intl.DateTimeFormat().resolvedOptions().locale); } catch { /* none */ }
  const out: string[] = [];
  for (const r of raw) {
    const tag = typeof r === 'string' ? r.replace(/_/g, '-') : '';
    if (/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 4);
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
  /** Ticket 2013: what the iPhone has heard so far, while recording. */
  heard: string;
  holding: boolean;
  cancelArmed: boolean;
  error: string | null;
  canRetry: boolean;
  /** Where the text is being made: on this iPhone, or on the Mac. */
  where: 'phone' | 'mac' | null;
  /** IDX-1113: who wrote the last note down (one muted line under the box, then it fades). */
  wrote: 'phone' | 'mac' | null;
  /** Why the Mac could not write the note down when this iPhone did instead (plain words), else null. */
  why: string | null;
}
const IDLE: VoiceState = { phase: 'idle', ms: 0, levels: [], heard: '', holding: false, cancelArmed: false, error: null, canRetry: false, where: null, wrote: null, why: null };
/** Simulator fixture shots only (src/shots.tsx): the state the next message box starts in. Microphone input cannot be simulated. */
let preview: VoiceState | null = null;
export function previewVoice(s: Partial<VoiceState> | null): void { preview = s ? { ...IDLE, ...s } : null; }
export const LEVEL_BARS = 28;
/** One step of smoothing: the new reading pulls the bar part of the way, so the meter breathes instead of jittering. */
export const smooth = (prev: number | undefined, next: number): number => (prev === undefined ? next : prev * 0.45 + next * 0.55);
/** expo-speech-recognition's volume is -2 … 10 (below 0 is silence). */
export const levelOf = (v: number): number => Math.max(0, Math.min(1, v / 10));

/**
 * Ticket 1899: a recording that is not written down yet waits, by chat, so Back does not lose it. Ticket 2013: it is on this phone's disk too
 * (the paired Mac's own folder), so closing the app does not lose it. It is deleted once it is written down or thrown away.
 */
type Kept = { note: { bytes: Uint8Array; durationMs: number }; error: string };
/** What the disk could not take. */
const held = new Map<string, Kept>();
useApp.subscribe((s, prev) => { if (s.conn === 'unpaired' && prev.conn !== 'unpaired') held.clear(); });
const soundFile = (key: string): string => `voice/${fileSafe(key)}.wav`;
const factsFile = (key: string): string => `voice/${fileSafe(key)}.json`;
const heldKey = (key: string): string => `${openStoreOf() ?? ''}|${key}`;
function keepNote(key: string, k: Kept): void {
  try {
    writeKeptBytes(soundFile(key), k.note.bytes);
    writeKept(factsFile(key), JSON.stringify({ durationMs: k.note.durationMs, error: k.error }));
    held.delete(heldKey(key));
  } catch { held.set(heldKey(key), k); }
}
function keptNote(key: string): Kept | undefined {
  const here = held.get(heldKey(key));
  if (here) return here;
  try {
    const facts = JSON.parse(readKept(factsFile(key)) ?? 'null') as { durationMs?: unknown; error?: unknown } | null;
    const bytes = facts ? readKeptBytes(soundFile(key)) : null;
    return facts && bytes && typeof facts.durationMs === 'number' && typeof facts.error === 'string' ? { note: { bytes, durationMs: facts.durationMs }, error: facts.error } : undefined;
  } catch { return undefined; }
}
function dropNote(key: string): void {
  held.delete(heldKey(key));
  dropKept(factsFile(key));
  dropKept(`${factsFile(key)}.tmp`);
  dropKept(soundFile(key));
  dropKept(`${soundFile(key)}.tmp`);
}

/** A note still being written down, by `keep`: its screen may be gone, with another one open on the same place. */
const writing = new Set<string>();
const writingSubs = new Set<() => void>();
function setWriting(key: string | undefined, on: boolean): void {
  if (!key || writing.has(key) === on) return;
  if (on) writing.add(key); else writing.delete(key);
  for (const fn of writingSubs) fn();
}
const onWriting = (fn: () => void) => { writingSubs.add(fn); return () => { writingSubs.delete(fn); }; };
export const useWriting = (key: string): boolean => useSyncExternalStore(onWriting, () => writing.has(key));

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
  /** `left` = the screen that recorded is gone: the words are kept, never sent. */ onText: (text: string, left: boolean) => void;
  /** Where a failed recording waits (the chat's id), so it is still there when the screen is opened again. */ keep?: string | undefined; lang?: string | undefined; now?: (() => number) | undefined; read?: ReadFile | undefined;
}) {
  const now = o.now ?? (() => Date.now());
  const [waiting] = useState(() => (o.keep && !writing.has(o.keep) ? keptNote(o.keep) : undefined));
  const [st, setSt] = useState<VoiceState>(() => preview ?? (waiting ? { ...IDLE, phase: 'error', error: waiting.error, canRetry: true } : IDLE));
  const cb = useRef(o);
  cb.current = o;
  const began = useRef(0);
  const heard = useRef('');
  const uri = useRef<string | null>(null);
  const live = useRef(false);
  const cancelled = useRef(false);
  const last = useRef<{ bytes: Uint8Array; durationMs: number } | null>(waiting?.note ?? null);
  const starting = useRef(false);
  const gone = useRef(false);
  const forget = () => { if (cb.current.keep) dropNote(cb.current.keep); };
  /** The recording is safe on disk before anything is asked of the Mac. */
  const keep = (note: { bytes: Uint8Array; durationMs: number }, error: string = VOICE_NOTES.copy.notWritten) => { last.current = note; if (cb.current.keep) keepNote(cb.current.keep, { note, error }); };
  const subsRef = useRef<Array<{ remove(): void }>>([]);
  const settle = useRef<(() => void) | null>(null);

  const detach = () => { for (const s of subsRef.current) s.remove(); subsRef.current = []; };
  const fail = (e: unknown) => {
    const w = voiceErrorWords(e);
    const again = (w.kind === 'unreachable' || w.kind === 'failed' || w.kind === 'mac') && last.current !== null;
    // Any other failure leaves the copy on disk: only a written note or the person's own Dismiss removes it.
    if (again) keep(last.current!, w.text);
    else last.current = null;
    setSt((s) => ({ ...s, phase: 'error', holding: false, cancelArmed: false, error: w.text, canRetry: again }));
  };

  const wroteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (wroteTimer.current) clearTimeout(wroteTimer.current); }, []);
  /** The note's text is ready: it goes into the box, and one muted line says who wrote it down (it fades after a few seconds). */
  const wrote = (text: string, who: 'phone' | 'mac', why: string | null = null) => {
    setSt({ ...IDLE, wrote: who, why });
    if (wroteTimer.current) clearTimeout(wroteTimer.current);
    wroteTimer.current = setTimeout(() => setSt((s) => (s.wrote ? { ...s, wrote: null } : s)), WROTE_MS);
    cb.current.onText(text, gone.current);
    // The words are saved before the recording goes.
    flushDrafts();
    forget();
  };
  const macCall = (note: { bytes: Uint8Array; durationMs: number }) => sendVoiceNote(cb.current.call, { bytes: note.bytes, mime: 'audio/wav', durationMs: note.durationMs, lang: cb.current.lang ?? localeList()[0], langs: localeList() });

  const viaMac = async (note: { bytes: Uint8Array; durationMs: number }) => {
    setSt((s) => ({ ...s, phase: 'working', where: 'mac', holding: false, cancelArmed: false, error: null }));
    try {
      const ready = await cb.current.macReady();
      // The iPhone already heard nothing; a Mac that cannot help either leaves "no speech heard" as the honest answer.
      if (!ready.ready) { last.current = null; forget(); setSt((s) => ({ ...s, phase: 'error', error: E.noSpeech, canRetry: false })); return; }
      const { text } = await macCall(note);
      if (cancelled.current) return;
      last.current = null;
      wrote(text, 'mac');
    } catch (e) {
      if (!cancelled.current) fail(e);
    }
  };

  /** The session ended (Done, release, 5 minutes, or the recognizer stopped on its own). */
  const ended = async (code: string | null) => {
    const key = cb.current.keep;
    setWriting(key, true);
    try { await writeDown(code); } finally { setWriting(key, false); }
  };
  const writeDown = async (code: string | null) => {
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
    // IDX-1113: the Mac writes the note down when the person chose it, or by default when the Mac reports a ready engine; this iPhone's own
    // result is kept as the fallback. "This iPhone" keeps the old order: Apple first, the Mac only when the iPhone heard nothing.
    const pref = getVoiceEngine();
    const long = durationMs >= VOICE_NOTES.minMs;
    let bytes: Uint8Array | null = null;
    if (file && long && (pref !== 'phone' || !said)) {
      try { const f = await (cb.current.read ?? readFile)(file); bytes = f.bytes; f.remove(); } catch { dropFile(file); bytes = null; if (!said) { setSt((s) => ({ ...s, phase: 'error', error: E.failed, canRetry: false })); return; } }
    } else dropFile(file);
    if (bytes && pref !== 'phone') {
      setSt((s) => ({ ...s, phase: 'working', where: 'mac', holding: false, cancelArmed: false, error: null }));
      let ready = false;
      let notReady: string | null = null;
      try { const r = await cb.current.macReady(); ready = r.ready; notReady = r.message ?? null; } catch { ready = false; }
      if (cancelled.current) return;
      if (ready) {
        const note = { bytes, durationMs };
        keep(note);
        try {
          const { text } = await macCall(note);
          if (cancelled.current) return;
          last.current = null;
          wrote(text, 'mac');
        } catch (e) {
          if (cancelled.current) return;
          if (said) { last.current = null; wrote(said, 'phone', voiceErrorWords(e).text); } else fail(e);
        }
        return;
      }
      if (said) { wrote(said, 'phone', notReady); return; }
    }
    if (said) { wrote(said, 'phone'); return; }
    // It never began (another app holds the microphone, no input): said, or a tap on the mic looks like it does nothing.
    if (!long) { setSt(code && code !== 'aborted' && code !== 'no-speech' ? { ...IDLE, phase: 'error', error: E.failed } : IDLE); return; }
    if (!bytes) { setSt((s) => ({ ...s, phase: 'error', holding: false, error: E.noSpeech, canRetry: false })); return; }
    // Nothing was written down on the iPhone: let the Mac try the same recording.
    keep({ bytes, durationMs });
    await viaMac({ bytes, durationMs });
  };

  // Back while recording: the note is finished and its words go to the draft. Before recording began, nothing starts.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (starting.current) { cancelled.current = true; return; }
      if (live.current) { setWriting(cb.current.keep, true); try { cb.current.speech?.stop(); } catch { void ended(null); } }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = useCallback(async (holding: boolean) => {
    if (live.current || starting.current || st.phase === 'working') return;
    const speech = cb.current.speech;
    cancelled.current = false;
    heard.current = '';
    last.current = null;
    forget();
    setSt({ ...IDLE, phase: 'recording', holding, where: 'phone' });
    if (!speech) {
      // No speech module in this build: nothing to record with here.
      setSt((s) => ({ ...s, phase: 'error', holding: false, error: E.micMissing, canRetry: false }));
      return;
    }
    starting.current = true;
    try {
      const perm = await speech.requestPermissionsAsync();
      // Cancel or Back while the question was up.
      if (cancelled.current) return;
      if (!perm.granted) { fail(Object.assign(new Error('denied'), { name: 'PermissionDenied' })); return; }
      const onDevice = speech.supportsOnDeviceRecognition();
      let code: string | null = null;
      subsRef.current = [
        speech.addListener('result', ((e: { results?: Array<{ transcript?: string }> }) => { const t = e.results?.[0]?.transcript; if (typeof t === 'string') { heard.current = t; setSt((s) => (s.phase === 'recording' ? { ...s, heard: t } : s)); } }) as (e: never) => void),
        speech.addListener('volumechange', ((e: { value: number }) => setSt((s) => (s.phase === 'recording' ? { ...s, levels: [...s.levels, smooth(s.levels[s.levels.length - 1], levelOf(e.value))].slice(-LEVEL_BARS) } : s))) as (e: never) => void),
        speech.addListener('audiostart', ((e: { uri: string | null }) => { if (e.uri) uri.current = e.uri; }) as (e: never) => void),
        speech.addListener('audioend', ((e: { uri: string | null }) => { if (e.uri) uri.current = e.uri; }) as (e: never) => void),
        speech.addListener('error', ((e: { error: string }) => { code = e.error; }) as (e: never) => void),
        speech.addListener('end', (() => { void ended(code); }) as (e: never) => void),
      ];
      live.current = true;
      began.current = now();
      speech.start({
        lang: cb.current.lang ?? localeList()[0] ?? 'en-US', interimResults: true, continuous: true, addsPunctuation: true,
        // On the iPhone when it can (free, private, offline); otherwise Apple's own service, with the Mac as the fallback.
        requiresOnDeviceRecognition: onDevice,
        // Project names as hints, only when the audio stays on this iPhone: they are not sent to anyone.
        ...(onDevice ? { contextualStrings: voiceHints(useApp.getState().projects) } : {}),
        recordingOptions: { persist: true, outputEncoding: 'pcmFormatInt16', outputSampleRate: 16000 },
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth'], mode: 'measurement' },
      });
    } catch (e) {
      live.current = false;
      detach();
      fail(e);
    } finally {
      starting.current = false;
    }
  }, [st.phase]);

  const finish = useCallback(() => {
    // Let go before recording began (the permission question took the finger): go on as after a tap, with Cancel and Done.
    if (starting.current) { setSt((s) => (s.phase === 'recording' ? { ...s, holding: false, cancelArmed: false } : s)); return; }
    if (!live.current) return;
    setSt((s) => ({ ...s, phase: 'working', holding: false, cancelArmed: false }));
    try { cb.current.speech?.stop(); } catch { void ended(null); }
  }, []);

  const cancel = useCallback(() => {
    cancelled.current = true;
    last.current = null;
    forget();
    setWriting(cb.current.keep, false);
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
    retry: () => {
      if (!last.current) return;
      const key = cb.current.keep;
      cancelled.current = false;
      setWriting(key, true);
      void viaMac(last.current).finally(() => setWriting(key, false));
    },
    dismiss: () => { last.current = null; forget(); setSt(IDLE); },
    clearWrote: () => setSt((s) => (s.wrote ? { ...s, wrote: null } : s)),
  };
}

export type VoiceNote = ReturnType<typeof useVoiceNote>;
