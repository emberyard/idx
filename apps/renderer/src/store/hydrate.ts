import { showArchiveFull, showDiskNotice } from '../obs/diskNotice';
import { removeOutgoing } from './outgoing';
import { showHealthNotice } from '../obs/healthNotice';
import { showLowMemoryNotice } from '../obs/lowMemoryNotice';
import { showCarriedOn } from '../chat/restartNotice';
import { startAccountMetaFeed } from '../accounts/meta';
import { startUiPrefsFeed } from './uiPrefs';
import { startModelPicksFeed } from './modelPicks';
import { startSafetyFeed } from './safetyPrefs';
import { startLabsFeed } from './labs';
import { type Current, registerSource, registerTasks, runResync, type SyncTask, watchConnection } from './resync';
import { AGENT_CHOICE_LABEL, AGENT_PRESENCE, CHAT_STOP, HISTORY, RESYNC, SEARCH, SENDING } from '#config';
import { toast } from '../ui/Toast';
import { foldMemory } from './foldMemory';
import { detailsMemory } from '../details/detailsMemory';
import { preloadMarkdown } from '../chat/LazyMarkdown';
import { preload } from '../host/preload';
import type { HostClient, Message, Project, SessionEvent, Snooze, LimitResume, Profile, ChatAgentProc } from '../host/rpc';
import { DEFAULT_SIZES } from '../shell/layout';
import { agentOf, modeForProject } from './modes';
import { preferredModel } from '../composer/modelPrefs';
import { agentChoiceOf, isUnavailable, newChatAccount, profileForProject, sortProfiles } from './profiles';
import { createSessionEventQueue, flushSessionEvents } from './eventQueue';
import { acceptTileDelta, takeRepaintable } from './tileStream';
import { isTryLane } from '../compare/tryHide';
import { useTilesStore } from './tiles';
import { noteSignals } from './liveSignal';
import { adoptFromMain, shouldAdoptWindowEcho } from './adoptEcho';
import { applyProjectChanged, applySessionEvents, applyWindowChanged } from './reduce';
import { migratePickerHidden } from './agentSwitch';
import { failed, navFromSaved, type History, type IdxState, type IdxStore, LOADING, READY } from './store';
import { columnsFromSaved } from './columns';
import { setTryRuns } from '../compare/tryHide';
import { chatsShown, rowsInUse, startHistoryTrim } from './trimHistory';
import { cursorOf, waits } from './reduce';
import { closesOnArchive, isQuickChat, poppedSession, selectActiveSessionId, windowPlaces } from './selectors';
import { loadClaudeDefaults, useClaudeDefaults } from './claudeDefaults';

/**
 * ticket 63: (re)reads Claude Code's defaults. When the mode they start new chats in changed, a composer that has no chat
 * yet (Home, ⌘N, a project's blank composer) takes it at once; a running chat keeps its own mode.
 */
export async function syncClaudeDefaults(client: HostClient, store: IdxStore): Promise<void> {
  const before = useClaudeDefaults.getState().defaults?.permissionMode ?? null;
  const fresh = await loadClaudeDefaults(client);
  if (!fresh || fresh.permissionMode === before) return;
  const s = store.getState();
  if (selectActiveSessionId(s) !== null) return;
  store.setState({ draft: { ...s.draft, mode: modeForProject(s.activeProjectId, agentOf(s.profiles.find((p) => p.id === s.draft.profileId)?.provider)) } });
}

/** ticket 232: which chats have a running CLI (the sidebar dims the rest). A host without it (older build, test fake) leaves everything as is. */
export async function loadLive(client: HostClient, store: IdxStore): Promise<void> {
  const ids = await client.call('session.liveIds', {}).catch(() => null);
  if (Array.isArray(ids)) store.setState({ live: Object.fromEntries(ids.map((id) => [id, true as const])), liveKnown: true });
}

/** ticket 7: popped-out views. A host without views (older build, test fake) = none popped out. */
export async function loadViews(client: HostClient, store: IdxStore): Promise<void> {
  const list = await client.call('view.list', {}).catch(() => null);
  if (list) store.setState({ views: Object.fromEntries(list.map((v) => [v.id, v])) });
}

export async function loadSessions(client: HostClient, store: IdxStore, projectId: string): Promise<void> {
  const set = store.setState;
  set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: LOADING } }));
  try {
    const list = await client.call('session.list', { projectId });
    set((s) => ({
      sessions: { ...s.sessions, ...Object.fromEntries(list.map((x) => [x.id, x])) },
      sessionsLoad: { ...s.sessionsLoad, [projectId]: READY },
    }));
  } catch (e) {
    set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: failed(e) } }));
  }
}

/** Every project's sessions, for Home's recents; merged into the store like a per-project list. */
export async function loadAllSessions(client: HostClient, store: IdxStore): Promise<void> {
  const set = store.setState;
  set((s) => ({ recentLoad: s.recentLoad.status === 'ready' ? s.recentLoad : LOADING }));
  try {
    const list = await client.call('session.list', {});
    set((s) => ({ sessions: { ...s.sessions, ...Object.fromEntries(list.map((x) => [x.id, x])) }, recentLoad: READY }));
  } catch (e) {
    set({ recentLoad: failed(e) });
  }
}

async function loadTryRuns(client: HostClient): Promise<void> {
  const listed = await client.call('compare.list', { includeArchived: true });
  setTryRuns(listed.runs.map((row) => ({
    id: row.id, projectId: row.projectId, task: row.task, lanes: row.lanes, laneSessionIds: row.laneSessionIds ?? [],
    archived: row.archived === true, keptLane: row.keptLane, needsYou: row.needsYou === true,
  })));
}

type Cursor = NonNullable<History['cursor']>;
/**
 * ticket 1917: rows events left in the store that are older than a full newest page (an old task row updated): kept, they would sit above
 * the page with everything between them missing. Their own page brings them.
 */
export function withoutStrays(live: readonly Message[], page: readonly Message[]): readonly Message[] {
  const floor = cursorOf(page);
  if (!floor || page.length < HISTORY.pageSize) return live;
  const listed = new Set(page.map((m) => m.id));
  return live.filter((m) => listed.has(m.id) || waits(m) || m.ts >= floor.ts);
}

/** The old object when nothing in it changed, so an unchanged row or chat does not render again. */
const same = <T,>(old: T | undefined, next: T): T => (old !== undefined && JSON.stringify(old) === JSON.stringify(next) ? old : next);
/** `rec` with `value` under `key`, or `rec` itself when that changes nothing, so its subscribers are not run. */
function put<T>(rec: Readonly<Record<string, T>>, key: string, value: T): Record<string, T> {
  const next = same(rec[key], value);
  return next === rec[key] ? (rec as Record<string, T>) : { ...rec, [key]: next };
}

/** First (newest) history page: bottom-first, `HISTORY.pageSize` messages plus the unresolved permissions. */
export async function loadMessages(client: HostClient, store: IdxStore, sessionId: string): Promise<void> {
  const set = store.setState;
  // ticket 1690: a refresh of a chat already on screen keeps it ready (no loading flash, no scroll reset); a failed refresh keeps what is shown.
  const wasReady = store.getState().messagesLoad[sessionId]?.status === 'ready';
  if (!wasReady) set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: LOADING } }));
  // ticket 1868: queued rows the host had stored before this request; one the page no longer lists is gone (handed back, or read).
  const queuedBefore = new Set((store.getState().messages[sessionId] ?? []).filter((m) => m.queued === true).map((m) => m.id));
  try {
    const { messages, pendingPermissions } = await client.call('session.messages', { sessionId, limit: HISTORY.pageSize });
    flushSessionEvents();
    set((s) => {
      const held = s.messages[sessionId] ?? [];
      const floor = cursorOf(messages);
      // A refresh of a chat scrolled further back keeps its place, as long as the new page still joins what is held.
      // ticket 1975: also when a second first-page read lands after another one and after an older page: starting over from its cursor
      // read the same page twice, and the empty second answer said "nothing older" for good.
      const ready = wasReady || s.messagesLoad[sessionId]?.status === 'ready';
      const prior = ready ? s.history[sessionId]?.cursor : undefined;
      const keep = prior && floor && prior.ts < floor.ts && messages.some((m) => held.some((h) => h.id === m.id)) ? prior : undefined;
      return {
        messages: { ...s.messages, [sessionId]: mergePage(messages, ready ? held : withoutStrays(held, messages), queuedBefore) },
        permissions: put(s.permissions, sessionId, pendingPermissions.filter((p) => !p.resolvedAs)),
        messagesLoad: { ...s.messagesLoad, [sessionId]: READY },
        history: { ...s.history, [sessionId]: { hasMore: messages.length >= HISTORY.pageSize, loadingOlder: ready && (s.history[sessionId]?.loadingOlder ?? false), cursor: keep ?? floor } },
      };
    });
  } catch (e) {
    if (wasReady) return;
    set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: failed(e) } }));
  }
}

/**
 * ⌘K message hit: loads history pages (bottom-first, the paging cursor) until `messageId` is in the store, stopping
 * once the oldest loaded message is older than its `ts` (it is not in this session's history) or nothing older exists.
 */
export async function loadUntilMessage(client: HostClient, store: IdxStore, sessionId: string, messageId: string, ts: number): Promise<boolean> {
  const has = () => (store.getState().messages[sessionId] ?? []).some((m) => m.id === messageId);
  if (store.getState().messagesLoad[sessionId]?.status !== 'ready') await loadMessages(client, store, sessionId);
  for (let i = 0; i < SEARCH.revealMaxPages && !has(); i++) {
    // ticket 1975: the thread may be reading a page itself (scrolling up, or just opened): wait for it, or the jump gives up as "too far back".
    while (store.getState().history[sessionId]?.loadingOlder) await new Promise((r) => setTimeout(r, 30));
    if (has()) break;
    const oldest = store.getState().messages[sessionId]?.[0];
    if (!oldest || oldest.ts < ts || !store.getState().history[sessionId]?.hasMore) break;
    if ((await loadOlderMessages(client, store, sessionId, SEARCH.revealPageSize)) === 0) break;
  }
  return has();
}

function partText(m: Message, kind: 'text' | 'thinking'): string {
  let out = '';
  for (const part of m.parts) {
    if (kind === 'text' && part.type === 'text') out += part.text;
    else if (kind === 'thinking' && part.type === 'thinking') out += part.text;
  }
  return out;
}

/**
 * Page ∪ live rows, in time order. Live keeps a shared id only when its text is a strict extension of the page text,
 * or its thinking is and its text is at least as long. Otherwise the page row stays (host metadata on a settled message).
 */
export function mergePage(page: readonly Message[], live: readonly Message[], queuedBefore: ReadonlySet<string> = new Set()): Message[] {
  if (live.length === 0) return [...page];
  const liveById = new Map(live.map((m) => [m.id, m]));
  const pageIds = new Set(page.map((m) => m.id));
  const merged = page.map((row) => {
    const fresh = liveById.get(row.id);
    if (!fresh) return row;
    const pageText = partText(row, 'text');
    const liveText = partText(fresh, 'text');
    const textExtends = liveText.startsWith(pageText) && liveText.length > pageText.length;
    const pageThink = partText(row, 'thinking');
    const liveThink = partText(fresh, 'thinking');
    const thinkExtends = liveThink.startsWith(pageThink) && liveThink.length > pageThink.length && liveText.length >= pageText.length;
    return textExtends || thinkExtends ? fresh : row;
  });
  const extra = live.filter((m) => !pageIds.has(m.id) && !(m.queued === true && queuedBefore.has(m.id)));
  return extra.length === 0 ? merged : [...merged, ...extra].sort((a, b) => a.ts - b.ts);
}

/**
 * ticket 1876: a chat this window holds, read again after a reconnect. The answer is the truth for its time range (it carries what is still
 * being written and what is still queued), so a row the window had that it no longer lists is gone. Older rows already scrolled to stay, so the
 * reader is not moved; when more than a page arrived meanwhile, older pages are read until the two join.
 * `known` = the rows the chat held when events were first lost (before any that came after the reconnect): the join is with those, so rows that
 * arrived since cannot hide a hole. Kept until this chat has been read.
 */
export async function catchUpChat(client: HostClient, store: IdxStore, sessionId: string, current: Current, known: ReadonlySet<string>): Promise<void> {
  const set = store.setState;
  flushSessionEvents();
  const before = store.getState().messages[sessionId] ?? [];
  const wasReady = store.getState().messagesLoad[sessionId]?.status === 'ready';
  const held = new Set(before.map((m) => m.id));
  try {
    const first = await client.call('session.messages', { sessionId, limit: HISTORY.pageSize });
    let rows = first.messages;
    let whole = rows.length < HISTORY.pageSize;
    let joined = whole || rows.some((m) => known.has(m.id));
    for (let i = 0; wasReady && !joined && known.size > 0 && i < RESYNC.gapPages && current(); i++) {
      const head = rows[0]!;
      const { messages: older } = await client.call('session.messages', { sessionId, beforeTs: head.ts, beforeId: head.id, limit: HISTORY.pageSize });
      rows = [...older, ...rows];
      whole = older.length < HISTORY.pageSize;
      joined = whole || older.some((m) => known.has(m.id));
    }
    if (!current()) return;
    flushSessionEvents();
    set((s) => {
      const now = s.messages[sessionId] ?? [];
      const byId = new Map(now.map((m) => [m.id, m]));
      const listed = new Set(rows.map((m) => m.id));
      const oldest = rows[0]?.ts ?? 0;
      const olderKept = now.filter((m) => !listed.has(m.id) && held.has(m.id) && !whole && joined && m.ts <= oldest);
      const unheld = now.filter((m) => !listed.has(m.id) && !held.has(m.id));
      const arrived = olderKept.length > 0 || whole ? unheld : withoutStrays(unheld, rows);
      const answer = mergePage(rows, rows.flatMap((m) => byId.get(m.id) ?? [])).map((m) => same(byId.get(m.id), m));
      const next = [...olderKept, ...answer, ...arrived].sort((a, b) => a.ts - b.ts);
      const unchanged = next.length === now.length && next.every((m, i) => m === now[i]);
      const cards = first.pendingPermissions.filter((p) => !p.resolvedAs);
      const history = olderKept.length > 0 ? s.history[sessionId] : undefined;
      return {
        messages: unchanged ? s.messages : { ...s.messages, [sessionId]: next },
        permissions: put(s.permissions, sessionId, cards),
        messagesLoad: put(s.messagesLoad, sessionId, READY),
        history: put(s.history, sessionId, history ?? { hasMore: !whole, loadingOlder: false, cursor: cursorOf(rows) }),
      };
    });
  } catch (e) {
    if (!wasReady && current()) set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: failed(e) } }));
    throw e;
  }
}

/** The chats this window has on screen: each tab's chat in front, and its columns. */
function chatsOnScreen(s: IdxState): Set<string> {
  const out = new Set<string>();
  for (const pid of new Set([...s.windowProjectIds, s.activeProjectId])) {
    if (!pid) continue;
    for (const id of [s.activeSessionByProject[pid], ...(s.columns[pid]?.slots ?? [])]) if (id) out.add(id);
  }
  return out;
}

/** Per store: the chats still to be read, with the rows each held before the first event after the loss. */
const unread = new WeakMap<IdxStore, Map<string, ReadonlySet<string>>>();

/**
 * A quiet chat nobody is looking at is not read again: its rows are dropped, so opening it reads it. The same test as the history trim
 * (on screen, or in use); tiles and the runs of a try draw chats that are not in front, so theirs stay.
 */
function dropQuietChats(store: IdxStore): void {
  const s = store.getState();
  if (s.view === 'tiles') return;
  const shown = new Set([...chatsShown(s), ...chatsOnScreen(s)]);
  // Only a chat that is fully read: one still loading, or whose load failed, is read again as before.
  const quiet = Object.keys(s.messagesLoad).filter((id) => s.messagesLoad[id]!.status === 'ready' && !s.history[id]?.loadingOlder && !shown.has(id) && !isTryLane(id) && !rowsInUse(s, id));
  if (quiet.length === 0) return;
  const without = <T,>(rec: Readonly<Record<string, T>>): Record<string, T> => {
    const next: Record<string, T> = { ...rec };
    for (const id of quiet) delete next[id];
    return next;
  };
  for (const id of quiet) unread.get(store)?.delete(id);
  store.setState((st) => ({ messages: without(st.messages), messagesLoad: without(st.messagesLoad), history: without(st.history), permissions: without(st.permissions) }));
}

/** One task per chat this window still holds: the one in front first, then those on screen, then the rest. */
function chatTasks(client: HostClient, store: IdxStore): SyncTask[] {
  dropQuietChats(store);
  const s = store.getState();
  const onScreen = chatsOnScreen(s);
  const front = selectActiveSessionId(s);
  const opened = new Set([...Object.keys(s.messagesLoad), ...(front ? [front] : [])]);
  // Rows that events left for a chat never opened are dropped: opening it reads them.
  const leftovers = Object.keys(s.messages).filter((id) => !opened.has(id) && !onScreen.has(id));
  if (leftovers.length > 0) store.setState((st) => ({ messages: Object.fromEntries(Object.entries(st.messages).filter(([id]) => !leftovers.includes(id))) }));
  const rank = (id: string) => () => {
    const now = store.getState();
    return id === selectActiveSessionId(now) ? RESYNC.priority.front : chatsOnScreen(now).has(id) ? RESYNC.priority.onScreen : RESYNC.priority.chats;
  };
  // Taken now, as the connection comes back: nothing has arrived since.
  const marks = unread.get(store) ?? new Map<string, ReadonlySet<string>>();
  unread.set(store, marks);
  for (const id of opened) if (!marks.has(id)) marks.set(id, new Set((s.messages[id] ?? []).filter((m) => m.queued !== true).map((m) => m.id)));
  const tasks: SyncTask[] = [...opened].map((id) => ({
    priority: rank(id),
    run: async (current) => {
      await catchUpChat(client, store, id, current, marks.get(id) ?? new Set());
      if (current()) marks.delete(id);
    },
  }));
  // A card held for a chat that was never opened (Home answers it in place): only the card is read.
  for (const id of Object.keys(s.permissions)) {
    if (opened.has(id)) continue;
    tasks.push({
      priority: rank(id),
      run: async (current) => {
        const { pendingPermissions } = await client.call('session.messages', { sessionId: id, limit: 1 });
        if (current()) store.setState((st) => ({ permissions: { ...st.permissions, [id]: pendingPermissions.filter((p) => !p.resolvedAs) } }));
      },
    });
  }
  return tasks;
}

/**
 * The chat list. A chat the host no longer lists was archived or deleted meanwhile; it is marked archived, which every list already hides.
 * Activity and the running token count are only ever told by events, so a chat that stopped working drops them.
 */
async function catchUpSessions(client: HostClient, store: IdxStore, current: Current): Promise<void> {
  const before = store.getState().sessions;
  const list = await client.call('session.list', {});
  if (!current()) return;
  store.setState((s) => {
    const listed = new Set(list.map((x) => x.id));
    const sessions = { ...s.sessions };
    for (const x of list) sessions[x.id] = same(s.sessions[x.id], x);
    for (const [id, x] of Object.entries(s.sessions)) if (!listed.has(id) && !x.archived && before[id] === x) sessions[id] = { ...x, archived: true };
    const working = <T,>(rec: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([id]) => sessions[id]?.status === 'working'));
    return {
      sessions,
      sessionsLoad: { ...s.sessionsLoad, ...Object.fromEntries(s.windowProjectIds.map((id) => [id, READY])) },
      ...(s.recentLoad.status === 'idle' ? {} : { recentLoad: READY }),
      activity: working(s.activity),
      liveUsage: working(s.liveUsage),
      nextSteps: Object.fromEntries(Object.entries(s.nextSteps).filter(([id]) => sessions[id]?.status !== 'working')),
    };
  });
}

/**
 * Everything the store took from the host, read again after a reconnect (`store/resync`). Each answer is applied as soon as it lands, so a
 * held answer never overwrites a newer event. Returns the unregister calls.
 */
export function storeSources(client: HostClient, store: IdxStore): Array<() => void> {
  const set = store.setState;
  const read = <T,>(name: string, call: () => Promise<T>, apply: (value: T) => void) => registerSource(name, async (current) => {
    const value = await call();
    if (current()) apply(value);
  });
  return [
    registerTasks('chats', () => chatTasks(client, store)),
    registerSource('sessions', (current) => catchUpSessions(client, store, current)),
    read('projects', () => client.call('project.list', {}), (list) => set((s) => {
      const projects = Object.fromEntries(list.map((p) => [p.id, same(s.projects[p.id], p)]));
      const windowProjectIds = s.windowProjectIds.filter((id) => projects[id]);
      const gone = windowProjectIds.length !== s.windowProjectIds.length;
      return { projects, ...(gone ? { windowProjectIds, ...(s.activeProjectId && !projects[s.activeProjectId] ? { activeProjectId: windowProjectIds[0] ?? null } : {}) } : {}) };
    })),
    read('attention', () => client.call('attention.list', {}), (attention) => set((s) => ({ attention: same(s.attention, attention) }))),
    read('profiles', () => client.call('profile.list', {}), (list) => set((s) => profilesPatch(s, list))),
    read('snoozes', () => client.call('snooze.list', {}), (list) => set({ snoozes: snoozeMap(list) })),
    read('limit-resume', () => client.call('limitResume.list', {}), (list) => set({ resumeAt: Object.fromEntries(list.map((x) => [x.sessionId, x])) })),
    read('passing-retry', () => client.call('passingRetry.list', {}), (list) => { if (Array.isArray(list)) set({ retryAt: Object.fromEntries(list.map((x) => [x.sessionId, x.at])) }); }),
    read('live-chats', () => client.call('session.liveIds', {}), (ids) => { if (Array.isArray(ids)) set({ live: Object.fromEntries(ids.map((id) => [id, true as const])), liveKnown: true }); }),
    read('chat-agents', () => client.call('chatAgents.list', {}), (items) => { if (Array.isArray(items)) set({ chatAgents: chatAgentsMap(items) }); }),
    // Who has what open.
    registerSource('windows', async (current) => {
      const windows = await client.call('window.list', {});
      const views = await client.call('view.list', {});
      if (!current()) return;
      set({ openByWindow: Object.fromEntries(windows.filter((w) => w.kind !== 'view').map((w) => [w.id, [...w.projectIds]])), views: Object.fromEntries(views.map((v) => [v.id, v])) });
    }),
    registerSource('compare-runs', () => loadTryRuns(client)),
    registerSource('claude-defaults', () => syncClaudeDefaults(client, store)),
    registerTasks('phone-access', () => Object.keys(store.getState().phone).map((id) => ({
      priority: () => RESYNC.priority.views,
      run: async (current) => {
        const phone = await client.call('session.phoneState', { sessionId: id });
        if (current() && phone) set((s) => ({ phone: { ...s.phone, [id]: phone } }));
      },
    }))),
  ];
}

/** Prepend older rows. If that page's newest ts is past the current head, stable-sort by ts only (never by id). */
function concatByTs(older: readonly Message[], current: readonly Message[]): Message[] {
  const merged = [...older, ...current];
  if (older.length > 0 && current.length > 0 && older[older.length - 1]!.ts > current[0]!.ts) merged.sort((a, b) => a.ts - b.ts);
  return merged;
}

/**
 * The page before the oldest loaded message, prepended. No-op while one is in flight or once a short page
 * said there is nothing older, so scroll events can call it freely.
 */
export async function loadOlderMessages(client: HostClient, store: IdxStore, sessionId: string, size: number = HISTORY.pageSize): Promise<number> {
  const s0 = store.getState();
  const h = s0.history[sessionId];
  const from = h?.cursor ?? cursorOf(s0.messages[sessionId] ?? []);
  if (!h || !h.hasMore || h.loadingOlder || !from) return 0;
  const setHistory = (next: History) => store.setState((s) => ({ history: { ...s.history, [sessionId]: next } }));
  setHistory({ hasMore: true, loadingOlder: true, cursor: from });
  try {
    const { messages: page } = await client.call('session.messages', { sessionId, beforeTs: from.ts, beforeId: from.id, limit: size });
    const next = cursorOf(page);
    let added = 0;
    store.setState((s) => {
      const current = s.messages[sessionId] ?? [];
      const have = new Set(current.map((m) => m.id));
      const older = page.filter((m) => !have.has(m.id));
      added = older.length;
      return {
        // ticket 1975: an empty last page changes nothing: the same list, or a reader further up is offered "Latest" with nothing new.
        messages: older.length === 0 ? s.messages : { ...s.messages, [sessionId]: concatByTs(older, current) },
        history: { ...s.history, [sessionId]: { hasMore: page.length >= size && older.length > 0, loadingOlder: false, cursor: next ?? from } },
      };
    });
    return added;
  } catch {
    setHistory({ hasMore: true, loadingOlder: false, cursor: from });
    return 0;
  }
}

/**
 * The whole transcript for export (copy as Markdown): what is loaded plus every older page, fetched in
 * `HISTORY.exportPageSize` chunks. The store is left alone, so the view never mounts the full history.
 */
export async function fullHistory(client: HostClient, store: IdxStore, sessionId: string): Promise<Message[]> {
  const loaded = store.getState().messages[sessionId] ?? [];
  const h = store.getState().history[sessionId];
  if (h?.hasMore === false) return [...loaded];
  let older: Message[] = [];
  // Rows of a chat never read by page are only what events left: read it from the newest.
  let cursor: Cursor | undefined = h ? h.cursor ?? cursorOf(loaded) : undefined;
  for (;;) {
    const { messages: page } = await client.call('session.messages', {
      sessionId, limit: HISTORY.exportPageSize, ...(cursor ? { beforeTs: cursor.ts, beforeId: cursor.id } : {}),
    });
    older = [...page, ...older];
    if (page.length < HISTORY.exportPageSize || !page[0]) break;
    cursor = { ts: page[0].ts, id: page[0].id };
  }
  const have = new Set(loaded.map((m) => m.id));
  return concatByTs(older.filter((m) => !have.has(m.id)), loaded);
}

/**
 * ticket 110 migration (once per window): quick chats this window had pinned to its strip (v0.1.4–v0.1.15 "Pin to strip")
 * are pinned projects now: pinning a quick chat makes it a sandbox project with a tab like any other. Returns the ids
 * to pin on the host (still quick chats, still in this window).
 */
export function legacyStripPins(saved: readonly string[] | undefined, windowProjectIds: readonly string[], projects: Record<string, Project>): string[] {
  return (saved ?? []).filter((id) => windowProjectIds.includes(id) && isQuickChat(projects[id]) && !projects[id]!.archived);
}

/** Polish A: a saved `activeSessionByProject` (loose layout JSON) → only string ids of projects this window holds. */
export function savedChats(raw: unknown, projectIds: readonly string[]): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [p, sid] of Object.entries(raw as Record<string, unknown>)) if (projectIds.includes(p) && typeof sid === 'string' && sid) out[p] = sid;
  return out;
}

/**
 * ticket 232: the first time the host stops a chat's CLI by itself (idle, or over the limit), one quiet tip says where the chat
 * went: it is still in the list and resumes with the next message. Never again after that (`CHAT_STOP.tipSeenKey`).
 */
export function noteAutoStops(batch: readonly SessionEvent[]): void {
  if (!batch.some((e) => e.type === 'live' && !e.live && e.why !== undefined && CHAT_STOP.autoReasons.includes(e.why))) return;
  try {
    if (window.localStorage.getItem(CHAT_STOP.tipSeenKey) === '1') return;
    window.localStorage.setItem(CHAT_STOP.tipSeenKey, '1');
  } catch { return; }
  toast({ title: CHAT_STOP.copy.tipTitle, description: CHAT_STOP.copy.tipDetail });
}

/** ticket 698: the host's snooze list by chat id. */
const snoozeMap = (items: readonly Snooze[]): Record<string, Snooze> => Object.fromEntries(items.map((x) => [x.sessionId, x]));
/** ticket 1399: the host's list grouped by chat. */
export const chatAgentsMap = (items: readonly ChatAgentProc[]): Record<string, ChatAgentProc[]> => {
  const out: Record<string, ChatAgentProc[]> = {};
  for (const x of items) (out[x.sessionId] ??= []).push(x);
  return out;
};

export async function hydrate(client: HostClient, store: IdxStore): Promise<() => void> {
  const { setState: set, getState: get } = store;
  const openActive = (): void => set((s) => ({ view: 'chats', chatsFor: null, chatsNoProject: false, chatsStartFilter: null, chatsStartQuery: '', chatsOpened: s.chatsOpened + 1 }));
  foldMemory.sweep();
  detailsMemory.sweep();
  // Streaming deltas are applied once per frame; every other event applies at once, in order.
  // Archived lists are read from the host again when something is archived or restored anywhere (another window, an agent, the phone).
  const archiveMoved = (): void => set((s) => ({ archiveRev: s.archiveRev + 1 }));
  const events = createSessionEventQueue((batch) => {
    noteSignals(batch);
    const before = get().sessions;
    set(applySessionEvents(get(), batch));
    const after = get().sessions;
    if (after !== before && batch.some((ev) => !!before[ev.sessionId]?.archived !== !!after[ev.sessionId]?.archived)) archiveMoved();
    noteAutoStops(batch);
  });
  // A tile that was not painting lost streamed text: read those chats again once they are painted. A chat never opened reads itself then.
  const repaint = (): void => {
    const s = get();
    for (const id of takeRepaintable(s.view, useTilesStore.getState().layout, (sid) => get().sessions[sid]?.projectId ?? null)) {
      if (get().messagesLoad[id]) void loadMessages(client, store, id);
    }
  };
  const offs = [
    () => events.dispose(),
    store.subscribe((s, was) => { if (s.view !== was.view) repaint(); }),
    useTilesStore.subscribe(repaint),
    // ticket 1876: the only reconnect path. Every source below (and in the screens) registers with it.
    watchConnection(client),
    ...storeSources(client, store),
    // ticket 1901: chats nobody looks at give their older rows back; not while one is still to be read after a reconnect.
    startHistoryTrim(store, (id) => unread.get(store)?.has(id) === true),
    client.onStatus((connection) => set({ connection })),
    client.on('session.event', (ev) => {
      const here = get();
      const projectId = here.sessions[ev.sessionId]?.projectId ?? null;
      if (!acceptTileDelta(ev, here.view, useTilesStore.getState().layout, projectId)) return;
      events.push(ev);
    }),
    // ticket 1899: saved messages changed in place: every chat held here is read again from its newest page, and none of its older rows stays.
    client.on('chats.rewritten', () => { unread.set(store, new Map(Object.keys(get().messagesLoad).map((id) => [id, new Set<string>()]))); void runResync(); }),
    client.on('attention.changed', ({ items }) => set({ attention: items })),
    client.on('snooze.changed', ({ items }) => set({ snoozes: snoozeMap(items) })),
    // ticket 1399: programs the chats started on their own (the host scans; windows never do).
    client.on('chatAgents.changed', ({ items }) => { if (Array.isArray(items)) set({ chatAgents: chatAgentsMap(items) }); }),
    // Ticket 1384: an agent found or gone on this Mac re-marks the account list.
    client.on('profiles.changed', ({ profiles }) => set((s) => profilesPatch(s, profiles))),
    client.on('limitResume.changed', ({ items }) => set({ resumeAt: Object.fromEntries(items.map((x) => [x.sessionId, x])) })),
    client.on('passingRetry.changed', ({ items }) => set({ retryAt: Object.fromEntries(items.map((x) => [x.sessionId, x.at])) })),
    // Ticket 1382: chats that carried on by themselves after a launch: one notice, with the list of active chats behind it.
    client.on('restart.carriedOn', (c) => { if (get().windowKind !== 'view') showCarriedOn(c, openActive); }),
    // Ticket 521: a warning that kept repeating (the host sends it only while Labs ▸ Health panel is on): one notice, in the window the person is using.
    client.on('health.notice', (n) => showHealthNotice(n, () => set({ view: 'settings', settingsSection: 'diagnostics' }))),
    client.on('disk.low', (n) => showDiskNotice(n, () => set({ view: 'settings', settingsSection: 'data' }))), // ticket 1867
    client.on('usage.archiveFull', (n) => showArchiveFull(n, () => set({ view: 'settings', settingsSection: 'data' }))), // ticket 1933
    client.on('memory.low', (n) => showLowMemoryNotice(n, () => set({ view: 'settings', settingsSection: 'diagnostics' }))), // ticket 1446
    client.on('project.changed', ({ project }) => {
      // ticket 89: this window's own project was archived (here or in another window): the window closes, as is.
      if (project.archived && !get().projects[project.id]?.archived && closesOnArchive(get(), project.id)) {
        preload().closeThisWindow();
        return;
      }
      const moved = get().projects[project.id]?.archived !== project.archived;
      set(applyProjectChanged(get(), project));
      if (moved) archiveMoved();
    }),
    // ticket 108: deleted for good (Settings ▸ Archive ▸ Delete…): it leaves every list; its chats go with it.
    client.on('project.removed', ({ id }) => set((s) => {
      const archiveRev = s.archiveRev + 1;
      const { [id]: _gone, ...projects } = s.projects;
      const gone = Object.values(s.sessions).filter((x) => x.projectId === id).map((x) => x.id);
      // ticket 245: the folds the user left in those chats go with them.
      for (const sid of gone) { foldMemory.forget(sid); detailsMemory.forget(sid); }
      const drop = <T,>(rec: Readonly<Record<string, T>>): Record<string, T> => {
        const next: Record<string, T> = { ...rec };
        for (const sid of gone) delete next[sid];
        return next;
      };
      const { [id]: _col, ...columns } = s.columns;
      const { [id]: _active, ...activeSessionByProject } = s.activeSessionByProject;
      return {
        archiveRev,
        projects,
        sessions: Object.fromEntries(Object.entries(s.sessions).filter(([, x]) => x.projectId !== id)),
        windowProjectIds: s.windowProjectIds.filter((p) => p !== id),
        ...(s.activeProjectId === id ? { activeProjectId: null } : {}),
        messages: drop(s.messages),
        messagesLoad: drop(s.messagesLoad),
        history: drop(s.history),
        permissions: drop(s.permissions),
        live: drop(s.live),
        activity: drop(s.activity),
        liveUsage: drop(s.liveUsage),
        sending: drop(s.sending),
        outgoing: drop(s.outgoing),
        columns,
        activeSessionByProject,
      };
    })),
    client.on('view.changed', ({ view, removed }) => set((s) => {
      const { [view.id]: _old, ...rest } = s.views;
      return { views: removed ? rest : { ...rest, [view.id]: view } };
    })),
    client.on('window.changed', ({ window }) => {
      if (window.kind !== 'view') set((s) => ({ openByWindow: { ...s.openByWindow, [window.id]: [...window.projectIds] } }));
      // ticket 576: this window's own strip is also pushed by main with a sequence number. Drop only an echo whose
      // seq/rev is older than a change already sent (the project just left). An unnumbered record is a real move (ticket 86).
      const self = window.id === get().windowId && window.kind !== 'view' && get().windowKind !== 'view';
      if (self && !shouldAdoptWindowEcho(window)) return;
      adoptFromMain(() => set(applyWindowChanged(get(), window)));
      for (const id of get().windowProjectIds) if (!get().sessionsLoad[id]) void loadSessions(client, store, id);
    }),
  ];
  // ticket 63: Claude Code's defaults (new-chat mode, phone access); re-read when the window comes back to the front.
  const onFocus = () => {
    void syncClaudeDefaults(client, store);
    // ticket 76: windows closed elsewhere send no event; re-read which projects are open where.
    void client.call('window.list', {}).then((ws) => set({ openByWindow: Object.fromEntries(ws.filter((w) => w.kind !== 'view').map((w) => [w.id, [...w.projectIds]])) })).catch(() => {});
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus);
    offs.push(() => window.removeEventListener('focus', onFocus));
  }
  const defaults = syncClaudeDefaults(client, store);
  // ticket 78: each account's last known plan + usage (chat header, composer, Settings, Diagnostics).
  offs.push(startAccountMetaFeed(client));
  // ticket 412: the safety prefs come from the host; a new chat's mode is picked only after the first answer (or its failure: the most careful values).
  const safety = startSafetyFeed(client);
  offs.push(safety.off);
  // ticket 1747: the sidebar prefs are host-owned too (one-time import from local storage, then live through settings.changed).
  offs.push(startUiPrefsFeed(client).off);
  // ticket 2057: favourite models and uncensored marks are host-owned, shared with the phones (one-time import, then live).
  offs.push(startModelPicksFeed(client).off);
  // ticket 708: Settings ▸ Chats ▸ Beta features switches (host-owned, broadcast to every window).
  offs.push(startLabsFeed(client));
  set({ boot: LOADING });
  // ticket 1399: an older host has no such method: nothing is listed then.
  void client.call('passingRetry.list', {}).then((list) => { if (Array.isArray(list)) set({ retryAt: Object.fromEntries(list.map((x) => [x.sessionId, x.at])) }); }, () => undefined);
  void client.call('chatAgents.list', {}).then((items) => { if (Array.isArray(items)) set({ chatAgents: chatAgentsMap(items) }); }, () => undefined);
  // ticket 1905: news that arrives while the lists are on their way is newer than they are and goes on top (a project made meanwhile used to be missing).
  const was = get();
  try {
    const [projects, windows, attention, rawProfiles, snoozes, resumeAt] = await Promise.all([
      client.call('project.list', {}),
      client.call('window.list', {}),
      client.call('attention.list', {}),
      client.call('profile.list', {}),
      // ticket 698: a host from before snoozes answers with an error: nothing is snoozed then.
      client.call('snooze.list', {}).catch(() => [] as Snooze[]),
      // Ticket 800: a host from before this answers with an error: nothing is set to continue.
      client.call('limitResume.list', {}).catch(() => [] as LimitResume[]),
    ]);
    await safety.ready;
    const profiles = sortProfiles(rawProfiles);
    const me = windows.find((w) => w.id === get().windowId);
    // project.list omits archived projects (e.g. sandboxes the host's idle cleanup archived): drop them from the strip.
    const came = get();
    const newer = Object.fromEntries(Object.entries(came.projects).filter(([id, p]) => was.projects[id] !== p));
    const known = new Set([...projects.map((p) => p.id), ...Object.values(newer).filter((p) => !p.archived).map((p) => p.id)]);
    // A window with projects restores them; one with none (or a fresh launch with nothing to restore) opens on Home.
    const windowProjectIds = me ? me.projectIds.filter((id) => known.has(id)) : [];
    // null on a window with projects = it was on Home: it restores to Home with its tabs.
    const activeProjectId = !me || me.activeProjectId === null ? null : windowProjectIds.includes(me.activeProjectId) ? me.activeProjectId : windowProjectIds[0] ?? null;
    // ticket 1931: a window opens where it was left, else on New chat; nothing that waits is opened for the person.
    // Home is on its key; only a first start, with no project yet, opens on its welcome.
    const inboxLaunch = projects.length === 0 && !me?.layout?.dedicatedProjectId && me?.layout?.windowRole !== 'detached' && (me?.kind ?? 'project') === 'project';
    set({
      projects: { ...Object.fromEntries(projects.map((p) => [p.id, p])), ...newer },
      attention: came.attention !== was.attention ? came.attention : attention,
      snoozes: came.snoozes !== was.snoozes ? came.snoozes : snoozeMap(snoozes),
      resumeAt: came.resumeAt !== was.resumeAt ? came.resumeAt : Object.fromEntries(resumeAt.map((x) => [x.sessionId, x])),
      profiles,
      windowProjectIds,
      activeProjectId,
      view: inboxLaunch ? 'home' : 'chat',
      ...(me?.layout?.rightPanel ? { sidebarOpen: me.layout.sidebarOpen, rightPanel: me.layout.rightPanel, sizes: me.layout.sizes ?? DEFAULT_SIZES } : {}),
      // An expanded panel comes back expanded after a reload or relaunch (only with the panel open).
      ...(me?.layout?.panelExpanded && me.layout.rightPanel?.open ? { panelMaximized: true } : {}),
      ...(me?.layout?.drawer ? { drawer: me.layout.drawer } : {}),
      ...(me?.layout?.nav ? { nav: navFromSaved(me.layout.nav) } : {}),
      ...(me?.layout?.chatHistory ? { chatHistory: me.layout.chatHistory } : {}),
      dedicatedProjectId: me?.layout?.dedicatedProjectId ?? null,
      windowRole: me?.layout?.windowRole === 'detached' || me?.layout?.windowRole === 'main' ? me.layout.windowRole : null,
      openByWindow: Object.fromEntries(windows.filter((w) => w.kind !== 'view').map((w) => [w.id, [...w.projectIds]])),
      // ticket 69: terminal tabs of projects still known (an archived/removed project's tabs are not resurrected).
      ...(me?.layout?.terminals ? {
        terminals: Object.fromEntries(Object.entries(me.layout.terminals).filter(([id]) => known.has(id))
          .map(([id, tabs]) => [id, tabs.map((t) => ({ ...t, restored: true as const }))])),
      } : {}),
      ...(me?.layout?.drawerTerminals ? { drawerTerminals: Object.fromEntries(Object.entries(me.layout.drawerTerminals).filter(([id]) => known.has(id))) } : {}),
      // Polish A: the chat that was in front of each tab (selection restore). A chat archived since is dropped below.
      ...(me?.layout?.activeSessionByProject ? { activeSessionByProject: savedChats(me.layout.activeSessionByProject, windowProjectIds) } : {}),
      // ticket 217: the chat columns each project had (validated; a chat gone since is dropped once the lists have loaded).
      ...(me?.layout?.chatColumns ? { columns: columnsFromSaved(me.layout.chatColumns, windowProjectIds) } : {}),
      draft: { ...get().draft, profileId: profileForProject(profiles, activeProjectId), mode: modeForProject(activeProjectId, agentOf(profiles.find((p) => p.id === profileForProject(profiles, activeProjectId))?.provider)), model: preferredModel(activeProjectId, profiles.find((p) => p.id === profileForProject(profiles, activeProjectId))?.provider) },
      connection: 'open',
    });
    // The chat in front starts loading its newest page now, alongside the session lists (no waterfall).
    // Not awaited: boot (the UI becoming usable) never waits on a transcript; the transcript shows when its page lands.
    const front = activeProjectId ? get().activeSessionByProject[activeProjectId] : null;
    // A restored chat needs markdown at once (else its rows render as plain text, then re-flow).
    if (front) { void preloadMarkdown(); void loadMessages(client, store, front); }
    await Promise.all([...windowProjectIds.map((id) => loadSessions(client, store, id)), loadViews(client, store), loadLive(client, store), defaults]);
    try { await loadTryRuns(client); } catch { /* a failed list leaves the sidebar as it was; opening a try still records it */ }
    set((s) => ({ activeSessionByProject: Object.fromEntries(Object.entries(s.activeSessionByProject).filter(([, sid]) => !sid || !s.sessions[sid]?.archived)) }));
    const st = get();
    // ticket 110: strip-pinned quick chats become pinned sandbox projects (they keep their tab); every other quick chat that
    // is not in front leaves the window list (it stays in Quick chats).
    for (const id of legacyStripPins(me?.layout?.pinnedChats, st.windowProjectIds, st.projects)) {
      const p = await client.call('project.setPinned', { projectId: id, pinned: true }).catch(() => null);
      if (p) set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
    }
    set((s) => ({ windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, s.activeProjectId) }));
    // A window opened onto a project can list itself before the host has registered that project. The first
    // window.list is then empty and would leave the title as the product name. Read once more before ready.
    const again = await client.call('window.list', {}).catch(() => null);
    const me2 = again?.find((w) => w.id === get().windowId);
    if (me2 && me2.kind !== 'view' && me2.projectIds.length > 0 && get().windowProjectIds.length === 0) {
      const ids = me2.projectIds.filter((id) => get().projects[id]);
      const active = me2.activeProjectId && ids.includes(me2.activeProjectId) ? me2.activeProjectId : ids[0] ?? null;
      if (ids.length > 0) {
        set({ windowProjectIds: ids, activeProjectId: active, view: active ? 'chat' : get().view, openByWindow: { ...get().openByWindow, [me2.id]: [...me2.projectIds] } });
        for (const id of ids) if (!get().sessionsLoad[id]) void loadSessions(client, store, id);
      }
    }
    set({ boot: READY });
    // Ticket 1382: a window that opened after the carry-on pass still gets its one notice.
    if (get().windowKind !== 'view') void client.call('session.restartCarriedOn', {}).then((c) => showCarriedOn(c, openActive), () => undefined);
    // Ticket 1387: an agent hidden in the model picker before becomes switched off, once (an older host without the setting: nothing).
    if (get().windowKind !== 'view') void migratePickerHidden(client).then(async (moved) => {
      if (moved.length === 0) return;
      const list = await client.call('profile.list', {});
      set((s) => profilesPatch(s, list));
    }).catch(() => undefined);
  } catch (e) {
    set({ boot: failed(e) });
  }
  return () => offs.forEach((off) => off());
}

/**
 * Ticket 1384/1387: a new account list (the host re-sent it, or this window asked after a switch). When the new chat in front was on
 * an agent that is now missing or switched off, it moves to one that runs and says so once.
 */
export function profilesPatch(s: Pick<IdxState, 'draft' | 'activeProjectId'>, profiles: readonly Profile[]): Partial<IdxState> {
  const list = sortProfiles([...profiles]);
  const cur = list.find((p) => p.id === s.draft.profileId);
  if (!cur || !isUnavailable(cur)) return { profiles: list };
  const next = list.find((p) => p.id === newChatAccount(list, s.activeProjectId).id);
  if (!next || isUnavailable(next)) return { profiles: list };
  const note = AGENT_PRESENCE.fellBack(AGENT_CHOICE_LABEL[agentChoiceOf(cur)], AGENT_CHOICE_LABEL[agentChoiceOf(next)]);
  return { profiles: list, draft: { ...s.draft, profileId: next.id, model: null, modelAgent: undefined, mode: modeForProject(s.activeProjectId, agentOf(next.provider)), switchNote: note } };
}
