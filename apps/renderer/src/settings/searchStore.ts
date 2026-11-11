import { create } from 'zustand';

/**
 * ticket 1183 r2: the Settings search lives in two places that must agree: the box in the rail (or the top row at 1024) and the results list in the main pane.
 * `picked` = a result was chosen, so the main pane shows that page (the text stays, so the next result is one arrow away); typing again brings the list back.
 */
interface SearchState { query: string; active: string | null; chosen: string | null; picked: boolean; setQuery(q: string): void; setActive(id: string | null): void; choose(id: string): void; clear(): void }
export const useSettingsSearch = create<SearchState>((set) => ({
  query: '', active: null, chosen: null, picked: false,
  setQuery: (query) => set({ query, active: null, picked: false }),
  setActive: (active) => set({ active }),
  choose: (id) => set({ chosen: id, active: id, picked: true }),
  clear: () => set({ query: '', active: null, chosen: null, picked: false }),
}));
