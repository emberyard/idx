import { CHAT_LIST, type ChatListSort, SIDEBAR_NAV } from '#config';

/**
 * ticket 66 project-first navigation, per window, persisted with the layout. `expanded`: projects open in place in the
 * sidebar (the active one is added when it comes to the front). `quickOpen` / `quickAll`: the Quick chats section and its
 * "Show all". `homeSort` / `homeFilter`: the projects home's order and search box.
 */
/** ticket 298: the ids the user moved by hand, per window: the active projects, and each project's chats (see sidebar/manualOrder.ts). */
export interface ManualOrder { projects: string[]; chats: Record<string, string[]> }
/** ticket 383: how this window orders its projects (tab strip and sidebar alike); null = not chosen (manual once you moved one, else recent). */
export type ProjectSort = (typeof SIDEBAR_NAV.projectSorts)[number];
export interface NavState { expanded: string[]; quickOpen: boolean; quickAll: boolean; homeSort: HomeSort; homeFilter: string; /** ticket 249: the Other projects fold (open unless the user closed it). */ otherOpen: boolean; order: ManualOrder; projectSort: ProjectSort | null; /** ticket 563: how this window orders chats under a project: Recent (default) or Manual; null = not chosen (manual for a project whose chats you moved, else recent). */ chatSort: ChatListSort | null; /** ticket 415: this window already moved to "the sidebar lists open projects only" (a layout saved before has no flag: its sidebar-only projects stay open once). */ sidebarOpenOnly: boolean }
export type HomeSort = 'recent' | 'name' | 'status';
export const DEFAULT_NAV: NavState = Object.freeze({ expanded: [], quickOpen: false, quickAll: false, homeSort: 'recent', homeFilter: '', otherOpen: true, order: Object.freeze({ projects: [], chats: {} }) as ManualOrder, projectSort: null, chatSort: null, sidebarOpenOnly: true }) as NavState;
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
    order: orderFromSaved(r.order),
    projectSort: (SIDEBAR_NAV.projectSorts as readonly unknown[]).includes(r.projectSort) ? (r.projectSort as ProjectSort) : null,
    chatSort: (CHAT_LIST.sorts as readonly unknown[]).includes(r.chatSort) ? (r.chatSort as ChatListSort) : null,
    sidebarOpenOnly: r.sidebarOpenOnly === true,
  };
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, SIDEBAR_NAV.manualMax) : []);
/** A saved manual order (loose layout JSON); anything malformed is dropped. */
export function orderFromSaved(raw: unknown): ManualOrder {
  if (!raw || typeof raw !== 'object') return { projects: [], chats: {} };
  const r = raw as Record<string, unknown>;
  const chats: Record<string, string[]> = {};
  if (r.chats && typeof r.chats === 'object') {
    for (const [pid, list] of Object.entries(r.chats as Record<string, unknown>).slice(0, SIDEBAR_NAV.manualProjectsMax)) {
      const l = ids(list);
      if (l.length > 0) chats[pid] = l;
    }
  }
  return { projects: ids(r.projects), chats };
}

/** ticket 383: the order in effect: the one chosen, else manual once a project was moved by hand, else most recent activity. */
export const effectiveProjectSort = (nav: Pick<NavState, 'projectSort' | 'order'>): ProjectSort =>
  nav.projectSort ?? (nav.order.projects.length > 0 ? 'manual' : 'recent');

/** ticket 563: the chat order in effect for one list (`bucket` = a project id, or 'quick'): the one chosen, else manual where you moved a chat by hand, else most recent activity. */
/** ticket 653: `fallback` is Settings ▸ Sidebar chats ▸ Chat order (prefs.chatOrder), used while this window has not picked its own. */
/** ticket 737 (Simpler layout): "Your turn first" is gone; a stored `turn` choice is kept but reads as Latest activity. */
const unturn = (s: ChatListSort): ChatListSort => (s === 'turn' ? CHAT_LIST.defaultSort : s);
/**
 * ticket 1650: `manual` is no longer a chat sort a person can choose: a stored `chatSort: 'manual'` (or none) reads as the default, and a hand-set order of unpinned chats is never read.
 * The list is always by the chosen sort; Pin is the only hand control (pinned chats keep the order they were moved into).
 */
const plain = (s: ChatListSort | null, fallback: ChatListSort | null): ChatListSort => (s === null || s === 'manual' ? unturn(fallback ?? CHAT_LIST.defaultSort) : unturn(s));
export const effectiveChatSort = (nav: Pick<NavState, 'chatSort' | 'order'>, _bucket: string, fallback: ChatListSort | null = null): ChatListSort => plain(nav.chatSort, fallback);
/** ticket 563: the chat order to show as chosen in a menu (no list in mind): the one chosen, else manual once any list was moved by hand, else recent. */
export const chatSortChoice = (nav: Pick<NavState, 'chatSort' | 'order'>, fallback: ChatListSort | null = null): ChatListSort =>
  plain(nav.chatSort, fallback);
