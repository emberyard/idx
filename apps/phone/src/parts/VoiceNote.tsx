import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { VOICE_NOTES, voiceClock, type VoicePhase } from '@idx/protocol/config-voice';
import { sendVoiceNote, voiceErrorWords, type VoiceCall } from '@idx/phone-core';
import { Button, IconButton, Loader } from '../kit';
import { Icon } from './icons';

/**
 * IDX-1247: voice notes in the phone web app. Record with the browser (MediaRecorder; Safari makes AAC in MP4), send the note to
 * the Mac in pieces over the paired socket, and put the text in the message box. Tap the mic to start and Done to stop, or hold
 * it, talk, and let go (slide left to cancel). The text is never sent on its own unless "Send voice notes straight away" is on.
 */

const V = VOICE_NOTES.copy;
const SEND_KEY = 'idx.phone.voiceSend';
/** A press shorter than this is a tap (record until Done); longer is hold-to-talk (let go to finish). */
const HOLD_MS = 300;
/** Sliding this far left while holding cancels on release. */
const CANCEL_PX = 72;
/** Bars in the level meter. */
export const LEVEL_BARS = 24;

export function readSendStraightAway(): boolean {
  try { return window.localStorage.getItem(SEND_KEY) === '1'; } catch { return false; }
}
export function writeSendStraightAway(on: boolean): void {
  try { if (on) window.localStorage.setItem(SEND_KEY, '1'); else window.localStorage.removeItem(SEND_KEY); } catch { /* private mode */ }
}

/** The recorder the browser has (injected in tests). */
export interface Recording { stop(): Promise<{ bytes: Uint8Array; mime: string }>; cancel(): void; level(): number }
export type StartRecording = () => Promise<Recording>;

const pickMime = (): string | undefined => {
  const MR = (globalThis as { MediaRecorder?: { isTypeSupported?: (t: string) => boolean } }).MediaRecorder;
  for (const t of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg']) if (MR?.isTypeSupported?.(t)) return t;
  return undefined;
};

export const canRecord = (): boolean =>
  typeof window !== 'undefined' && typeof (window as { MediaRecorder?: unknown }).MediaRecorder === 'function' && !!navigator.mediaDevices?.getUserMedia;

/** MediaRecorder + an analyser for the level meter. Every track is stopped on stop or cancel (the iOS mic light goes off). */
export const browserRecording: StartRecording = async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const mime = pickMime();
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: VOICE_NOTES.bitsPerSecond });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  try {
    const AC = (window as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) { ctx = new AC(); analyser = ctx.createAnalyser(); analyser.fftSize = 512; ctx.createMediaStreamSource(stream).connect(analyser); }
  } catch { ctx = null; analyser = null; }
  const buf = new Uint8Array(512);
  const release = () => { for (const t of stream.getTracks()) t.stop(); void ctx?.close().catch(() => undefined); };
  rec.start(1000);
  return {
    level() {
      if (!analyser) return 0;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
      return Math.min(1, Math.sqrt(sum / buf.length) * 4);
    },
    stop: () => new Promise((resolve, reject) => {
      rec.onstop = () => {
        release();
        const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/mp4' });
        blob.arrayBuffer().then((b) => resolve({ bytes: new Uint8Array(b), mime: blob.type }), reject);
      };
      try { rec.stop(); } catch (e) { release(); reject(e); }
    }),
    cancel() { try { rec.onstop = null; rec.stop(); } catch { /* already stopped */ } release(); },
  };
};

export interface VoiceNoteState {
  phase: VoicePhase;
  ms: number;
  levels: number[];
  /** Holding the mic: release finishes; `cancelArmed` = slid far enough left that release cancels. */
  holding: boolean;
  cancelArmed: boolean;
  error: string | null;
  canRetry: boolean;
}

/**
 * The recorder's state machine: idle → recording → working → idle (text delivered) or error. `ask` checks the Mac before the mic
 * opens (so nobody talks for a minute into a note the Mac cannot read); `call` sends the pieces.
 */
export function useVoiceNote(o: { call: VoiceCall; ask: () => Promise<{ ready: boolean; message?: string | undefined }>; onText: (text: string) => void; start?: StartRecording | undefined; lang?: string | undefined; now?: (() => number) | undefined }) {
  const start = o.start ?? browserRecording;
  const now = o.now ?? (() => Date.now());
  const [st, setSt] = useState<VoiceNoteState>({ phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false, error: null, canRetry: false });
  const rec = useRef<Recording | null>(null);
  const began = useRef(0);
  const pressAt = useRef(0);
  const pressX = useRef(0);
  const last = useRef<{ bytes: Uint8Array; mime: string; durationMs: number } | null>(null);
  const run = useRef(0);
  const cb = useRef(o);
  cb.current = o;

  const send = useCallback(async (note: { bytes: Uint8Array; mime: string; durationMs: number }) => {
    const id = ++run.current;
    setSt((s) => ({ ...s, phase: 'working', holding: false, cancelArmed: false, error: null }));
    try {
      const { text } = await sendVoiceNote(cb.current.call, { ...note, lang: cb.current.lang });
      if (id !== run.current) return;
      last.current = null;
      setSt({ phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false, error: null, canRetry: false });
      cb.current.onText(text);
    } catch (e) {
      if (id !== run.current) return;
      const w = voiceErrorWords(e, { web: true });
      const keep = w.kind === 'unreachable' || w.kind === 'failed' || w.kind === 'mac';
      if (!keep) last.current = null;
      setSt((s) => ({ ...s, phase: 'error', error: w.text, canRetry: keep }));
    }
  }, []);

  const finish = useCallback(async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    const durationMs = now() - began.current;
    if (durationMs < VOICE_NOTES.minMs) { r.cancel(); setSt((s) => ({ ...s, phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false })); return; }
    try {
      const out = await r.stop();
      last.current = { ...out, durationMs };
      await send(last.current);
    } catch (e) {
      setSt((s) => ({ ...s, phase: 'error', error: voiceErrorWords(e, { web: true }).text, canRetry: false }));
    }
  }, [send]);

  const cancel = useCallback(() => {
    run.current += 1;
    rec.current?.cancel();
    rec.current = null;
    last.current = null;
    setSt({ phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false, error: null, canRetry: false });
  }, []);

  const begin = useCallback(async (holding: boolean) => {
    if (rec.current) return;
    setSt({ phase: 'recording', ms: 0, levels: [], holding, cancelArmed: false, error: null, canRetry: false });
    try {
      const ready = await cb.current.ask();
      if (!ready.ready) { setSt((s) => ({ ...s, phase: 'error', holding: false, error: ready.message ?? V.errors.failed, canRetry: false })); return; }
      const r = await start();
      rec.current = r;
      began.current = now();
    } catch (e) {
      setSt((s) => ({ ...s, phase: 'error', holding: false, error: voiceErrorWords(e, { web: true }).text, canRetry: false }));
    }
  }, [start]);

  // Clock, level meter and the 5-minute stop, while recording.
  useEffect(() => {
    if (st.phase !== 'recording') return undefined;
    const t = setInterval(() => {
      const r = rec.current;
      if (!r) return;
      const ms = now() - began.current;
      if (ms >= VOICE_NOTES.maxSeconds * 1000) { void finish(); return; }
      setSt((s) => (s.phase === 'recording' ? { ...s, ms, levels: [...s.levels, r.level()].slice(-LEVEL_BARS) } : s));
    }, 100);
    return () => clearInterval(t);
  }, [st.phase, finish]);
  // Leaving the chat never leaves the mic open.
  useEffect(() => () => { rec.current?.cancel(); rec.current = null; }, []);

  const mic = {
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (st.phase === 'working') return;
      pressAt.current = now();
      pressX.current = e.clientX;
      if (st.phase === 'recording' && !st.holding) { void finish(); pressAt.current = 0; return; }
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
      void begin(true);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!st.holding || pressAt.current === 0) return;
      const armed = pressX.current - e.clientX > CANCEL_PX;
      if (armed !== st.cancelArmed) setSt((s) => ({ ...s, cancelArmed: armed }));
    },
    onPointerUp: () => {
      if (pressAt.current === 0) return;
      const held = now() - pressAt.current >= HOLD_MS;
      pressAt.current = 0;
      if (!held) { setSt((s) => ({ ...s, holding: false })); return; }
      if (st.cancelArmed) cancel(); else void finish();
    },
    onPointerCancel: () => { if (pressAt.current !== 0) { pressAt.current = 0; cancel(); } },
  };

  return { st, mic, finish, cancel, retry: () => { if (last.current) void send(last.current); }, dismiss: () => { last.current = null; setSt({ phase: 'idle', ms: 0, levels: [], holding: false, cancelArmed: false, error: null, canRetry: false }); } };
}

export type VoiceNote = ReturnType<typeof useVoiceNote>;

/** The mic button in the message box's action row. */
export function VoiceMic({ v }: { v: VoiceNote }) {
  const hot = v.st.phase === 'recording';
  return (
    <IconButton round="quiet" className={`voice-mic${hot ? ' is-hot' : ''}`} data-testid="voice-mic" aria-pressed={hot}
      aria-label={hot ? V.stop : V.record} title={V.record} disabled={v.st.phase === 'working'}
      onPointerDown={v.mic.onPointerDown} onPointerMove={v.mic.onPointerMove} onPointerUp={v.mic.onPointerUp} onPointerCancel={v.mic.onPointerCancel}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (hot) void v.finish(); else v.mic.onPointerDown({ clientX: 0, pointerId: 0, currentTarget: e.currentTarget } as unknown as ReactPointerEvent<HTMLButtonElement>); } }}
      onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') v.mic.onPointerUp(); }}>
      <Icon name="mic" />
    </IconButton>
  );
}

/** The live lane above the text box: recording (clock, level, Cancel, Done), working, or a plain-words error. */
export function VoiceLane({ v }: { v: VoiceNote }) {
  const { st } = v;
  if (st.phase === 'idle') return null;
  if (st.phase === 'working') {
    return (
      <div className="voice-lane" data-testid="voice-lane" data-phase="working" role="status">
        <Loader /><span className="voice-lane-text">{V.working}</span>
        <Button variant="quiet" small data-testid="voice-cancel" onClick={v.cancel}>{V.cancel}</Button>
      </div>
    );
  }
  if (st.phase === 'error') {
    return (
      <div className="voice-lane is-error" data-testid="voice-lane" data-phase="error" role="alert">
        <span className="voice-lane-text">{st.error}</span>
        <span className="voice-lane-actions">
          {st.canRetry ? <Button variant="quiet" small data-testid="voice-retry" onClick={v.retry}>{V.tryAgain}</Button> : null}
          <Button variant="quiet" small data-testid="voice-dismiss" onClick={v.dismiss}>{V.dismiss}</Button>
        </span>
      </div>
    );
  }
  const bars = Array.from({ length: LEVEL_BARS }, (_, i) => st.levels[st.levels.length - LEVEL_BARS + i] ?? 0);
  return (
    <div className={`voice-lane${st.cancelArmed ? ' is-cancel' : ''}`} data-testid="voice-lane" data-phase="recording">
      <span className="voice-dot" aria-hidden />
      <span className="voice-clock" role="timer" aria-label={`${V.recording} ${voiceClock(st.ms)}`} data-testid="voice-clock">{voiceClock(st.ms)}</span>
      <span className="voice-level" aria-hidden data-testid="voice-level">
        {bars.map((l, i) => <i key={i} style={{ transform: `scaleY(${Math.max(0.12, Math.min(1, l)).toFixed(2)})` }} />)}
      </span>
      {st.holding
        ? <span className="voice-lane-hint" data-testid="voice-hint">{st.cancelArmed ? V.slideCancel : V.holdHint}</span>
        : (
          <span className="voice-lane-actions">
            <Button variant="quiet" small data-testid="voice-cancel" onClick={v.cancel}>{V.cancel}</Button>
            <Button variant="primary" small data-testid="voice-done" onClick={() => { void v.finish(); }}>{V.stop}</Button>
          </span>
        )}
    </div>
  );
}
