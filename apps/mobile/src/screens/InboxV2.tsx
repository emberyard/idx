import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { inboxV2Of, riskKind, swipeApprovable, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { allowFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Btn, EmptyState, Group, LargeHeader, Row, Screen, SectionTitle, T, ago, s, statusWord, useCompactHeader } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_V2.copy;
const SWIPE_PX = SPACE.xxl * 2;

/** A swipe left past `SWIPE_PX` allows (when that is safe). A swipe right snoozes. The buttons stay for VoiceOver. */
function Swipe({ onAllow, onLater, allowEnabled, children }: { onAllow: () => void; onLater: () => void; allowEnabled: boolean; children: React.ReactNode }) {
  const allow = useRef(onAllow);
  const later = useRef(onLater);
  allow.current = onAllow;
  later.current = onLater;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_e, g) => {
      if (g.dx < -SWIPE_PX && allowEnabled) allow.current();
      else if (g.dx > SWIPE_PX) later.current();
    },
  }), [allowEnabled]);
  return <View {...pan.panHandlers} testID="swipe-row">{children}</View>;
}

/**
 * IDX-746: the v2 Inbox (lab screen 1): Needs you, Running, Done. Same rows and testIDs as the old Inbox (`needs-`, `chat-`, `away-`);
 * each Needs you row carries the Mac's risk word, and a low or medium risk request is allowed with a swipe or the Allow button.
 * High risk, questions, plans and held requests open the chat.
 */
export function InboxV2({ conn }: { conn?: Connection }) {
  const { c } = useTheme();
  const compact = useCompactHeader();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const waiting = useApp((x) => x.waiting);
  const note = useApp((x) => x.inboxNote);
  const loaded = useApp((x) => x.homeLoaded);
  const state = useApp((x) => x.conn);
  const inbox = useMemo(() => inboxV2Of({ sessions, attention, projects, snoozes }, Date.now()), [sessions, attention, projects, snoozes]);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const ids = inbox.needsYou.map((r) => r.session.id).join(',');
  useEffect(() => { if (conn && ids) void loadWaiting(conn, ids.split(',')); }, [conn, ids]);

  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined) => (p && !p.quick ? p.name : GLOSSARY.noProject);
  const allow = async (id: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    const ok = await allowFromInbox(conn, id);
    if (!ok) { useApp.setState({ inboxNote: V.approveFailed }); go({ name: 'chat', id }); }
  };
  const later = async (id: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    const ok = await laterFromInbox(conn, id);
    if (!ok) useApp.setState({ inboxNote: V.approveFailed });
  };
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await loadHome(conn).catch(() => undefined);
    setRefreshing(false);
  };

  const total = inbox.needsYou.length + inbox.running.length + inbox.done.length + inbox.putAway.length;
  const done = more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  let body;
  if (!loaded && total === 0) {
    body = state === 'offline' ? <EmptyState title={N.offlineTitle} hint={N.offlineHint} testID="inbox-offline" /> : <EmptyState title={N.loading} busy testID="inbox-loading" />;
  } else if (total === 0) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} testID="inbox-empty" />;
  } else {
    body = (
      <>
        {note ? <T style={[TYPE.subhead, st.note, { color: c['error-foreground'] }]} accessibilityRole="alert" testID="inbox-note">{note}</T> : null}
        <SectionTitle title={A.needsYou} count={inbox.needsYou.length} tone={inbox.needsYou.length > 0 ? 'needs' : undefined} />
        {inbox.needsYou.length === 0
          ? <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="needs-you-empty">{A.nothingNeedsYou}</T>
          : (
            <Group tone="needs">
              {inbox.needsYou.map((r, i) => {
                const error = r.item.kind === 'error';
                const p = waiting[r.session.id];
                const risk = error ? null : riskKind(p);
                const can = !error && swipeApprovable(p);
                return (
                  <Swipe key={r.session.id} allowEnabled={can} onAllow={() => void allow(r.session.id)} onLater={() => void later(r.session.id)}>
                    <Row testID={`needs-${r.session.id}`} first={i === 0} strong kind={r.session.kind}
                      eyebrow={projectName(r.project)} age={ago(r.item.since)} title={r.session.title || GLOSSARY.newChat}
                      detail={r.item.summary ?? (error ? A.failed : A.waiting)} detailTone={error ? 'error' : 'needs'}
                      {...(risk ? { flag: V.risk[risk] } : {})}
                      onPress={() => go({ name: 'chat', id: r.session.id })}
                      accessory={(
                        <>
                          <Btn kind="plain" label={V.later} accessibilityLabel={`${V.later}: ${r.session.title || GLOSSARY.newChat}`} onPress={() => void later(r.session.id)} testID={`later-${r.session.id}`} />
                          {can ? <Btn kind="tinted" label={V.approve} accessibilityLabel={`${V.approve}: ${r.session.title || GLOSSARY.newChat}`} onPress={() => void allow(r.session.id)} testID={`allow-${r.session.id}`} /> : null}
                        </>
                      )} />
                  </Swipe>
                );
              })}
            </Group>
          )}

        <SectionTitle title={V.running} count={inbox.running.length} />
        {inbox.running.length > 0 ? (
          <Group testID="inbox-running">
            {inbox.running.map((r, i) => (
              <Row key={r.session.id} testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)}
                title={r.session.title || GLOSSARY.newChat} detail={statusWord('working') ?? undefined} onPress={() => go({ name: 'chat', id: r.session.id })} />
            ))}
          </Group>
        ) : null}

        <SectionTitle title={V.done} count={inbox.done.length + inbox.doneMore} />
        {done.length === 0 ? <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="done-empty">{V.doneEmpty}</T> : (
          <Group testID="inbox-done">
            {done.map((r, i) => {
              const word = statusWord(r.session.status);
              return (
                <Row key={r.session.id} testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} strong={r.unread}
                  eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
                  detail={r.unread ? A.newReply : word ?? undefined} detailTone={r.unread ? 'new' : r.failed ? 'error' : undefined}
                  onPress={() => go({ name: 'chat', id: r.session.id })} />
              );
            })}
          </Group>
        )}
        {inbox.doneMore > 0 && !more ? <View style={s.pad}><Btn kind="plain" label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}

        {inbox.putAway.length > 0 ? (
          <>
            <SectionTitle title={N.putAway(inbox.putAway.length)} />
            <Group>
              {inbox.putAway.map((r, i) => (
                <Row key={r.session.id} testID={`away-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)}
                  title={r.session.title || GLOSSARY.newChat} onPress={() => go({ name: 'chat', id: r.session.id })} />
              ))}
            </Group>
          </>
        ) : null}
      </>
    );
  }

  return (
    <Screen testID="screen-inbox" edges={['top', 'left', 'right']}>
      <LargeHeader compact={compact.compact} title={N.inbox} action={(
        <View style={{ flexDirection: 'row' }}>
          <Btn kind="plain" label={PHONE_REMOTE.v2.settings.open} onPress={() => go({ name: 'settings' })} testID="open-settings" />
          <Btn kind="plain" label={N.results} onPress={() => go({ name: 'results' })} testID="open-results" />
        </View>
      )} />
      <ScrollView contentContainerStyle={st.list} testID="inbox-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        {body}
      </ScrollView>
      <View style={st.toolbar}><Btn big kind="tinted" label={N.newChat} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" /></View>
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  note: { marginHorizontal: SPACE.lg + SPACE.lg },
  toolbar: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm },
});
