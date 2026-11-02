import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { USAGE_READERS } from '@idx/protocol/config';
import type { UsageReadResult, UsageReading, UsageWindow } from './types.js';

/**
 * Ticket 795. Shapes are the public unified-ultra example (Orca issue, redacted): usage-summary, then
 * dashboard/get-current-period-usage when the plan is unified or the summary percents are all zero.
 * The token is `accessToken` in ~/.cursor/auth.json. The macOS Keychain service cursor-access-token
 * is read only when `allowKeychain` is set (the person pressed Re-check). This module never calls it itself.
 */

const SUMMARY = 'https://cursor.com/api/usage-summary';
const PERIOD = 'https://cursor.com/api/dashboard/get-current-period-usage';

export interface CursorHttp {
  get(url: string, token: string): Promise<{ status: number; body: unknown }>;
  post(url: string, token: string): Promise<{ status: number; body: unknown }>;
}

export async function read(opts?: {
  now?: number;
  authPath?: string;
  readAuth?: () => unknown;
  /** Only the Re-check button sets this. Automatic refresh must leave it false. */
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
  const http = opts?.http;
  if (!http) return { error: USAGE_READERS.cursor.signedOut };
  const now = opts?.now ?? Date.now();
  let summary: { status: number; body: unknown };
  try { summary = await http.get(SUMMARY, token); } catch { return { error: USAGE_READERS.cursor.failed }; }
  if (summary.status === USAGE_READERS.httpUnauthorized || summary.status === USAGE_READERS.httpForbidden) return { error: USAGE_READERS.cursor.unauthorized };
  if (summary.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.cursor.http(summary.status) };
  const parsed = parseCursorSummary(summary.body, now);
  if (parsed === 'shape') return { error: USAGE_READERS.cursor.badShape };
  if (parsed !== 'need-period') return [parsed];
  let period: { status: number; body: unknown };
  try { period = await http.post(PERIOD, token); } catch { return { error: USAGE_READERS.cursor.failed }; }
  if (period.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.cursor.http(period.status) };
  const win = parseCursorPeriod(period.body, now);
  if (!win) return { error: USAGE_READERS.cursor.badShape };
  return [win];
}

export function parseCursorSummary(body: unknown, measuredAt: number): UsageReading | 'shape' | 'need-period' {
  if (!isObj(body)) return 'shape';
  const plan = isObj(body.individualUsage) && isObj(body.individualUsage.plan) ? body.individualUsage.plan : undefined;
  if (!plan) return 'shape';
  const membership = typeof body.membershipType === 'string' ? body.membershipType : '';
  const percents = [plan.totalPercentUsed, plan.autoPercentUsed, plan.apiPercentUsed];
  if (!percents.every((n) => typeof n === 'number' && Number.isFinite(n))) return 'shape';
  const allZero = percents.every((n) => n === 0);
  if (membership.startsWith('unified') || allZero) return 'need-period';
  return readingFrom(plan, body.billingCycleEnd, membership, measuredAt) ?? 'shape';
}

export function parseCursorPeriod(body: unknown, measuredAt: number): UsageReading | null {
  if (!isObj(body) || !isObj(body.planUsage)) return null;
  const plan = body.planUsage;
  if (![plan.totalPercentUsed, plan.autoPercentUsed, plan.apiPercentUsed].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100)) return null;
  return readingFrom(plan, body.billingCycleEnd, undefined, measuredAt);
}

function readingFrom(plan: Record<string, unknown>, end: unknown, membership: string | undefined, measuredAt: number): UsageReading | null {
  const auto = num(plan.autoPercentUsed);
  const api = num(plan.apiPercentUsed);
  const total = num(plan.totalPercentUsed);
  if (auto === undefined || api === undefined || total === undefined) return null;
  const resetsAt = typeof end === 'string' && Number.isFinite(Date.parse(end)) ? Date.parse(end) : undefined;
  const window = (name: string, id: string, usedPct: number): UsageWindow => ({
    name, id, usedPct: Math.round(usedPct * USAGE_READERS.pctScale) / USAGE_READERS.pctScale, ...(resetsAt !== undefined ? { resetsAt } : {}),
  });
  const pools = USAGE_READERS.cursor.pools;
  return {
    windows: [
      window(pools.plan, 'plan_weekly', total),
      window(pools.cursor, 'cursor_models_weekly', auto),
      window(pools.other, 'other_models_weekly', api),
    ],
    ...(membership ? { plan: membership } : {}),
    source: USAGE_READERS.cursor.source,
    measuredAt,
    quality: 'measured',
  };
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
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

/** Cookie session. Called only when a reading runs. Tests pass their own http. */
export function cursorSessionHttp(): CursorHttp {
  const call = async (url: string, token: string, method: 'GET' | 'POST'): Promise<{ status: number; body: unknown }> => {
    const res = await fetch(url, {
      method,
      headers: {
        Cookie: `WorkosCursorSessionToken=${token}`,
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    let body: unknown = {};
    try { body = await res.json(); } catch { body = {}; }
    return { status: res.status, body };
  };
  return { get: (url, token) => call(url, token, 'GET'), post: (url, token) => call(url, token, 'POST') };
}

/** macOS Keychain service cursor-access-token. Callers must pass this only for a manual Re-check. */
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
