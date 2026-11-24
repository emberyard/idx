import { UNITS } from '@idx/protocol/config';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import type { Log } from '../log';

/** The slice of Electron's powerMonitor this needs (an EventEmitter-like fake in tests). */
export interface PresencePower {
  getSystemIdleTime(): number;
  getSystemIdleState(idleThreshold: number): 'active' | 'idle' | 'locked' | 'unknown';
  on(event: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume' | 'user-did-become-active' | 'user-did-resign-active', cb: () => void): unknown;
  removeListener(event: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume' | 'user-did-become-active' | 'user-did-resign-active', cb: () => void): void;
}

export interface PresenceSample { idleMs: number; locked: boolean; asleep: boolean; appFocused: boolean }

export interface PresenceDeps {
  power: PresencePower;
  /** An IDX window is the key window (`BrowserWindow.getFocusedWindow() !== null`). */
  appFocused: () => boolean;
  /** The host's `time.presence`. */
  send: (p: PresenceSample) => Promise<unknown>;
  log: Log;
  tickMs?: number | undefined;
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
}

/**
 * IDX-732: desktop main tells the host what only main can read: seconds since the last keyboard or pointer input
 * (`powerMonitor.getSystemIdleTime()`), whether the screen is locked (`lock-screen` / `unlock-screen`, the fast-user-switch
 * `user-did-resign-active` / `user-did-become-active`, and `getSystemIdleState` = `locked` as a backstop), whether the Mac is going to
 * sleep (`suspend` / `resume`), and whether an IDX window is in front. Sampled every `TIME_LEDGER.presenceTickMs` and at once on each of
 * those events. Verified in a hidden scratch app on Electron 44.7.0 (IDX-732 P0): idle time is whole seconds and counts real input;
 * hidden windows are never focused, so live checks use the test override. Reads nothing else: no app names, no window titles.
 */
export class PresenceReporter {
  private locked = false;
  private asleep = false;
  private timer: unknown = null;
  private override: Partial<PresenceSample> | null = null;
  private readonly offs: Array<() => void> = [];

  constructor(private readonly d: PresenceDeps) {}

  start(): void {
    this.stop();
    const on = (e: Parameters<PresencePower['on']>[0], fn: () => void): void => {
      const cb = (): void => { fn(); this.report(); };
      this.d.power.on(e, cb);
      this.offs.push(() => { this.d.power.removeListener(e, cb); });
    };
    on('lock-screen', () => { this.locked = true; });
    on('unlock-screen', () => { this.locked = false; });
    on('user-did-resign-active', () => { this.locked = true; });
    on('user-did-become-active', () => { this.locked = false; });
    on('suspend', () => { this.asleep = true; });
    on('resume', () => { this.asleep = false; });
    const every = this.d.setInterval ?? ((fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t; });
    this.timer = every(() => { this.report(); }, this.d.tickMs ?? TIME_LEDGER.presenceTickMs);
  }

  stop(): void {
    if (this.timer !== null) (this.d.clearInterval ?? ((t) => { clearInterval(t as ReturnType<typeof setInterval>); }))(this.timer);
    this.timer = null;
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  sample(): PresenceSample {
    let idleMs = 0;
    let lockedNow = this.locked;
    try {
      idleMs = Math.max(0, Math.round(this.d.power.getSystemIdleTime() * UNITS.secondMs));
      if (this.d.power.getSystemIdleState(1) === 'locked') lockedNow = true;
    } catch { /* unknown: reported as active, the host's own staleness rule still applies */ }
    let appFocused = false;
    try { appFocused = this.d.appFocused(); } catch { /* no windows */ }
    return { idleMs, locked: lockedNow, asleep: this.asleep, appFocused, ...(this.override ?? {}) };
  }

  /** Sends one sample now (also after the host reconnects and when an IDX window gains or loses focus). */
  report(): void {
    const s = this.sample();
    void this.d.send(s).catch((err: unknown) => { this.d.log('warn', `time presence not sent: ${String(err)}`); });
  }

  /** Live checks only (dev builds, `IDX_TEST_POWER_HOOK=1`): pretend values, `null` = the real ones again. */
  setOverride(o: Partial<PresenceSample> | null): void { this.override = o; this.report(); }
}
