import { markKey, unionPicks, withStar } from '@idx/protocol/model-picks';
import { MODEL_MENU } from '#config';
import { changePicks, currentStars, useHostPicks } from '../../store/modelPicks';
import { usePrefs } from '../../theme/prefs';
import type { AgentGroup, PickRow } from './switcherModel';

/** Ticket 1698: a star belongs to one CLI. The prefs hold `starredModels` (CLI -> model ids, newest first); `pinnedModels` is only the old flat list, kept until each id is placed. */

/** The starred model ids of one CLI. */
export const starsOf = (starred: Readonly<Record<string, readonly string[]>>, agent: string): readonly string[] => starred[agent] ?? [];

/** Stars after one click: the model is added to (or taken from) its own CLI's list only. */
export const toggledStars = (starred: Readonly<Record<string, readonly string[]>>, agent: string, id: string): Record<string, string[]> =>
  withStar(starred, agent, id, !starsOf(starred, agent).includes(id));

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

/** Star or unstar a model of one CLI. */
export function toggleStar(agent: string, id: string): void {
  changePicks({ kind: 'star', agent, model: id, on: !starsOf(currentStars(), agent).includes(id) });
}

/** The one read of the stars (per CLI): the host's list, else this window's older copy; and of the old flat list still waiting to be placed. */
export const useStars = (): Readonly<Record<string, readonly string[]>> => {
  const local = usePrefs((p) => p.starredModels);
  return useHostPicks((x) => x.value?.starred) ?? local;
};
export const useLegacyStars = (): readonly string[] => usePrefs((p) => p.pinnedModels);

/** Writes what `migratedStars` moved: this window's copy keeps them (they left the old flat list), and the host gets each new one. */
export function saveMigratedStars(m: { legacy: string[]; starred: Record<string, string[]> }): void {
  const before = currentStars();
  const added = Object.entries(m.starred).flatMap(([agent, ids]) => ids.filter((id) => !starsOf(before, agent).includes(id)).map((model) => ({ agent, model })));
  const p = usePrefs.getState();
  p.update({ pinnedModels: m.legacy, starredModels: useHostPicks.getState().value ? unionPicks({ starred: p.starredModels, marks: {} }, { starred: m.starred, marks: {} }).starred : m.starred });
  for (const a of added) changePicks({ kind: 'star', ...a, on: true });
}

/** ticket 2057: the person's own "uncensored" marks, beside the stars: provider and model id -> yes or no; no entry = automatic. */
export { markKey };
export const useModelMarks = (): Readonly<Record<string, boolean>> => {
  const local = usePrefs((p) => p.uncensoredMarks);
  return useHostPicks((x) => x.value?.marks) ?? local;
};
export function setModelMark(agent: string, id: string, mark: boolean | null): void {
  changePicks({ kind: 'mark', agent, model: id, mark });
}
