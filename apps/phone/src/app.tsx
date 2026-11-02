import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Connection } from './connection';
import { listenForAlertTaps, registerServiceWorker, setBadge } from './alerts';
import { badgeCount, catchUpSince, onProject, onProjectRemoved, onSessionEvent, setChat, setHome, usePhone } from './store';
import { AlertsScreen } from './screens/Alerts';
import { ChangesScreen } from './screens/Changes';
import { Home } from './screens/Home';
import { ProjectScreen } from './screens/Project';
import { ChatScreen } from './screens/Chat';
import { NewChat } from './screens/NewChat';
import { NewProject } from './screens/NewProject';
import { SettingsScreen } from './screens/Settings';
import { UsageScreen } from './screens/Usage';
import { applyTheme, loadV2, useV2 } from './v2';

export const ConnContext = createContext<Connection | null>(null);
export function useConn(): Connection {
  const c = useContext(ConnContext);
  if (!c) throw new Error('no connection');
  return c;
}

export type Route =
  | { name: 'home' }
  | { name: 'project'; id: string }
  | { name: 'chat'; id: string }
  | { name: 'changes'; id: string; summaryId: string }
  | { name: 'new-chat'; projectId: string }
  | { name: 'new-project' }
  | { name: 'alerts' }
  | { name: 'usage' }
  | { name: 'settings' };

export function parseRoute(hash: string): Route {
  const [, a, b, c, d] = hash.replace(/^#/, '').split('/');
  if (a === 'c' && b && c === 'changes' && d) return { name: 'changes', id: decodeURIComponent(b), summaryId: decodeURIComponent(d) };
  if (a === 'p' && b) return { name: 'project', id: decodeURIComponent(b) };
  if (a === 'c' && b) return { name: 'chat', id: decodeURIComponent(b) };
  if (a === 'new-chat') return { name: 'new-chat', projectId: b ? decodeURIComponent(b) : '' };
  if (a === 'usage') return { name: 'usage' };
  if (a === 'settings') return { name: 'settings' };
  if (a === 'new-project') return { name: 'new-project' };
  if (a === 'alerts') return { name: 'alerts' };
  return { name: 'home' };
}

export function hrefOf(r: Route): string {
  switch (r.name) {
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

export async function loadHome(conn: Connection): Promise<void> {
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
  const { messages, pendingPermissions } = await conn.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  setChat(id, messages, pendingPermissions);
}

function Banner() {
  const conn = usePhone((s) => s.conn);
  if (conn === 'online') return null;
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
    const offs = [
      conn.onState((s) => usePhone.setState({ conn: s })),
      conn.onOnline(() => { void loadHome(conn).catch(() => undefined); setTick((t) => t + 1); }),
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
  useEffect(() => { applyTheme(useV2.getState().theme); }, []);

  return (
    <ConnContext.Provider value={conn}>
      <Banner />
      {route.name === 'project' ? <ProjectScreen id={route.id} />
        : route.name === 'chat' ? <ChatScreen key={route.id} id={route.id} />
          : route.name === 'changes' ? <ChangesScreen key={`${route.id}:${route.summaryId}`} id={route.id} summaryId={route.summaryId} />
          : route.name === 'new-chat' ? <NewChat projectId={route.projectId} />
            : route.name === 'new-project' ? <NewProject />
              : route.name === 'alerts' ? <AlertsScreen />
                : route.name === 'usage' && v2On ? <UsageScreen />
                  : route.name === 'settings' && v2On ? <SettingsScreen />
                    : <Home />}
    </ConnContext.Provider>
  );
}
