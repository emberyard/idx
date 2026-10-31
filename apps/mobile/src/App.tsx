import { useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { loadHosts, type PairedHost } from './hosts';
import { connect, loadHome } from './net';
import { onProject, onProjectRemoved, onSessionEvent, useApp } from './store';
import { useTheme } from './theme';
import { ChatScreen } from './screens/Chat';
import { InboxScreen } from './screens/Inbox';
import { NewChatScreen } from './screens/NewChat';
import { PairScreen } from './screens/Pair';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { featureSince } from '@idx/protocol/config-compat';
import { ResultsScreen } from './screens/Results';

/**
 * IDX-674 P1: the native iPhone app. Not paired: the pairing screen. Paired: one socket to the Mac (bearer token from the
 * Keychain), the same events as the web phone app, and a reconnect when the app comes back to the front (iOS suspends sockets).
 */
export function App() {
  const hosts = useApp((x) => x.hosts);
  const { name } = useTheme();
  useEffect(() => { void loadHosts().then((h) => useApp.setState({ hosts: h })); }, []);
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
  const route = useApp((x) => x.route);
  const compat = useApp((x) => x.compat);
  // IDX-746: a Mac this app cannot work with gets the update screen, not broken lists. Nothing is lost; Try again re-runs the handshake.
  if (compat && compat.verdict !== 'ok') {
    return <UpdateNeededScreen kind={compat.verdict === 'mac-too-old' ? 'macOld' : 'appOld'} hostVersion={compat.hostVersion} minVersion={featureSince('pair.native')} origin={host.origin}
      onTryAgain={() => { useApp.setState({ compat: null }); conn.stop(); conn.start(); }} />;
  }
  switch (route.name) {
    case 'chat': return <ChatScreen key={route.id} id={route.id} conn={conn} />;
    case 'new-chat': return <NewChatScreen conn={conn} />;
    case 'results': return <ResultsScreen conn={conn} />;
    default: return <InboxScreen conn={conn} />;
  }
}

function useLive(conn: Connection): void {
  useEffect(() => {
    const offs = [
      conn.onState((st) => useApp.setState((x) => ({ conn: st, offlineSince: st === 'online' ? null : x.offlineSince ?? Date.now() }))),
      conn.onCompat((n) => useApp.setState({ compat: n })),
      conn.onOnline(() => { void loadHome(conn).catch(() => undefined); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => useApp.setState({ attention: p.items })),
      conn.on('snooze.changed', (p) => useApp.setState({ snoozes: p.items })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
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
