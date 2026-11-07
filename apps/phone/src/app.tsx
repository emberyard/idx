import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { firstPending } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Connection } from './connection';
import { listenForAlertTaps, registerServiceWorker, setBadge } from './alerts';
import { badgeCount, catchUpSince, onProject, onProjectRemoved, onSessionEvent, restoreLists, setChat, setHome, usePhone } from './store';
import { ScreenBoundary } from './parts/ScreenBoundary';
import { TabBar } from './parts/TabBar';
import { ProjectsScreen } from './screens/Projects';
import { AlertsScreen } from './screens/Alerts';
import { ChangesScreen } from './screens/Changes';
import { Home } from './screens/Home';
import { ProjectScreen } from './screens/Project';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { NewProject } from './screens/NewProject';
import { SettingsScreen } from './screens/Settings';
import { UsageScreen } from './screens/Usage';
import { captureShare } from './share';
import { applyTheme, loadV2, useV2 } from './v2';

export const ConnContext = createContext<Connection | null>(null);
/** On a wide window the list marks the chat shown beside it, even before the address changes. */
export const DeskOpenContext = createContext('');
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

function decodePart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseRoute(hash: string): Route {
  const [, a, b, c, d] = hash.replace(/^#/, '').split('/');
  if (a === 'c' && b && c === 'changes' && d) {
    const id = decodePart(b);
    const summaryId = decodePart(d);
    if (id === null || summaryId === null) return { name: 'home' };
    return { name: 'changes', id, summaryId };
  }
  if (a === 'p' && b) {
    const id = decodePart(b);
    return id === null ? { name: 'home' } : { name: 'project', id };
  }
  if (a === 'c' && b) {
    const id = decodePart(b);
    return id === null ? { name: 'home' } : { name: 'chat', id };
  }
  if (a === 'new-chat') {
    if (!b) return { name: 'new-chat', projectId: '' };
    const projectId = decodePart(b);
    return projectId === null ? { name: 'home' } : { name: 'new-chat', projectId };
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

/** A desk window keeps the list beside the chat. A phone stays one column. Tests without matchMedia stay one column. */
const WIDE_QUERY = '(min-width: 900px)';
function subscribeWide(cb: () => void): () => void {
  const mq = window.matchMedia?.(WIDE_QUERY);
  if (!mq) return () => {};
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
export function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia?.(WIDE_QUERY)?.matches ?? false, () => false);
}
export const useRoute = (): Route => parseRoute(useSyncExternalStore(subscribeHash, () => window.location.hash));

export async function loadHome(conn: Connection): Promise<void> {
  usePhone.setState({ loadFailed: null });
  const [projects, sessions, attention, profiles, snoozes] = await Promise.all([
    conn.call('project.list', {}), conn.call('session.list', {}), conn.call('attention.list', {}), conn.call('profile.list', {}),
    // IDX-698: an older Mac does not know snoozes; the phone then shows none.
    conn.call('snooze.list', {}).catch(() => []),
  ]);
  setHome({ projects, sessions, attention, profiles });
  usePhone.setState({ snoozes });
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
  usePhone.setState({ catchUp });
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
}

/** IDX-674 P0: one chat's latest finished answer (the result card). */
export async function loadResult(conn: Connection, id: string, detail = false): Promise<void> {
  try {
    const r = await conn.call('session.result', detail ? { id, detail: true } : { id });
    const result = r && typeof r === 'object' && 'files' in r ? r : null;
    usePhone.setState((s) => ({ results: { ...s.results, [id]: result }, resultFailed: { ...(s.resultFailed ?? {}), [id]: false } }));
  } catch {
    usePhone.setState((s) => ({ resultFailed: { ...(s.resultFailed ?? {}), [id]: true } }));
  }
}

/** IDX-679: the Mac's safety prefs. If they cannot be read the phone assumes the most careful ones (nothing confirmed), as the desktop does. */
export async function loadSafety(conn: Connection): Promise<void> {
  const s = await conn.call('safety.get', {}).catch(() => null);
  if (s) usePhone.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

export async function loadChat(conn: Connection, id: string): Promise<void> {
  const { messages, pendingPermissions } = await conn.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  setChat(id, messages, pendingPermissions);
}

/** IDX-922: the screens a tab opens; they show the Mac card themselves (unpaired included), so the slim line is for the other screens only. */
const ROOT: ReadonlySet<Route['name']> = new Set(['home', 'projects']);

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
      <div className="banner banner-error" role="alert" data-testid="phone-unpaired">
        <p>{a.unpaired}</p>
        <a className="btn btn-secondary" href="/pair">{a.pairAgain}</a>
      </div>
    );
  }
  return <div className="banner" role="status" data-testid="phone-offline">{conn === 'connecting' ? a.connecting : a.offline}</div>;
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
      conn.onOnline(() => { void loadHome(conn).catch((e: unknown) => usePhone.setState({ loadFailed: e instanceof Error ? e.message : String(e) })); setTick((t) => t + 1); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => usePhone.setState({ attention: p.items })),
      conn.on('snooze.changed', (p) => usePhone.setState({ snoozes: p.items })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
    ];
    // IDX-624 S2: waking up (visible again, back from the bfcache, network back) checks the socket and replaces a frozen one.
    const wake = () => { if (document.visibilityState === 'visible') void conn.resume(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
    const offTaps = listenForAlertTaps((hash) => { if (window.location.hash !== hash) window.location.hash = hash; });
    void registerServiceWorker();
    conn.start();
    return () => {
      for (const off of offs) off();
      offTaps();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
      conn.stop();
    };
  }, [conn]);
  // The Home Screen icon's number follows what needs you and the unread replies.
  const badge = usePhone((s) => badgeCount(s));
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
  const tab = route.name === 'home' || route.name === 'projects' ? route.name : null;
  return (
    <ConnContext.Provider value={conn}>
      <DeskOpenContext.Provider value={split ? previewId : ''}>
      <Banner route={route} />
      {split ? (
        <div className="stage" data-testid="desk">
          <div className="stage-list">
            <ScreenBoundary key={listTab}>{list}</ScreenBoundary>
            <TabBar current={listTab} more={more} />
          </div>
          <div className="stage-main">
            {listTab === 'projects' && openProject ? (
              <ScreenBoundary key={openProject}>{projectChats.length === 1 ? <ChatScreen key={projectChats[0]!.id} id={projectChats[0]!.id} /> : <ProjectScreen id={openProject} />}</ScreenBoundary>
            ) : previewId && listTab === 'home' ? (
              <ScreenBoundary key={previewId}><ChatScreen key={previewId} id={previewId} /></ScreenBoundary>
            ) : (
              <div className="stage-empty"><a className="btn btn-primary" href={hrefOf({ name: 'new-chat', projectId: '' })} data-testid="choose-chat">{PHONE_WEB.copy.newChat}</a></div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* IDX-922: one odd answer from the Mac breaks one screen, with a way out, never the whole app. Keyed so a new route starts clean. */}
          <ScreenBoundary key={hrefOf(route)}>{screen}</ScreenBoundary>
          {tab ? <TabBar current={tab} more={more} /> : null}
        </>
      )}
      </DeskOpenContext.Provider>
    </ConnContext.Provider>
  );
}
