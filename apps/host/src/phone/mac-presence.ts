import { PHONE_REMOTE } from '@idx/protocol/config';

/** Desktop main's presence sample (`time.presence`): ms since the last keyboard or pointer input, screen locked, Mac asleep. */
export interface PresenceSample { idleMs: number; locked: boolean; asleep: boolean; appFocused?: boolean | undefined }

const Q = PHONE_REMOTE.quiet;

/**
 * IDX-674 P0: is the person at this Mac right now? Fed by the same presence samples the time ledger reads (desktop main sends one
 * every 15 s and on lock, sleep and focus changes), so it works whether or not the time ledger records. At the Mac = a fresh sample,
 * input within `PHONE_REMOTE.quiet.idleMs`, not locked, not asleep. No sample yet, or a stale one, = not at the Mac (alerts go out).
 * `onChange` fires when that flips, also from a timer (idle grows past the limit, samples stop arriving).
 */
export class MacPresence {
  private last: { sample: PresenceSample; at: number } | null = null;
  private was = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<(atMac: boolean) => void>();

  constructor(private readonly now: () => number) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.check(); }, Q.checkMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  report(sample: PresenceSample): void {
    this.last = { sample, at: this.now() };
    this.check();
  }

  atMac(): boolean {
    const l = this.last;
    if (!l) return false;
    const age = this.now() - l.at;
    if (age > Q.staleMs) return false;
    return !l.sample.locked && !l.sample.asleep && l.sample.idleMs + age < Q.idleMs;
  }

  /** ticket 1936: the person used this Mac (keyboard or pointer) after `ts`, by the newest sample. */
  usedSince(ts: number): boolean {
    const l = this.last;
    return l !== null && !l.sample.locked && !l.sample.asleep && l.at - l.sample.idleMs > ts;
  }

  /** IDX-957: the IDX window is in front right now (a fresh sample says so). Emails about chats stay quiet then. */
  appFocused(): boolean {
    const l = this.last;
    if (!l || this.now() - l.at > Q.staleMs) return false;
    return l.sample.appFocused === true && !l.sample.locked && !l.sample.asleep;
  }

  /** IDX-1356: the Mac app is running (desktop main reported within `withinMs`; it reports every 15 s while open). */
  appRunning(withinMs: number): boolean {
    const l = this.last;
    return l !== null && this.now() - l.at <= withinMs;
  }

  onChange(l: (atMac: boolean) => void): () => void {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }

  /** Re-evaluate now (the timer, a new sample, tests). */
  check(): void {
    const now = this.atMac();
    if (now === this.was) return;
    this.was = now;
    for (const l of this.listeners) { try { l(now); } catch { /* a listener never stops the others */ } }
  }
}
