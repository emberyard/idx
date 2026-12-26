import { MODEL_MENU } from '#config';
import { usePrefs } from '../../theme/prefs';
import type { AgentGroup, PickRow } from './switcherModel';

/** Ticket 1698: a star belongs to one CLI. The prefs hold `starredModels` (CLI -> model ids, newest first); `pinnedModels` is only the old flat list, kept until each id is placed. */

/** The starred model ids of one CLI. */
export const starsOf = (starred: Readonly<Record<string, readonly string[]>>, agent: string): readonly string[] => starred[agent] ?? [];

/** Stars after one click: the model is added to (or taken from) its own CLI's list only. */
export function toggledStars(starred: Readonly<Record<string, readonly string[]>>, agent: string, id: string): Record<string, string[]> {
  const cur = starred[agent] ?? [];
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur].slice(0, MODEL_MENU.copy.pinnedMax);
  const out: Record<string, string[]> = { ...Object.fromEntries(Object.entries(starred).map(([k, v]) => [k, [...v]] as const)), [agent]: next };
  if (next.length === 0) delete out[agent];
  return out;
}

/**
 * The one-time move of the old flat list: each id goes to the first CLI whose catalogue lists it. An id no catalogue lists (yet) stays in
 * the old list, never dropped. Returns null when nothing moves.
 */
export function migratedStars(legacy: readonly string[], starred: Readonly<Record<string, readonly string[]>>, groups: readonly AgentGroup[], rowsBy: ReadonlyMap<string, readonly PickRow[]>): { legacy: string[]; starred: Record<string, string[]> } | null {
  if (legacy.length === 0) return null;
  const left: string[] = [];
  let out: Record<string, string[]> = Object.fromEntries(Object.entries(starred).map(([k, v]) => [k, [...v]] as const));
  let moved = false;
  for (const id of legacy) {
    const g = groups.find((x) => x.accounts.some((a) => (rowsBy.get(a.id) ?? []).some((r) => r.value === id && !r.auto)));
    if (!g) { left.push(id); continue; }
    moved = true;
    if (!(out[g.agent] ?? []).includes(id)) out = { ...out, [g.agent]: [...(out[g.agent] ?? []), id].slice(0, MODEL_MENU.copy.pinnedMax) };
  }
  return moved ? { legacy: left, starred: out } : null;
}

/** Star or unstar a model of one CLI in the prefs. */
export function toggleStar(agent: string, id: string): void {
  const p = usePrefs.getState();
  p.update({ starredModels: toggledStars(p.starredModels, agent, id) });
}

/** The one read of the stars (per CLI), and of the old flat list still waiting to be placed: swap the store here. */
export const useStars = (): Readonly<Record<string, readonly string[]>> => usePrefs((p) => p.starredModels);
export const useLegacyStars = (): readonly string[] => usePrefs((p) => p.pinnedModels);

/** Writes what `migratedStars` moved. */
export function saveMigratedStars(m: { legacy: string[]; starred: Record<string, string[]> }): void {
  usePrefs.getState().update({ pinnedModels: m.legacy, starredModels: m.starred });
}

/** ticket 2057: the person's own "uncensored" marks, beside the stars: provider and model id -> yes or no; no entry = automatic. */
export const markKey = (agent: string, id: string): string => `${agent}:${id}`;
export const useModelMarks = (): Readonly<Record<string, boolean>> => usePrefs((p) => p.uncensoredMarks);
export function setModelMark(agent: string, id: string, mark: boolean | null): void {
  const p = usePrefs.getState();
  const { [markKey(agent, id)]: _old, ...rest } = p.uncensoredMarks;
  p.update({ uncensoredMarks: mark === null ? rest : { ...rest, [markKey(agent, id)]: mark } });
}
