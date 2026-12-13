import { LAST_USED, MODELS } from '#config';
import { useSyncExternalStore } from 'react';
import { usePrefs } from '../theme/prefs';

/** ticket 471: a Grok model id ("grok-4.7", "grok-build-plan"). Older builds wrote a Grok pick under Claude's key and into `lastModel`. */
const looksGrok = (id: string): boolean => /^grok[-.]/i.test(id);

/**
 * Model last picked per project (localStorage; a per-viewer convenience, so failures are ignored).
 * ticket 471: a Grok pick an older build stored under the project's plain (Claude) key is moved to the Grok key here, in memory, and written
 * back on the next pick. Nothing else is touched: every Claude, Gemini and Cursor choice stays where it is.
 */
function read(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(MODELS.prefsStorageKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    const all = Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
    for (const [key, value] of Object.entries(all)) {
      if (key.includes('#') || !looksGrok(value)) continue;
      delete all[key];
      if (all[`${key}#grok`] === undefined) all[`${key}#grok`] = value;
    }
    return all;
  } catch {
    return {};
  }
}

/** The CLIs whose model pick is kept apart from Claude's (`<project>#<cli>`): a model id belongs to one CLI and never crosses to another. */
const OWN_MEMORY: ReadonlySet<string> = new Set(['gemini', 'cursor', 'grok', 'kimi', 'opencode', 'acp']);
const keyFor = (projectId: string, provider?: string): string => (provider !== undefined && OWN_MEMORY.has(provider) ? `${projectId}#${provider}` : projectId);

/** ticket 827: the model last used with this CLI in any project (a new chat anywhere starts on it). */
export const lastModelForCli = (provider?: string): string | null => read()[keyFor(LAST_USED.anyProjectKey, provider)] ?? null;

export function modelForProject(projectId: string | null, provider?: string): string | null {
  return projectId ? read()[keyFor(projectId, provider)] ?? null : null;
}

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === MODELS.prefsStorageKey) cb(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(cb); window.removeEventListener('storage', onStorage); };
};

/** The Claude model last used on any chat (a Grok id an older build stored here is not one). */
function claudeLast(): string | null {
  const last = usePrefs.getState().lastModel ?? lastModelForCli();
  return last !== null && looksGrok(last) ? null : last;
}

/**
 * Model preselected for a new session: the project's last pick for that CLI, else (Claude only) the model last used anywhere,
 * else `null` (the CLI default).
 */
export function preferredModel(projectId: string | null, provider?: string): string | null {
  // ticket 499: Grok starts on the project's pin, else the project's last pick, else the Settings default (null = Grok's own default).
  if (provider === 'grok') return (projectId ? usePrefs.getState().grokStartByProject[projectId]?.model : undefined) ?? lastModelForCli(provider) ?? modelForProject(projectId, provider) ?? usePrefs.getState().grokStart.model;
  // ticket 827: then the model last used with that CLI anywhere (Gemini, Cursor too), not only in this project.
  // ticket 1720: what was used last on any chat comes first; the project's own pick is only a fallback.
  if (provider !== undefined && OWN_MEMORY.has(provider)) return lastModelForCli(provider) ?? modelForProject(projectId, provider);
  return claudeLast() ?? modelForProject(projectId);
}

/** Records a pick (or a session started with an explicit model): globally, and for the project when there is one. */
export function rememberModel(projectId: string | null, model: string, provider?: string): void {
  if (!(provider !== undefined && OWN_MEMORY.has(provider)) && usePrefs.getState().lastModel !== model) usePrefs.getState().update({ lastModel: model });
  try {
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify({ ...read(), ...(projectId ? { [keyFor(projectId, provider)]: model } : {}), [keyFor(LAST_USED.anyProjectKey, provider)]: model }));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
  for (const cb of listeners) cb();
}

/** Ticket 1126: drop this CLI's remembered models (project and global). The next chat uses the CLI default. */
export function forgetModels(provider?: string): void {
  try {
    const all = read();
    for (const key of Object.keys(all)) {
      const own = provider !== undefined && OWN_MEMORY.has(provider);
      if (own ? key.endsWith(`#${provider}`) : !key.includes('#')) delete all[key];
    }
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify(all));
  } catch { /* storage unavailable */ }
  for (const cb of listeners) cb();
}

/**
 * Ticket 1699: the store's model list belongs to ONE account (`modelsAccount`, the one the composer last loaded). Judging another account's remembered
 * model against it called a model "not offered any more" while its own CLI still listed it. For any other account the list is not known here: empty.
 */
export function listFor<M>(s: { models: readonly M[]; modelsAccount: string | null }, profileId: string | null | undefined): readonly M[] {
  return profileId != null && s.modelsAccount === profileId ? s.models : [];
}

/** A remembered id still on the account's list, else null (the CLI default). An empty list means the list is not known yet, so the id stays. */
export function modelStillListed(model: string | null, listed: readonly { value: string; resolvedModel?: string | undefined }[]): { model: string | null; dropped: boolean } {
  if (model === null || listed.length === 0) return { model, dropped: false };
  const ok = listed.some((m) => m.value === model || m.resolvedModel === model);
  return ok ? { model, dropped: false } : { model: null, dropped: true };
}

/** `preferredModel`, re-rendering when a pick is made here or in another window. */
export function usePreferredModel(projectId: string | null): string | null {
  const project = useSyncExternalStore(subscribe, () => modelForProject(projectId));
  const any = useSyncExternalStore(subscribe, () => lastModelForCli());
  const last = usePrefs((p) => p.lastModel ?? any);
  return (last !== null && looksGrok(last) ? null : last) ?? project;
}
