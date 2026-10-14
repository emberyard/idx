import { ACCOUNTS, MODELS, parseModelIds, type EarlyModel } from '#config';
import type { ModelInfo, Profile } from '../host/rpc';
import { useMemo } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';

/**
 * Model catalogue shaping. Everything derives from the list the CLI reports at runtime
 * (`supportedModels()`, cached by the host). No model id, family name or version is written here:
 * a "family" is whatever an id looks like with its trailing version numbers removed.
 */

interface Parsed { family: string; version: number[] | null }

const idOf = (m: ModelInfo): string => m.resolvedModel ?? m.value;

/** `x-y-5-5` → family `x-y`, version [5, 5]. A trailing 8-digit date stamp and `[...]` tags are ignored. */
export function parseModelId(id: string): Parsed {
  const clean = id.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  const m = /^(.*?[a-z][a-z0-9]*?)((?:[-.]\d+)+)$/.exec(clean);
  if (m && m[1] !== undefined && m[2] !== undefined) return { family: m[1], version: m[2].slice(1).split(/[-.]/).map(Number) };
  // Version in the middle (`x-2.5-pro`): the family is the id without it (`x-pro`).
  const mid = /^(.*?[a-z][a-z0-9]*?)[-.](\d+(?:[-.]\d+)*)([-.].*[a-z].*)$/.exec(clean);
  if (mid && mid[1] !== undefined && mid[2] !== undefined && mid[3] !== undefined) {
    return { family: `${mid[1]}${mid[3]}`, version: mid[2].split(/[-.]/).map(Number) };
  }
  return { family: clean, version: null };
}

function compareVersions(a: number[] | null, b: number[] | null): number {
  if (!a || !b) return 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The agent's own "pick for me" row: Claude Code's `default` alias, or the Gemini CLI's `auto`. */
export const isDefaultModel = (m: ModelInfo): boolean => m.isDefault === true || m.value === MODELS.defaultAlias || m.value === MODELS.autoAlias;

export type ModelProvider = keyof typeof MODELS.providerLabel;

export interface ModelRow { value: string; label: string; description?: string; /** ticket 97: typed by the user, saved on the account. */ custom?: boolean; /** ticket 153: built-in early model (shows the Early tag). */ early?: boolean }
/** The model picker, flat: the auto row (always), then every other model. */
export interface ModelMenu { provider: ModelProvider; providerLabel: string; auto: ModelRow; rows: ModelRow[] }

function truncate(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** A generic hint from tier words in the id (`MODELS.tierHints`), plus "Preview"; null when none applies. */
export function tierHint(id: string): string | null {
  const words = id.toLowerCase().split(/[^a-z0-9]+/);
  const tier = MODELS.tierHints.find(([w]) => words.includes(w))?.[1] ?? null;
  const preview = words.includes(MODELS.previewWord) ? MODELS.previewLabel : null;
  return [tier, preview].filter(Boolean).join(' · ') || null;
}

/** ticket 92: what a Gemini-shaped id (`<brand>-<version>-<tier>[-<suffix>]`) says about itself. */
export interface GeminiName { label: string; tier: string; version: number[]; preview: boolean }

const titleCase = (w: string): string => (w === '' ? w : `${w[0]!.toUpperCase()}${w.slice(1)}`);

/**
 * ticket 92: a friendly name from a Gemini id's shape: `<brand>-3.1-pro-preview` → "Gemini 3.1 Pro · Preview". Pure; reads
 * only words from `MODELS.gemini`. Null for any other shape (the caller keeps the raw id).
 */
export function geminiModelName(id: string): GeminiName | null {
  const G = MODELS.gemini;
  const clean = id.trim().toLowerCase();
  for (const [word, brand] of G.brands) {
    if (!clean.startsWith(`${word}-`)) continue;
    const rest = clean.slice(word.length + 1);
    const v = /^(\d+(?:\.\d+)*)-(.+)$/.exec(rest);
    if (!v || v[1] === undefined || v[2] === undefined) return null;
    // Longest tier word first, so `flash-lite` is never read as `flash` + suffix `lite`.
    const known = [...G.tiers].sort((a, b) => b[0].length - a[0].length).find(([t]) => v[2] === t || v[2]!.startsWith(`${t}-`));
    // Any other leading word names the model (`<brand>-4-argon` → "Gemini 4 Argon"); it sorts after the known tiers.
    const first = v[2].split('-')[0]!;
    if (!known && !/^[a-z][a-z0-9]*$/.test(first)) return null;
    const tier: readonly [string, string] = known ?? ['', titleCase(first)];
    const head = known ? known[0] : first;
    const suffix = v[2] === head ? [] : v[2].slice(head.length + 1).split('-').filter((w) => w !== '');
    if (suffix.some((w) => !/^[a-z0-9]+$/.test(w))) return null;
    // Trailing number groups (a date like `06-05`) stay together on the word before them.
    const words: string[] = [];
    for (const w of suffix) {
      if (/^\d+$/.test(w) && words.length > 0) words[words.length - 1] = `${words[words.length - 1]}${/\d$/.test(words[words.length - 1]!) ? '-' : ' '}${w}`;
      else words.push(G.suffixLabels[w] ?? titleCase(w));
    }
    const label = [`${brand} ${v[1]} ${tier[1]}`, ...words].join(G.separator);
    return { label, tier: tier[0], version: v[1].split('.').map(Number), preview: suffix.includes(MODELS.previewWord) };
  }
  return null;
}

/** The name a row shows: the CLI's own name, unless it is just the raw id and the id has a known shape (ticket 92). */
export function displayNameOf(m: Pick<ModelInfo, 'value' | 'displayName'>): string {
  if (m.displayName !== '' && m.displayName !== m.value) return m.displayName;
  return geminiModelName(m.value)?.label ?? m.value;
}

/**
 * ticket 92: Gemini menu order. Known shapes by tier (strongest first), newest version first (numeric: 3.8 > 3.5 > 3.1 > 3 >
 * 2.5), a release before its preview; ids of any other shape follow in the CLI's order.
 */
function orderGemini(list: readonly ModelInfo[]): Array<{ m: ModelInfo; name: GeminiName | null }> {
  const order = MODELS.gemini.tierOrder;
  const rank = (t: string): number => (order.includes(t) ? order.indexOf(t) : order.length);
  const rows = list.map((m, i) => ({ m, i, name: geminiModelName(m.value) }));
  const known = rows.filter((r) => r.name !== null).sort((a, b) =>
    rank(a.name!.tier) - rank(b.name!.tier) || compareVersions(a.name!.version, b.name!.version) || Number(a.name!.preview) - Number(b.name!.preview) || a.i - b.i);
  return [...known, ...rows.filter((r) => r.name === null)];
}

/** Families keep the CLI's order (first appearance); inside a family, newest version first. */
function orderModels(list: readonly ModelInfo[]): ModelInfo[] {
  const families = new Map<string, ModelInfo[]>();
  for (const m of list) {
    const key = parseModelId(idOf(m)).family;
    families.set(key, [...(families.get(key) ?? []), m]);
  }
  // Stable sort keeps CLI order for equal or unparseable versions.
  return [...families.values()].flatMap((items) => [...items].sort((a, b) => compareVersions(parseModelId(idOf(a)).version, parseModelId(idOf(b)).version)));
}

/**
 * The flat model menu for one agent. The list is already scoped to the chat's agent and account by the host
 * (`session.models`); nothing about models is written here except the aliases and copy in config.
 */
export function buildModelMenu(models: readonly ModelInfo[], provider: ModelProvider, custom: readonly string[] = [], early: readonly EarlyModel[] = MODELS.early[provider]): ModelMenu {
  const def = models.find(isDefaultModel);
  const now = provider === 'claude' ? defaultName(models) : null;
  const auto: ModelRow = {
    value: def?.value ?? MODELS.defaultAlias,
    label: MODELS.autoLabel,
    description: provider === 'claude' ? MODELS.autoHint.claude(now) : MODELS.autoHint.gemini(),
  };
  const rest = models.filter((m) => m !== def);
  const rows = provider === 'gemini' ? geminiRows(rest) : orderModels(rest).map((m): ModelRow => {
    const description = m.description ? truncate(m.description, MODELS.descriptionMaxChars) : tierHint(idOf(m));
    return { value: m.value, label: m.displayName, ...(description ? { description } : {}) };
  });
  // ticket 97: ids the user typed for this account that the CLI does not list (yet), after the listed ones.
  const listed = new Set(models.map((m) => m.value));
  const sep = MODELS.gemini.separator;
  // ticket 153: built-in early models the CLI does not list (same id → the CLI's row wins). They sit with the listed rows.
  for (const e of early) {
    if (listed.has(e.id) || e.id === auto.value) continue;
    listed.add(e.id);
    rows.push({ value: e.id, label: e.name, description: [e.note, `\`${e.id}\``].filter(Boolean).join(sep), early: true });
  }
  // A saved custom id that the CLI or the built-in list now carries is shown once, there (`listed`).
  for (const id of custom) {
    if (listed.has(id) || id === auto.value) continue;
    listed.add(id);
    rows.push({ value: id, label: geminiModelName(id)?.label ?? id, description: `${MODELS.custom.rowHint}${sep}\`${id}\``, custom: true });
  }
  return { provider, providerLabel: MODELS.providerLabel[provider], auto, rows };
}

/**
 * ticket 92: Gemini rows. Friendly names from the id's shape; "Most capable" only on the first row of the strongest tier
 * (so an older Pro never claims it next to a newer one); the raw id stays visible in the secondary line.
 */
function geminiRows(list: readonly ModelInfo[]): ModelRow[] {
  const G = MODELS.gemini;
  let topGiven = false;
  return orderGemini(list).map(({ m, name }): ModelRow => {
    let hint: string | null = null;
    if (m.description) hint = truncate(m.description, MODELS.descriptionMaxChars);
    else if (name && name.tier === G.tierOrder[0] && !topGiven) hint = G.topHint;
    else if (name) hint = G.tierHints[name.tier] ?? null;
    if (name && name.tier === G.tierOrder[0]) topGiven = true;
    const label = displayNameOf(m);
    const description = [hint, label === m.value ? null : `\`${m.value}\``].filter(Boolean).join(G.separator);
    return { value: m.value, label, ...(description ? { description } : {}) };
  });
}

/** True when `current` means "let the agent pick" (no explicit model). */
export const isAutoChoice = (current: string | null | undefined, menu: ModelMenu): boolean =>
  !current || current === MODELS.defaultAlias || current === MODELS.autoAlias || current === menu.auto.value;

/** The real name behind the default row: the explicit row it resolves to, else its description. */
function defaultName(models: readonly ModelInfo[]): string | null {
  const def = models.find(isDefaultModel);
  if (!def) return null;
  if (def.value === MODELS.autoAlias) return def.displayName;
  const twin = def.resolvedModel ? models.find((m) => m !== def && m.resolvedModel === def.resolvedModel) : undefined;
  return twin?.displayName ?? (def.description || def.displayName);
}

/**
 * Display name of the model a session actually uses. `undefined`/the default alias → the CLI's
 * default (named from the list); an unknown cache → `MODELS.unknownLabel`; never a typed-in id.
 */
export function modelLabel(model: string | null | undefined, models: readonly ModelInfo[]): string {
  if (!model || model === MODELS.defaultAlias) return defaultName(models) ?? MODELS.unknownLabel;
  const hit = models.find((m) => m.value === model) ?? models.find((m) => !isDefaultModel(m) && m.resolvedModel === model);
  // ticket 92: a raw Gemini id reads as its friendly name; a custom id (ticket 97) too when it has that shape.
  return hit ? (isDefaultModel(hit) ? hit.displayName : displayNameOf(hit)) : (geminiModelName(model)?.label ?? model);
}

/**
 * THE seam for "which models can this chat use" (ticket 76). Every picker reads its list from here, never from
 * `session.models` directly. Ticket 78: it asks the per-account model API (`account.models`) for the chat's account
 * (the live session's, else the draft's), so Claude subscriptions, API keys, cloud-provider ids, Gemini and custom
 * endpoints each show their own list. When that account has no list yet (`source: 'none'`, nothing cached) it falls
 * back to the host's `session.models` (live session, else the Gemini draft's profile), as before.
 */
/** ticket 97: the model ids a Gemini account saved from its model menu (its `models` field); none for other accounts. */
export const savedCustomModels = (account: Pick<Profile, 'provider' | 'config'> | undefined): string[] =>
  account?.provider === 'gemini' ? parseModelIds(account.config?.models, ACCOUNTS.custom.modelsMax) : [];

/** ticket 98: the chat's account (live session's, else the draft's) and whether its agent is Gemini. */
export function useChatAgent(): { accountId: string | null; gemini: boolean } {
  const accountId = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId ?? null; });
  // Gemini parity: the list belongs to the chat's CLI. A Gemini chat/draft must not keep showing Claude's models.
  const gemini = useIdx((s) => { const id = selectActiveSessionId(s); return id ? s.sessions[id]?.kind === 'gemini' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'gemini'; });
  return { accountId, gemini };
}

export function useChatModels(): {
  models: readonly ModelInfo[]; provider: ModelProvider; status: 'loading' | 'ready' | 'error';
  /** The chat's account (live session's, else the draft's) and its saved custom ids (ticket 97). */
  account: Profile | undefined; custom: string[];
} {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useIdx(selectActiveSessionId);
  const models = useIdx((s) => s.models);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { accountId, gemini } = useChatAgent();
  const load = useAsync(async () => {
    // ticket 98: switching agent or account never shows the previous one's list, even for a moment.
    const prev = store.getState().modelsAccount;
    if (prev !== accountId) store.setState(prev === null ? { modelsAccount: accountId } : { models: [], agentModes: null, modelsAccount: accountId });
    let list: ModelInfo[] = [];
    let modes: string[] | null = null;
    if (accountId) {
      // The host answers from its per-account cache at once (refreshing a stale one in the background) and waits for
      // its no-turn probe only when nothing is known yet.
      const res = await client.call('account.models', { id: accountId }).catch(() => null);
      list = res?.models ?? [];
      modes = res?.modes ?? null;
    }
    if (list.length === 0) {
      list = await client.call('session.models', sessionId ? { sessionId } : gemini && draftProfileId ? { profileId: draftProfileId } : {});
    }
    // A late answer for an account the composer has since left is dropped.
    if (store.getState().modelsAccount !== accountId) return list;
    if (list.length > 0 || gemini) store.setState({ models: list, agentModes: modes });
    return list;
  }, [sessionId, draftProfileId, accountId, gemini]);
  const account = useIdx((s) => (accountId ? s.profiles.find((p) => p.id === accountId) : undefined));
  const custom = useMemo(() => savedCustomModels(account), [account]);
  return { models, provider: gemini ? 'gemini' : 'claude', status: load.status === 'error' ? 'error' : load.status === 'ready' ? 'ready' : 'loading', account, custom };
}
