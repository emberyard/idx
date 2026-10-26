import { create } from 'zustand';
import { topFinding, watchList, type Finding } from './observer';

/** ticket 514: what the Observer found, held once per window by the engine and read by the Watch list and the chat rows. */
export interface ObserverState {
  byChat: Readonly<Record<string, readonly Finding[]>>;
  list: readonly Finding[];
  set(found: ReadonlyMap<string, readonly Finding[]>): void;
}
const same = (a: readonly Finding[], b: readonly Finding[]): boolean => a.length === b.length && a.every((x, i) => x.sessionId === b[i]!.sessionId && x.rule === b[i]!.rule && x.from === b[i]!.from && x.text === b[i]!.text);

export const useObserverStore = create<ObserverState>((set, get) => ({
  byChat: {}, list: [],
  set: (found) => {
    const list = watchList([...found.values()]);
    const prev = get();
    // Nothing found before and nothing now: no render. Otherwise the texts carry ages, so they are replaced.
    if (list.length === 0 && prev.list.length === 0) return;
    if (same(list, prev.list) && found.size === Object.keys(prev.byChat).length) return;
    set({ byChat: Object.fromEntries(found), list });
  },
}));

/** The mark a chat row shows: its top finding, or null. */
export const useTopFinding = (sessionId: string): Finding | null => useObserverStore((s) => topFinding(s.byChat[sessionId] ?? []));
