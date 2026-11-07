import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { inboxV2Of, requestDetail, riskKind, swipeApprovable, swipeDecision, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { CommandWell } from '../chat/Approval';
import { unpairMac } from '../cache';
import { tapHaptic } from '../haptic';
import { allowFromInbox, denyFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { UndoToast, useArmedAction } from '../safeAllow';
import { go, useApp } from '../store';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Btn, Chevron, CliMark, EmptyState, Group, IconButton, LargeHeader, MacCard, Row, Screen, SectionTitle, SkeletonRows, T, ago, clock, s, statusWord, useCompactHeader } from '../ui';

const A = PHONE_REMOTE.app;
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
      <Animated.View style={[st.reveal, { backgroundColor: c['warning-surface'], opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
        <T style={[TYPE.headline, { color: c['warning-foreground'] }]}>{V.later}</T>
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
  const what = error ? (r.item.summary ?? ND.stopped) : action.kind === 'answer' ? action.label : (p?.title ?? r.item.summary ?? A.waiting);
  const project = r.project && !r.project.quick ? r.project.name : GLOSSARY.noProject;
  const open = () => go({ name: 'chat', id });
  const pill = risk && risk !== 'unknown' && risk !== 'high' ? <Tag text={V.risk[risk]} tone={risk === 'medium' ? 'needs' : 'quiet'} testID={`risk-${id}`} /> : null;
  return (
    <View style={[st.card, { backgroundColor: c.raised, borderColor: serious || error ? c.separator : c['warning-border'] }, serious || error ? { borderLeftColor: c.error, borderLeftWidth: 3 } : null]} testID={`needs-${id}`}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${what}`} onPress={open} testID={`needs-open-${id}`} style={({ pressed }) => [st.cardTop, pressed ? s.pressed : null]}>
        <View style={st.meta}>
          <T style={[TYPE.footnote, s.shrink, s.grow, { color: c['muted-foreground'] }]} numberOfLines={1}>{`${project} · ${ago(r.item.since)}`}</T>
        </View>
        <T style={[TYPE.headline, { color: error ? c['error-foreground'] : c['foreground-strong'] }]} numberOfLines={4}>{what}</T>
        <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} numberOfLines={2}>{title}</T>
        {command && !error ? (
          <View style={[st.cmd, { borderWidth: 0, borderRadius: 0, borderLeftWidth: 2, borderLeftColor: c.separator }]} testID={`needs-command-${id}`}>
            <T style={[TYPE.code, { color: c.foreground }]} numberOfLines={CARD_COMMAND_LINES}>{command}</T>
          </View>
        ) : null}
        {p?.risk?.reason && p.risk.reason !== what ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={3}>{p.risk.reason}</T> : null}
        {serious && !(p?.risk?.reason && p.risk.reason !== what) ? <T style={[TYPE.footnote, { color: c['error-foreground'] }]}>{ND.seriousHint}</T> : null}
      </Pressable>
      <View style={[st.actions, { borderTopColor: c.separator }]}>
        <Btn kind="quiet" label={V.later} accessibilityLabel={`${V.later}: ${title}`} onPress={onLater} disabled={!online} testID={`later-${id}`} style={st.hit} />
        <View style={s.grow} />
        {action.kind === 'allow' ? (
          <>
            <Btn kind={risk === 'medium' ? 'primary' : 'secondary'} label={V.deny} accessibilityLabel={`${V.deny}: ${title}`} onPress={onDeny} disabled={!online} testID={`deny-${id}`} style={st.hit} />
            <Btn kind={risk === 'medium' ? 'quiet' : 'primary'} label={V.approve} accessibilityLabel={`${V.approve}: ${title}`} onPress={onAllow} disabled={!online} testID={`allow-${id}`} style={st.hit} />
          </>
        ) : action.kind === 'review' ? (
          <Btn kind="primary" label={ND.review} accessibilityLabel={`${ND.review}: ${title}`} onPress={open} testID={`review-${id}`} style={st.hit} />
        ) : action.kind === 'answer' ? (
          <Btn kind="primary" label={ND.answer} onPress={open} testID={`answer-${id}`} style={st.hit} />
        ) : action.kind === 'open' ? (
          <Btn kind="secondary" label={ND.open} onPress={open} testID={`open-${id}`} style={st.hit} />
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
  const inbox = useMemo(() => inboxV2Of({ sessions, attention, projects, snoozes }, Date.now()), [sessions, attention, projects, snoozes]);
  const [more, setMore] = useState(false);
  const [allNeeds, setAllNeeds] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; command: string; title: string } | null>(null);
  const armed = useArmedAction(PHONE_V2.undoMs);
  const ids = inbox.needsYou.map((r) => r.session.id).join(',');
  useEffect(() => { if (conn && online && ids) void loadWaiting(conn, ids.split(',')); }, [conn, ids, online]);

  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined) => (p && !p.quick ? p.name : GLOSSARY.noProject);
  const allow = async (id: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    const ok = await allowFromInbox(conn, id);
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
  const needs = allNeeds ? inbox.needsYou : inbox.needsYou.slice(0, 1);
  const done = more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  let body;
  if (!loaded) {
    body = state === 'offline'
      ? <EmptyState title={I.offlineTitle} hint={I.offlineHint} actionLabel={PHONE_NATIVE.mac.retry} onAction={() => void refresh()} testID="inbox-offline" />
      : state === 'unpaired' ? null
        : <><SectionTitle plain title={A.needsYou} /><SkeletonRows testID="inbox-loading" rows={3} /></>;
  } else if (total === 0 && online) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} actionLabel={N.newChat} onAction={() => go({ name: 'new-chat' })} testID="inbox-empty" />;
  } else {
    body = (
      <>
        {note ? <T style={[TYPE.subhead, st.note, { color: c['error-foreground'] }]} accessibilityRole="alert" testID="inbox-note">{note}</T> : null}
        {inbox.needsYou.length > 1 ? <SectionTitle title={A.needsYou} count={inbox.needsYou.length} tone="needs" /> : null}
        {inbox.needsYou.length === 0
          ? inbox.running.length > 0 ? null : <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="needs-you-empty">{online || homeAt === null ? I.nothingNeeds : I.nothingNeededAt(clock(homeAt))}</T>
          : (
            <View style={st.cards}>
              {needs.map((r) => {
                const p = waiting[r.session.id];
                const press = () => {
                  if (!p || !swipeApprovable(p)) return;
                  if (riskKind(p) === 'low') armed.arm(V.undoAllow, () => void allow(r.session.id));
                  else setConfirm({ id: r.session.id, command: (requestDetail(p.input) ?? p.description ?? p.title ?? p.tool), title: p.title ?? r.session.title ?? '' });
                };
                return (
                  <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))}>
                    <NeedsCard r={r} p={p} online={online} onAllow={press} onDeny={() => { if (p) void deny(r.session.id, p.id); }} onLater={() => void later(r.session.id)} />
                  </Swipe>
                );
              })}
              {inbox.needsYou.length > needs.length ? <Btn kind="plain" label={PHONE_WEB.copy.showMoreWaiting(inbox.needsYou.length - needs.length)} onPress={() => setAllNeeds(true)} testID="needs-more" /> : null}
            </View>
          )}

        {inbox.running.length > 0 ? (
          <View style={st.next}>
            <SectionTitle plain title={V.running} count={inbox.running.length} />
            <Group testID="inbox-running">
              {inbox.running.map((r, i) => (
                <Row key={r.session.id} testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)}
                  title={r.session.title || GLOSSARY.newChat} detail={r.session.preview || statusWord('working') || undefined} detailTone={r.session.preview ? undefined : 'running'} onPress={() => go({ name: 'chat', id: r.session.id })} />
              ))}
            </Group>
          </View>
        ) : null}

        {done.length === 0 && inbox.doneMore === 0 ? null : <SectionTitle title={V.done} count={inbox.done.length + inbox.doneMore} />}
        {done.length === 0 && inbox.doneMore === 0 ? null : (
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
        ) : null}
        {inbox.doneMore > 0 && !more ? <View style={st.link}><Btn kind="plain" label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}
        <Pressable accessibilityRole="button" onPress={() => go({ name: 'results' })} testID="open-results" style={({ pressed }) => [st.resultsLink, { backgroundColor: c.card }, pressed ? s.pressed : null]}>
          <T style={[TYPE.body, s.grow, { color: c.foreground }]}>{I.seeResults}</T>
          <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />
        </Pressable>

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

  const glance = inbox.needsYou.length > 1 || inbox.running.length > 1 ? PHONE_WEB.copy.glance(inbox.needsYou.length, inbox.running.length) : '';
  return (
    <Screen testID="screen-inbox" edges={['top', 'left', 'right']}>
      <LargeHeader quiet compact={compact.compact} title={N.inbox} {...(inbox.needsYou.length > 1 || inbox.running.length > 1 ? { detail: PHONE_WEB.copy.glance(inbox.needsYou.length, inbox.running.length) } : {})} action={(
        <View style={st.head}>
          <Btn kind="plain" label={PHONE_V2.tabs.find((t) => t.id === 'activity')?.label ?? 'Activity'} onPress={() => goTab('activity')} testID="open-activity" />
          <IconButton name="gear" label={I.settings} onPress={() => go({ name: 'settings' })} testID="open-settings" />
          {!(online && loaded && total === 0) ? <IconButton name="plus" tone="filled" label={I.compose} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" /> : null}
        </View>
      )} />
      <UndoToast note={armed.note} onUndo={armed.cancel} testID="inbox-undo" />
      <ScrollView style={s.grow} contentContainerStyle={st.list} testID="inbox-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        {online && inbox.needsYou.length > 0 ? null : <MacCard onRetry={() => void refresh()} onPairAgain={pairAgain} onOpen={() => go({ name: 'settings' })} />}
        {body}
      </ScrollView>
      <Sheet visible={!!confirm} onClose={() => setConfirm(null)} testID="inbox-confirm">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{V.confirmTitle}</T>
        {confirm?.title ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{confirm.title}</T> : null}
        <CommandWell text={confirm?.command ?? ''} full testID="inbox-confirm-command" />
        <Btn big kind="primary" label={V.confirmCancel} onPress={() => setConfirm(null)} testID="inbox-confirm-cancel" />
        <Btn big kind="quiet" label={V.confirmAllow} onPress={() => { const id = confirm?.id; setConfirm(null); if (id) { tapHaptic(); void allow(id); } }} testID="inbox-confirm-send" />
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
  link: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xs },
  resultsLink: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, marginHorizontal: SPACE.lg, marginTop: SPACE.md, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.card },
});
