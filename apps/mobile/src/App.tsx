import { useEffect, useMemo, useState } from 'react';
import { loadThemeChoice, setThemeChoice } from './theme';
import { loadVoicePrefs } from './chat/voice';
import { PhoneNav } from './nav';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { originOfSocketUrl, type Connection } from '@idx/phone-core';
import { hostsNow, loadHosts, type PairedHost } from './hosts';
import { wayOf } from '@idx/protocol/phone-ways';
import { forgetMacText, keepWaiting, macIdsOf, openKeptFor, restoreLists, saveLists } from './cache';
import { flushDrafts } from './drafts';
import { connect, learnAddresses, loadHome, type PhoneConnection } from './net';
import { emitWake, liveConnection, setLiveConnection } from './live';
import { kickSender } from './sender';
import { noteGaps, onAttention, onProject, onProjectRemoved, onSessionEvent, onSnoozes, useApp } from './store';
import { useTheme } from './theme';
import { PairScreen } from './screens/Pair';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { featureSince } from '@idx/protocol/config-compat';
import { putPr } from './ship';
import { applyLink, subscribeLinks, updateKind } from './links';
import { restoreTidies } from './chatTidy';
import { answersLinkBack, dropHeldAnswers, restoreAnswers, sendHeldAnswers } from './safeAllow';
import { useNightlyUpdates } from './nightly/updates';
import { useRefind } from './find/refind';
import { AnswerSheet } from './chat/AnswerSheet';

/** ticket 1904: what the first frame needs, read before it is drawn: the paired Mac and the look. False = the Keychain could not be read yet (a locked phone). */
function readFirst(): boolean {
  const hosts = hostsNow();
  if (hosts === null) return false;
  useApp.setState({ hosts });
  try {
    const look = SecureStore.getItem(PHONE_REMOTE.v2.settings.themeKey);
    if (look === 'light' || look === 'dark') setThemeChoice(look);
  } catch { /* `loadThemeChoice` asks again */ }
  return true;
}

/**
 * IDX-674 P1: the native iPhone app. Not paired: the pairing screen. Paired: one socket to the Mac (bearer token from the
 * Keychain), the same events as the web phone app, and a reconnect when the app comes back to the front (iOS suspends sockets).
 */
export function App() {
  const [read] = useState(readFirst);
  const hosts = useApp((x) => x.hosts);
  const { name } = useTheme();
  useEffect(() => { if (!read) void loadHosts().then((h) => useApp.setState({ hosts: h })); void loadThemeChoice(); void loadVoicePrefs(); }, [read]);
  const host = hosts?.[0] ?? null;
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      {hosts === null ? null : host ? <Paired key={host.origin} host={host} /> : <PairScreen />}
    </SafeAreaProvider>
  );
}

function Paired({ host }: { host: PairedHost }) {
  // IDX-1344: one connection per pairing. A changed address list updates it in place (a new host object must not reconnect).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const conn = useMemo(() => { openKeptFor(host.origin, macIdsOf(host)); restoreLists(host.origin); const c = connect(host); setLiveConnection(c); return c; }, [host.origin, host.token]);
  useLive(conn, host);
  useSavedLists(host.origin, conn);
  useKeptWaiting(conn, host.origin);
  useChatLinks();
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
  return (
    <>
      <PhoneNav conn={conn} />
      <AnswerSheet conn={conn} />
    </>
  );
}

/** A chat link opens that chat. Nothing else opens one by itself (ticket 1942). */
export function useChatLinks(): void {
  useEffect(() => subscribeLinks((url) => { if (url) applyLink(url); }), []);
}

/** Round 2: saves each fresh load from the Mac (`restoreLists` shows it at the next start until the Mac answers). */
function useSavedLists(origin: string, conn: PhoneConnection): void {
  useEffect(() => {
    let last = useApp.getState().homeAt;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = useApp.subscribe((st) => {
      if (st.homeAt === last || st.conn !== 'online') return;
      last = st.homeAt;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void saveLists(origin); }, SAVE_DELAY_MS);
    });
    // Ticket 2015: and on the way out, so the next start shows what was on screen last, not only what the Mac sent at connect.
    const sub = AppState.addEventListener('change', (st) => { if (st === 'background') void saveLists(origin, trueAt(conn)); });
    return () => { unsub(); sub.remove(); if (timer) clearTimeout(timer); };
  }, [origin, conn]);
}
/**
 * Ticket 2041: the lists are read whole only on connect and pull to refresh, but stay true while the Mac's news arrives. This is how late they
 * are still known to be true (the "saved" time said when the Mac is away); null when they were not read on the socket in use.
 */
function trueAt(conn: PhoneConnection): number | null {
  const { conn: state, homeAt } = useApp.getState();
  return state === 'online' && homeAt !== null && homeAt >= conn.onlineSince ? conn.heardAt : null;
}
/** Ticket 2013: waiting and unread chats are saved for reading with the Mac away, a moment after the lists or their marks change. */
function useKeptWaiting(conn: PhoneConnection, origin: string): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    const unsub = useApp.subscribe((st, was) => {
      if (st.conn !== 'online' || (st.homeAt === was.homeAt && st.attention === was.attention)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (running) return;
        running = true;
        void keepWaiting(conn, origin).finally(() => { running = false; });
      }, SAVE_DELAY_MS);
    });
    return () => { unsub(); if (timer) clearTimeout(timer); };
  }, [conn, origin]);
}
/** Waits for the Labs read after the lists, so the saved copy knows which screens to show. */
const SAVE_DELAY_MS = 1500;

function useLive(conn: PhoneConnection, host: PairedHost): void {
  useEffect(() => {
    const setWay = (): void => useApp.setState({ way: wayOf(originOfSocketUrl(conn.activeUrl)) });
    setWay();
    const offs = [
      conn.onAddress(setWay),
      conn.onState((st) => {
        const at = st === 'online' ? null : trueAt(conn);
        useApp.setState((x) => ({ conn: st, offlineSince: st === 'online' ? null : x.offlineSince ?? Date.now(), ...(at === null ? {} : { homeAt: at }) }));
      }),
      conn.onFailure(() => useApp.setState({ connWhy: conn.whyLine() })),
      conn.onState((st) => { if (st === 'online') useApp.setState({ connWhy: null }); }),
      conn.onCompat((n) => { useApp.setState({ compat: n }); void learnAddresses(conn, host.origin, n.addresses); }),
      conn.onState((st) => { if (st === 'unpaired') forgetMacText(host.origin); }),
      // Ticket 1899: first, before any screen reads a chat again: events may have been missed, and every waiting message goes now.
      conn.onOnline(() => { noteGaps(); kickSender(); answersLinkBack(); void loadHome(conn).catch(() => undefined); }),
      conn.on('session.event', (p) => onSessionEvent(p.sessionId, p.event)),
      conn.on('attention.changed', (p) => onAttention(p.items)),
      conn.on('snooze.changed', (p) => onSnoozes(p.items)),
      conn.on('modelPicks.changed', (picks) => useApp.setState({ picks })),
      conn.on('project.changed', (p) => onProject(p.project)),
      conn.on('project.removed', (p) => onProjectRemoved(p.id)),
      // IDX-1166: the Mac pushes a chat's pull request and checks when they change; the app never polls.
      conn.on('pr', (p) => putPr(p.sessionId, { pr: p.pr, checks: p.checks, loaded: true, unavailable: p.unavailable })),
    ];
    // Back in front: check the socket (a frozen one is replaced) and reload what the screens show.
    const sub = AppState.addEventListener('change', (st) => {
      // Ticket 1899: out of sight (not a glance at the notifications, which is `inactive`): iOS stops the app in a few seconds, and its
      // timers with it, so an answer still in its Undo time goes now.
      if (st === 'background') sendHeldAnswers();
      if (st !== 'active') { flushDrafts(); return; }
      // A new socket makes the screens read again by itself; the same one kept needs one read, and what waits may go now.
      void conn.resume().then((r) => { if (r === 'kept') { emitWake(); kickSender(); answersLinkBack(); } });
    });
    setLiveConnection(conn);
    conn.start();
    restoreAnswers(conn);
    restoreTidies(conn);
    return () => {
      for (const off of offs) off();
      sub.remove();
      flushDrafts();
      dropHeldAnswers(); // they were for this Mac
      conn.stop();
      if (liveConnection() === conn) setLiveConnection(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
}
