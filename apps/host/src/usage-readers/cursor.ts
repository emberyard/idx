import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UNITS, USAGE_READERS } from '@idx/protocol/config';
import type { UsageReadResult, UsageReading, UsageWindow } from './types.js';

/**
 * Ticket 795, reworked after a live check on 21 Nov 2026 against the same calls the Orca app makes.
 * The sign-in is `accessToken` in ~/.cursor/auth.json (older cursor-agent) or the macOS Keychain service
 * cursor-access-token (current cursor-agent, which no longer writes auth.json). The dashboard wants the cookie
 * `WorkosCursorSessionToken=<url-encoded JWT sub>%3A%3A<JWT>` plus its own Origin and Referer; a bare token is refused.
 * Reads only: GET usage-summary, then POST dashboard/get-current-period-usage (a read despite the verb) when the
 * plan is unified or the summary percents are all zero. Its billing cycle comes as epoch-millisecond strings.
 */

const SUMMARY = `${USAGE_READERS.cursor.site}/api/usage-summary`;
const PERIOD = `${USAGE_READERS.cursor.site}/api/dashboard/get-current-period-usage`;

export interface CursorHttp {
  get(url: string, token: string): Promise<{ status: number; body: unknown }>;
  post(url: string, token: string): Promise<{ status: number; body: unknown }>;
}

export async function read(opts?: {
  now?: number;
  authPath?: string;
  readAuth?: () => unknown;
  /** The host sets this while "Read plan usage" is on. Tests leave it off to prove the Keychain is not touched. */
  allowKeychain?: boolean;
  readKeychain?: () => Promise<string | undefined>;
  http?: CursorHttp;
}): Promise<UsageReadResult> {
  const file = opts?.readAuth ? safe(opts.readAuth) : readAuthFile(opts?.authPath ?? join(homedir(), '.cursor', 'auth.json'));
  let token = file === 'missing' || file === 'bad' ? undefined : tokenFrom(file);
  if (!token && opts?.allowKeychain && opts.readKeychain) {
    try { token = await opts.readKeychain(); } catch { return { error: USAGE_READERS.cursor.keychain }; }
  }
  if (!token) return { error: file === 'bad' ? USAGE_READERS.cursor.badAuth : USAGE_READERS.cursor.signedOut };
  const now = opts?.now ?? Date.now();
  const session = cursorSession(token);
  if (!session) return { error: USAGE_READERS.cursor.badAuth };
  if (session.expiresAt !== undefined && session.expiresAt <= now) return { error: USAGE_READERS.cursor.expired };
  const http = opts?.http;
  if (!http) return { error: USAGE_READERS.cursor.signedOut };
  let summary: { status: number; body: unknown };
  try { summary = await http.get(SUMMARY, token); } catch { return { error: USAGE_READERS.cursor.failed }; }
  if (summary.status === USAGE_READERS.httpUnauthorized || summary.status === USAGE_READERS.httpForbidden) return { error: USAGE_READERS.cursor.unauthorized };
  if (summary.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.cursor.http(summary.status) };
  const parsed = parseCursorSummary(summary.body, now);
  if (parsed === 'shape') return { error: USAGE_READERS.cursor.badShape };
  if (parsed !== 'need-period') return [parsed];
  let period: { status: number; body: unknown };
  try { period = await http.post(PERIOD, token); } catch { return { error: USAGE_READERS.cursor.failed }; }
  if (period.status === USAGE_READERS.httpUnauthorized || period.status === USAGE_READERS.httpForbidden) return { error: USAGE_READERS.cursor.unauthorized };
  if (period.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.cursor.http(period.status) };
  const sum = summaryParts(summary.body);
  const win = parseCursorPeriod(period.body, now, sum?.membership);
  if (!win) return { error: USAGE_READERS.cursor.badShape };
  return [sum?.onDemand ? { ...win, windows: [...win.windows, sum.onDemand] } : win];
}

interface SummaryParts {
  plan: Record<string, unknown>;
  membership?: string;
  resetsAt?: number;
  unlimited: boolean;
  onDemand?: UsageWindow;
}

function summaryParts(body: unknown): SummaryParts | null {
  if (!isObj(body) || !isObj(body.individualUsage)) return null;
  const u = body.individualUsage;
  const planPart = isObj(u.plan) ? u.plan : undefined;
  const overall = isObj(u.overall) ? u.overall : undefined;
  // A plan switched off with an overall pool switched on means the overall pool is the one that counts.
  const plan = planPart?.enabled === false && overall?.enabled === true ? overall : planPart ?? overall;
  if (!plan) return null;
  const resetsAt = when(body.billingCycleEnd);
  const membership = typeof body.membershipType === 'string' && body.membershipType.trim() ? body.membershipType.trim() : undefined;
  const od = isObj(u.onDemand) && u.onDemand.enabled === true ? percentOf(u.onDemand) : undefined;
  return {
    plan,
    ...(membership ? { membership } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    unlimited: body.isUnlimited === true,
    ...(od !== undefined ? { onDemand: windowOf(USAGE_READERS.cursor.pools.onDemand, 'on_demand', od, resetsAt) } : {}),
  };
}

export function parseCursorSummary(body: unknown, measuredAt: number): UsageReading | 'shape' | 'need-period' {
  const parts = summaryParts(body);
  if (!parts) return 'shape';
  if (parts.unlimited) return { windows: [], ...(parts.membership ? { plan: parts.membership } : {}), source: USAGE_READERS.cursor.source, measuredAt, quality: 'measured' };
  const pools = [percentOf(parts.plan), num(parts.plan.autoPercentUsed), num(parts.plan.apiPercentUsed)].filter((n): n is number => n !== undefined);
  if (pools.length === 0) return 'shape';
  if (parts.membership?.startsWith('unified') || pools.every((n) => n === 0)) return 'need-period';
  const reading = readingFrom(parts.plan, parts.resetsAt, parts.membership, measuredAt);
  if (!reading) return 'shape';
  return parts.onDemand ? { ...reading, windows: [...reading.windows, parts.onDemand] } : reading;
}

export function parseCursorPeriod(body: unknown, measuredAt: number, membership?: string): UsageReading | null {
  if (!isObj(body) || !isObj(body.planUsage)) return null;
  const plan = body.planUsage;
  const given = [plan.totalPercentUsed, plan.autoPercentUsed, plan.apiPercentUsed].filter((v) => v !== undefined && v !== null);
  if (!given.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100)) return null;
  return readingFrom(plan, when(body.billingCycleEnd), membership, measuredAt);
}

function readingFrom(plan: Record<string, unknown>, resetsAt: number | undefined, membership: string | undefined, measuredAt: number): UsageReading | null {
  const total = percentOf(plan);
  if (total === undefined) return null;
  const auto = num(plan.autoPercentUsed);
  const api = num(plan.apiPercentUsed);
  const pools = USAGE_READERS.cursor.pools;
  return {
    windows: [
      windowOf(pools.plan, 'plan_weekly', total, resetsAt),
      ...(auto !== undefined ? [windowOf(pools.cursor, 'cursor_models_weekly', auto, resetsAt)] : []),
      ...(api !== undefined ? [windowOf(pools.other, 'other_models_weekly', api, resetsAt)] : []),
    ],
    ...(membership ? { plan: membership } : {}),
    source: USAGE_READERS.cursor.source,
    measuredAt,
    quality: 'measured',
  };
}

function windowOf(name: string, id: string, usedPct: number, resetsAt: number | undefined): UsageWindow {
  const pct = Math.min(100, Math.max(0, usedPct));
  return { name, id, usedPct: Math.round(pct * USAGE_READERS.pctScale) / USAGE_READERS.pctScale, ...(resetsAt !== undefined ? { resetsAt } : {}) };
}

/** `totalPercentUsed`, else used / limit when both are counts. */
function percentOf(pool: Record<string, unknown>): number | undefined {
  const pct = num(pool.totalPercentUsed);
  if (pct !== undefined) return pct;
  const used = num(pool.used);
  const limit = num(pool.limit);
  return used !== undefined && limit !== undefined && limit > 0 ? (used / limit) * 100 : undefined;
}

/** ISO date, epoch seconds or epoch milliseconds, as a number or a digit string. */
function when(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v > USAGE_READERS.msThreshold ? v : v * UNITS.secondMs;
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const t = v.trim();
  if (/^\d+$/.test(t)) return when(Number(t));
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** The JWT's `sub` (needed for the cookie) and `exp`. Null when the token is not a readable JWT. */
export function cursorSession(token: string): { subject: string; expiresAt?: number } | null {
  const part = token.trim().split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64').toString('utf8')) as unknown;
    if (!isObj(claims) || typeof claims.sub !== 'string' || !claims.sub.trim()) return null;
    const exp = num(claims.exp);
    return { subject: claims.sub.trim(), ...(exp !== undefined ? { expiresAt: exp * UNITS.secondMs } : {}) };
  } catch { return null; }
}

/** The cookie the dashboard accepts. Null when the token is not a readable JWT. */
export function cursorCookie(token: string): string | null {
  const s = cursorSession(token);
  return s ? `WorkosCursorSessionToken=${encodeURIComponent(s.subject)}%3A%3A${token.trim()}` : null;
}

function tokenFrom(raw: unknown): string | undefined {
  if (!isObj(raw) || typeof raw.accessToken !== 'string' || raw.accessToken.length === 0) return undefined;
  return raw.accessToken;
}

function readAuthFile(path: string): unknown | 'missing' | 'bad' {
  try { return JSON.parse(readFileSync(path, 'utf8')) as unknown; } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'bad';
  }
}

function safe(fn: () => unknown): unknown | 'bad' {
  try { return fn(); } catch { return 'bad'; }
}

/** Cookie session. Called only when a reading runs. Tests pass their own http or their own fetch. */
export function cursorSessionHttp(fetcher: typeof fetch = fetch): CursorHttp {
  const call = async (url: string, token: string, method: 'GET' | 'POST'): Promise<{ status: number; body: unknown }> => {
    const cookie = cursorCookie(token);
    if (!cookie) return { status: USAGE_READERS.httpUnauthorized, body: {} };
    const site = USAGE_READERS.cursor.site;
    const res = await fetcher(url, {
      method,
      redirect: 'manual',
      headers: {
        Cookie: cookie,
        Accept: 'application/json',
        Origin: site,
        Referer: `${site}/dashboard`,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
      signal: AbortSignal.timeout(USAGE_READERS.timeoutMs),
    });
    let body: unknown = {};
    try { body = await res.json(); } catch { body = {}; }
    return { status: res.status, body };
  };
  return { get: (url, token) => call(url, token, 'GET'), post: (url, token) => call(url, token, 'POST') };
}

/** macOS Keychain service cursor-access-token, where current cursor-agent keeps its sign-in. Read with a hard timeout. */
export function readCursorKeychain(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('security', ['find-generic-password', '-s', 'cursor-access-token', '-a', 'cursor-user', '-w'], { timeout: USAGE_READERS.keychainTimeoutMs }, (err, stdout) => {
      if (err) resolve(undefined);
      else resolve(String(stdout ?? '').trim() || undefined);
    });
  });
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
