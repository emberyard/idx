import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { inboxV2Of, phoneShip, requestDetail, riskKind, swipeApprovable, swipeDecision, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { PrChip } from '../chat/ShipCard';
import { usePr } from '../ship';
import { CommandWell } from '../chat/Approval';
import { unpairMac } from '../cache';
import { tapHaptic } from '../haptic';
import { allowFromInbox, denyFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { UndoToast, useArmedAction } from '../safeAllow';
import { copyText } from './ChatParts';
import { narrowInbox } from '../links';
import { go, useApp } from '../store';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Group, LargeHeader, Screen, SectionTitle, ago, clock, s, statusWord, useCompactHeader } from '../ui';
import { Button, CliMark, EmptyState, IconButton, MacCard, Press, Row, Skeleton, T } from '../kit';

const A = PHONE_REMOTE.app;

/** IDX-1166: a Done row. When the Mac has said the chat has a pull request, its chip's words follow the state ("#894 ✕ Checks failing"); nothing is read for the row. */
function DoneRow({ r, word, first, projectName }: { r: { session: { id: string; kind: string; title?: string | null; lastEventAt: number }; project: { name: string; quick?: boolean | undefined } | undefined; unread: boolean; failed: boolean }; word: string | null; first: boolean; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string }) {
  const { pr, checks } = usePr(r.session.id);
  const ship = pr ? phoneShip(pr, checks) : null;
  const state = r.unread ? A.newReply : word ?? undefined;
  const detail = state || undefined;
  return (
    <Row testID={`chat-${r.session.id}`} first={first} kind={r.session.kind} strong={r.unread}
      eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
      detail={detail} detailTone={r.unread ? 'new' : r.failed || ship?.kind === 'failing' ? 'error' : undefined} footer={ship ? <View style={st.prChip}><PrChip ship={ship} /></View> : undefined}
      onPress={() => go({ name: 'chat', id: r.session.id })} />
  );
}
const N = PHONE_REMOTE.native.copy;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
const SWIPE_PX = SPACE.xxl * 2;

/**
 * A swipe right past `SWIPE_PX` reveals Later and snoozes (after Undo). A swipe left does nothing. Allow is never a swipe.
 * The Later word only shows while the card is moving (it used to bleed through behind every title).
 */
function Swipe({ onLater, children }: { onLater: () => void; children: React.ReactNode }) {
  const later = useRef(onLater);
  later.current = onLater;
  const x = useRef(new Animated.Value(0)).current;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dx > SPACE.md && g.dx > Math.abs(g.dy) * 2,
    onPanResponderMove: (_e, g) => { x.setValue(Math.max(0, g.dx)); },
    onPanResponderRelease: (_e, g) => {
      const goLater = swipeDecision(g.dx, SWIPE_PX) === 'later';
      Animated.spring(x, { toValue: 0, useNativeDriver: true }).start();
      if (goLater) later.current();
    },
    onPanResponderTerminate: () => { Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(); },
  }), [x]);
  const { c } = useTheme();
  return (
    <View>
      <Animated.View style={[st.reveal, { backgroundColor: c['attn-surface'], opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
        <T style={[TYPE.headline, { color: c['attn-text'] }]}>{PHONE_WORDS.buttons.later}</T>
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers} testID="swipe-row">{children}</Animated.View>
    </View>
  );
}

type CardAction = { kind: 'allow' } | { kind: 'review' } | { kind: 'answer'; label: string } | { kind: 'open' } | { kind: 'checking' };

/** What one needs-you card offers, from the Mac's verdict on the request. Never Allow for serious, held, questions or no verdict. */
export function cardAction(error: boolean, p: Permission | undefined): CardAction {
  if (error) return { kind: 'open' };
  const k = riskKind(p);
  if (k === 'unknown') return { kind: 'checking' };
  if (k === 'question') return { kind: 'answer', label: p?.elicitation ? ND.form : ND.question };
  if (k === 'plan') return { kind: 'answer', label: ND.plan };
  if (swipeApprovable(p)) return { kind: 'allow' };
  return { kind: 'review' };
}

/**
 * One request as a card: CLI, project and age; the full chat title; what it wants (the exact command, wrapped); then the answer
 * row. Low and medium risk: Deny and Allow here (Allow waits on Undo, or a sheet with the whole command). Serious and held:
 * Review, which opens the chat's serious sheet. Questions and plans: Answer. Offline: everything off, saying why.
 */
function NeedsCard({ r, p, online, onAllow, onDeny, onLater }: { r: NeedsYouRow; p: Permission | undefined; online: boolean; onAllow: () => void; onDeny: () => void; onLater: () => void }) {
  const { c } = useTheme();
  const id = r.session.id;
  const error = r.item.kind === 'error';
  const action = cardAction(error, p);
  const risk = error ? null : riskKind(p);
  const serious = action.kind === 'review';
  const title = r.session.title || GLOSSARY.newChat;
  const command = p ? requestDetail(p.input) ?? p.description : undefined;
  const what = error ? (r.item.summary ?? PHONE_WORDS.state.failed) : action.kind === 'answer' ? action.label : (p?.title ?? r.item.summary ?? A.waiting);
  const project = r.project && !r.project.quick ? r.project.name : GLOSSARY.noProject;
  const open = () => go({ name: 'chat', id });
  const dot = error || serious ? c['danger-solid'] : risk === 'medium' ? c.attn : null;
  return (
    <View style={[st.card, { backgroundColor: c.raised, borderColor: c.separator }]} testID={`needs-${id}`}>
      <Press label={`${title}, ${what}`} onPress={open} testID={`needs-open-${id}`} hitSlop={0} style={st.cardTop}>
        <View style={st.meta}>
          <CliMark kind={r.session.kind} />
          <T style={[TYPE.footnote, TYPE.num, s.shrink, s.grow, { color: c['muted-foreground'] }]} numberOfLines={1}>{`${project} · ${ago(r.item.since)}`}</T>
        </View>
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
        <View style={st.what}>
          {dot ? <View style={[st.dot, { backgroundColor: dot }]} /> : null}
          <T style={[TYPE.subhead, s.grow, { color: error ? c['danger-text'] : c.foreground }]} numberOfLines={2}>{what}</T>
        </View>
        {command && !error ? (
          <T style={[TYPE.code, { color: c['muted-foreground'] }]} numberOfLines={2} testID={`needs-command-${id}`}>{command}</T>
        ) : null}
        {serious ? <T style={[TYPE.footnote, { color: c['danger-text'] }]}>{ND.seriousHint}</T> : null}
      </Press>
      <View style={[st.actions, { borderTopColor: c.separator }]}>
        <Button variant="quiet" label={PHONE_WORDS.buttons.later} accessibilityLabel={`${PHONE_WORDS.buttons.later}: ${title}`} onPress={onLater} disabled={!online} testID={`later-${id}`} style={st.hit} />
        <View style={s.grow} />
        {action.kind === 'allow' ? (
          <>
            <Button variant={risk === 'medium' ? 'primary' : 'secondary'} label={PHONE_WORDS.buttons.deny} accessibilityLabel={`${PHONE_WORDS.buttons.deny}: ${title}`} onPress={onDeny} disabled={!online} testID={`deny-${id}`} style={st.hit} />
            <Button variant={risk === 'medium' ? 'quiet' : 'primary'} label={PHONE_WORDS.buttons.allow} accessibilityLabel={`${PHONE_WORDS.buttons.allow}: ${title}`} onPress={onAllow} disabled={!online} testID={`allow-${id}`} style={st.hit} />
          </>
        ) : action.kind === 'review' ? (
          <Button variant="primary" label={ND.review} accessibilityLabel={`${ND.review}: ${title}`} onPress={open} testID={`review-${id}`} style={st.hit} />
        ) : action.kind === 'answer' ? (
          <Button variant="primary" label={ND.answer} onPress={open} testID={`answer-${id}`} style={st.hit} />
        ) : action.kind === 'open' ? (
          <Button variant="secondary" label={ND.open} onPress={open} testID={`open-${id}`} style={st.hit} />
        ) : (
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID={`checking-${id}`}>{ND.checking}</T>
        )}
      </View>
    </View>
  );
}

/**
 * IDX-746 + round 2: the v2 Inbox. The Mac card first (connected, or how old the lists are), then Needs you as cards with the
 * answer on them, then Running and Done as calm rows. It never says "nothing needs you" about lists it does not have: loading
 * shows placeholders, offline without saved lists says so, offline with saved lists says when they are from.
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
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const query = useApp((x) => x.inboxQuery);
  const chrome = useApp((x) => x.nativeChrome);
  const inbox = useMemo(() => {
    const base = inboxV2Of({ sessions, attention, projects, snoozes }, Date.now());
    return { ...base, needsYou: narrowInbox(base.needsYou, query), running: narrowInbox(base.running, query), done: narrowInbox(base.done, query), putAway: narrowInbox(base.putAway, query) };
  }, [sessions, attention, projects, snoozes, query]);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; permissionId: string; command: string; title: string } | null>(null);
  const armed = useArmedAction(PHONE_V2.undoMs);
  const ids = inbox.needsYou.map((r) => r.session.id).join(',');
  useEffect(() => { if (conn && online && ids) void loadWaiting(conn, ids.split(',')); }, [conn, ids, online]);

  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined) => (p && !p.quick ? p.name : GLOSSARY.noProject);
  const allow = async (id: string, permissionId: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    const ok = await allowFromInbox(conn, id, permissionId);
    if (!ok) { useApp.setState({ inboxNote: V.approveFailed }); go({ name: 'chat', id }); }
  };
  const deny = async (id: string, permissionId: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    const ok = await denyFromInbox(conn, id, permissionId);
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
  const pairAgain = () => { if (origin) void unpairMac(origin); };

  const total = inbox.needsYou.length + inbox.running.length + inbox.done.length + inbox.putAway.length;
  const done = more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  let body;
  if (!loaded) {
    body = state === 'offline'
      ? <EmptyState title={I.offlineTitle} hint={I.offlineHint} actionLabel={PHONE_NATIVE.mac.retry} onAction={() => void refresh()} testID="inbox-offline" />
      : state === 'unpaired' ? null
        : <><SectionTitle plain title={A.needsYou} /><Skeleton testID="inbox-loading" rows={3} /></>;
  } else if (total === 0 && online) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} actionLabel={N.newChat} onAction={() => go({ name: 'new-chat' })} testID="inbox-empty" />;
  } else {
    body = (
      <>
        {note ? <T style={[TYPE.subhead, st.note, { color: c['danger-text'] }]} accessibilityRole="alert" testID="inbox-note">{note}</T> : null}
        <SectionTitle plain title={inbox.needsYou.length > 0 ? I.needYou(inbox.needsYou.length) : A.needsYou} />
        {inbox.needsYou.length === 0
          ? <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="needs-you-empty">{online || homeAt === null ? I.nothingNeeds : I.nothingNeededAt(clock(homeAt))}</T>
          : (
            <View style={st.cards}>
              {inbox.needsYou.map((r) => {
                const p = waiting[r.session.id];
                const press = () => {
                  if (!p || !swipeApprovable(p)) return;
                  if (riskKind(p) === 'low') armed.arm(V.undoAllow, () => void allow(r.session.id, p.id));
                  else setConfirm({ id: r.session.id, permissionId: p.id, command: (requestDetail(p.input) ?? p.description ?? p.title ?? p.tool), title: p.title ?? r.session.title ?? '' });
                };
                return (
                  <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))}>
                    <NeedsCard r={r} p={p} online={online} onAllow={press} onDeny={() => { if (p) void deny(r.session.id, p.id); }} onLater={() => void later(r.session.id)} />
                  </Swipe>
                );
              })}
            </View>
          )}

        {inbox.running.length > 0 ? (
          <View style={st.next}>
            <SectionTitle plain title={PHONE_WORDS.groups.working} count={inbox.running.length} />
            <Group testID="inbox-running">
              {inbox.running.map((r, i) => (
                <Row key={r.session.id} testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)}
                  title={r.session.title || GLOSSARY.newChat} detail={statusWord('working') ?? undefined} detailTone="running" onPress={() => go({ name: 'chat', id: r.session.id })}
                  menu={[{ id: 'open', title: 'Open', onPress: () => go({ name: 'chat', id: r.session.id }) }, { id: 'later', title: V.later, onPress: () => void later(r.session.id) }, { id: 'copy', title: 'Copy command', onPress: () => void copyText(r.session.title || '') }]} />
              ))}
            </Group>
          </View>
        ) : null}

        <SectionTitle plain title={V.done} count={inbox.done.length + inbox.doneMore} />
        {done.length === 0 ? <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="done-empty">{V.doneEmpty}</T> : (
          <Group testID="inbox-done">
            {done.map((r, i) => {
              const word = statusWord(r.session.status);
              return <DoneRow key={r.session.id} r={r} word={word} first={i === 0} projectName={projectName} />;
            })}
          </Group>
        )}
        {inbox.doneMore > 0 && !more ? <View style={st.link}><Button variant="ghost" label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}
        <View style={[st.resultsLink, { backgroundColor: c.card }]}>
          <Row variant="nav" first title={I.seeResults} onPress={() => go({ name: 'results' })} testID="open-results" />
        </View>

        {inbox.putAway.length > 0 ? (
          <>
            <SectionTitle plain title={N.putAway(inbox.putAway.length)} />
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
    <Screen testID="screen-inbox" edges={chrome ? ['left', 'right'] : ['top', 'left', 'right']}>
      {chrome ? (
        <View style={st.head}>
          <IconButton name="gear" label={I.settings} onPress={() => go({ name: 'settings' })} testID="open-settings" />
          <IconButton name="plus" label={I.compose} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" />
        </View>
      ) : (
        <LargeHeader quiet compact={compact.compact} title={N.inbox} action={(
          <View style={st.head}>
            <IconButton name="gear" label={I.settings} onPress={() => go({ name: 'settings' })} testID="open-settings" />
            <IconButton name="plus" label={I.compose} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" />
          </View>
        )} />
      )}
      <UndoToast note={armed.note} onUndo={armed.cancel} testID="inbox-undo" />
      <ScrollView style={s.grow} contentContainerStyle={st.list} testID="inbox-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        <MacCard onRetry={() => void refresh()} onPairAgain={pairAgain} onOpen={() => go({ name: 'settings' })} />
        {body}
      </ScrollView>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} testID="inbox-confirm">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{V.confirmTitle}</T>
        {confirm?.title ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{confirm.title}</T> : null}
        <CommandWell text={confirm?.command ?? ''} full testID="inbox-confirm-command" />
        <Button size="big" variant="primary" label={V.confirmCancel} onPress={() => setConfirm(null)} testID="inbox-confirm-cancel" />
        <Button size="big" variant="quiet" label={PHONE_WORDS.buttons.allow} onPress={() => { const c = confirm; setConfirm(null); if (c) { tapHaptic(); void allow(c.id, c.permissionId); } }} testID="inbox-confirm-send" />
      </Sheet>
    </Screen>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  list: { flexGrow: 1, paddingBottom: SPACE.xxl },
  next: { marginTop: SPACE.xxl },
  note: { marginHorizontal: SPACE.lg + SPACE.lg },
  cards: { gap: SPACE.md, marginHorizontal: SPACE.lg },
  card: { borderRadius: RADIUS.card, borderWidth: HAIRLINE * 1.5, overflow: 'hidden' },
  cardTop: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.sm, gap: SPACE.xs },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  what: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, marginTop: (TYPE.subhead.lineHeight! - SPACE.sm) / 2 },
  cmd: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: SPACE.sm, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.sm, borderTopWidth: HAIRLINE },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg, borderRadius: RADIUS.card },
  hit: { minWidth: HIT, minHeight: HIT },
  prChip: { alignSelf: 'flex-start', marginTop: SPACE.xs },
  link: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xs },
  resultsLink: { marginHorizontal: SPACE.lg, marginTop: SPACE.md, borderRadius: RADIUS.card, overflow: 'hidden' },
});
