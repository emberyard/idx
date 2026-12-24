import { USAGE_READERS, USAGE_SAMPLES, type UsageFailureKind } from '@idx/protocol/config';
import type { AccountUsage, UsageCheck, UsageRecheckRow } from '@idx/protocol/schemas';
import { parseUsageReport } from './sdk-usage.js';

export interface MonitorDeps {
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** Accounts whose usage can be read today (Claude accounts). Anything else is answered "not readable here" without a trace. */
  readable: () => readonly string[];
  /** Ticket 795: Grok, Cursor and Antigravity. Read on Re-check and when the window comes forward. */
  cliAccounts?: () => readonly string[];
  /** The raw SDK usage answer for one account (promptless start, then closed). Absent = this build has no reader (fake driver, tests). */
  read?: ((accountId: string) => Promise<unknown>) | undefined;
  /** The same answer asked of a chat that is already running on this account (no new process). undefined = no such chat. */
  readLive?: ((accountId: string) => Promise<unknown>) | undefined;
  /** Ticket 770: a non-Claude account. Returns a rate_limit_info object, or a plain reason. Absent = not readable. */
  readCli?: ((accountId: string, manual: boolean) => Promise<{ info?: unknown; error?: string }>) | undefined;
  /** Unused. The background poll is gone. Re-check and chat events refresh usage. */
  pollOn?: () => boolean;
  /** ticket 1864: is nobody signed in on this account? `fresh` runs the sign-in check again; else the last check's answer. */
  signedOut?: ((accountId: string, fresh: boolean) => Promise<boolean>) | undefined;
  accounts: {
    recordReading(id: string, info: unknown): AccountUsage | undefined;
    recordCheckFailure(id: string, source: 'sdk-usage', kind: string, nextAt?: number, message?: string): AccountUsage;
    recordNextCheck(id: string, nextAt: number | undefined): AccountUsage | undefined;
    usageOf(id: string): AccountUsage | undefined;
  };
  broadcast: (u: AccountUsage) => void;
  prune?: (() => void) | undefined;
}

type Outcome = { ok: true } | { ok: false; kind: UsageFailureKind };

/** IDX-747 P1: "Re-check" and the 5-minute poll. One reading at a time; a rate-limited or failing account waits longer (doubling, capped); only while the host runs. */
export class UsageMonitor {
  readonly #lastAt = new Map<string, number>();
  readonly #inflight = new Map<string, Promise<UsageRecheckRow>>();
  constructor(private readonly d: MonitorDeps) {}

  start(): void {
    this.d.prune?.();
  }

  stop(): void { /* no timer */ }

  /** There is no background poll. A tick never reads an account. */
  tick(): Promise<void> {
    return Promise.resolve();
  }

  /**
   * Re-check one account or all of them. A second press within `recheckGapMs` answers from the first. `reason: 'details'` is Details (or the
   * phone chat sheet) opening: one Claude account, only when its newest reading is stale, at most once per `detailsGapMs` for everyone.
   */
  async recheck(accountId?: string, reason?: 'details'): Promise<UsageRecheckRow[]> {
    if (reason === 'details') return this.#details(accountId);
    const ids = accountId ? [accountId] : [...this.d.readable(), ...(this.d.cliAccounts?.() ?? [])];
    const rows: UsageRecheckRow[] = [];
    for (const id of ids) rows.push(await this.#readOne(id, true));
    return rows;
  }

  readonly #detailsAt = new Map<string, number>();
  readonly #detailsFails = new Map<string, number>();

  /** The Details path: no reader (fake driver), an agent that is off or not installed, a fresh reading, or a read made a moment ago = nothing happens. */
  async #details(id: string | undefined): Promise<UsageRecheckRow[]> {
    if (!id || !this.d.read || !this.d.readable().includes(id)) return [];
    const now = this.d.now();
    const u = this.d.accounts.usageOf(id);
    const newest = Math.max(u?.updatedAt ?? 0, ...(u?.windows ?? []).map((w) => w.at ?? 0));
    if (newest > 0 && now - newest < USAGE_SAMPLES.detailsStaleAfterMs) return [];
    const fails = this.#detailsFails.get(id) ?? 0;
    const gap = Math.min(USAGE_SAMPLES.detailsBackoffMaxMs, USAGE_SAMPLES.detailsGapMs * 2 ** fails);
    const last = this.#detailsAt.get(id);
    if (last !== undefined && now - last < gap) return [];
    this.#detailsAt.set(id, now);
    const row = await this.#readOne(id, false);
    const kind = row.check.failure?.kind;
    if (!row.ok && (kind === 'rate_limited' || kind === 'timeout')) this.#detailsFails.set(id, fails + 1);
    else this.#detailsFails.delete(id);
    return [row];
  }

  /**
   * A turn ended. A Claude account is asked through the chat that is already running, at most once per `replyRefreshGapMs`. No command is
   * started for this; other agents report their own limits during the turn.
   */
  async afterReply(accountId: string): Promise<void> {
    if (!this.d.readLive || !this.d.readable().includes(accountId)) return;
    const now = this.d.now();
    const last = this.#lastAt.get(accountId) ?? this.d.accounts.usageOf(accountId)?.check?.at;
    if (last !== undefined && now - last < USAGE_SAMPLES.replyRefreshGapMs) return;
    this.#lastAt.set(accountId, now);
    let raw: unknown;
    try { raw = await this.d.readLive(accountId); } catch (e) {
      this.d.log(`usage read failed for ${accountId}: ${(e instanceof Error ? e.message : String(e)).slice(0, USAGE_SAMPLES.logMax)}`);
      return;
    }
    const parsed = raw === undefined ? undefined : parseUsageReport(raw);
    if (!parsed?.ok) return;
    this.d.accounts.recordReading(accountId, parsed.info);
    const usage = this.d.accounts.recordNextCheck(accountId, undefined) ?? this.d.accounts.usageOf(accountId);
    if (usage) this.d.broadcast(usage);
  }

  /** The app window came forward. Refresh each Claude account whose last check is older than `focusRefreshAfterMs`. */
  async onWindowFocus(): Promise<void> {
    const now = this.d.now();
    for (const id of [...this.d.readable(), ...(this.d.cliAccounts?.() ?? [])]) {
      const u = this.d.accounts.usageOf(id);
      const at = u?.check?.at ?? u?.updatedAt;
      if (at !== undefined && now - at < USAGE_SAMPLES.focusRefreshAfterMs) continue;
      await this.#readOne(id, false, true); // signed out: ask again, the person may have signed in outside the app
    }
  }

  /** `look` = a reason to check the sign-in again (the person asked, or the account just replied) instead of trusting the last check. */
  #readOne(id: string, manual = false, look = manual): Promise<UsageRecheckRow> {
    const running = this.#inflight.get(id);
    if (running) return running;
    const last = this.#lastAt.get(id);
    const prev = this.d.accounts.usageOf(id);
    if (manual && last !== undefined && this.d.now() - last < USAGE_SAMPLES.recheckGapMs && prev?.check) {
      return Promise.resolve({ accountId: id, ok: prev.check.ok, check: prev.check, usage: prev });
    }
    const p = this.#do(id, manual, look).finally(() => { this.#inflight.delete(id); });
    this.#inflight.set(id, p);
    return p;
  }

  async #do(id: string, manual: boolean, look: boolean): Promise<UsageRecheckRow> {
    const now = this.d.now();
    if (!this.d.readable().includes(id)) {
      return this.#cli(id, now, manual);
    }
    this.#lastAt.set(id, now);
    // ticket 1864: a signed-out account is not polled; it says so until it signs in.
    const isOut = async (fresh: boolean): Promise<boolean> => (await this.d.signedOut?.(id, fresh).catch(() => false)) === true;
    let out: Outcome = (await isOut(false)) && (!look || (await isOut(true))) ? { ok: false, kind: 'signed_out' } : await this.#attempt(id);
    // "No plan limits" from an account nobody is signed in to means signed out, not billed per token.
    if (!out.ok && out.kind === 'not_available' && (await isOut(true))) out = { ok: false, kind: 'signed_out' };
    let usage: AccountUsage | undefined;
    if (out.ok) usage = this.d.accounts.recordNextCheck(id, undefined) ?? this.d.accounts.usageOf(id);
    else usage = this.d.accounts.recordCheckFailure(id, 'sdk-usage', out.kind, undefined);
    if (usage) this.d.broadcast(usage);
    const check = usage?.check ?? this.#failure(id, 'failed', now);
    return { accountId: id, ok: out.ok, check, ...(usage ? { usage } : {}) };
  }

  async #cli(id: string, now: number, manual: boolean): Promise<UsageRecheckRow> {
    if (!this.d.readCli) return { accountId: id, ok: false, check: this.#failure(id, 'no_reader', now) };
    this.#lastAt.set(id, now);
    let out: { info?: unknown; error?: string };
    try { out = await this.d.readCli(id, manual); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.d.log(`usage read failed for ${id}: ${msg.slice(0, USAGE_SAMPLES.logMax)}`);
      out = { error: msg };
    }
    let usage: AccountUsage | undefined;
    if (out.info) usage = this.d.accounts.recordReading(id, out.info);
    else usage = this.d.accounts.recordCheckFailure(id, 'sdk-usage', 'no_reader', undefined, out.error?.slice(0, USAGE_READERS.storedReasonMaxChars));
    if (usage) this.d.broadcast(usage);
    const check = usage?.check ?? this.#failure(id, out.info ? 'failed' : 'no_reader', now);
    return { accountId: id, ok: Boolean(out.info), check, ...(usage ? { usage } : {}) };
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

  #failure(_id: string, kind: UsageFailureKind, at: number): UsageCheck {
    return { at, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind, message: USAGE_SAMPLES.copy.failure[kind] ?? USAGE_SAMPLES.copy.failure.failed! } };
  }
}
