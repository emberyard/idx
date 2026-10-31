import { USAGE_SAMPLES, type UsageFailureKind } from '@idx/protocol/config';
import type { AccountUsage, UsageCheck, UsageRecheckRow } from '@idx/protocol/schemas';
import { parseUsageReport } from './sdk-usage.js';

export interface MonitorDeps {
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** Accounts whose usage can be read today (Claude accounts). Anything else is answered "not readable here" without a trace. */
  readable: () => readonly string[];
  /** The raw SDK usage answer for one account (promptless start, then closed). Absent = this build has no reader (fake driver, tests). */
  read?: ((accountId: string) => Promise<unknown>) | undefined;
  /** The automatic poll is a Labs switch; Re-check by hand never asks it. */
  pollOn: () => boolean;
  accounts: {
    recordReading(id: string, info: unknown): AccountUsage | undefined;
    recordCheckFailure(id: string, source: 'sdk-usage', kind: string, nextAt?: number): AccountUsage;
    recordNextCheck(id: string, nextAt: number | undefined): AccountUsage | undefined;
    usageOf(id: string): AccountUsage | undefined;
  };
  broadcast: (u: AccountUsage) => void;
  prune?: (() => void) | undefined;
}

type Outcome = { ok: true } | { ok: false; kind: UsageFailureKind };

/** IDX-747 P1: "Re-check" and the 5-minute poll. One reading at a time; a rate-limited or failing account waits longer (doubling, capped); only while the host runs. */
export class UsageMonitor {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> = Promise.resolve();
  readonly #due = new Map<string, number>();
  readonly #delay = new Map<string, number>();
  readonly #lastAt = new Map<string, number>();
  readonly #inflight = new Map<string, Promise<UsageRecheckRow>>();
  constructor(private readonly d: MonitorDeps) {}

  start(): void {
    if (this.#timer) return;
    this.d.prune?.();
    const first = this.d.now() + USAGE_SAMPLES.firstReadDelayMs;
    for (const id of this.d.readable()) this.#due.set(id, first);
    this.#timer = setInterval(() => { void this.tick(); }, USAGE_SAMPLES.tickMs);
    this.#timer.unref?.();
  }

  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = undefined; }

  /** Reads every account that is due (poll on). Exposed so a test drives it without waiting. */
  tick(): Promise<void> {
    this.#running = this.#running.then(async () => {
      if (!this.d.pollOn() || !this.d.read) return;
      const now = this.d.now();
      for (const id of this.d.readable()) {
        if (!this.#due.has(id)) this.#due.set(id, now + USAGE_SAMPLES.firstReadDelayMs);
        if ((this.#due.get(id) ?? 0) > now) continue;
        await this.#readOne(id).catch((e: unknown) => this.d.log('usage poll failed', e));
      }
    });
    return this.#running;
  }

  /** Re-check one account or all of them. A second press within `recheckGapMs` answers from the first. */
  async recheck(accountId?: string): Promise<UsageRecheckRow[]> {
    const ids = accountId ? [accountId] : [...this.d.readable()];
    const rows: UsageRecheckRow[] = [];
    for (const id of ids) rows.push(await this.#readOne(id, true));
    return rows;
  }

  #readOne(id: string, manual = false): Promise<UsageRecheckRow> {
    const running = this.#inflight.get(id);
    if (running) return running;
    const last = this.#lastAt.get(id);
    const prev = this.d.accounts.usageOf(id);
    if (manual && last !== undefined && this.d.now() - last < USAGE_SAMPLES.recheckGapMs && prev?.check) {
      return Promise.resolve({ accountId: id, ok: prev.check.ok, check: prev.check, usage: prev });
    }
    const p = this.#do(id).finally(() => { this.#inflight.delete(id); });
    this.#inflight.set(id, p);
    return p;
  }

  async #do(id: string): Promise<UsageRecheckRow> {
    const now = this.d.now();
    if (!this.d.readable().includes(id)) {
      // Not a Claude account: nothing is stored (no empty usage for a CLI IDX cannot read yet).
      return { accountId: id, ok: false, check: this.#failure(id, 'no_reader', now) };
    }
    this.#lastAt.set(id, now);
    const out = await this.#attempt(id);
    const delay = this.#nextDelay(id, out);
    this.#delay.set(id, delay);
    const nextAt = this.d.now() + delay;
    this.#due.set(id, nextAt);
    let usage: AccountUsage | undefined;
    if (out.ok) usage = this.d.accounts.recordNextCheck(id, this.d.pollOn() ? nextAt : undefined) ?? this.d.accounts.usageOf(id);
    else usage = this.d.accounts.recordCheckFailure(id, 'sdk-usage', out.kind, this.d.pollOn() ? nextAt : undefined);
    if (usage) this.d.broadcast(usage);
    const check = usage?.check ?? this.#failure(id, 'failed', now);
    return { accountId: id, ok: out.ok, check, ...(usage ? { usage } : {}) };
  }

  async #attempt(id: string): Promise<Outcome> {
    if (!this.d.read) return { ok: false, kind: 'no_reader' };
    let raw: unknown;
    try { raw = await this.d.read(id); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.d.log(`usage read failed for ${id}: ${msg.slice(0, USAGE_SAMPLES.logMax)}`);
      if (/\b429\b|rate.?limit|too many requests/i.test(msg)) return { ok: false, kind: 'rate_limited' };
      if (/timed out/i.test(msg)) return { ok: false, kind: 'timeout' };
      return { ok: false, kind: 'failed' };
    }
    const parsed = parseUsageReport(raw);
    if (!parsed.ok) return { ok: false, kind: parsed.kind };
    this.d.accounts.recordReading(id, parsed.info);
    return { ok: true };
  }

  #nextDelay(id: string, out: Outcome): number {
    if (out.ok) return USAGE_SAMPLES.pollMs;
    if (out.kind === 'not_available') return USAGE_SAMPLES.notAvailableRetryMs;
    const before = this.#delay.get(id) ?? USAGE_SAMPLES.pollMs;
    return Math.min(before * USAGE_SAMPLES.backoffFactor, USAGE_SAMPLES.backoffMaxMs);
  }

  #failure(_id: string, kind: UsageFailureKind, at: number): UsageCheck {
    return { at, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind, message: USAGE_SAMPLES.copy.failure[kind] ?? USAGE_SAMPLES.copy.failure.failed! } };
  }
}
