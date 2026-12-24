import { create } from 'zustand';
import { applySessionEvent, emptyCore, isChatText, joinSnapshot, markGaps, noNews, prependPage, withoutText, type ConnState, type CoreState, type HomeLists, type HomeNews, type Negotiated } from '@idx/phone-core';
import type { Way } from '@idx/protocol/phone-ways';
import type { AccountUsage, Attention, Message, Permission, PhoneUsage, Project, ProjectCard, Session, SessionEvent, Snooze } from '@idx/protocol/schemas';
import type { PairedHost } from './hosts';

/** The bottom tab bar is gone (one stack, the Inbox is the root). The type stays so older saved places and callers still compile; nothing reads it to draw a screen. */
export type Tab = 'inbox' | 'projects';

export type Route =
  | { name: 'inbox' }
  | { name: 'projects' }
  | { name: 'chat'; id: string; /** Ticket 1920: a search hit: open at this message, not at the end. */ at?: { id: string; ts: number } }
  | { name: 'project'; id: string }
  | { name: 'new-chat'; projectId?: string }
  | { name: 'changes'; id: string; summaryId: string; /** The file to show first, opened. */ path?: string }
  | { name: 'usage' }
  | { name: 'settings' };
/** ticket 1904: pages that are gone. Whoever still asks for one gets what took its place: the list, or the chat itself. */
export type OldRoute = { name: 'results' } | { name: 'result'; id: string };
const today = (r: Route | OldRoute): Route => (r.name === 'results' ? { name: 'inbox' } : r.name === 'result' ? { name: 'chat', id: r.id } : r);

/** Where Back returns: the screen and the tab that were showing. */
export interface Place { route: Route; tab: Tab }

/** What the Work screen's filter has picked: one agent, or all. */
export interface InboxFilter { kind: string | null }
export const NO_FILTER: InboxFilter = { kind: null };

export interface AppState extends CoreState {
  /** `null` while the Keychain is read; `[]` = not paired (the pairing screen). */
  hosts: PairedHost[] | null;
  conn: ConnState;
  /** IDX-1693: why the last connect attempts failed, in one plain line (null = nothing to say). */
  connWhy?: string | null;
  /** IDX-1113: how the phone reaches the Mac right now (the address in use); null before the first attempt. */
  way: Way | null;
  route: Route;
  /** Screens under the current one, oldest first. Back pops the last. */
  history: Place[];
  /** When the socket last went down (the "Mac unreachable since" line). */
  offlineSince: number | null;
  /** IDX-1347: this phone has its sealed secret, home Wi-Fi answers but does not take it, and no encrypted address answers. */
  sealedStranded?: boolean;
  /** IDX-1347: home Wi-Fi refused this phone's plain connection (plain home Wi-Fi is off on the Mac). */
  plainOffAtHome?: boolean;
  /** IDX-1347: home refused this phone's sealed secret several times in a row (the Mac no longer knows this phone). */
  sealNotKnown?: boolean;
  /** IDX-743: the Mac's lists arrived at least once (the Inbox shows Loading until then, not an empty list). */
  homeLoaded: boolean;
  /**
   * Round 2: when the lists on screen came from the Mac (null = never). Online it is the last load; offline it is how old the lists
   * are (also after a relaunch, from the copy saved on this phone). Screens never say "nothing needs you" about lists they did not get.
   */
  homeAt: number | null;
  /** ticket 746 P6: the Mac's Labs rows (read-only `labs.get`); null until read, and null again when it could not be (every switch reads Off). */
  labs: Array<{ id: string; state: string; projects: string[] }> | null;
  /** IDX-747 P6: the Mac's Usage answer (`null` = not asked yet or an older Mac; `enabled: false` = Labs ▸ Phone usage is Off). */
  usage: PhoneUsage | null;
  /**
   * IDX-1529: each account's full reading (`account.usage`: per-window read times, extra-usage cover), keyed by account id, so a chat's
   * limits are its own account's and a figure says its age. Null = not read (an older Mac): the screens then fall back to `usage`.
   */
  accountUsage: AccountUsage[] | null;
  /** ticket 746: the Mac's Settings ▸ Chats ▸ Beta features ▸ Phone app v2 is on (read through `labs.get`; an older Mac, or no answer, reads Off). */
  v2: boolean;
  /** No longer drawn (no tab bar). Kept so `go` and `back` keep their saved places. */
  tab: Tab;
  /** The Work screen's filter: one CLI (null = all). Lives here so the navigation bar's menu and the list agree. */
  inboxFilter: InboxFilter;
  /** ticket 746: the oldest waiting request of each chat that needs you (its risk chip). A swipe never allows it. */
  waiting: Record<string, Permission>;
  /** A one-line result of the last swipe (shown above the Inbox, cleared on the next action). */
  inboxNote: string | null;
  /** IDX-746 P5: the Mac's project cards (branch, unsaved counts), by project id. */
  cards: Record<string, ProjectCard>;
  /** ticket 746: what the handshake learned about the Mac (null until it ran). */
  compat: Negotiated | null;
  /** IDX-1185: the system navigation bar is showing (large title and search). Screens then hide their own large title. */
  nativeChrome: boolean;
  /** Inbox search text from the system search bar. */
  inboxQuery: string;
}

export const useApp = create<AppState>(() => ({ ...emptyCore(), hosts: null, conn: 'connecting', way: null, route: { name: 'inbox' }, history: [], offlineSince: null, homeLoaded: false, homeAt: null, labs: null, usage: null, accountUsage: null, v2: false, tab: 'inbox', inboxFilter: NO_FILTER, waiting: {}, inboxNote: null, cards: {}, compat: null, nativeChrome: false, inboxQuery: '' }));

/**
 * The native stack (nav.tsx) registers these while it is mounted. Tests render screens without it, so `go` and `back` stay on this store.
 * A driver that returns true has performed the navigation itself.
 */
let goDriver: ((route: Route) => boolean) | null = null;
let backDriver: (() => boolean) | null = null;
let swapDriver: ((route: Route) => boolean) | null = null;
export function setNavDrivers(next: { go: ((route: Route) => boolean) | null; back: (() => boolean) | null; swap?: ((route: Route) => boolean) | null }): void {
  goDriver = next.go;
  backDriver = next.back;
  swapDriver = next.swap ?? null;
}

/** Open a screen on top of the current one (Back returns here, on the same tab). */
export const go = (to: Route | OldRoute): void => {
  const route = today(to);
  if (goDriver?.(route)) return;
  useApp.setState((s) => ({ history: [...(s.history ?? []), { route: s.route, tab: s.tab }], route }));
};
/** Ticket 1375: open a screen IN PLACE of the current one (Back skips it). A chat started from New chat replaces New chat, so Back returns to the Inbox. */
export const swap = (to: Route | OldRoute): void => {
  const route = today(to);
  if (swapDriver?.(route)) return;
  // Nothing under this screen to replace (or no stack): open it on top instead.
  if (goDriver?.(route)) return;
  useApp.setState({ route });
};
/** Return to the screen this one was opened from. With nothing under it, the Inbox tab. */
export const back = (): void => {
  if (backDriver?.()) return;
  useApp.setState((s) => {
    const history = s.history ?? [];
    const prev = history[history.length - 1];
    if (!prev) return { route: { name: 'inbox' }, tab: 'inbox', history: [] };
    return { route: prev.route, tab: prev.tab, history: history.slice(0, -1) };
  });
};
/** Kept for old callers: there are no tabs, so this only returns to the Inbox. */
export const goTab = (tab: Tab): void => useApp.setState({ tab, route: { name: 'inbox' }, history: [] });

/**
 * Ticket 1899: while the lists are being read, what the Mac tells the phone meanwhile is also noted here, so the lists (cut before it)
 * are never written over it. One note per read under way.
 */
const reading = new Set<HomeNews>();
export function noteNews(): { news: HomeNews; stop: () => void } {
  const news = noNews();
  reading.add(news);
  return { news, stop: () => { reading.delete(news); } };
}
export const onAttention = (items: Attention[]): void => { for (const n of reading) n.attention = items; useApp.setState({ attention: items }); };
export const onSnoozes = (items: Snooze[]): void => { for (const n of reading) n.snoozes = items; useApp.setState({ snoozes: items }); };

/** `at` = when the lists were true: the moment the read began, or the time of the saved copy. */
export function setHome(d: HomeLists, at: number = Date.now()): void {
  useApp.setState({ projects: d.projects, attention: d.attention, profiles: d.profiles, snoozes: d.snoozes, sessions: Object.fromEntries(d.sessions.map((x) => [x.id, x])), homeLoaded: true, homeAt: at });
}

/**
 * Ticket 1899: the chats opened last, newest first. Only these hold text: the Mac sends every chat's words, and each one kept costs memory
 * and wakes the screens. A chat still on the stack is never let go, however many were opened since.
 */
const TEXT_KEPT = 5;
let opened: string[] = [];
export function noteOpened(id: string): void {
  if (opened[0] === id) return;
  const { route, history } = useApp.getState();
  const onStack = new Set([route, ...(history ?? []).map((h) => h.route)].flatMap((r) => (r.name === 'chat' ? [r.id] : [])));
  const all = [id, ...opened.filter((x) => x !== id)];
  opened = all.filter((x, i) => i < TEXT_KEPT || onStack.has(x));
  const gone = all.filter((x) => !opened.includes(x));
  if (gone.length > 0) useApp.setState((s) => ({ chats: withoutText(s.chats, gone) }));
}
export const holdsText = (id: string): boolean => opened.includes(id);

/** A snapshot of a chat from the Mac: its newest rows. `limit` = how many were asked for (fewer = this is the whole chat). */
export function setChat(id: string, messages: Message[], pending: Permission[], limit?: number): void {
  // A snapshot refresh replaces messages. Live tokens are not in that snapshot; wiping them hid an open fence (IDX-807 + chat v2).
  useApp.setState((s) => {
    const cur = s.chats[id];
    const whole = limit !== undefined && messages.length < limit;
    // Rows held before the first snapshot are the saved copy (long outputs cut): the snapshot replaces them, and older ones load whole.
    const joined = joinSnapshot(cur?.messages ?? [], messages, { gapAfter: cur?.gapAfter, whole: whole || cur?.loaded !== true });
    // Rows above the snapshot were kept: whether more exist is what the last page said. Else the snapshot itself says it.
    const earlier = joined.keptOlder ? cur?.earlier ?? true : limit !== undefined && !whole;
    return { chats: { ...s.chats, [id]: { messages: joined.messages, pending: pending.filter((p) => !p.resolvedAs), streaming: keepStreaming(cur?.streaming, messages, s.sessions[id]?.status), loaded: true, earlier } } };
  });
}

/** Ticket 1899: the copy saved on this phone, until the Mac answers. Never over rows the Mac sent as a snapshot; live rows stay below it. */
export function setSavedChat(id: string, saved: Message[]): void {
  if (saved.length > 0) noteOpened(id);
  useApp.setState((s) => {
    const cur = s.chats[id];
    if (cur?.loaded || saved.length === 0) return {};
    return { chats: { ...s.chats, [id]: { pending: [], streaming: {}, ...cur, loaded: false, messages: prependPage(cur?.messages ?? [], saved), gapAfter: saved.at(-1)!.id } } };
  });
}

/** Ticket 1899: an older page, put above what is held. False when the thread changed under it (its first row is no longer `before`). */
export function addEarlier(id: string, before: string, page: Message[], limit: number): boolean {
  let added = false;
  useApp.setState((s) => {
    const cur = s.chats[id];
    if (!cur || cur.messages[0]?.id !== before) return {};
    added = page.length > 0;
    return { chats: { ...s.chats, [id]: { ...cur, messages: prependPage(cur.messages, page), earlier: page.length >= limit } } };
  });
  return added;
}
/** Ticket 1899: a new socket: events may have been missed in every chat held. */
export const noteGaps = (): void => useApp.setState((s) => ({ chats: markGaps(s.chats) }));

export const onSessionEvent = (sessionId: string, e: SessionEvent): void => {
  // Text of a chat that is not open: the Mac has it, and opening the chat reads it. Nothing is stored and no screen wakes.
  if (isChatText(e) && !holdsText(sessionId)) return;
  if (e.type === 'session') for (const n of reading) n.sessions.set(sessionId, { row: e.session });
  if (e.type === 'status') for (const n of reading) n.sessions.set(sessionId, { ...n.sessions.get(sessionId), status: e.status });
  useApp.setState((s) => applySessionEvent(s, sessionId, e));
};
export const upsertSession = (x: Session): void => onSessionEvent(x.id, { type: 'session', session: x });
export const onProject = (p: Project): void => {
  for (const n of reading) n.projects.set(p.id, p);
  useApp.setState((s) => {
    const i = s.projects.findIndex((x) => x.id === p.id);
    return { projects: i >= 0 ? s.projects.map((x) => (x.id === p.id ? p : x)) : [p, ...s.projects] };
  });
};
export const onProjectRemoved = (id: string): void => {
  for (const n of reading) n.projects.set(id, null);
  useApp.setState((s) => ({ projects: s.projects.filter((p) => p.id !== id) }));
};

/** Forget everything the last Mac sent (after Forget this Mac or a removed phone). */
export const resetData = (): void => { opened = []; useApp.setState({ ...emptyCore(), route: { name: 'inbox' }, history: [], homeLoaded: false, homeAt: null, labs: null, usage: null, accountUsage: null, v2: false, tab: 'inbox', inboxFilter: NO_FILTER, waiting: {}, inboxNote: null, cards: {}, compat: null, inboxQuery: '', offlineSince: null }); };

/**
 * IDX-942: half-streamed text kept across a refresh only while it is still being written. A reply that finished while the phone was away
 * (its message is now in the list, or the chat stopped working) would otherwise sit forever under the real answer.
 */
export function keepStreaming(streaming: Record<string, string> | undefined, messages: readonly { id: string }[], status: string | undefined): Record<string, string> {
  if (!streaming || status !== 'working') return {};
  const done = new Set(messages.map((m) => m.id));
  return Object.fromEntries(Object.entries(streaming).filter(([id]) => !done.has(id)));
}
