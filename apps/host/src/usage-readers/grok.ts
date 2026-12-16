import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { USAGE_READERS } from '@idx/protocol/config';
import type { UsageReadResult, UsageReading, UsageWindow } from './types.js';

/**
 * Ticket 795. One real credits response is fixtures/grok-1.0.70-billing.json (grok 1.0.70).
 * The token is the `key` field under the auth.x.ai entry in ~/.grok/auth.json. It is never logged.
 * A second GET of /v1/billing runs only when the credits view has no weekly percent (Orca's fallback).
 */

const CREDITS = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits';
const BILLING = 'https://cli-chat-proxy.grok.com/v1/billing';

export interface GrokFetch {
  (url: string, token: string): Promise<{ status: number; body: unknown }>;
}

export async function read(opts?: {
  now?: number;
  authPath?: string;
  readAuth?: () => unknown;
  fetch?: GrokFetch;
}): Promise<UsageReadResult> {
  const rawAuth = opts?.readAuth ? safeRead(opts.readAuth) : readAuthFile(opts?.authPath ?? join(homedir(), '.grok', 'auth.json'));
  if (rawAuth === 'missing') return { error: USAGE_READERS.grok.signedOut };
  if (rawAuth === 'bad') return { error: USAGE_READERS.grok.badAuth };
  const saved = tokenFrom(rawAuth);
  if (!saved) return { error: USAGE_READERS.grok.signedOut };
  const token = saved.key;
  const now = opts?.now ?? Date.now();
  // IDX-1743: the saved access token expires a few hours after Grok last ran (Grok renews it itself). Asking with it only gets a 401, which
  // used to read as "refused the saved sign-in" while Grok chats worked. An old token is not a sign-out: say Grok renews it, call nothing.
  if (saved.expiresAt !== undefined && saved.expiresAt <= now) return { error: USAGE_READERS.grok.stale };
  const fetchImpl = opts?.fetch ?? defaultFetch;
  let credits: { status: number; body: unknown };
  try { credits = await fetchImpl(CREDITS, token); } catch { return { error: USAGE_READERS.grok.failed }; }
  if (credits.status === USAGE_READERS.httpUnauthorized || credits.status === USAGE_READERS.httpForbidden) return { error: USAGE_READERS.grok.unauthorized };
  if (credits.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.grok.http(credits.status) };
  const weekly = parseGrokBilling(credits.body, now);
  if ('error' in weekly && weekly.error === 'shape') return { error: USAGE_READERS.grok.badShape };
  if (!('error' in weekly)) return [weekly];
  let plain: { status: number; body: unknown };
  try { plain = await fetchImpl(BILLING, token); } catch { return { error: USAGE_READERS.grok.failed }; }
  if (plain.status !== USAGE_READERS.httpOk) return { error: USAGE_READERS.grok.http(plain.status) };
  const monthly = parseGrokBilling(plain.body, now);
  if ('error' in monthly) return { error: USAGE_READERS.grok.badShape };
  return [monthly];
}

/** Accepts the captured credits view, or a monthly used/limit view with the same config envelope. Anything else is rejected. */
export function parseGrokBilling(body: unknown, measuredAt: number): UsageReading | { error: 'shape' | 'no-weekly' } {
  if (!isObj(body) || !isObj(body.config)) return { error: 'shape' };
  const config = body.config;
  const tier = typeof config.subscriptionTier === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,40}$/.test(config.subscriptionTier)
    ? config.subscriptionTier : undefined;
  const period = isObj(config.currentPeriod) ? config.currentPeriod : undefined;
  const end = typeof period?.end === 'string' ? period.end : typeof config.billingPeriodEnd === 'string' ? config.billingPeriodEnd : undefined;
  const resetsAt = end ? Date.parse(end) : undefined;
  const reset = resetsAt !== undefined && Number.isFinite(resetsAt) ? resetsAt : undefined;
  const pct = config.creditUsagePercent;
  const weeklyType = period?.type === 'USAGE_PERIOD_TYPE_WEEKLY' || period?.type === undefined;
  if (typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100 && weeklyType) {
    const window: UsageWindow = { name: USAGE_READERS.grok.weeklyName, id: 'weekly', usedPct: roundPct(pct), ...(reset !== undefined ? { resetsAt: reset } : {}) };
    return { windows: [window], ...(tier ? { plan: tier } : {}), source: USAGE_READERS.grok.source, measuredAt, quality: 'measured' };
  }
  if (typeof pct === 'number') return { error: 'shape' };
  const limit = money(config.monthlyLimit);
  const used = money(config.used);
  if (limit !== undefined && used !== undefined && limit > 0 && used >= 0) {
    const window: UsageWindow = {
      name: USAGE_READERS.grok.monthlyName, id: 'monthly', used, limit, ...(reset !== undefined ? { resetsAt: reset } : {}),
    };
    return { windows: [window], ...(tier ? { plan: tier } : {}), source: USAGE_READERS.grok.source, measuredAt, quality: 'measured' };
  }
  if (pct === undefined && limit === undefined) return { error: 'no-weekly' };
  return { error: 'shape' };
}

function money(v: unknown): number | undefined {
  if (!isObj(v)) return undefined;
  const n = typeof v.val === 'number' ? v.val : typeof v.val === 'string' ? Number(v.val) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function roundPct(n: number): number {
  return Math.round(n * USAGE_READERS.pctScale) / USAGE_READERS.pctScale;
}

/** The saved key and, when the file says it, when it expires (`expires_at`, ISO time; written by grok 1.0.104, seen 16 Dec 2026). */
function tokenFrom(raw: unknown): { key: string; expiresAt?: number } | undefined {
  if (!isObj(raw)) return undefined;
  for (const [key, entry] of Object.entries(raw)) {
    if (!key.startsWith('https://auth.x.ai')) continue;
    if (isObj(entry) && typeof entry.key === 'string' && entry.key.length > 0) {
      const at = typeof entry.expires_at === 'string' ? Date.parse(entry.expires_at) : NaN;
      return Number.isFinite(at) ? { key: entry.key, expiresAt: at } : { key: entry.key };
    }
  }
  return undefined;
}

function readAuthFile(path: string): unknown | 'missing' | 'bad' {
  try { return JSON.parse(readFileSync(path, 'utf8')) as unknown; } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 'missing';
    return 'bad';
  }
}

function safeRead(fn: () => unknown): unknown | 'bad' {
  try { return fn(); } catch { return 'bad'; }
}

async function defaultFetch(url: string, token: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, 'X-XAI-Token-Auth': 'xai-grok-cli', Accept: 'application/json' },
  });
  let body: unknown = {};
  try { body = await res.json(); } catch { body = {}; }
  return { status: res.status, body };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
