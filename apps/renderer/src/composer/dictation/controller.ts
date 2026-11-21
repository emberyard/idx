import { DICTATION, VOICE_NOTES, insertDictation as insertAt, type DictationReason } from '@idx/protocol/config-voice';
import type { Recording } from './recorder';

/**
 * Dictation in the message box: one small state machine shared by every box (the chat box, the new-chat box, the edit box).
 *
 *   idle ─start→ starting ─mic open→ recording ─stop / limit→ working ─text→ done ─(a moment)→ idle
 *                   │                    │                        │
 *                   └────── error ◄──────┴──── cancel → idle ◄────┘
 *
 * Nothing here touches the DOM or the network: the recorder, the permission check, the transcriber and the box are all passed in,
 * so tests drive it with fakes. Only one box can record at a time (there is one microphone).
 */

export type DictationState =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'recording'; elapsedMs: number; levels: readonly number[] }
  | { phase: 'working'; elapsedMs: number }
  | { phase: 'done'; atLimit: boolean }
  | { phase: 'error'; reason: DictationReason; text: string };

export const IDLE: DictationState = { phase: 'idle' };

export interface DictationRecorder {
  /** 0…1, the loudness right now. */
  level(): number;
  stop(): Promise<Recording>;
  cancel(): void;
}

/** What the microphone permission is before asking (`unknown` off macOS or in a browser). */
export type MicPermission = 'granted' | 'denied' | 'not-asked' | 'unknown';

export interface DictationTarget {
  /** The box's text and selection now, or null when the box is gone. */
  read(): { value: string; start: number; end: number } | null;
  /** Puts the new text in the box, the caret at `caret`, and focus back in the box. Never sends. */
  write(text: string, caret: number): void;
}

export interface DictationDeps {
  permission(): Promise<MicPermission>;
  /** Shows the system's question when it was never asked; resolves with the answer. */
  askPermission(): Promise<MicPermission>;
  open(): Promise<DictationRecorder>;
  /** Sends a recording to the Mac; resolves with the text. `signal` aborts between pieces. */
  transcribe(rec: Recording, signal: AbortSignal): Promise<string>;
  now(): number;
  every(ms: number, f: () => void): () => void;
  after(ms: number, f: () => void): () => void;
  announce?(text: string): void;
}

/** A failure turned into a reason and its sentence. */
export function reasonOf(err: unknown): DictationReason {
  const e = err as { name?: unknown; code?: unknown; data?: { reason?: unknown }; message?: unknown } | null;
  const name = e?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'micDenied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'micMissing';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'micBusy';
  const reason = e?.data?.reason;
  if (reason === 'off' || reason === 'noEngine' || reason === 'locked' || reason === 'noSpeech' || reason === 'keyRefused' || reason === 'noCredit' || reason === 'tooMany') return reason;
  if (reason === 'tooBig' || reason === 'expired' || reason === 'failed') return 'failed';
  if (err instanceof DictationError) return err.reason;
  const msg = typeof e?.message === 'string' ? e.message : '';
  if (/timed out/i.test(msg)) return 'failed';
  if (/closed|offline|socket|not connected/i.test(msg)) return 'unreachable';
  return 'failed';
}

export class DictationError extends Error {
  constructor(readonly reason: DictationReason) { super(reason); }
}

export function wordsFor(reason: DictationReason, app: string): string {
  const E = DICTATION.copy.errors;
  return reason === 'micDenied' ? E.micDenied(app) : E[reason];
}

let recordingNow: DictationController | null = null;

export class DictationController {
  private state: DictationState = IDLE;
  private readonly subs = new Set<() => void>();
  private rec: DictationRecorder | null = null;
  private startedAt = 0;
  private levels: number[] = [];
  private stopTick: (() => void) | null = null;
  private stopDone: (() => void) | null = null;
  private abort: AbortController | null = null;
  /** Bumped by cancel: a late answer from an older run is dropped. */
  private run = 0;

  constructor(private readonly deps: DictationDeps, private readonly target: DictationTarget, private readonly app: string) {}

  get(): DictationState { return this.state; }
  subscribe(f: () => void): () => void { this.subs.add(f); return () => { this.subs.delete(f); }; }

  private set(s: DictationState): void {
    this.state = s;
    for (const f of this.subs) f();
  }

  /** The mic button and the shortcut: start when idle, stop while recording; anything else is ignored. */
  toggle(): void {
    const p = this.state.phase;
    if (p === 'recording') void this.stop(false);
    else if (p === 'idle' || p === 'done' || p === 'error') void this.start();
  }

  async start(): Promise<void> {
    const p = this.state.phase;
    if (p === 'starting' || p === 'recording' || p === 'working') return;
    if (recordingNow && recordingNow !== this) recordingNow.cancel();
    this.clearDone();
    const run = ++this.run;
    this.set({ phase: 'starting' });
    try {
      let perm = await this.deps.permission();
      if (perm === 'not-asked') perm = await this.deps.askPermission();
      if (run !== this.run) return;
      if (perm === 'denied') throw new DictationError('micDenied');
      const rec = await this.deps.open();
      if (run !== this.run) { rec.cancel(); return; }
      this.rec = rec;
      recordingNow = this;
      this.startedAt = this.deps.now();
      this.levels = new Array<number>(DICTATION.bars).fill(0);
      this.set({ phase: 'recording', elapsedMs: 0, levels: this.levels });
      this.deps.announce?.(DICTATION.copy.announceStart);
      this.stopTick = this.deps.every(DICTATION.tickMs, () => this.tick());
    } catch (e) {
      if (run !== this.run) return;
      this.fail(reasonOf(e));
    }
  }

  private tick(): void {
    if (this.state.phase !== 'recording' || !this.rec) return;
    const elapsedMs = this.deps.now() - this.startedAt;
    if (elapsedMs >= VOICE_NOTES.maxDurationMs) { void this.stop(true); return; }
    this.levels = [...this.levels.slice(1), Math.max(0, Math.min(1, this.rec.level()))];
    this.set({ phase: 'recording', elapsedMs, levels: this.levels });
  }

  /** Stops recording and turns it into text. `atLimit`: the recorder hit the longest note. */
  async stop(atLimit: boolean): Promise<void> {
    if (this.state.phase !== 'recording' || !this.rec) return;
    const run = this.run;
    const rec = this.rec;
    this.rec = null;
    this.stopTick?.(); this.stopTick = null;
    if (recordingNow === this) recordingNow = null;
    const elapsedMs = this.deps.now() - this.startedAt;
    this.set({ phase: 'working', elapsedMs });
    const abort = new AbortController();
    this.abort = abort;
    try {
      const recording = await rec.stop();
      if (run !== this.run) return;
      // A tap on the mic and straight off again is a slip: nothing is sent and nothing is said.
      if (recording.durationMs < VOICE_NOTES.minMs) { this.set(IDLE); return; }
      const said = await this.deps.transcribe(recording, abort.signal);
      if (run !== this.run || abort.signal.aborted) return;
      this.insert(said);
      this.set({ phase: 'done', atLimit });
      this.deps.announce?.(atLimit ? DICTATION.copy.stoppedAtLimit : DICTATION.copy.added);
      this.stopDone = this.deps.after(atLimit ? DICTATION.doneMs * 2 : DICTATION.doneMs, () => { if (this.state.phase === 'done') this.set(IDLE); });
    } catch (e) {
      if (run !== this.run) return;
      this.fail(reasonOf(e));
    } finally {
      if (this.abort === abort) this.abort = null;
    }
  }

  /** Esc, the ✕, or another box starting: drop the recording (or the text on its way) and go back to idle. */
  cancel(): void {
    const p = this.state.phase;
    this.run += 1;
    this.stopTick?.(); this.stopTick = null;
    this.rec?.cancel(); this.rec = null;
    this.abort?.abort(); this.abort = null;
    if (recordingNow === this) recordingNow = null;
    this.clearDone();
    if (p === 'starting' || p === 'recording' || p === 'working') this.deps.announce?.(DICTATION.copy.announceCancel);
    if (p !== 'idle') this.set(IDLE);
  }

  dismiss(): void { if (this.state.phase === 'error' || this.state.phase === 'done') { this.clearDone(); this.set(IDLE); } }

  /** The box went away. */
  dispose(): void { this.cancel(); this.subs.clear(); }

  private insert(said: string): void {
    const box = this.target.read();
    if (!box) return;
    const r = insertAt(box.value, box.start, box.end, said);
    this.target.write(r.text, r.caret);
  }

  private fail(reason: DictationReason): void {
    this.stopTick?.(); this.stopTick = null;
    this.rec?.cancel(); this.rec = null;
    if (recordingNow === this) recordingNow = null;
    const text = wordsFor(reason, this.app);
    this.set({ phase: 'error', reason, text });
    this.deps.announce?.(text);
  }

  private clearDone(): void { this.stopDone?.(); this.stopDone = null; }
}

