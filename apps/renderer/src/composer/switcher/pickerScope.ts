import { MODEL_SWITCHER, MODELS } from '#config';
import type { PickRow, SwitchAccount } from './switcherModel';

/**
 * Ticket 1370 (owner, 16:57): which providers the model search shows. These are pure rules; the tray and Settings › Agents and accounts
 * keep the choice in prefs, so it lasts across chats and restarts.
 *
 * Scope keys:
 * - an agent: `claude`, `codex`, `gemini`, … (an added ACP agent is `acp:<account id>`);
 * - one account: `acct:<account id>`;
 * - a quick filter: `local` (models served on this Mac), `quota` (accounts with room left).
 *
 * `include` lists what to show only (empty = everything). `hidden` is what is left out for good (Settings "Show in model picker" off, or
 * Hide on a chip or group). Typed in the search box: `-gemini` or `!gemini` hides, `claude:` or `@claude` shows only. The search never
 * hides anything silently: `apply` counts what the filters left out, so the footer can offer to show it.
 */

export const LOCAL_KEY = 'local';
export const QUOTA_KEY = 'quota';
export const accountKey = (accountId: string): string => `acct:${accountId}`;
export const agentKey = (r: Pick<PickRow, 'agent' | 'accountId'>): string => (r.agent === 'acp' ? `acp:${r.accountId}` : r.agent);

/** A row served on this Mac: its own facts say Local, or its account is a custom endpoint set to Local. */
export function isLocalRow(r: Pick<PickRow, 'facts'>, account: Pick<SwitchAccount, 'profile'> | undefined): boolean {
  if (r.facts !== undefined && r.facts.split(MODELS.facts.separator).includes(MODELS.facts.local)) return true;
  return account?.profile.config?.endpointMode === 'local';
}

/** The account has room: not at its limit and not waiting for pay. Unknown usage counts as room (never guessed as full). */
export const hasQuota = (a: Pick<SwitchAccount, 'limit'> | undefined): boolean => !a || (a.limit.tone !== 'limited' && a.limit.tone !== 'pay');

export interface ScopeWord { key: string; words: readonly string[] }

/** The words that name each scope key in a typed query: the agent id, its name, and `local`. Lower case. */
export function scopeWords(accounts: readonly Pick<SwitchAccount, 'id' | 'agent' | 'cliName' | 'label'>[]): ScopeWord[] {
  const out = new Map<string, Set<string>>();
  const add = (key: string, ...ws: string[]) => {
    const set = out.get(key) ?? new Set<string>();
    for (const w of ws) { const f = w.toLowerCase().replace(/[^a-z0-9]+/g, ''); if (f.length >= 2) set.add(f); }
    out.set(key, set);
  };
  for (const a of accounts) {
    const key = agentKey({ agent: a.agent, accountId: a.id });
    add(key, a.agent === 'acp' ? '' : a.agent, a.cliName);
  }
  add(LOCAL_KEY, 'local', 'ollama');
  return [...out].map(([key, ws]) => ({ key, words: [...ws] }));
}

/** The scope key a typed word names (exact word, else a unique start of at least 3 letters), or null. */
export function scopeOf(word: string, words: readonly ScopeWord[]): string | null {
  const w = word.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (w.length < 2) return null;
  const exact = words.find((s) => s.words.includes(w));
  if (exact) return exact.key;
  if (w.length < 3) return null;
  const starts = words.filter((s) => s.words.some((x) => x.startsWith(w)));
  return starts.length === 1 ? starts[0]!.key : null;
}

export interface TypedScope { text: string; include: string[]; exclude: string[] }

/**
 * Pulls the typed filters out of a query: `-x` / `!x` hide, `x:` / `@x` show only. Only words that name a provider count (`qwen3:32b` stays
 * search text, so does `-instruct`); everything else is the search.
 */
export function parseTypedScope(query: string, words: readonly ScopeWord[]): TypedScope {
  const include: string[] = [];
  const exclude: string[] = [];
  const rest: string[] = [];
  for (const tok of query.split(/\s+/).filter(Boolean)) {
    const ex = /^[-!](.+)$/.exec(tok);
    const inc = /^@(.+)$/.exec(tok) ?? /^([^:]+):$/.exec(tok);
    const key = ex ? scopeOf(ex[1]!, words) : inc ? scopeOf(inc[1]!, words) : null;
    if (key && ex) exclude.push(key);
    else if (key && inc) include.push(key);
    else rest.push(tok);
  }
  return { text: rest.join(' '), include, exclude };
}

export interface ScopeState { include: readonly string[]; hidden: readonly string[] }

/** Whether one row passes. Providers in `include` are either/or; the quick filters (local, quota) must all hold; `hidden` always wins. */
export function passes(r: PickRow, s: ScopeState, accountOf: (id: string) => SwitchAccount | undefined): boolean {
  const a = accountOf(r.accountId);
  const ak = agentKey(r);
  if (s.hidden.includes(ak) || s.hidden.includes(accountKey(r.accountId))) return false;
  const providers = s.include.filter((k) => k !== LOCAL_KEY && k !== QUOTA_KEY);
  if (providers.length > 0 && !providers.includes(ak) && !providers.includes(accountKey(r.accountId))) return false;
  if (s.include.includes(LOCAL_KEY) && !isLocalRow(r, a)) return false;
  if (s.include.includes(QUOTA_KEY) && !hasQuota(a)) return false;
  return true;
}

/** The rows that pass, and how many the filters left out (for "N more in hidden providers · Show"). */
export function applyScope(rows: readonly PickRow[], s: ScopeState, accountOf: (id: string) => SwitchAccount | undefined): { shown: PickRow[]; left: number } {
  const shown = rows.filter((r) => passes(r, s, accountOf));
  return { shown, left: rows.length - shown.length };
}

/** "Only these models" for one account: blank keeps every model; the agent's own choice (Auto) and the model in use always stay. */
export function onlyThese(rows: readonly PickRow[], only: readonly string[] | undefined, keep: (r: PickRow) => boolean): PickRow[] {
  if (!only || only.length === 0) return [...rows];
  const set = new Set(only.map((x) => x.trim()).filter(Boolean));
  return rows.filter((r) => r.auto || set.has(r.value) || keep(r));
}

/** A chip toggles one key in `include`. */
export const toggleKey = (list: readonly string[], key: string): string[] => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

/** Stored lists stay small and clean. */
export const cleanKeys = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200))].slice(0, MODEL_SWITCHER.scopeMaxKeys) : []);
