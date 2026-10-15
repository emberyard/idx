import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ACCOUNTS, DATA_PERMISSIONS, UNITS } from '@idx/protocol/config';
import type { AccountDetails, AccountStatus, AccountUsage, ModelInfo, UsageWindow } from '@idx/protocol/schemas';

/** IDX-78: what is remembered per account (no secrets: plan / email / org as the CLI reports them, usage, model list). */
interface Entry {
  details?: AccountDetails | undefined;
  usage?: AccountUsage | undefined;
  /** IDX-274: the last check (state, line, time, how long it took), so Settings says when it was last checked after a reload. */
  status?: Omit<AccountStatus, 'details'> | undefined;
  /** IDX-98: `modes` = the agent's own session mode ids (Gemini ACP availableModes), when it reported them. */
  models?: { list: ModelInfo[]; source: 'cli' | 'acp'; at: number; modes?: string[] | undefined; v?: number | undefined } | undefined;
}

const USAGE_STATUS = ['allowed', 'allowed_warning', 'rejected'] as const;
type UsageStatus = (typeof USAGE_STATUS)[number];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const status = (v: unknown): UsageStatus | undefined => (USAGE_STATUS as readonly unknown[]).includes(v) ? (v as UsageStatus) : undefined;
const pct = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(ACCOUNTS.usage.percentMax, Math.round(v * ACCOUNTS.usage.percent)) : undefined);
/** resetsAt is epoch seconds on the wire. */
const ms = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * UNITS.secondMs) : undefined);
const WINDOW_ID = /^[a-z0-9_]{1,60}$/;

/**
 * IDX-78: one `rate_limit_event`'s `rate_limit_info` merged into the account's last known usage. Real events (parity
 * fixture, SDK 0.3.296) carry per-window `unifiedWindows.{five_hour,seven_day,…}.{utilization 0–1, resetsAt s}`; the
 * typed top-level `utilization` / `resetsAt` belong to `rateLimitType`. Unknown or malformed fields are ignored.
 * Returns undefined when the event says nothing usable.
 */
export function mergeRateLimit(prev: AccountUsage | undefined, accountId: string, info: unknown, now: number): AccountUsage | undefined {
  if (!isObj(info)) return undefined;
  const windows = new Map<string, UsageWindow>((prev?.windows ?? []).map((w) => [w.id, w]));
  const put = (id: string, w: Omit<UsageWindow, 'id'>): void => {
    if (!WINDOW_ID.test(id)) return;
    const before = windows.get(id) ?? { id };
    windows.set(id, {
      id,
      ...(w.percent !== undefined ? { percent: w.percent } : before.percent !== undefined ? { percent: before.percent } : {}),
      ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : before.resetsAt !== undefined ? { resetsAt: before.resetsAt } : {}),
      ...(w.status !== undefined ? { status: w.status } : before.status !== undefined ? { status: before.status } : {}),
    });
  };
  const current = typeof info.rateLimitType === 'string' && WINDOW_ID.test(info.rateLimitType) ? info.rateLimitType : undefined;
  const st = status(info.status);
  if (isObj(info.unifiedWindows)) {
    for (const [id, w] of Object.entries(info.unifiedWindows)) {
      if (!isObj(w)) continue;
      const percent = pct(w.utilization);
      const resetsAt = ms(w.resetsAt);
      put(id, { ...(percent !== undefined ? { percent } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}) });
    }
  }
  if (current !== undefined) {
    const percent = pct(info.utilization);
    const resetsAt = ms(info.resetsAt);
    put(current, { ...(percent !== undefined ? { percent } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}), ...(st ? { status: st } : {}) });
  }
  if (windows.size === 0 && st === undefined) return undefined;
  // Windows whose reset time has passed start over: their old percentage no longer applies.
  for (const [id, w] of windows) if (w.resetsAt !== undefined && w.resetsAt <= now) windows.set(id, { id, resetsAt: w.resetsAt });
  const overage = typeof info.overageStatus === 'string' && info.overageStatus.length <= ACCOUNTS.usage.overageStatusMax ? info.overageStatus : prev?.overageStatus;
  const order = ACCOUNTS.usage.windows.map((w) => w.id);
  const rank = (id: string): number => (order.includes(id) ? order.indexOf(id) : order.length);
  return {
    accountId,
    ...(current ? { current } : prev?.current ? { current: prev.current } : {}),
    ...(st ? { status: st } : prev?.status ? { status: prev.status } : {}),
    windows: [...windows.values()].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)),
    ...(overage ? { overageStatus: overage } : {}),
    updatedAt: now,
  };
}

/** The display form of usage at read time: a window past its reset shows no percentage. */
export function freshUsage(u: AccountUsage, now: number): AccountUsage {
  return { ...u, windows: u.windows.map((w) => (w.resetsAt !== undefined && w.resetsAt <= now ? { id: w.id, resetsAt: w.resetsAt } : w)) };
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
