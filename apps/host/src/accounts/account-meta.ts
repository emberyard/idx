import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ACCOUNTS, DATA_PERMISSIONS, UNITS, usagePercent , modelScopeOf } from '@idx/protocol/config';
import type { AccountDetails, AccountStatus, AccountUsage, ModelInfo, UsageWindow } from '@idx/protocol/schemas';

/** IDX-78: what is remembered per account (no secrets: plan / email / org as the CLI reports them, usage, model list). */
interface Entry {
  details?: AccountDetails | undefined;
  usage?: AccountUsage | undefined;
  /** IDX-274: the last check (state, line, time, how long it took), so Settings says when it was last checked after a reload. */
  status?: Omit<AccountStatus, 'details'> | undefined;
  /** IDX-98: `modes` = the agent's own session mode ids (Gemini ACP availableModes), when it reported them. */
  models?: { list: ModelInfo[]; source: 'cli' | 'acp'; at: number; modes?: string[] | undefined; v?: number | undefined; cliVersion?: string | undefined } | undefined;
}

const USAGE_STATUS = ['allowed', 'allowed_warning', 'rejected'] as const;
type UsageStatus = (typeof USAGE_STATUS)[number];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const status = (v: unknown): UsageStatus | undefined => (USAGE_STATUS as readonly unknown[]).includes(v) ? (v as UsageStatus) : undefined;
const pct = (v: unknown): number | undefined => (typeof v === 'number' ? usagePercent(v, 'fraction') : undefined);
/** resetsAt is epoch seconds on the wire. */
const ms = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * UNITS.secondMs) : undefined);
const WINDOW_ID = /^[a-z0-9_]{1,60}$/;

/**
 * IDX-78: one `rate_limit_event`'s `rate_limit_info` merged into the account's last known usage. Real events (parity
 * fixture, SDK 0.3.296) carry per-window `unifiedWindows.{five_hour,seven_day,…}.{utilization 0–1, resetsAt s}`; the
 * typed top-level `utilization` / `resetsAt` belong to `rateLimitType`. Unknown or malformed fields are ignored.
 * Returns undefined when the event says nothing usable.
 */
export function mergeRateLimit(prev: AccountUsage | undefined, accountId: string, info: unknown, now: number, opts: { reading?: boolean } = {}): AccountUsage | undefined {
  if (!isObj(info)) return undefined;
  const windows = new Map<string, UsageWindow>((prev?.windows ?? []).map((w) => [w.id, w]));
  // ticket 1648: a reading the host asked for is the account's own word. Every window it reports replaces what was stored for that window
  // (nothing of an older event carries over), and a window it does not report is dropped when it is older than the reading (a chat's event
  // saved the wrong account's figure once, and nothing ever replaced it).
  const reported = new Set<string>(isObj(info.unifiedWindows) ? Object.keys(info.unifiedWindows) : []);
  const reading = opts.reading === true && [...reported].some((id) => id !== 'usage_credits');
  if (reading) {
    for (const [id, w] of windows) {
      if (reported.has(id)) windows.set(id, { id });
      else if (id !== 'usage_credits' && (w.at ?? prev?.updatedAt ?? 0) < now) windows.delete(id);
    }
  }
  // IDX-364: a window past its reset starts over BEFORE the new report merges in. (Merging first let the new reset time hide that the
  // old window had ended, so last week's `rejected` survived into the next week: the false "Weekly limit reached".)
  for (const [id, w] of windows) if (w.resetsAt !== undefined && w.resetsAt <= now) windows.set(id, { id });
  const put = (id: string, w: Omit<UsageWindow, 'id'>): void => {
    if (!WINDOW_ID.test(id)) return;
    let before = windows.get(id) ?? { id };
    // A different reset time is a new window instance: the old verdict and figure do not carry over.
    if (w.resetsAt !== undefined && before.resetsAt !== undefined && w.resetsAt !== before.resetsAt) before = { id };
    windows.set(id, {
      id,
      ...(w.percent !== undefined ? { percent: w.percent } : before.percent !== undefined ? { percent: before.percent } : {}),
      ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : before.resetsAt !== undefined ? { resetsAt: before.resetsAt } : {}),
      ...(w.left !== undefined ? { left: w.left } : before.left !== undefined ? { left: before.left } : {}),
      ...(w.cap !== undefined ? { cap: w.cap } : before.cap !== undefined ? { cap: before.cap } : {}),
      ...(w.status !== undefined ? { status: w.status } : before.status !== undefined ? { status: before.status } : {}),
      ...(w.status !== undefined ? (w.covered ? { covered: true } : {}) : before.covered ? { covered: true } : {}),
      ...(w.status !== undefined ? (w.statusAt !== undefined ? { statusAt: w.statusAt } : {}) : before.statusAt !== undefined ? { statusAt: before.statusAt } : {}),
      // The window's own reading time: moved only by a report that carries this window's figure or verdict.
      ...(w.percent !== undefined || w.left !== undefined || w.status !== undefined ? { at: now } : before.at !== undefined ? { at: before.at } : {}),
    });
  };
  const typed = typeof info.rateLimitType === 'string' && WINDOW_ID.test(info.rateLimitType) ? info.rateLimitType : undefined;
  const st = status(info.status);
  // IDX-364: a rejection with no named window is still a rejection, but it belongs to no plan window we can name.
  const current = typed ?? (st === 'rejected' ? 'usage' : undefined);
  const generalWindow = (id: string): boolean => modelScopeOf(id) === undefined && !ACCOUNTS.usage.infoOnly.includes(id);
  const using = info.isUsingOverage === true || info.overageInUse === true;
  const overageOk = info.overageStatus === 'allowed' || info.overageStatus === 'allowed_warning';
  if (isObj(info.unifiedWindows)) {
    for (const [id, w] of Object.entries(info.unifiedWindows)) {
      if (!isObj(w)) continue;
      const percent = pct(w.utilization);
      const resetsAt = ms(w.resetsAt);
      const left = typeof w.left === 'number' && Number.isFinite(w.left) ? w.left : undefined;
      const cap = typeof w.cap === 'number' && Number.isFinite(w.cap) ? w.cap : undefined;
      put(id, { ...(percent !== undefined ? { percent } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}), ...(left !== undefined ? { left } : {}), ...(cap !== undefined ? { cap } : {}) });
    }
  }
  const percent = pct(info.utilization);
  const resetsAt = ms(info.resetsAt);
  const typedWindow = typed && isObj(info.unifiedWindows) && isObj(info.unifiedWindows[typed]) ? info.unifiedWindows[typed] : undefined;
  const lastPercent = percent ?? pct(typedWindow?.utilization);
  if (current !== undefined) {
    put(current, {
      ...(percent !== undefined ? { percent } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}),
      ...(st ? { status: st } : {}), ...(st === 'rejected' && (using || overageOk) ? { covered: true } : {}), ...(st ? { statusAt: now } : {}),
    });
  }
  // A newer verdict that is not a rejection means the CLI could send: it clears earlier rejections of every general window
  // (Opus / Sonnet windows only bind their own model, so only an event about them clears them).
  if (st !== undefined && st !== 'rejected') {
    for (const [id, w] of windows) if (w.status === 'rejected' && generalWindow(id) && id !== current) {
      const { status: _s, covered: _c, statusAt: _a, ...rest } = w;
      windows.set(id, rest);
    }
  }
  if (windows.size === 0 && st === undefined) return undefined;
  // A report that itself names a reset already in the past describes a window that has ended.
  for (const [id, w] of windows) if (w.resetsAt !== undefined && w.resetsAt <= now) windows.set(id, { id, resetsAt: w.resetsAt });
  const overage = typeof info.overageStatus === 'string' && info.overageStatus.length <= ACCOUNTS.usage.overageStatusMax ? info.overageStatus : prev?.overageStatus;
  const order = ACCOUNTS.usage.windows.map((w) => w.id);
  const rank = (id: string): number => (order.includes(id) ? order.indexOf(id) : order.length);
  return {
    accountId,
    ...(current ? { current } : prev?.current ? { current: prev.current } : {}),
    ...(st ? { status: st } : prev?.status && !(reading && prev.status === 'rejected') ? { status: prev.status } : {}),
    windows: [...windows.values()].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)),
    ...(overage ? { overageStatus: overage } : {}),
    ...(st ? { last: {
      status: st, ...(typed ? { type: typed } : {}),
      ...(lastPercent !== undefined ? { percent: lastPercent } : {}),
      ...(resetsAt !== undefined ? { resetsAt } : {}),
      ...(typeof info.overageStatus === 'string' && info.overageStatus.length <= ACCOUNTS.usage.overageStatusMax ? { overageStatus: info.overageStatus } : {}),
      ...(typeof info.isUsingOverage === 'boolean' ? { isUsingOverage: info.isUsingOverage } : {}),
      at: now,
    } } : prev?.last && !(reading && prev.last.status === 'rejected') ? { last: prev.last } : {}),
    ...(prev?.check ? { check: prev.check } : {}),
    updatedAt: now,
  };
}

/**
 * IDX-370: the account ANSWERED at `at` (a real reply, not a limit message). Any `rejected` verdict reported before that moment is over:
 * the CLI sends no event when a rejection simply stops applying, so without this a stored verdict outlived the account working again
 * (Home has no chat to prove otherwise). Returns undefined when nothing changed.
 */
export function clearAnswered(u: AccountUsage, at: number): AccountUsage | undefined {
  let changed = false;
  const windows = u.windows.map((w) => {
    if (w.status !== 'rejected' || (w.statusAt ?? u.updatedAt) >= at) return w;
    changed = true;
    // The figure that came with the verdict (100%) is as old as the verdict: dropped too, so nothing keeps saying "used 100%".
    const { status: _s, covered: _c, statusAt: _a, percent: _p, ...rest } = w;
    return rest;
  });
  const topLevel = u.status === 'rejected' && (u.last?.at ?? u.updatedAt) < at;
  if (!changed && !topLevel) return undefined;
  return { ...u, windows, ...(topLevel ? { status: 'allowed' as const } : {}) };
}

/** The display form of usage at read time: a window past its reset shows no percentage. */
export function freshUsage(u: AccountUsage, now: number): AccountUsage {
  return { ...u, windows: u.windows.map((w) => (w.resetsAt !== undefined && w.resetsAt <= now ? { id: w.id } : w)) };
}

/**
 * IDX-78: the last known plan, usage and model list per account, in `<data>/accounts/account-meta.json` (0600). Kept
 * so Settings, the chat header and Diagnostics show something before the account's next chat. Never a token.
 */
export class AccountMetaStore {
  readonly #file: string;
  #data: Record<string, Entry> | null = null;
  constructor(dataRoot: string, private readonly log?: ((m: string, e?: unknown) => void) | undefined) {
    this.#file = join(dataRoot, ACCOUNTS.dirName, ACCOUNTS.usage.metaFile);
  }

  get(id: string): Entry {
    return this.#load()[id] ?? {};
  }

  all(): Record<string, Entry> {
    return this.#load();
  }

  patch(id: string, e: Partial<Entry>): Entry {
    const data = this.#load();
    const next = { ...(data[id] ?? {}), ...e };
    data[id] = next;
    this.#save();
    return next;
  }

  remove(id: string): void {
    const data = this.#load();
    if (!(id in data)) return;
    delete data[id];
    this.#save();
  }

  #load(): Record<string, Entry> {
    if (this.#data) return this.#data;
    try {
      const j = JSON.parse(readFileSync(this.#file, 'utf8')) as unknown;
      this.#data = isObj(j) ? (j as Record<string, Entry>) : {};
    } catch {
      this.#data = {};
    }
    return this.#data;
  }

  #save(): void {
    try {
      mkdirSync(dirname(this.#file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      const tmp = `${this.#file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(this.#data ?? {})}\n`, { mode: DATA_PERMISSIONS.fileMode });
      renameSync(tmp, this.#file);
    } catch (e) {
      this.log?.('account meta could not be saved', e);
    }
  }
}
