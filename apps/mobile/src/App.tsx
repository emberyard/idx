import { useEffect, useMemo, useState } from 'react';
import { loadThemeChoice } from './theme';
import { PhoneNav } from './nav';
import { AppState, Linking } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { loadHosts, type PairedHost } from './hosts';
import { restoreLists, saveLists } from './cache';
import { connect, denyFromLockScreen, loadHome, loadLabs } from './net';
import { onLockScreenResponse } from './apns/actions';
import { registerApprovalCategory } from './apns/categories';
import { onProject, onProjectRemoved, onSessionEvent, useApp } from './store';
import { useTheme } from './theme';
import { PairScreen } from './screens/Pair';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { featureSince } from '@idx/protocol/config-compat';
import { putPr } from './ship';
import { applyLink, clearAutoSkip, openSingleWait } from './links';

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
  useLockScreen(conn);
  useSavedLists(host.origin);
  useOpenWaiting();
  const compat = useApp((x) => x.compat);
  // A Mac that is too old can still be read. The phone app being too old stays a wall.
  const [readOnly, setReadOnly] = useState(false);
  const macTooOld = compat?.verdict === 'mac-too-old';
  if (compat && compat.verdict !== 'ok' && !(macTooOld && readOnly)) {
    return <UpdateNeededScreen kind={macTooOld ? 'macOld' : 'appOld'} hostVersion={compat.hostVersion} minVersion={featureSince('pair.native')} origin={host.origin}
      onTryAgain={() => { useApp.setState({ compat: null }); conn.stop(); conn.start(); }}
      {...(macTooOld ? { onReadOnly: () => setReadOnly(true) } : {})} />;
  }
  return <PhoneNav conn={conn} />;
}

/**
 * Registers the lock-screen Deny and Review actions, then sends a Deny through the existing answer path.
 * A stale or closed one is refused by the host. The phone shows that as a local notice and does not queue it.
 */
function useLockScreen(conn: Connection): void {
  useEffect(() => {
    let stop: (() => void) | undefined;
    let alive = true;
    void import('expo-notifications').then(async (Notifications) => {
      if (!alive) return;
      await registerApprovalCategory(Notifications);
      if (!alive) return;
      const sub = Notifications.addNotificationResponseReceivedListener((response) => {
        const content = response.notification.request.content;
        const data = content.data as { route?: { sessionId?: string; permissionId?: string } } | undefined;
        void onLockScreenResponse({
          response: {
            actionIdentifier: response.actionIdentifier,
            notification: { request: { content: { categoryIdentifier: content.categoryIdentifier ?? undefined, data } } },
          },
          answer: (req) => denyFromLockScreen(conn, req.id, req.permissionId),
          notify: async (body) => {
            await Notifications.scheduleNotificationAsync({ content: { title: 'IDX', body }, trigger: null });
          },
          openCard: (card) => {
            if (card.screen === 'card') applyLink(`idx://chat/${encodeURIComponent(card.sessionId)}`);
          },
        });
      });
      stop = () => sub.remove();
    }).catch(() => undefined);
    return () => { alive = false; stop?.(); };
  }, [conn]);
}

/** One waiting request opens that chat on launch and each time the app comes to the front. A chat link does the same. */
function useOpenWaiting(): void {
  const attention = useApp((s) => s.attention);
  const homeLoaded = useApp((s) => s.homeLoaded);
  useEffect(() => {
    const open = (url: string | null | undefined) => { if (url) applyLink(url); };
    void Linking.getInitialURL().then(open);
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);
  useEffect(() => { if (homeLoaded) openSingleWait(); }, [attention, homeLoaded]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      clearAutoSkip();
      openSingleWait();
    });
    return () => sub.remove();
  }, []);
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
