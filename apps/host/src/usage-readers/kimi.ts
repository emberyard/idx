import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UNITS, USAGE_READERS } from '@idx/protocol/config';
import type { UsageReadResult, UsageReading, UsageWindow } from './types.js';

/**
 * IDX-1267: Kimi Code plan usage, read-only, with what the kimi CLI (0.20.1) already saved on this Mac. Two ways Kimi is used:
 *
 * 1. The Kimi Code subscription (provider `managed:kimi-code`, signed in with `kimi login`): `GET <base>/usages` with the saved access
 *    token (`~/.kimi-code/credentials/kimi-code.json`, key `access_token`; base `https://api.kimi.com/coding/v1`, or the provider's
 *    `base_url`). The answer has `usage` (the weekly bucket: used, limit, reset) and `limits[]` (each `{ detail: { used | remaining, limit,
 *    resetAt }, window: { duration, timeUnit } }`; the 5-hour one is the window nearest 300 minutes). Found in the CLI's own bundled
 *    usage fetcher and in how Orca reads it. The token lives 15 minutes and the CLI refreshes it while it runs. IDX never refreshes it
 *    (a refresh rotates the token and could sign the CLI out): an expired token says "run kimi", like Orca.
 * 2. A Moonshot platform API key (a provider of type `kimi` with `api_key`, e.g. `https://api.moonshot.ai/v1`): no plan window exists, only
 *    the prepaid balance, `GET <base>/users/me/balance` (platform.kimi.ai/docs/api/balance, read 21 Nov 2026): `data.available_balance`
 *    in USD (CNY on api.moonshot.cn). Shown as API key credits left.
 *
 * Which one is used follows `default_model` in `~/.kimi-code/config.toml` (its model's provider). Tokens and keys are never logged.
 */

const DEFAULT_BASE = 'https://api.kimi.com/coding/v1';
const MANAGED = 'managed:kimi-code';
const { sessionMinutes: SESSION_MINUTES, weekMinutes: WEEK_MINUTES, expirySlackS: EXPIRY_SLACK_S } = USAGE_READERS.kimi;
const MIN_PER_HOUR = UNITS.minutesPerHour;

export interface KimiHttp {
  (url: string, token: string): Promise<{ status: number; body: unknown }>;
}

export interface KimiReadOpts {
  now?: number;
  home?: string;
  readFile?: (path: string) => string;
  http?: KimiHttp;
}

export async function read(opts: KimiReadOpts = {}): Promise<UsageReadResult> {
  const C = USAGE_READERS.kimi;
  const home = opts.home ?? join(homedir(), '.kimi-code');
  const readFile = opts.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  const now = opts.now ?? Date.now();
  const http = opts.http ?? defaultHttp;
  let config: KimiConfig = { providers: {}, models: {} };
  try { config = parseKimiConfig(readFile(join(home, 'config.toml'))); } catch { /* no config: the subscription sign-in is the only way */ }
  const route = routeOf(config);
  if (route.kind === 'api-key') {
    const base = (route.baseUrl ?? '').replace(/\/+$/, '');
    const refused = refuseHost(base, C.hosts.apiKey);
    if (refused) return { error: refused };
    if (!/^https:\/\/api\.moonshot\.(ai|cn)\/v1$/.test(base)) return { error: C.otherProvider };
    let res: { status: number; body: unknown };
    try { res = await http(`${base}/users/me/balance`, route.apiKey); } catch { return { error: C.failed }; }
    if (res.status === USAGE_READERS.httpUnauthorized || res.status === USAGE_READERS.httpForbidden) return { error: C.unauthorized };
    if (res.status !== USAGE_READERS.httpOk) return { error: C.http(res.status) };
    const got = parseKimiBalance(res.body, now, base.endsWith('.cn') ? 'CNY' : 'USD');
    return 'error' in got ? { error: C.badShape } : [got];
  }
  let creds: unknown;
  try { creds = JSON.parse(readFile(join(home, 'credentials', 'kimi-code.json'))); } catch { return { error: C.signedOut }; }
  if (!isObj(creds) || typeof creds.access_token !== 'string' || creds.access_token === '') return { error: C.signedOut };
  if (typeof creds.expires_at === 'number' && creds.expires_at - now / UNITS.secondMs <= EXPIRY_SLACK_S) return { error: C.expired };
  const base = (route.kind === 'managed' && route.baseUrl ? route.baseUrl : DEFAULT_BASE).replace(/\/+$/, '');
  const refused = refuseHost(base, C.hosts.managed);
  if (refused) return { error: refused };
  let res: { status: number; body: unknown };
  try { res = await http(`${base}/usages`, creds.access_token); } catch { return { error: C.failed }; }
  if (res.status === USAGE_READERS.httpUnauthorized || res.status === USAGE_READERS.httpForbidden) return { error: C.expired };
  if (res.status !== USAGE_READERS.httpOk) return { error: C.http(res.status) };
  const got = parseKimiUsages(res.body, now);
  return 'error' in got ? { error: C.badShape } : [got];
}

/**
 * Finding 22: null when `base` is https on the default port, with no user info, to one of `hosts`; else the plain message to show.
 * The token is never sent anywhere else, whatever `base_url` the config file says.
 */
export function refuseHost(base: string, hosts: readonly string[]): string | null {
  const C = USAGE_READERS.kimi;
  let u: URL;
  try { u = new URL(base); } catch { return C.otherProvider; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '' || !hosts.includes(host)) return C.untrustedHost(host || base);
  return null;
}

/** The `/usages` answer: the weekly bucket from `usage`, the 5-hour one from `limits[]`. Numbers may come as strings; spellings drifted. */
export function parseKimiUsages(body: unknown, measuredAt: number): UsageReading | { error: 'shape' } {
  if (!isObj(body)) return { error: 'shape' };
  const windows: UsageWindow[] = [];
  const weekly = isObj(body.usage) ? bucket(body.usage) : undefined;
  if (weekly) windows.push({ name: USAGE_READERS.kimi.weeklyName, id: 'seven_day', ...weekly });
  const limits = Array.isArray(body.limits) ? body.limits.filter(isObj) : [];
  let best: { b: NonNullable<ReturnType<typeof bucket>>; gap: number; minutes: number } | undefined;
  for (const l of limits) {
    const b = isObj(l.detail) ? bucket(l.detail) : bucket(l);
    if (!b) continue;
    const minutes = isObj(l.window) ? windowMinutes(l.window) ?? SESSION_MINUTES : SESSION_MINUTES;
    if (minutes >= WEEK_MINUTES) continue;
    const gap = Math.abs(minutes - SESSION_MINUTES);
    if (!best || gap < best.gap) best = { b, gap, minutes };
  }
  if (best) windows.push({ name: USAGE_READERS.kimi.sessionName, id: 'five_hour', ...best.b });
  if (windows.length === 0) return { error: 'shape' };
  return { windows, source: USAGE_READERS.kimi.source, measuredAt, quality: 'measured' };
}

/** The platform balance answer (`{ code: 0, data: { available_balance, voucher_balance, cash_balance }, status: true }`). */
export function parseKimiBalance(body: unknown, measuredAt: number, currency: 'USD' | 'CNY'): UsageReading | { error: 'shape' } {
  if (!isObj(body) || !isObj(body.data)) return { error: 'shape' };
  const available = num(body.data.available_balance);
  if (available === undefined) return { error: 'shape' };
  return {
    windows: [{ name: USAGE_READERS.kimi.balanceName(currency), id: 'api_key_credits', left: Math.max(0, Math.round(available * 100) / 100) }],
    source: USAGE_READERS.kimi.balanceSource, measuredAt, quality: 'measured',
  };
}

function bucket(o: Record<string, unknown>): { usedPct: number; resetsAt?: number } | undefined {
  const limit = num(o.limit);
  let used = num(o.used);
  const remaining = num(o.remaining);
  if (used === undefined && remaining !== undefined && limit !== undefined) used = limit - remaining;
  if (limit === undefined || limit <= 0 || used === undefined) return undefined;
  const pct = Math.min(100, Math.max(0, (used / limit) * 100));
  const raw = o.resetTime ?? o.resetAt ?? o.reset_time ?? o.reset_at;
  const at = typeof raw === 'string' ? Date.parse(raw) : typeof raw === 'number' ? (raw < USAGE_READERS.msThreshold ? raw * UNITS.secondMs : raw) : NaN;
  return { usedPct: Math.round(pct * USAGE_READERS.pctScale) / USAGE_READERS.pctScale, ...(Number.isFinite(at) && at > 0 ? { resetsAt: at } : {}) };
}

function windowMinutes(w: Record<string, unknown>): number | undefined {
  const d = num(w.duration);
  const unit = typeof w.timeUnit === 'string' ? w.timeUnit.toUpperCase() : typeof w.time_unit === 'string' ? w.time_unit.toUpperCase() : '';
  if (d === undefined) return undefined;
  if (unit.includes('SECOND')) return d / UNITS.secondsPerMinute;
  if (unit.includes('MINUTE')) return d;
  if (unit.includes('HOUR')) return d * MIN_PER_HOUR;
  if (unit.includes('DAY')) return d * UNITS.hoursPerDay * MIN_PER_HOUR;
  return undefined;
}

export interface KimiConfig {
  defaultModel?: string;
  providers: Record<string, Record<string, string>>;
  models: Record<string, Record<string, string>>;
}

/** Just enough of TOML for `config.toml`: `[providers.<name>]` / `[models."<name>"]` tables with `key = "string"` lines. */
export function parseKimiConfig(text: string): KimiConfig {
  const out: KimiConfig = { providers: {}, models: {} };
  let table: Record<string, string> | null = null;
  let top = true;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t === '' || t.startsWith('#')) continue;
    const head = /^\[(providers|models)\.(?:"([^"]+)"|([A-Za-z0-9_:.-]+))\]$/.exec(t);
    if (head) { top = false; const map = out[head[1] as 'providers' | 'models']; table = map[head[2] ?? head[3]!] ??= {}; continue; }
    if (t.startsWith('[')) { top = false; table = null; continue; }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(t);
    if (!kv) continue;
    if (top && kv[1] === 'default_model') out.defaultModel = kv[2]!;
    else if (table) table[kv[1]!] = kv[2]!;
  }
  return out;
}

type Route = { kind: 'managed'; baseUrl?: string | undefined } | { kind: 'api-key'; apiKey: string; baseUrl?: string | undefined };

function routeOf(c: KimiConfig): Route {
  const model = c.defaultModel ? c.models[c.defaultModel] : undefined;
  const providerName = model?.provider ?? (c.defaultModel?.includes('/') ? c.defaultModel.split('/')[0] : undefined);
  const provider = providerName ? c.providers[providerName] : undefined;
  if (providerName && providerName !== MANAGED && provider?.api_key) return { kind: 'api-key', apiKey: provider.api_key, baseUrl: provider.base_url };
  return { kind: 'managed', baseUrl: c.providers[MANAGED]?.base_url };
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

async function defaultHttp(url: string, token: string): Promise<{ status: number; body: unknown }> {
  const ctl = AbortSignal.timeout(USAGE_READERS.timeoutMs);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: ctl });
  let body: unknown = {};
  try { body = await res.json(); } catch { body = {}; }
  return { status: res.status, body };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
