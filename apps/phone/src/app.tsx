import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { firstPending } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Connection } from './connection';
import { listenForAlertTaps, registerServiceWorker, setBadge } from './alerts';
import { useAttentionLoad } from './attention';
import { bindOutbox, sendQueue } from './outbox';
import { applyChatPage, applyHomePage, beginChatLoad, beginHomeLoad, catchUpSince, keepLists, onProject, onProjectRemoved, onSessionEvent, restoreLists, usePhone } from './store';
import { putPr } from './ship';
import { PendingAllowHost } from './parts/Approve';
import { ScreenBoundary } from './parts/ScreenBoundary';
import { TabBar } from './parts/TabBar';
import { ProjectsScreen } from './screens/Projects';
import { AlertsScreen } from './screens/Alerts';
import { ChangesScreen } from './screens/Changes';
import { Home } from './screens/Home';
import { SplitEmpty } from './screens/SplitEmpty';
import { ProjectScreen } from './screens/Project';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { NewProject } from './screens/NewProject';
import { SettingsScreen } from './screens/Settings';
import { UsageScreen } from './screens/Usage';
import { captureShare } from './share';
import { applyTheme, loadV2, useV2 } from './v2';
import { ButtonLink, Notice } from './kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { tabletSplits, useViewportWidth } from './tablet';

export const ConnContext = createContext<Connection | null>(null);
export function useConn(): Connection {
  const c = useContext(ConnContext);
  if (!c) throw new Error('no connection');
  return c;
}

export type Route =
  | { name: 'home' }
  | { name: 'projects' }
  | { name: 'project'; id: string }
  | { name: 'chat'; id: string }
  | { name: 'changes'; id: string; summaryId: string }
  | { name: 'new-chat'; projectId: string }
  | { name: 'new-project' }
  | { name: 'alerts' }
  | { name: 'usage' }
  | { name: 'settings' };

/** `decodeURIComponent` throws on a stray `%`. Alert links can carry one; a bad hash is Home, not a crash outside ScreenBoundary. */
function decodeRoutePart(part: string): string | null {
  try { return decodeURIComponent(part); } catch { return null; }
}

export function parseRoute(hash: string): Route {
  const [, a, b, c, d] = hash.replace(/^#/, '').split('/');
  if (a === 'c' && b && c === 'changes' && d) {
    const id = decodeRoutePart(b);
    const summaryId = decodeRoutePart(d);
    return id !== null && summaryId !== null ? { name: 'changes', id, summaryId } : { name: 'home' };
  }
  if (a === 'p' && b) {
    const id = decodeRoutePart(b);
    return id !== null ? { name: 'project', id } : { name: 'home' };
  }
  if (a === 'c' && b) {
    const id = decodeRoutePart(b);
    return id !== null ? { name: 'chat', id } : { name: 'home' };
  }
  if (a === 'new-chat') {
    if (!b) return { name: 'new-chat', projectId: '' };
    const projectId = decodeRoutePart(b);
    return projectId !== null ? { name: 'new-chat', projectId } : { name: 'home' };
  }
  if (a === 'projects') return { name: 'projects' };
  if (a === 'usage') return { name: 'usage' };
  if (a === 'settings') return { name: 'settings' };
  if (a === 'new-project') return { name: 'new-project' };
  if (a === 'alerts') return { name: 'alerts' };
  return { name: 'home' };
}

export function hrefOf(r: Route): string {
  switch (r.name) {
    case 'projects': return '#/projects';
    case 'project': return `#/p/${encodeURIComponent(r.id)}`;
    case 'chat': return `#/c/${encodeURIComponent(r.id)}`;
    case 'changes': return `#/c/${encodeURIComponent(r.id)}/changes/${encodeURIComponent(r.summaryId)}`;
    case 'new-chat': return r.projectId ? `#/new-chat/${encodeURIComponent(r.projectId)}` : '#/new-chat';
    case 'usage': return '#/usage';
    case 'settings': return '#/settings';
    case 'new-project': return '#/new-project';
    case 'alerts': return '#/alerts';
    default: return '#/';
  }
}

export function go(r: Route, replace = false): void {
  const h = hrefOf(r);
  if (replace) window.location.replace(h);
  else window.location.hash = h;
}

const subscribeHash = (cb: () => void): (() => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
export const useRoute = (): Route => parseRoute(useSyncExternalStore(subscribeHash, () => window.location.hash));

/** IDX-1256: on a tablet or a computer (IDX-1219's `tabletSplits`, 768 px) the list stays on the left and the chosen screen opens on the right. */
export const useSplit = (): boolean => tabletSplits(useViewportWidth());

export async function loadHome(conn: Connection): Promise<void> {
  usePhone.setState({ loadFailed: null });
  const gen = beginHomeLoad();
  const [projects, sessions, attention, profiles, snoozes] = await Promise.all([
    conn.call('project.list', {}), conn.call('session.list', {}), conn.call('attention.list', {}), conn.call('profile.list', {}),
    // IDX-698: an older Mac does not know snoozes; the phone then shows none.
    conn.call('snooze.list', {}).catch(() => []),
  ]);
  if (!applyHomePage({ projects, sessions, attention, profiles }, gen)) return;
  const info = await conn.call('host.info', {}).catch(() => null);
  if (info && typeof info.name === 'string' && info.name) usePhone.setState({ macName: info.name });
  usePhone.setState({ snoozes });
  // ticket 897: an older Mac does not list this; the phone then shows no waiting line.
  void conn.call('limitResume.list', {}).then((items) => usePhone.setState({ limitWaits: Array.isArray(items) ? items : [] }), () => usePhone.setState({ limitWaits: [] }));
  await Promise.all([loadSafety(conn), loadCatchUp(conn), loadV2(conn).catch(() => undefined)]);
}

/** IDX-674 P0: what finished while you were away (since the list was last cleared here). An older Mac without results shows none. */
export async function loadCatchUp(conn: Connection): Promise<void> {
  const since = catchUpSince();
  const got = await conn.call('session.results', since !== undefined ? { since } : {}).catch(() => []);
  const catchUp = Array.isArray(got) ? got : [];
  // A chat started on the Mac after Home loaded is not in the phone's list yet: read the list again so its row has a name.
  if (catchUp.some((r) => !usePhone.getState().sessions[r.sessionId])) {
    const sessions = await conn.call('session.list', {}).catch(() => null);
    if (Array.isArray(sessions)) usePhone.setState((s) => ({ sessions: { ...s.sessions, ...Object.fromEntries(sessions.map((x) => [x.id, x])) } }));
  }
  usePhone.setState({ catchUp, catchUpLoaded: true });
}

/**
 * IDX-922: the request each waiting chat shows first, for the Inbox cards (the iPhone app's `loadWaiting`): one short read per chat
 * (`limit: 1`, the pending requests come with it). A chat that no longer waits drops out.
 */
export async function loadWaiting(conn: Connection, ids: readonly string[]): Promise<void> {
  const got = await Promise.all(ids.map(async (id) => {
    const r = await conn.call('session.messages', { id, limit: 1 }).catch(() => null);
    return [id, r && Array.isArray(r.pendingPermissions) ? firstPending(r.pendingPermissions) : undefined] as const;
  }));
  usePhone.setState((s) => {
    const waiting = { ...s.waiting };
    for (const [id, p] of got) { if (p) waiting[id] = p; else delete waiting[id]; }
    for (const id of Object.keys(waiting)) if (!ids.includes(id)) delete waiting[id];
    return { waiting };
  });
  const s = usePhone.getState();
  keepLists({ projects: s.projects, sessions: Object.values(s.sessions), attention: s.attention, profiles: s.profiles });
}

/** IDX-674 P0: one chat's latest finished answer (the result card). */
export async function loadResult(conn: Connection, id: string, detail = false): Promise<void> {
  const r = await conn.call('session.result', detail ? { id, detail: true } : { id }).catch(() => null);
  usePhone.setState((s) => ({ results: { ...s.results, [id]: r && typeof r === 'object' && 'files' in r ? r : null } }));
}

/** IDX-679: the Mac's safety prefs. If they cannot be read the phone assumes the most careful ones (nothing confirmed), as the desktop does. */
export async function loadSafety(conn: Connection): Promise<void> {
  const s = await conn.call('safety.get', {}).catch(() => null);
  if (s) usePhone.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

export async function loadChat(conn: Connection, id: string): Promise<void> {
  const gen = beginChatLoad(id);
  const { messages, pendingPermissions } = await conn.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  applyChatPage(id, messages, pendingPermissions, gen);
}

/** IDX-922: the screens a tab opens; they show the Mac card themselves (unpaired included), so the slim line is for the other screens only. */
const ROOT: ReadonlySet<Route['name']> = new Set(['home', 'projects', 'usage']);

/**
 * The slim connection line on screens that are not a tab (a chat, Changes, New chat): one line, never a second "not reachable"
 * (the composer says what happens to a message). Unpaired is said in full: nothing on this phone works until it pairs again.
 */
function Banner({ route }: { route: Route }) {
  const conn = usePhone((s) => s.conn);
  if (conn === 'online' || ROOT.has(route.name) || route.name === 'settings') return null;
  // A chat already says, in the composer, that a message will wait. A second banner is noise.
  if (route.name === 'chat' && conn !== 'unpaired') return null;
  const a = PHONE_REMOTE.app;
  if (conn === 'unpaired') {
    return (
      <Notice banner variant="error" role="alert" data-testid="phone-unpaired">
        <p>{a.unpaired}</p>
        <ButtonLink start href="/pair">{PHONE_WORDS.buttons.pairAgain}</ButtonLink>
      </Notice>
    );
  }
  return <Notice banner role="status" data-testid="phone-offline">{conn === 'connecting' ? a.connecting : a.offline}</Notice>;
}

/** IDX-624: the phone app. Every screen reads the store; the connection keeps it current (events) and reloads after a reconnect. */
export function App({ conn }: { conn: Connection }) {
  const route = useRoute();
  const [, setTick] = useState(0);
  useEffect(() => {
    // IDX-922: until the Mac answers, show the lists this phone kept from its last visit (with their time), never an empty Inbox.
    captureShare(window.location);
    if (!new URLSearchParams(window.location.search).get('preview')) restoreLists();
    const offs = [
      // The Mac was last heard from when the socket was up, and at the moment it went away.
      conn.onState((s) => { document.documentElement.dataset.conn = s; usePhone.setState((cur) => ({ conn: s, lastOnlineAt: s === 'online' || cur.conn === 'online' ? Date.now() : cur.lastOnlineAt })); }),
      conn.onOnline(() => { bindOutbox(conn); sendQueue.kick(); void loadHome(conn).catch((e: unknown) => usePhone.setState({ loadFailed: e instanceof Error ? e.message : String(e) })); setTick((t) => t + 1); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => usePhone.setState({ attention: p.items })),
      conn.on('snooze.changed', (p) => usePhone.setState({ snoozes: p.items })),
      conn.on('limitResume.changed', (p) => usePhone.setState({ limitWaits: p.items })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
      // IDX-1166: the Mac pushes a chat's pull request and checks when they change; the phone never polls.
      conn.on('pr', (p) => putPr(p.sessionId, { pr: p.pr, checks: p.checks, loaded: true, unavailable: p.unavailable })),
    ];
    // IDX-624 S2: waking up (visible again, back from the bfcache, network back) checks the socket and replaces a frozen one.
    const wake = () => { if (document.visibilityState === 'visible') void conn.resume(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
    // Ticket 1961: a page left in front hears nothing over a dead path; ping while it says "online".
    const beat = window.setInterval(() => { if (usePhone.getState().conn === 'online') wake(); }, PHONE_REMOTE.app.keepaliveMs);
    const offTaps = listenForAlertTaps((hash) => { if (window.location.hash !== hash) window.location.hash = hash; });
    void registerServiceWorker();
    conn.start();
    return () => {
      for (const off of offs) off();
      offTaps();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
      window.clearInterval(beat);
      conn.stop();
    };
  }, [conn]);
  // The Home Screen icon's number follows what needs you and the unread replies.
  const badge = useAttentionLoad().count;
  useEffect(() => { setBadge(badge); }, [badge]);

  // Usage and Settings open on a current Mac: the finished phone-screens row is omitted, which means On.
  // A capture that landed on Home was taken before that, or before labs.get answered. An older Mac that still says Off keeps Home.
  const v2On = useV2((s) => s.on);
  const v2Checked = useV2((s) => s.checked);
  useEffect(() => { applyTheme(useV2.getState().theme); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'n' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (route.name !== 'home' && route.name !== 'projects') return;
      e.preventDefault();
      window.location.hash = '#/new-chat';
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route.name]);

  const screen = route.name === 'projects' ? <ProjectsScreen />
    : route.name === 'project' ? <ProjectScreen id={route.id} />
      : route.name === 'chat' ? <ChatScreen key={route.id} id={route.id} />
        : route.name === 'changes' ? <ChangesScreen key={`${route.id}:${route.summaryId}`} id={route.id} summaryId={route.summaryId} />
          : route.name === 'new-chat' ? <NewChat projectId={route.projectId} />
            : route.name === 'new-project' ? <NewProject />
              : route.name === 'alerts' ? <AlertsScreen />
                : route.name === 'usage' && (v2On || !v2Checked) ? <UsageScreen />
                  : route.name === 'settings' && (v2On || !v2Checked) ? <SettingsScreen />
                    : <Home />;
  // Until the Mac says which screens it has, Usage and Settings stay (they read what they can, and Settings works offline).
  const more = v2On || !v2Checked;
  const tab = route.name === 'home' || route.name === 'projects' || route.name === 'settings' ? route.name : null;
  const split = useSplit();
  if (split) {
    // IDX-1256 (with IDX-1219's tablet rule): the list pane keeps its place (Inbox, or Projects while a project is open); the right pane
    // shows the chosen screen. A tab is current only while its own list or one of its chats is open, or Settings itself (not Usage).
    const paneTab = route.name === 'projects' || route.name === 'project' ? 'projects' : 'home';
    const tabNow = route.name === 'settings' ? 'settings' : route.name === 'projects' || route.name === 'project' ? 'projects' : route.name === 'home' || route.name === 'chat' || route.name === 'changes' ? 'home' : null;
    const main = route.name === 'home' || route.name === 'projects' ? <SplitEmpty /> : screen;
    return (
      <ConnContext.Provider value={conn}>
        <PendingAllowHost />
        <div className="split" data-testid="phone-shell" data-tablet-split>
          <aside className="split-list tablet-list" aria-label={paneTab === 'home' ? PHONE_WEB.copy.tabs.inbox : PHONE_WEB.copy.tabs.projects} data-testid="split-list">
            <ScreenBoundary key={paneTab}>{paneTab === 'home' ? <Home /> : <ProjectsScreen />}</ScreenBoundary>
            <TabBar current={tabNow} more={more} />
          </aside>
          <section className="split-main" data-testid="split-main">
            <Banner route={route} />
            <ScreenBoundary key={hrefOf(route)}>{main}</ScreenBoundary>
          </section>
        </div>
      </ConnContext.Provider>
    );
  }
  return (
    <ConnContext.Provider value={conn}>
      <PendingAllowHost />
      <Banner route={route} />
      {/* IDX-922: one odd answer from the Mac breaks one screen, with a way out, never the whole app. Keyed so a new route starts clean. */}
      <ScreenBoundary key={hrefOf(route)}>{screen}</ScreenBoundary>
      {tab ? <TabBar current={tab} more={more} /> : null}
    </ConnContext.Provider>
  );
}
