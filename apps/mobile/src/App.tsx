import { useEffect, useMemo, useRef, useState } from 'react';
import { loadThemeChoice } from './theme';
import { loadVoicePrefs } from './chat/voice';
import { PhoneNav } from './nav';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { originOfSocketUrl, type Connection } from '@idx/phone-core';
import { loadHosts, type PairedHost } from './hosts';
import { wayOf } from '@idx/protocol/phone-ways';
import { forgetMacText, openKeptFor, restoreLists, saveLists } from './cache';
import { flushDrafts } from './drafts';
import { connect, learnAddresses, loadHome, loadLabs, type PhoneConnection } from './net';
import { emitWake, liveConnection, setLiveConnection } from './live';
import { kickSender } from './sender';
import { noteGaps, onProject, onProjectRemoved, onSessionEvent, useApp } from './store';
import { useTheme } from './theme';
import { PairScreen } from './screens/Pair';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { featureSince } from '@idx/protocol/config-compat';
import { putPr } from './ship';
import { applyLink, clearAutoSkip, openSingleWait, subscribeLinks, updateKind } from './links';
import { useNightlyUpdates } from './nightly/updates';
import { useRefind } from './find/refind';

/**
 * IDX-674 P1: the native iPhone app. Not paired: the pairing screen. Paired: one socket to the Mac (bearer token from the
 * Keychain), the same events as the web phone app, and a reconnect when the app comes back to the front (iOS suspends sockets).
 */
export function App() {
  const hosts = useApp((x) => x.hosts);
  const { name } = useTheme();
  useEffect(() => { void loadHosts().then((h) => useApp.setState({ hosts: h })); void loadThemeChoice(); void loadVoicePrefs(); }, []);
  const host = hosts?.[0] ?? null;
  return (
    <SafeAreaProvider>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      {hosts === null ? null : host ? <Paired key={host.origin} host={host} /> : <PairScreen />}
    </SafeAreaProvider>
  );
}

function Paired({ host }: { host: PairedHost }) {
  // IDX-1344: one connection per pairing. A changed address list updates it in place (a new host object must not reconnect).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const conn = useMemo(() => { openKeptFor(host.origin); const c = connect(host); setLiveConnection(c); return c; }, [host.origin, host.token]);
  useLive(conn, host);
  useSavedLists(host.origin);
  useOpenWaiting();
  useNightlyUpdates(host);
  // IDX-1356: a Mac paired by finding it on this Wi-Fi is found again while the app is in front (a changed IP or port heals itself).
  useRefind(conn, host);
  const compat = useApp((x) => x.compat);
  // A Mac that is too old can still be read. The phone app being too old stays a wall.
  const [readOnly, setReadOnly] = useState(false);
  const macTooOld = compat?.verdict === 'mac-too-old';
  if (compat && compat.verdict !== 'ok' && !(macTooOld && readOnly)) {
    return <UpdateNeededScreen kind={updateKind(compat.verdict, compat.hostVersion)} hostVersion={compat.hostVersion} minVersion={featureSince('pair.native')} origin={host.origin}
      onTryAgain={() => { useApp.setState({ compat: null }); conn.stop(); conn.start(); }}
      {...(macTooOld ? { onReadOnly: () => setReadOnly(true) } : {})} />;
  }
  return <PhoneNav conn={conn} />;
}

/** One waiting request opens that chat on launch and each time the app comes to the front. A chat link does the same. */
export function useOpenWaiting(): void {
  const homeLoaded = useApp((s) => s.homeLoaded);
  const launched = useRef(false);
  useEffect(() => {
    const open = (url: string | null | undefined) => { if (url) applyLink(url); };
    return subscribeLinks(open);
  }, []);
  // Ticket 1819: once, when the first lists have loaded (launch). A later change in who is waiting never pulls the person into a chat;
  // coming back to the front (below) is the only other time.
  useEffect(() => {
    if (!homeLoaded || launched.current) return;
    launched.current = true;
    openSingleWait();
  }, [homeLoaded]);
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

function useLive(conn: PhoneConnection, host: PairedHost): void {
  useEffect(() => {
    const setWay = (): void => useApp.setState({ way: wayOf(originOfSocketUrl(conn.activeUrl)) });
    setWay();
    const offs = [
      conn.onAddress(setWay),
      conn.onState((st) => useApp.setState((x) => ({ conn: st, offlineSince: st === 'online' ? null : x.offlineSince ?? Date.now() }))),
      conn.onFailure(() => useApp.setState({ connWhy: conn.whyLine() })),
      conn.onState((st) => { if (st === 'online') useApp.setState({ connWhy: null }); }),
      conn.onCompat((n) => { useApp.setState({ compat: n }); void learnAddresses(conn, host.origin, n.addresses); }),
      conn.onState((st) => { if (st === 'unpaired') forgetMacText(host.origin); }),
      // Ticket 1899: first, before any screen reads a chat again: events may have been missed, and every waiting message goes now.
      conn.onOnline(() => { noteGaps(); kickSender(); void loadHome(conn).catch(() => undefined); void loadLabs(conn); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => useApp.setState({ attention: p.items })),
      conn.on('snooze.changed', (p) => useApp.setState({ snoozes: p.items })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
      // IDX-1166: the Mac pushes a chat's pull request and checks when they change; the app never polls.
      conn.on('pr', (p) => putPr(p.sessionId, { pr: p.pr, checks: p.checks, loaded: true, unavailable: p.unavailable })),
    ];
    // Back in front: check the socket (a frozen one is replaced) and reload what the screens show.
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') { flushDrafts(); return; }
      // A new socket makes the screens read again by itself; the same one kept needs one read, and what waits may go now.
      void conn.resume().then((r) => { if (r === 'kept') { emitWake(); kickSender(); } });
    });
    setLiveConnection(conn);
    conn.start();
    return () => {
      for (const off of offs) off();
      sub.remove();
      flushDrafts();
      conn.stop();
      if (liveConnection() === conn) setLiveConnection(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
}
