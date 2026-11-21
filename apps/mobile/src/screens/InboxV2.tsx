import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, PanResponder, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { APPROVAL_TEST_IDS, attentionLoad, commandClippedOnCard, commandCutByLayout, denyNoteMessage, has, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, inboxV2Of, lowRiskBatch, phoneShip, requestDetail, riskKind, swipeApprovable, swipeDecision, usageView, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { PrChip } from '../chat/ShipCard';
import { usePr } from '../ship';
import { useNeedsFacts } from '../attention';
import { Approval, COMMAND_FOLD_LINES, CommandWell, kindInk, RiskLabel, RiskPill, tierOf, type CardKind } from '../chat/Approval';
import { unpairMac } from '../cache';
import { allowSentHaptic, denyHaptic } from '../haptic';
import { allowFromInbox, denyFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { bindAllowSender, pendingAllows, PendingAllowToast, UndoToast, useArmedAction } from '../safeAllow';
import { copyText } from './ChatParts';
import { narrowInbox } from '../links';
import { InboxHeaderActions } from '../shell';
import { go, upsertSession, useApp } from '../store';
import { HAIRLINE, HIT, MOTION, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { ConnectionLine, LargeHeader, Screen, UsageGlance, ago, clock, s, statusWord, useCompactHeader } from '../ui';
import { Button, CodeWell, EmptyState, FloatingAction, MacCard, Press, Row, Section, Skeleton, StripeCard, T, Textarea, TextButton } from '../kit';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
/** List moves (a card leaving, one arriving): between the fast and base motion tokens, about 210 ms. */
const LIST_MS = Math.round((MOTION.fast + MOTION.base) / 2);
/** From this text size up, rows stack instead of squeezing (the same step Settings uses). */
const STACK_SCALE = 1.3;
/** The most command lines a list card shows before it folds (the same fold as the card in the chat). A command that folds is not allowed from the list: it offers Review. */
const INBOX_LIST_COMMAND_LINES = COMMAND_FOLD_LINES;
const SWIPE_PX = SPACE.xxl * 2;
/** A released row settles back quickly and without a bounce (the system list feel), not the default springy overshoot. */
const SWIPE_SPEED = 20;
/** The New chat button's height (the kit's floating capsule), used to keep the toasts above it. */
const FAB_HEIGHT = HIT + SPACE.xs + SPACE.xs / 2;

/** IDX-1166: a quiet row (Recent). When the Mac has said the chat has a pull request, its chip's words follow the state ("#894 ✕ Checks failing"); nothing is read for the row. */
function DoneRow({ r, word, first, projectName }: { r: { session: { id: string; kind: string; title?: string | null; lastEventAt: number }; project: { name: string; quick?: boolean | undefined } | undefined; unread: boolean; failed: boolean }; word: string | null; first: boolean; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string }) {
  const { pr, checks } = usePr(r.session.id);
  const ship = pr ? phoneShip(pr, checks) : null;
  const state = r.unread ? A.newReply : word ?? undefined;
  const detail = state || undefined;
  return (
    <Row testID={`chat-${r.session.id}`} first={first} kind={r.session.kind} strong={r.unread} accessory={null}
      eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
      detail={detail} detailTone={r.unread ? 'new' : r.failed || ship?.kind === 'failing' ? 'error' : undefined} footer={ship ? <View style={st.prChip}><PrChip ship={ship} /></View> : undefined}
      onPress={() => go({ name: 'chat', id: r.session.id })} />
  );
}

/**
 * A swipe right past `SWIPE_PX` reveals Later and snoozes (after Undo). IDX-1256: on a quiet row a swipe left reveals Archive (after Undo).
 * Allow is never a swipe. The words only show while the row is moving. A light tick confirms the action.
 */
function Swipe({ onLater, onArchive, children }: { onLater: () => void; onArchive?: (() => void) | undefined; children: React.ReactNode }) {
  const settle = (v: Animated.Value) => Animated.spring(v, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: SWIPE_SPEED }).start();
  const later = useRef(onLater);
  later.current = onLater;
  const archive = useRef(onArchive);
  archive.current = onArchive;
  const x = useRef(new Animated.Value(0)).current;
  const canArchive = !!onArchive;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2 && (g.dx > 0 || canArchive),
    onPanResponderMove: (_e, g) => { x.setValue(canArchive ? g.dx : Math.max(0, g.dx)); },
    onPanResponderRelease: (_e, g) => {
      const goLater = swipeDecision(g.dx, SWIPE_PX) === 'later';
      const goArchive = canArchive && swipeDecision(-g.dx, SWIPE_PX) === 'later';
      settle(x);
      if (goLater) { denyHaptic(); later.current(); } else if (goArchive) { denyHaptic(); archive.current?.(); }
    },
    onPanResponderTerminate: () => { settle(x); },
  }), [x, canArchive]);
  const { c } = useTheme();
  return (
    <View>
      <Animated.View style={[st.reveal, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
        <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{PHONE_WORDS.buttons.later}</T>
      </Animated.View>
      {canArchive ? (
        <Animated.View style={[st.reveal, st.revealEnd, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [-SWIPE_PX, -SPACE.lg, 0], outputRange: [1, 0.6, 0], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{CHAT_ACTIONS.archive.label}</T>
        </Animated.View>
      ) : null}
      {/* The moving layer paints the page, so the words underneath only show once it has moved. */}
      {/* VoiceOver cannot swipe a row: the same actions are custom actions on it (swipe up or down, then double-tap). */}
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: c.background }} {...pan.panHandlers} testID="swipe-row"
        accessibilityActions={[{ name: 'later', label: PHONE_WORDS.buttons.later }, ...(canArchive ? [{ name: 'archive', label: CHAT_ACTIONS.archive.label }] : [])]}
        onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'later') later.current(); else if (e.nativeEvent.actionName === 'archive') archive.current?.(); }}>{children}</Animated.View>
    </View>
  );
}

type CardAction = { kind: 'allow' } | { kind: 'review' } | { kind: 'answer'; label: string } | { kind: 'open' } | { kind: 'checking' };

/** What one needs-you card offers, from the Mac's verdict on the request. Never Allow for serious, held, questions or no verdict. */
export function cardAction(error: boolean, p: Permission | undefined, commandLines: number = INBOX_COMMAND_LINES, measured?: number | null): CardAction {
  if (error) return { kind: 'open' };
  const k = riskKind(p);
  if (k === 'unknown') return { kind: 'checking' };
  if (k === 'question') return { kind: 'answer', label: p?.elicitation ? ND.form : ND.question };
  if (k === 'plan') return { kind: 'answer', label: ND.plan };
  if (p && swipeApprovable(p)) {
    const command = requestDetail(p.input) ?? p.description ?? '';
    // The card's own layout decides (word wrap, long paths, Dynamic Type); null = not measured yet = Review. Without a layout (a caller that has none) the character estimate is only a first guess.
    const cut = measured === undefined ? commandClippedOnCard(command, INBOX_COMMAND_CHARS, commandLines) : commandCutByLayout(measured, commandLines);
    if (command && cut) return { kind: 'review' };
    return { kind: 'allow' };
  }
  return { kind: 'review' };
}

/**
 * One request as ONE raised card with a risk stripe (no card inside a card): the risk in words, project and age; the full chat title; what is
 * asked; the command in a well (two lines, then Review); then a 44 pt answer row. Low and medium risk: Deny and Allow, half width each (Allow
 * waits on Undo, or a sheet with the whole command). Serious and held: Review. Questions and plans: Answer. Errors: Open. Offline: everything
 * off. Allow is the only accent button in the list.
 */
function NeedsCard({ r, p, online, commandLines, onAllow, onDeny, onDenyNote, onReview }: { r: NeedsYouRow; p: Permission | undefined; online: boolean; commandLines: number; onAllow: () => void; onDeny: () => void; onDenyNote: () => void; onReview: (cut: boolean) => void }) {
  const { c } = useTheme();
  const id = r.session.id;
  const error = r.item.kind === 'error';
  const command = p ? requestDetail(p.input) ?? p.description : undefined;
  // How many lines the whole command needs at this card's real width and text size, read from a hidden copy of the same text.
  const [needed, setNeeded] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setNeeded(null); setShowAll(false); }, [command, id]);
  const first = cardAction(error, p, commandLines, command && !error ? needed : undefined);
  // The shared rating can raise the Mac's level (never lower it): a request it rates High is reviewed in the chat, never allowed from the list.
  const action: CardAction = first.kind === 'allow' && p && tierOf(p) === 'high' ? { kind: 'review' } : first;
  const cut = !!command && commandCutByLayout(needed, commandLines);
  const risk = error ? null : riskKind(p);
  const title = r.why === 'checks' ? PHONE_WEB.copy.needs.checks : r.why === 'send' ? PHONE_WEB.copy.needs.sendFailed : (r.session.title || GLOSSARY.newChat);
  const what = error ? (r.item.summary ?? PHONE_WORDS.state.failed) : action.kind === 'answer' ? action.label : (p?.title ?? r.item.summary ?? A.waiting);
  const project = r.project && !r.project.quick ? r.project.name : GLOSSARY.noProject;
  const open = () => go({ name: 'chat', id });
  // The same rating, words and 3 pt stripe as the card in the chat and on the Mac: said once, in words, with the stripe repeating it for the eye.
  const kind: CardKind | null = error ? 'high' : risk === 'question' || risk === 'plan' ? risk : p && risk !== 'unknown' ? tierOf(p) : null;
  const stripe = kind ? kindInk(c, kind).stripe : c['ink-3'];
  const word = error ? PHONE_WORDS.state.failed : kind ? '' : V.risk.unknown;
  // Large Dynamic Type: the answers stack instead of squeezing.
  const big = useWindowDimensions().fontScale >= STACK_SCALE;
  return (
    <StripeCard borderless stripe={stripe} testID={`needs-${id}`}>
      <Press label={`${title}, ${what}`} onPress={open} testID={`needs-open-${id}`} hitSlop={0} style={st.cardTop}>
        {kind && !error ? <RiskLabel kind={kind} facts={`${project}  ·  ${ago(r.item.since)}`} testID={`risk-${id}`} /> : <T style={[TYPE.metaStrong, { color: error ? c['danger-text'] : c['ink-2'] }]} numberOfLines={1} testID={`risk-${id}`}>{word}<T style={[TYPE.meta, { color: c['ink-3'] }]}>{`  ·  ${project}  ·  ${ago(r.item.since)}`}</T></T>}
        <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} numberOfLines={2} cutOk>{title}</T>
        <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={2} cutOk>{what}</T>
        {command && !error ? (
          <CodeWell text={command} lines={showAll ? undefined : commandLines} testID={`needs-command-${id}`}
            footer={(
              <>
                <T style={[TYPE.code, st.measure]} onTextLayout={(e) => setNeeded(e.nativeEvent.lines.length)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" testID={`needs-measure-${id}`}>{command}</T>
                {cut && needed ? <TextButton inline align="flex-start" expanded={showAll} label={showAll ? PHONE_NATIVE.approval.showLess : `${PHONE_NATIVE.approval.showAll} · ${ND.moreLines(needed - commandLines)}`} onPress={() => setShowAll((v) => !v)} testID={`needs-more-${id}`} /> : null}
              </>
            )} />
        ) : risk === 'high' && !error && p?.risk?.reason ? (
          <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={2} testID={`needs-why-${id}`}>{p.risk.reason}</T>
        ) : null}
      </Press>
      <View style={[st.answers, big ? st.answersBig : null]}>
        {action.kind === 'allow' ? (
          <>
            <Button variant="secondary" label={PHONE_WORDS.buttons.deny} accessibilityLabel={`${PHONE_WORDS.buttons.deny}: ${title}`} onPress={() => { denyHaptic(); onDeny(); }} onLongPress={onDenyNote} disabled={!online} testID={`deny-${id}`} style={big ? st.answerBig : st.answer} />
            <Button variant="primary" label={PHONE_WORDS.buttons.allow} accessibilityLabel={`${PHONE_WORDS.buttons.allow}: ${title}`} onPress={onAllow} disabled={!online} testID={`allow-${id}`} style={big ? st.answerBig : st.answer} />
          </>
        ) : action.kind === 'review' ? (
          <Button variant="secondary" label={ND.review} accessibilityLabel={`${ND.review}: ${title}`} onPress={() => onReview(cut)} testID={`review-${id}`} style={big ? st.answerBig : st.answer} />
        ) : action.kind === 'answer' ? (
          <Button variant="secondary" label={ND.answer} onPress={open} testID={`answer-${id}`} style={big ? st.answerBig : st.answer} />
        ) : action.kind === 'open' ? (
          <Button variant="secondary" label={ND.open} onPress={open} testID={`open-${id}`} style={big ? st.answerBig : st.answer} />
        ) : (
          <T style={[TYPE.meta, { color: c['ink-2'] }]} testID={`checking-${id}`}>{ND.checking}</T>
        )}
      </View>
    </StripeCard>
  );
}

/**
 * "Allow all safe": the requests the batch may carry. A request is in only when BOTH the Mac's verdict and the phone's own shared rating (`tierOf`, the
 * desktop's rule: the command can raise the Mac's level, never lower it) say Low, it is not held, and it is the kind a list may approve. Anything the
 * phone rates above Low (medium, high, held, a question, a plan, no verdict) is left out here, so it cannot reach `pendingAllows.pressAllowAll`.
 */
export function safeBatchOf(sessionIds: readonly string[], waiting: Readonly<Record<string, Permission | undefined>>) {
  return lowRiskBatch(sessionIds.flatMap((sid) => {
    const p = waiting[sid];
    if (!p || p.held || !swipeApprovable(p) || riskKind(p) !== 'low' || tierOf(p) !== 'low') return [];
    return [{ requestId: p.id, sessionId: sid, risk: 'low' as const }];
  }));
}

/** The usage line at the end of the list: the account and window closest to its limit, in words and a short meter. Null when the Mac reports nothing. */
function useUsageGlance(): { text: string; percent: number } | null {
  const usage = useApp((x) => x.usage);
  return useMemo(() => {
    for (const a of usageView(usage)) {
      const w = a.windows.find((x) => x.percent !== null);
      if (w && w.percent !== null) return { text: `${a.label}  ·  ${w.label}  ·  ${PHONE_USAGE.copy.used(w.percent)}`, percent: w.percent };
    }
    return null;
  }, [usage]);
}

/**
 * IDX-746 + round 2 + phone v2: the Inbox, the app's root. Sections, each only when it has something: Needs you (cards with the answer on
 * them), Working and Recent (plain rows on the page), then the finished-results link and one quiet usage line. It never says "nothing needs
 * you" about lists it does not have: loading shows placeholder rows, offline without saved lists says so, offline with saved lists says when
 * they are from. New chat floats bottom right. The Mac card shows only when the connection is wrong (offline, or this phone was removed).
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
  const filter = useApp((x) => x.inboxFilter);
  const chrome = useApp((x) => x.nativeChrome);
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const fabBottom = bottomInset + SPACE.md;
  const { fontScale } = useWindowDimensions();
  const bigType = fontScale >= STACK_SCALE;
  const commandLines = INBOX_LIST_COMMAND_LINES;
  const hasResults = has(useApp((x) => x.compat), 'results.v1');
  const glance = useUsageGlance();
  const facts = useNeedsFacts();
  const load = useMemo(() => attentionLoad({ sessions, attention, projects, snoozes }, facts), [sessions, attention, projects, snoozes, facts]);
  const inbox = useMemo(() => {
    const base = inboxV2Of({ sessions, attention, projects, snoozes }, Date.now(), undefined, facts);
    // The search bar and the Filter menu both narrow every section the same way.
    const pass = <R extends { session: { projectId: string; kind: string } }>(rows: R[]): R[] => rows.filter((r) => (!filter.projectId || r.session.projectId === filter.projectId) && (!filter.kind || r.session.kind === filter.kind));
    const narrow = <R extends { session: { title?: string | null; projectId: string; kind: string } }>(rows: R[]): R[] => pass(narrowInbox(rows, query));
    return { ...base, needsYou: narrow(base.needsYou), running: narrow(base.running), done: narrow(base.done), putAway: narrow(base.putAway) };
  }, [sessions, attention, projects, snoozes, query, filter, facts]);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; permissionId: string; command: string; title: string; reason?: string } | null>(null);
  const [review, setReview] = useState<{ id: string; p: Permission } | null>(null);
  const [denyNote, setDenyNote] = useState<{ id: string; permissionId: string } | null>(null);
  const [denyText, setDenyText] = useState('');
  const armed = useArmedAction(PHONE_V2.undoMs);
  const ids = inbox.needsYou.map((r) => r.session.id).join(',');
  // IDX-1256: a card that is answered (or a new one that arrives) moves the list in about 200 ms instead of jumping. Reduce Motion: no animation.
  const reduce = useReduceMotion();
  const seenIds = useRef(ids);
  if (seenIds.current !== ids) {
    seenIds.current = ids;
    if (!reduce) LayoutAnimation.configureNext(LayoutAnimation.create(LIST_MS, LayoutAnimation.Types.easeOut, LayoutAnimation.Properties.opacity));
  }
  useEffect(() => { if (conn && online && ids) void loadWaiting(conn, ids.split(',')); }, [conn, ids, online]);
  useEffect(() => {
    if (!conn) return;
    bindAllowSender((item) => { void allowFromInbox(conn, item.sessionId, item.requestId); });
  }, [conn]);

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
  const archive = async (id: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    try { upsertSession(await conn.call('session.archive', { id })); } catch { useApp.setState({ inboxNote: V.approveFailed }); }
  };
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await loadHome(conn).catch(() => undefined);
    setRefreshing(false);
  };
  const pairAgain = () => { if (origin) void unpairMac(origin); };
  const newChat = () => go({ name: 'new-chat' });

  const lowBatch = safeBatchOf(inbox.needsYou.map((r) => r.session.id), waiting);
  const total = inbox.needsYou.length + inbox.running.length + inbox.done.length + inbox.putAway.length;
  const done = more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  const hasNeeds = inbox.needsYou.length > 0;
  const hasWorking = inbox.running.length > 0;
  const hasDone = done.length > 0;
  let body;
  if (!loaded) {
    body = state === 'offline'
      // The Mac card above already offers Try again: one next action on the screen, not two.
      ? <EmptyState variant="compact" title={I.offlineTitle} hint={I.offlineHint} testID="inbox-offline" />
      : state === 'unpaired' ? null
        : <Skeleton testID="inbox-loading" rows={4} />;
  } else if (total === 0 && online) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} testID="inbox-empty" />;
  } else {
    body = (
      <>
        {note ? <T style={[TYPE.secondary, st.note, { color: c['danger-text'] }]} accessibilityRole="alert" testID="inbox-note">{note}</T> : null}
        {/* Offline, an empty Needs you is only true as of the saved lists, so it says when. Online it is simply not shown. */}
        {!hasNeeds && !online ? <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]} testID="needs-you-empty">{homeAt === null ? I.nothingNeeds : I.nothingNeededAt(clock(homeAt))}</T> : null}
        {hasNeeds ? (
          <Section first title={A.needsYou} count={inbox.needsYou.length} testID="needs-heading"
            action={lowBatch.length > 0 ? <TextButton align="flex-end" label={ALLOW_ALL_SAFE.copy.button(lowBatch.length)} disabled={!online} onPress={() => { if (online) pendingAllows.pressAllowAll(lowBatch); }} testID={APPROVAL_TEST_IDS.allowAll} /> : undefined}>
            <View style={st.cards}>
              {inbox.needsYou.map((r) => {
                const p = waiting[r.session.id];
                const press = () => {
                  if (!p || !swipeApprovable(p)) return;
                  if (riskKind(p) === 'low' && tierOf(p) === 'low') pendingAllows.pressAllow(p.id, r.session.id);
                  else setConfirm({ id: r.session.id, permissionId: p.id, command: (requestDetail(p.input) ?? p.description ?? p.title ?? p.tool), title: p.title ?? r.session.title ?? '', ...(p.risk?.reason ? { reason: p.risk.reason } : {}) });
                };
                return (
                  <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))}>
                    <NeedsCard r={r} p={p} online={online} commandLines={commandLines} onAllow={press} onDeny={() => { if (p) void deny(r.session.id, p.id); }}
                      onDenyNote={() => { if (p) { setDenyText(''); setDenyNote({ id: r.session.id, permissionId: p.id }); } }}
                      onReview={(cut) => {
                        if (!p) return;
                        if (cut && riskKind(p) !== 'high' && tierOf(p) !== 'high' && !p.held) {
                          setConfirm({ id: r.session.id, permissionId: p.id, command: (requestDetail(p.input) ?? p.description ?? p.title ?? p.tool), title: p.title ?? r.session.title ?? '', ...(p.risk?.reason ? { reason: p.risk.reason } : {}) });
                          return;
                        }
                        setReview({ id: r.session.id, p });
                      }} />
                  </Swipe>
                );
              })}
            </View>
          </Section>
        ) : null}

        {hasWorking ? (
          <Section first={!hasNeeds} title={PHONE_WORDS.groups.working} count={inbox.running.length} testID="inbox-running">
            {inbox.running.map((r, i) => (
              <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))}>
              <Row testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} accessory={null}
                title={r.session.title || GLOSSARY.newChat} detail={statusWord('working') ?? undefined} detailTone="running" onPress={() => go({ name: 'chat', id: r.session.id })}
                menu={[{ id: 'open', title: 'Open', icon: 'open', onPress: () => go({ name: 'chat', id: r.session.id }) }, { id: 'later', title: V.later, icon: 'later', onPress: () => void later(r.session.id) }, { id: 'copy', title: 'Copy command', icon: 'copy', onPress: () => void copyText(r.session.title || '') }]} />
              </Swipe>
            ))}
          </Section>
        ) : null}

        {hasDone ? (
          <Section first={!hasNeeds && !hasWorking} title={N.recent} count={inbox.done.length + inbox.doneMore} testID="inbox-done">
            {done.map((r, i) => {
              const word = statusWord(r.session.status);
              return (
                <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))} onArchive={conn ? () => armed.arm(I.undoArchive, () => void archive(r.session.id)) : undefined}>
                  <DoneRow r={r} word={word} first={i === 0} projectName={projectName} />
                </Swipe>
              );
            })}
            {inbox.doneMore > 0 && !more ? <View style={st.link}><TextButton label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}
          </Section>
        ) : null}

        {inbox.putAway.length > 0 ? (
          <Section title={N.putAway(inbox.putAway.length)}>
            {inbox.putAway.map((r, i) => (
              <Row key={r.session.id} testID={`away-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)}
                title={r.session.title || GLOSSARY.newChat} accessory={null} onPress={() => go({ name: 'chat', id: r.session.id })} />
            ))}
          </Section>
        ) : null}

        <View style={st.tail}>
          <Row variant="nav" first title={I.seeResults} onPress={() => go({ name: 'results' })} disabled={!hasResults} testID="open-results" />
          {hasResults ? null : <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="results-needs">{PHONE_COMPAT.copy.needsFeature(featureSince('results.v1'))}</T>}
          {glance ? <UsageGlance text={glance.text} percent={glance.percent} onPress={() => go({ name: 'usage' })} /> : null}
        </View>
      </>
    );
  }

  return (
    <Screen testID="screen-inbox" edges={chrome ? ['left', 'right'] : ['top', 'left', 'right']}>
      {chrome ? null : <LargeHeader quiet compact={compact.compact} title={N.inbox} action={<InboxHeaderActions />} />}
      <ScrollView style={s.grow} contentContainerStyle={[st.list, { paddingBottom: SPACE.lg }]} testID="inbox-list" contentInsetAdjustmentBehavior={chrome ? 'automatic' : 'never'} onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined}>
        {state === 'connecting' ? <ConnectionLine /> : null}
        {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={pairAgain} onOpen={() => go({ name: 'settings' })} />}
        {body}
      </ScrollView>
      {/* The toasts float over the list, just above the New chat button, so a card never jumps while one is up. */}
      <View style={[st.toasts, { bottom: fabBottom + FAB_HEIGHT + SPACE.sm }]} pointerEvents="box-none">
        <PendingAllowToast />
        <UndoToast note={armed.note} onUndo={armed.cancel} testID="inbox-undo" />
      </View>
      {/* New chat sits in its own dock under the list (the list ends above it), so it never covers a card's Allow or Review. */}
      <View style={[st.dock, { height: FAB_HEIGHT + SPACE.md * 2 + bottomInset, backgroundColor: c.background, borderTopColor: c.hairline }]} testID="inbox-dock">
        <FloatingAction label={I.compose} icon="compose" onPress={newChat} testID="new-chat" bottom={fabBottom} />
      </View>
      <Sheet visible={!!confirm} hug onClose={() => setConfirm(null)} testID="inbox-confirm"
        footer={
          <>
            <Button size="big" variant="secondary" label={PHONE_WORDS.buttons.deny} disabled={!online} onPress={() => { const row = confirm; setConfirm(null); if (row) { denyHaptic(); void deny(row.id, row.permissionId); } }} testID="inbox-confirm-deny" />
            <Button size="big" variant="primary" label={PHONE_WORDS.buttons.allow} disabled={!online} onPress={() => { const row = confirm; setConfirm(null); if (row) { allowSentHaptic(); void allow(row.id, row.permissionId); } }} testID="inbox-confirm-send" />
            <Button size="big" variant="quiet" label={APPROVAL_FLOW.copy.decideLater} onPress={() => setConfirm(null)} testID="inbox-confirm-later" />
          </>
        }>
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{V.confirmTitle}</T>
        <RiskPill risk="medium" />
        {confirm?.title ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{confirm.title}</T> : null}
        <CommandWell text={confirm?.command ?? ''} full testID="inbox-confirm-command" />
        {confirm?.reason ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="inbox-confirm-reason">{confirm.reason}</T> : null}
      </Sheet>
      {review && conn ? <Approval p={review.p} sessionId={review.id} conn={conn} openSheet="serious" sheet /> : null}
      <Sheet visible={!!denyNote} hug onClose={() => setDenyNote(null)} testID={APPROVAL_TEST_IDS.denyNote}>
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{APPROVAL_FLOW.copy.denyNote}</T>
        <Textarea value={denyText} onChangeText={setDenyText} placeholder={APPROVAL_FLOW.copy.denyNote} accessibilityLabel={APPROVAL_FLOW.copy.denyNote} testID="deny-note-field" />
        <Button size="big" variant="primary" label={PHONE_WORDS.buttons.deny} onPress={() => {
          const row = denyNote;
          setDenyNote(null);
          if (row && conn) {
            denyHaptic();
            void conn.call('session.answerPermission', { id: row.id, permissionId: row.permissionId, decision: 'deny', message: denyNoteMessage(denyText) });
          }
        }} testID="deny-note-send" />
      </Sheet>
    </Screen>
  );
}

const st = StyleSheet.create({
  dock: { borderTopWidth: HAIRLINE },
  list: { flexGrow: 1 },
  note: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm },
  cards: { gap: SPACE.md, marginHorizontal: SPACE.lg },
  /** The part of the card that opens the chat: the stripe's inset is the card's own left padding. */
  cardTop: { gap: SPACE.sm },
  /** An invisible copy of the command with no line limit, only to read how many lines it needs. It sits where the well's text sits. */
  measure: { position: 'absolute', left: SPACE.md, right: SPACE.md, top: SPACE.md, opacity: 0 },
  /** Deny left, Allow right, each half the card's width and 44 pt tall. */
  answers: { flexDirection: 'row', gap: SPACE.sm },
  answersBig: { flexDirection: 'column' },
  answer: { flex: 1, minHeight: HIT },
  /** Stacked (large text): full width, its own height. `flex: 1` in a column would squeeze the button to nothing and cut its label. */
  answerBig: { alignSelf: 'stretch', minHeight: HIT },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
  prChip: { alignSelf: 'flex-start', marginTop: SPACE.xs },
  link: { paddingHorizontal: SPACE.lg },
  tail: { marginTop: SPACE.xl },
  toasts: { position: 'absolute', left: 0, right: 0 },
});
