import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SIGNALS, SIGNAL_ERRORS, SIGNAL_FEATURES, type SignalError, type SignalFeature } from '@idx/protocol/config-signals';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { buildSignalsDoc, signalAgent, type SignalsDay, type SignalsDoc, type SignalsFacts } from '@idx/protocol/signals';
import type { HostSettings, SessionStatus } from '@idx/protocol/schemas';

/** The only thing that leaves the Mac: posts one document and says whether the receiver accepted it. Injected, so no test touches the network. */
export type SignalsSender = (doc: SignalsDoc, endpoint: string, timeoutMs: number) => Promise<boolean>;

export interface SignalsDeps {
  /** `<data folder>/signals.json`. Not created while the counts are off. */
  file: string;
  now: () => number;
  settings: { get(): Pick<HostSettings, 'usageSignals'> };
  labs: { allows(id: string): boolean };
  env: Record<string, string | undefined>;
  /** `dev` = an unpackaged or IDX Dev run: off unless IDX_SIGNALS=1. */
  channel: 'stable' | 'nightly' | 'dev';
  /** Under the fake driver (tests and live runs), and on anything but macOS, the counts are always off. */
  fakeDriver: boolean;
  /** Built-in agent ids that can run on this Mac now. */
  agents: () => readonly string[];
  /** Version, macOS version, arch and locale. */
  machine: () => { app: string; osVersion: string; arch: string; locale: string };
  send: SignalsSender;
  log: (msg: string, err?: unknown) => void;
  /** Tests: no timers. */
  timers?: boolean | undefined;
}

interface StoredDay extends SignalsDay {
  app: string; channel: 'stable' | 'nightly'; osVersion: string; arch: string; locale: string; agents: string[];
}
interface Stored { v: 1; install: string; attempted?: string | undefined; days: Record<string, StoredDay> }

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => utcDay(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);
const bump = (m: Record<string, number>, k: string, n = 1): void => { m[k] = (m[k] ?? 0) + n; };

/**
 * Ticket 1583: anonymous usage signals. Counts live in memory and in `signals.json` (a random install id and a few days of counts). Once a
 * day, for each finished day, ONE document built by `buildSignalsDoc` is posted to `SIGNALS.endpoint`. A day that cannot be sent is kept up
 * to `SIGNALS.keepDays` days, then dropped. Every count and every send checks `enabled()` first; while off nothing is counted, nothing is
 * written and an old file is deleted. Nothing here runs on a chat's send path: counting is an in-memory add, the file is written at most
 * every 30 s, and the post happens on a timer with a short time limit.
 */
export class SignalsService {
  private state: Stored | null = null;
  private dirty = false;
  private lastSave = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private first: ReturnType<typeof setTimeout> | null = null;
  private sending = false;
  private readonly status = new Map<string, SessionStatus>();
  private lastPresence: { at: number; counts: boolean } | null = null;

  constructor(private readonly d: SignalsDeps) {}

  /** The one gate. False when anything says off. */
  enabled(): boolean {
    const e = this.d.env;
    if (e[SIGNALS.env.off] === '0') return false;
    if (e[SIGNALS.env.doNotTrack] === '1' || e[SIGNALS.env.doNotTrack]?.toLowerCase() === 'true') return false;
    if (this.d.fakeDriver) return false;
    if (this.d.settings.get().usageSignals === false) return false;
    if (!this.d.labs.allows(SIGNALS.labId)) return false;
    if (this.d.channel === 'dev' && e[SIGNALS.env.off] !== '1') return false;
    return true;
  }

  start(): void {
    if (this.d.timers === false || this.timer) return;
    this.first = setTimeout(() => { void this.tick(); }, SIGNALS.firstDelayMs);
    this.first.unref();
    this.timer = setInterval(() => { void this.tick(); }, SIGNALS.checkMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
    this.timer = null; this.first = null;
    this.flush();
  }

  // ── counting ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A chat was started (any way). `agentId` is the account's agent id; an added agent is counted as `custom`. */
  chatStarted(agentId: string): void { this.count((d) => bump(d.chats, signalAgent(agentId))); }

  /** Watches the host's own status broadcasts: a chat going from working to idle or done is one finished reply. */
  observe(event: string, payload: unknown, agentOf: (sessionId: string) => string | undefined): void {
    if (event !== 'session.event') return;
    const p = payload as { sessionId?: string; event?: { type?: string; status?: SessionStatus } };
    if (!p || typeof p.sessionId !== 'string' || p.event?.type !== 'status' || !p.event.status) return;
    const prev = this.status.get(p.sessionId);
    this.status.set(p.sessionId, p.event.status);
    // An error that never followed a working turn is a chat that could not start.
    if (p.event.status === 'error' && prev !== 'working' && prev !== 'error') this.error('start-failure');
    if (prev === 'working' && (p.event.status === 'idle' || p.event.status === 'done')) {
      const agent = agentOf(p.sessionId);
      if (agent) this.count((d) => bump(d.replies, signalAgent(agent)));
    }
  }

  feature(id: SignalFeature): void { if ((SIGNAL_FEATURES as readonly string[]).includes(id)) this.count((d) => bump(d.features, id)); }

  /** A usage event the windows already send (`panel.files`, `settings.data`, ...): counted only when it maps to a fixed signal feature. */
  usageEvent(featureId: string): void {
    const map = SIGNALS.fromUsageEvent;
    const hit = map[featureId] ?? (featureId.startsWith('settings.') ? 'settings' : undefined);
    if (hit) this.feature(hit);
  }

  error(kind: SignalError): void { if ((SIGNAL_ERRORS as readonly string[]).includes(kind)) this.count((d) => bump(d.errors, kind)); }

  /** Presence samples (`time.presence`): time since the last sample counts as "in front" when an app window was focused and the person was active. */
  presence(p: { idleMs: number; locked: boolean; asleep: boolean; appFocused?: boolean | undefined }): void {
    if (!this.enabled()) { this.lastPresence = null; return; }
    const at = this.d.now();
    const last = this.lastPresence;
    this.lastPresence = { at, counts: p.appFocused === true && !p.locked && !p.asleep && p.idleMs < TIME_LEDGER.idleLimitMs };
    if (p.appFocused === undefined) return;
    this.count((d) => {
      d.frontMs ??= 0;
      if (last?.counts) d.frontMs += Math.max(0, Math.min(at - last.at, TIME_LEDGER.presenceStaleMs));
    });
  }

  private count(fn: (d: StoredDay) => void): void {
    try {
      if (!this.enabled()) return;
      fn(this.today());
      this.dirty = true;
      if (this.d.now() - this.lastSave >= 30_000) this.flush();
    } catch (err) { this.d.log('signals count failed', err); }
  }

  // ── the document ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Today's document as it would be sent, or null while off. Shown in Settings ("See exactly what is sent"). */
  pending(): { on: boolean; doc: SignalsDoc | null } {
    if (!this.enabled()) return { on: false, doc: null };
    try {
      const day = this.today();
      return { on: true, doc: this.build(utcDay(this.d.now()), day) };
    } catch (err) { this.d.log('signals pending failed', err); return { on: true, doc: null }; }
  }

  private build(day: string, rec: StoredDay): SignalsDoc {
    const facts: SignalsFacts = { install: this.load().install, day, app: rec.app, channel: rec.channel, osVersion: rec.osVersion, arch: rec.arch, locale: rec.locale, agents: rec.agents };
    return buildSignalsDoc(facts, rec);
  }

  private today(): StoredDay {
    const st = this.load();
    const day = utcDay(this.d.now());
    const m = this.d.machine();
    const rec = (st.days[day] ??= { chats: {}, replies: {}, features: {}, errors: {}, app: m.app, channel: this.d.channel === 'stable' ? 'stable' : 'nightly', osVersion: m.osVersion, arch: m.arch, locale: m.locale, agents: [] });
    try { rec.agents = [...new Set(this.d.agents().map(signalAgent))]; } catch { /* keep the last list */ }
    return rec;
  }

  // ── sending ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Sends every finished day that is still held, oldest first, at most one attempt a day. Never throws. */
  async tick(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      if (!this.enabled()) { this.forget(); return; }
      const st = this.load();
      const now = this.d.now();
      const today = utcDay(now);
      this.today();
      const oldest = addDays(today, -SIGNALS.keepDays);
      for (const day of Object.keys(st.days)) if (day < oldest) { delete st.days[day]; this.dirty = true; }
      const due = Object.keys(st.days).filter((day) => day < today).sort();
      if (due.length > 0 && st.attempted !== today) {
        st.attempted = today; this.dirty = true;
        for (const day of due) {
          let ok = false;
          try { ok = await this.d.send(this.build(day, st.days[day]!), SIGNALS.endpoint, SIGNALS.timeoutMs); } catch { ok = false; }
          if (!ok) break;
          // The person may have turned it off while the request was in flight: then the file is gone and nothing is written back.
          if (!this.enabled()) { this.forget(); return; }
          delete st.days[day];
        }
      }
      this.flush(true);
    } catch (err) { this.d.log('signals tick failed', err); } finally { this.sending = false; }
  }

  // ── the file ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  private load(): Stored {
    if (this.state) return this.state;
    let st: Stored | null = null;
    try {
      if (existsSync(this.d.file)) {
        const raw = JSON.parse(readFileSync(this.d.file, 'utf8')) as Partial<Stored>;
        if (raw && raw.v === 1 && typeof raw.install === 'string' && /^[0-9a-f-]{36}$/.test(raw.install) && raw.days && typeof raw.days === 'object') st = { v: 1, install: raw.install, attempted: typeof raw.attempted === 'string' ? raw.attempted : undefined, days: raw.days as Record<string, StoredDay> };
      }
    } catch (err) { this.d.log('signals file unreadable; starting again', err); }
    this.state = st ?? { v: 1, install: randomUUID(), days: {} };
    return this.state;
  }

  flush(force = false): void {
    if (!this.state || !(this.dirty || force) || !this.enabled()) return;
    try {
      mkdirSync(dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.d.file);
      this.dirty = false; this.lastSave = this.d.now();
    } catch (err) { this.d.log('signals file not written', err); }
  }

  /** Turned off: counts and the install id are deleted, so turning it on again starts a new anonymous id. */
  private forget(): void {
    this.state = null; this.dirty = false;
    try { rmSync(this.d.file, { force: true }); } catch { /* nothing to remove */ }
  }

  /** Settings flipped (or the Labs switch): an Off clears at once instead of waiting for the next tick. */
  settingsChanged(): void { if (!this.enabled()) this.forget(); }
}
