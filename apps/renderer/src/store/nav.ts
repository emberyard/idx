/**
 * ticket 66 project-first navigation, per window, persisted with the layout. `expanded`: projects open in place in the
 * sidebar (the active one is added when it comes to the front). `quickOpen` / `quickAll`: the Quick chats section and its
 * "Show all". `homeSort` / `homeFilter`: the projects home's order and search box.
 */
export interface NavState { expanded: string[]; quickOpen: boolean; quickAll: boolean; homeSort: HomeSort; homeFilter: string; /** ticket 249: the Other projects fold (open unless the user closed it). */ otherOpen: boolean }
export type HomeSort = 'recent' | 'name' | 'status';
export const DEFAULT_NAV: NavState = Object.freeze({ expanded: [], quickOpen: false, quickAll: false, homeSort: 'recent', homeFilter: '', otherOpen: true }) as NavState;
/** A saved `nav` (loose layout JSON) → a NavState; anything malformed falls back to the default. */
export function navFromSaved(raw: unknown): NavState {
  if (!raw || typeof raw !== 'object') return DEFAULT_NAV;
  const r = raw as Record<string, unknown>;
  return {
    expanded: Array.isArray(r.expanded) ? r.expanded.filter((x): x is string => typeof x === 'string') : [],
    quickOpen: r.quickOpen === true,
    quickAll: r.quickAll === true,
    homeSort: r.homeSort === 'name' || r.homeSort === 'status' ? r.homeSort : 'recent',
    homeFilter: typeof r.homeFilter === 'string' ? r.homeFilter : '',
    otherOpen: r.otherOpen !== false,
  };
}
