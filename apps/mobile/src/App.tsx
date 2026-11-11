import { useEffect, useMemo } from 'react';
import { loadThemeChoice } from './theme';
import { NavFrame } from './nav';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { loadHosts, type PairedHost } from './hosts';
import { restoreLists, saveLists } from './cache';
import { connect, loadHome, loadLabs } from './net';
import { onProject, onProjectRemoved, onSessionEvent, useApp } from './store';
import { useTheme } from './theme';
import { ChatScreen } from './screens/Chat';
import { ActivityScreen } from './screens/Activity';
import { InboxScreen } from './screens/Inbox';
import { InboxV2 } from './screens/InboxV2';
import { ProjectDetail } from './screens/ProjectDetail';
import { ProjectsScreen } from './screens/Projects';
import { SearchScreen } from './screens/Search';
import { ShellFrame } from './tabs';
import { NewChatScreen } from './screens/NewChat';
import { PairScreen } from './screens/Pair';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { featureSince } from '@idx/protocol/config-compat';
import { ResultDetailScreen } from './screens/ResultDetail';
import { ResultsScreen } from './screens/Results';
import { ChangesScreen } from './screens/Changes';
import { putPr } from './ship';
import { UsageScreen } from './screens/Usage';
import { SettingsScreen } from './screens/Settings';

/**
 * IDX-674 P1: the native iPhone app. Not paired: the pairing screen. Paired: one socket to the Mac (bearer token from the
 * Keychain), the same events as the web phone app, and a reconnect when the app comes back to the front (iOS suspends sockets).
 */
export function App() {
  const hosts = useApp((x) => x.hosts);
  const { name } = useTheme();
  useEffect(() => { void loadHosts().then((h) => useApp.setState({ hosts: h })); void loadThemeChoice(); }, []);
  const host = hosts?.[0] ?? null;
  return (
    <SafeAreaProvider>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      {hosts === null ? null : host ? <Paired key={host.origin} host={host} /> : <PairScreen />}
    </SafeAreaProvider>
  );
}

function Paired({ host }: { host: PairedHost }) {
  const conn = useMemo(() => connect(host), [host]);
  useLive(conn);
  useSavedLists(host.origin);
  const route = useApp((x) => x.route);
  const compat = useApp((x) => x.compat);
  // IDX-746: a Mac this app cannot work with gets the update screen, not broken lists. Nothing is lost; Try again re-runs the handshake.
  if (compat && compat.verdict !== 'ok') {
    return <UpdateNeededScreen kind={compat.verdict === 'mac-too-old' ? 'macOld' : 'appOld'} hostVersion={compat.hostVersion} minVersion={featureSince('pair.native')} origin={host.origin}
      onTryAgain={() => { useApp.setState({ compat: null }); conn.stop(); conn.start(); }} />;
  }
  const screen = (() => {
    switch (route.name) {
      case 'chat': return <ChatScreen key={route.id} id={route.id} conn={conn} />;
      case 'new-chat': return <NewChatScreen conn={conn} projectId={route.projectId} />;
      case 'project': return <Shell><ProjectDetail key={route.id} id={route.id} conn={conn} /></Shell>;
      case 'changes': return <ChangesScreen conn={conn} id={route.id} summaryId={route.summaryId} />;
      case 'results': return <ResultsScreen conn={conn} />;
      case 'result': return <ResultDetailScreen conn={conn} id={route.id} />;
      case 'usage': return <UsageScreen conn={conn} />;
      case 'settings': return <SettingsScreen conn={conn} origin={host.origin} />;
      default: return <Root conn={conn} />;
    }
  })();
  return <NavFrame>{screen}</NavFrame>;
}

/** IDX-746: with the Mac's Phone app v2 switch on, the four-tab shell; otherwise the single Inbox screen, as before. */
function Root({ conn }: { conn: Connection }) {
  const v2 = useApp((x) => x.v2);
  const tab = useApp((x) => x.tab);
  if (!v2) return <InboxScreen conn={conn} />;
  return (
    <Shell>
      {tab === 'activity' ? <ActivityScreen /> : tab === 'inbox' ? <InboxV2 conn={conn} /> : tab === 'projects' ? <ProjectsScreen conn={conn} /> : <SearchScreen conn={conn} />}
    </Shell>
  );
}

/** The v2 frame: a screen above the tab bar. A project opened from Projects or Search keeps the bar. */
function Shell({ children }: { children: React.ReactNode }) {
  const v2 = useApp((x) => x.v2);
  if (!v2) return <>{children}</>;
  return <ShellFrame>{children}</ShellFrame>;
}

/** Round 2: show the lists saved on this phone until the Mac answers, and save each fresh load from the Mac. */
function useSavedLists(origin: string): void {
  useEffect(() => {
    void restoreLists(origin);
    let last = useApp.getState().homeAt;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = useApp.subscribe((st) => {
      if (st.homeAt === last || st.conn !== 'online') return;
      last = st.homeAt;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void saveLists(origin); }, SAVE_DELAY_MS);
    });
    return () => { unsub(); if (timer) clearTimeout(timer); };
  }, [origin]);
}
/** Waits for the Labs read after the lists, so the saved copy knows which screens to show. */
const SAVE_DELAY_MS = 1500;

function useLive(conn: Connection): void {
  useEffect(() => {
    const offs = [
      conn.onState((st) => useApp.setState((x) => ({ conn: st, offlineSince: st === 'online' ? null : x.offlineSince ?? Date.now() }))),
      conn.onCompat((n) => useApp.setState({ compat: n })),
      conn.onOnline(() => { void loadHome(conn).catch(() => undefined); void loadLabs(conn); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => useApp.setState({ attention: p.items })),
      conn.on('snooze.changed', (p) => useApp.setState({ snoozes: p.items })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
      // IDX-1166: the Mac pushes a chat's pull request and checks when they change; the app never polls.
      conn.on('pr', (p) => putPr(p.sessionId, { pr: p.pr, checks: p.checks, loaded: true, unavailable: p.unavailable })),
    ];
    // Back in front: check the socket (a frozen one is replaced) and reload what the screens show.
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void conn.resume(); });
    conn.start();
    return () => {
      for (const off of offs) off();
      sub.remove();
      conn.stop();
    };
  }, [conn]);
}
