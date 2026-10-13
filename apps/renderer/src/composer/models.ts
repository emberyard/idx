import { MODELS } from '#config';
import type { ModelInfo } from '../host/rpc';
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

export interface ModelRow { value: string; label: string; description?: string }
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
export function buildModelMenu(models: readonly ModelInfo[], provider: ModelProvider): ModelMenu {
  const def = models.find(isDefaultModel);
  const now = provider === 'claude' ? defaultName(models) : null;
  const auto: ModelRow = {
    value: def?.value ?? MODELS.defaultAlias,
    label: MODELS.autoLabel,
    description: provider === 'claude' ? MODELS.autoHint.claude(now) : MODELS.autoHint.gemini(),
  };
  const rows = orderModels(models.filter((m) => m !== def)).map((m): ModelRow => {
    const description = m.description ? truncate(m.description, MODELS.descriptionMaxChars) : tierHint(idOf(m));
    return { value: m.value, label: m.displayName, ...(description ? { description } : {}) };
  });
  return { provider, providerLabel: MODELS.providerLabel[provider], auto, rows };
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
  return hit?.displayName ?? model;
}

/**
 * THE seam for "which models can this chat use" (ticket 76). Every picker reads its list from here, never from
 * `session.models` directly. Ticket 78: it asks the per-account model API (`account.models`) for the chat's account
 * (the live session's, else the draft's), so Claude subscriptions, API keys, cloud-provider ids, Gemini and custom
 * endpoints each show their own list. When that account has no list yet (`source: 'none'`, nothing cached) it falls
 * back to the host's `session.models` (live session, else the Gemini draft's profile), as before.
 */
export function useChatModels(): { models: readonly ModelInfo[]; provider: ModelProvider; status: 'loading' | 'ready' | 'error' } {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useIdx(selectActiveSessionId);
  const models = useIdx((s) => s.models);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  // The chat's account: the live session's, else the draft's.
  const accountId = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId ?? null; });
  // Gemini parity: the list belongs to the chat's CLI. A Gemini chat/draft must not keep showing Claude's models.
  const gemini = useIdx((s) => { const id = selectActiveSessionId(s); return id ? s.sessions[id]?.kind === 'gemini' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'gemini'; });
  const load = useAsync(async () => {
    let list: ModelInfo[] = [];
    if (accountId) {
      const res = await client.call('account.models', { id: accountId }).catch(() => null);
      list = res?.models ?? [];
    }
    if (list.length === 0) {
      list = await client.call('session.models', sessionId ? { sessionId } : gemini && draftProfileId ? { profileId: draftProfileId } : {});
    }
    if (list.length > 0 || gemini) store.setState({ models: list });
    return list;
  }, [sessionId, draftProfileId, accountId, gemini]);
  return { models, provider: gemini ? 'gemini' : 'claude', status: load.status === 'error' ? 'error' : load.status === 'ready' ? 'ready' : 'loading' };
}
