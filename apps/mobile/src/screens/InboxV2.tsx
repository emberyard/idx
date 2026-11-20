import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, PanResponder, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { APPROVAL_TEST_IDS, attentionLoad, commandClippedOnCard, commandCutByLayout, denyNoteMessage, has, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, inboxV2Of, lowRiskBatch, phoneShip, requestDetail, riskKind, swipeApprovable, swipeDecision, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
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
import { Approval, CommandWell, kindInk, kindWord, RiskLabel, RiskPill, tierOf, type CardKind } from '../chat/Approval';
import { unpairMac } from '../cache';
import { allowSentHaptic, denyHaptic } from '../haptic';
import { allowFromInbox, denyFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { bindAllowSender, pendingAllows, PendingAllowToast, UndoToast, useArmedAction } from '../safeAllow';
import { copyText } from './ChatParts';
import { narrowInbox } from '../links';
import { go, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MOTION, RADIUS, SEMIBOLD, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Group, LargeHeader, Screen, SectionTitle, ago, clock, s, statusWord, useCompactHeader } from '../ui';
import { Button, CliMark, EmptyState, IconButton, MacCard, Press, Row, Skeleton, T, Textarea } from '../kit';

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
/** List moves (a card leaving, one arriving): between the fast and base motion tokens, about 210 ms. */
const LIST_MS = Math.round((MOTION.fast + MOTION.base) / 2);
/** From this text size up, rows stack instead of squeezing (the same step Settings uses). */
const STACK_SCALE = 1.3;
/** The most command lines a list card shows. */
const INBOX_LIST_COMMAND_LINES = 2;
const SWIPE_PX = SPACE.xxl * 2;
/** A released row settles back quickly and without a bounce (the system list feel), not the default springy overshoot. */
const SWIPE_SPEED = 20;

/**
 * A swipe right past `SWIPE_PX` reveals Later and snoozes (after Undo). IDX-1256: on a quiet row a swipe left reveals Archive (after Undo).
 * Allow is never a swipe. The words only show while the row is moving. A light tick confirms the action.
 */
function Swipe({ onLater, onArchive, children }: { onLater: () => void; onArchive?: (() => void) | undefined; children: React.ReactNode }) {
  const settle = (x: Animated.Value) => Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: SWIPE_SPEED }).start();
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
      <Animated.View style={[st.reveal, { backgroundColor: c.muted, opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
        <T style={[TYPE.headline, { color: c.foreground }]}>{PHONE_WORDS.buttons.later}</T>
      </Animated.View>
      {canArchive ? (
        <Animated.View style={[st.reveal, st.revealEnd, { backgroundColor: c.muted, opacity: x.interpolate({ inputRange: [-SWIPE_PX, -SPACE.lg, 0], outputRange: [1, 0.6, 0], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.headline, { color: c.foreground }]}>{CHAT_ACTIONS.archive.label}</T>
        </Animated.View>
      ) : null}
      {/* VoiceOver cannot swipe a row: the same actions are custom actions on it (swipe up or down, then double-tap). */}
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers} testID="swipe-row"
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
 * One request as a card: CLI, project and age; the full chat title; what it wants (the exact command, wrapped); then the answer
 * row. Low and medium risk: Deny and Allow here (Allow waits on Undo, or a sheet with the whole command). Serious and held:
 * Review, which opens the chat's serious sheet. Questions and plans: Answer. Offline: everything off, saying why.
 */
function NeedsCard({ r, p, online, commandLines, tight, onAllow, onDeny, onDenyNote, onReview }: { r: NeedsYouRow; p: Permission | undefined; online: boolean; commandLines: number; tight: boolean; onAllow: () => void; onDeny: () => void; onDenyNote: () => void; onReview: (cut: boolean) => void }) {
  const { c } = useTheme();
  const id = r.session.id;
  const error = r.item.kind === 'error';
  const command = p ? requestDetail(p.input) ?? p.description : undefined;
  // How many lines the whole command needs at this card's real width and text size, read from a hidden copy of the same text.
  const [needed, setNeeded] = useState<number | null>(null);
  useEffect(() => { setNeeded(null); }, [command, id]);
  const first = cardAction(error, p, commandLines, command && !error ? needed : undefined);
  // The shared rating can raise the Mac's level (never lower it): a request it rates High is reviewed in the chat, never allowed from the list.
  const action: CardAction = first.kind === 'allow' && p && tierOf(p) === 'high' ? { kind: 'review' } : first;
  const cut = !!command && commandCutByLayout(needed, commandLines);
  const risk = error ? null : riskKind(p);
  const title = r.why === 'checks' ? PHONE_WEB.copy.needs.checks : r.why === 'send' ? PHONE_WEB.copy.needs.sendFailed : (r.session.title || GLOSSARY.newChat);
  const what = error ? (r.item.summary ?? PHONE_WORDS.state.failed) : action.kind === 'answer' ? action.label : (p?.title ?? r.item.summary ?? A.waiting);
  const project = r.project && !r.project.quick ? r.project.name : GLOSSARY.noProject;
  const open = () => go({ name: 'chat', id });
  // The same rating, words and 3 pt stripe as the card in the chat and on the Mac, so a request looks the same wherever it is answered.
  const kind: CardKind | null = error ? 'high' : risk === 'question' || risk === 'plan' ? risk : p && risk !== 'unknown' ? tierOf(p) : null;
  const chip = kind === 'high' ? 'serious' as const : kind === 'medium' ? 'caution' as const : kind === 'low' ? 'safe' as const : null;
  const stripe = kind ? kindInk(c, kind).stripe : c.attn;
  // IDX-1256 round 2: a compact LIST card (the full one is in the chat). Title and age; the command in a well, two lines at most
  // (a longer one is cut, so the card offers Review, never one-tap Allow); then the answers on the same row as the risk words and project.
  // Allow is the only filled button in the list; Deny is quiet.
  const riskWord = kind && !error ? kindWord(kind) : null;
  // Large Dynamic Type: the title gets two lines and the age goes under it; the facts take their own line above the answers.
  const big = useWindowDimensions().fontScale >= STACK_SCALE;
  return (
    <View style={[st.card, { backgroundColor: c.raised, borderColor: c.separator }]} testID={`needs-${id}`}>
      <View style={[st.stripe, { backgroundColor: stripe }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <Press label={`${riskWord ? `${riskWord}. ` : ''}${title}, ${what}`} onPress={open} testID={`needs-open-${id}`} hitSlop={0} style={st.cardTop}>
        <View style={[st.titleRow, big ? st.stack : null]}>
          <T style={[TYPE.headline, s.shrink, s.grow, { color: c['foreground-strong'] }]} numberOfLines={big ? 2 : 1} cutOk>{title}</T>
          <T style={[TYPE.footnote, TYPE.num, { color: c['subtle-foreground'] }]}>{ago(r.item.since)}</T>
        </View>
        {command && !error ? (
          <View>
            <T style={[TYPE.code, st.well, { color: c['well-foreground'], backgroundColor: c.well }]} numberOfLines={commandLines} cutOk testID={`needs-command-${id}`}>{command}</T>
            <T style={[TYPE.code, st.well, st.measure]} onTextLayout={(e) => setNeeded(e.nativeEvent.lines.length)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" testID={`needs-measure-${id}`}>{command}</T>
          </View>
        ) : risk === 'high' && !error && p?.risk?.reason ? (
          <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} numberOfLines={2} testID={`needs-why-${id}`}>{p.risk.reason}</T>
        ) : null}
      </Press>
      <View style={[st.actions, big ? st.actionsBig : null]}>
        <View style={[st.facts, big ? st.factsBig : null]}>
          {kind && !error && kind !== 'question' && kind !== 'plan' ? <RiskLabel kind={kind} testID={`risk-${id}`} /> : null}
          <View style={st.project}>
            <CliMark kind={r.session.kind} />
            <T style={[TYPE.footnote, s.shrink, { color: c['muted-foreground'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{project}</T>
          </View>
        </View>
        {action.kind === 'allow' ? (
          <>
            <Button variant="ghost" label={PHONE_WORDS.buttons.deny} accessibilityLabel={`${PHONE_WORDS.buttons.deny}: ${title}`} onPress={() => { denyHaptic(); onDeny(); }} onLongPress={onDenyNote} disabled={!online} testID={`deny-${id}`} style={st.answer} />
            <Button variant="primary" label={PHONE_WORDS.buttons.allow} accessibilityLabel={`${PHONE_WORDS.buttons.allow}: ${title}`} onPress={onAllow} disabled={!online} testID={`allow-${id}`} style={st.answer} />
          </>
        ) : action.kind === 'review' ? (
          <Button variant="secondary" label={ND.review} accessibilityLabel={`${ND.review}: ${title}`} onPress={() => onReview(cut)} testID={`review-${id}`} style={st.answer} />
        ) : action.kind === 'answer' ? (
          <Button variant="secondary" label={ND.answer} onPress={open} testID={`answer-${id}`} style={st.answer} />
        ) : action.kind === 'open' ? (
          <Button variant="secondary" label={ND.open} onPress={open} testID={`open-${id}`} style={st.answer} />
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
  // A list card shows two command lines at most (IDX-1256 round 2); more is cut, and a cut command offers Review.
  const { height: screenH, fontScale } = useWindowDimensions();
  const short = screenH < 700;
  const bigType = fontScale >= STACK_SCALE;
  const commandLines = INBOX_LIST_COMMAND_LINES;
  const hasResults = has(useApp((x) => x.compat), 'results.v1');
  const facts = useNeedsFacts();
  const load = useMemo(() => attentionLoad({ sessions, attention, projects, snoozes }, facts), [sessions, attention, projects, snoozes, facts]);
  const inbox = useMemo(() => {
    const base = inboxV2Of({ sessions, attention, projects, snoozes }, Date.now(), undefined, facts);
    return { ...base, needsYou: narrowInbox(base.needsYou, query), running: narrowInbox(base.running, query), done: narrowInbox(base.done, query), putAway: narrowInbox(base.putAway, query) };
  }, [sessions, attention, projects, snoozes, query, facts]);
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

  const lowBatch = lowRiskBatch(inbox.needsYou.flatMap((r) => {
    const p = waiting[r.session.id];
    if (!p || riskKind(p) !== 'low') return [];
    return [{ requestId: p.id, sessionId: r.session.id, risk: 'low' as const }];
  }));
  const total = inbox.needsYou.length + inbox.running.length + inbox.done.length + inbox.putAway.length;
  const done = more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  let body;
  if (!loaded) {
    body = state === 'offline'
      // The Mac card above already offers Try again: one next action on the screen, not two.
      ? <EmptyState variant="compact" title={I.offlineTitle} hint={I.offlineHint} testID="inbox-offline" />
      : state === 'unpaired' ? null
        : <><SectionTitle plain title={A.needsYou} /><Skeleton testID="inbox-loading" rows={3} /></>;
  } else if (total === 0 && online) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} actionLabel={N.newChat} onAction={() => go({ name: 'new-chat' })} testID="inbox-empty" />;
  } else {
    body = (
      <>
        {note ? <T style={[TYPE.subhead, st.note, { color: c['danger-text'] }]} accessibilityRole="alert" testID="inbox-note">{note}</T> : null}
        <View style={[st.sectionHead, bigType ? st.stack : null]}>
          <View style={st.headTitle}>
            {load.count > 0 ? <View style={[st.attnDot, { backgroundColor: c.attn }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" /> : null}
            <T style={[TYPE.title3, TYPE.num, { color: c['foreground-strong'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE} testID="needs-heading">{load.count > 0 ? I.needYou(load.count) : A.needsYou}</T>
          </View>
          {lowBatch.length > 0 ? <Button variant="quiet" label={ALLOW_ALL_SAFE.copy.button(lowBatch.length)} disabled={!online} onPress={() => { if (online) pendingAllows.pressAllowAll(lowBatch); }} testID={APPROVAL_TEST_IDS.allowAll} /> : null}
        </View>
        {inbox.needsYou.length === 0
          ? <T style={[TYPE.subhead, st.empty, { color: c['muted-foreground'] }]} testID="needs-you-empty">{online || homeAt === null ? I.nothingNeeds : I.nothingNeededAt(clock(homeAt))}</T>
          : (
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
                    <NeedsCard r={r} p={p} online={online} commandLines={commandLines} tight={short} onAllow={press} onDeny={() => { if (p) void deny(r.session.id, p.id); }}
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
          )}

        {inbox.running.length > 0 ? (
          <View style={st.next}>
            <SectionTitle plain title={PHONE_WORDS.groups.working} count={inbox.running.length} />
            <Group testID="inbox-running">
              {inbox.running.map((r, i) => (
                <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))}>
                <Row testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)}
                  title={r.session.title || GLOSSARY.newChat} detail={statusWord('working') ?? undefined} detailTone="running" onPress={() => go({ name: 'chat', id: r.session.id })}
                  menu={[{ id: 'open', title: 'Open', icon: 'open', onPress: () => go({ name: 'chat', id: r.session.id }) }, { id: 'later', title: V.later, icon: 'later', onPress: () => void later(r.session.id) }, { id: 'copy', title: 'Copy command', icon: 'copy', onPress: () => void copyText(r.session.title || '') }]} />
                </Swipe>
              ))}
            </Group>
          </View>
        ) : null}

        <SectionTitle plain title={V.done} count={inbox.done.length + inbox.doneMore} />
        {done.length === 0 ? <T style={[TYPE.subhead, st.note, { color: c['muted-foreground'] }]} testID="done-empty">{V.doneEmpty}</T> : (
          <Group testID="inbox-done">
            {done.map((r, i) => {
              const word = statusWord(r.session.status);
              return (
                <Swipe key={r.session.id} onLater={() => armed.arm(V.undoLater, () => void later(r.session.id))} onArchive={conn ? () => armed.arm(I.undoArchive, () => void archive(r.session.id)) : undefined}>
                  <DoneRow r={r} word={word} first={i === 0} projectName={projectName} />
                </Swipe>
              );
            })}
          </Group>
        )}
        {inbox.doneMore > 0 && !more ? <View style={st.link}><Button variant="ghost" label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}
        <View style={[st.resultsLink, { backgroundColor: c.card }]}>
          <Row variant="nav" first title={I.seeResults} onPress={() => go({ name: 'results' })} disabled={!hasResults} testID="open-results" />
          {hasResults ? null : <T style={[TYPE.footnote, st.note, { color: c['muted-foreground'] }]} testID="results-needs">{PHONE_COMPAT.copy.needsFeature(featureSince('results.v1'))}</T>}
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
      {/* With the system bar the large title, Settings and New chat live in the navigation bar (nav.tsx), and the list is the
          screen's first view so the title collapses into the bar as the list scrolls. */}
      {chrome ? null : <LargeHeader quiet compact={compact.compact} title={N.inbox} action={<InboxHeaderActions />} />}
      <ScrollView style={s.grow} contentContainerStyle={st.list} testID="inbox-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        contentInsetAdjustmentBehavior={chrome ? 'automatic' : 'never'}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        {online ? null : <MacCard onRetry={() => void refresh()} onPairAgain={pairAgain} onOpen={() => go({ name: 'settings' })} />}
        {body}
      </ScrollView>
      {/* Undo lines sit under the list, above the tab bar: in thumb reach, and never on top of a card. */}
      <View style={st.toasts} pointerEvents="box-none">
        <PendingAllowToast />
        <UndoToast note={armed.note} onUndo={armed.cancel} testID="inbox-undo" />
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
        {confirm?.title ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{confirm.title}</T> : null}
        <CommandWell text={confirm?.command ?? ''} full testID="inbox-confirm-command" />
        {confirm?.reason ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} testID="inbox-confirm-reason">{confirm.reason}</T> : null}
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

/** Settings and New chat: at the end of the large-title bar. */
export function InboxHeaderActions() {
  return (
    <View style={st.head}>
      <IconButton name="gear" label={I.settings} onPress={() => go({ name: 'settings' })} testID="open-settings" />
      <IconButton name="plus" label={I.compose} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" />
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  toasts: { gap: SPACE.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: SPACE.lg, paddingRight: SPACE.sm, paddingTop: SPACE.sm, paddingBottom: SPACE.sm, minHeight: HIT },
  headTitle: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flexShrink: 1 },
  attnDot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  next: { marginTop: SPACE.xl },
  note: { marginHorizontal: SPACE.lg },
  /** Under the Needs you heading, on its edge. */
  empty: { marginHorizontal: SPACE.lg, marginBottom: SPACE.sm },
  cards: { gap: SPACE.sm, marginHorizontal: SPACE.lg },
  actionsTight: { paddingVertical: SPACE.xs },
  card: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: HAIRLINE * 3 },
  well: { borderRadius: RADIUS.control, paddingHorizontal: SPACE.sm + SPACE.xs, paddingVertical: SPACE.xs + SPACE.xs / 2, overflow: 'hidden' },
  /** An invisible copy of the command with no line limit, only to read how many lines it needs. */
  measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  cardTop: { paddingLeft: SPACE.md + SPACE.xs, paddingRight: SPACE.md, paddingTop: SPACE.md, paddingBottom: SPACE.xs, gap: SPACE.sm },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
  stack: { flexDirection: 'column', alignItems: 'flex-start' },
  actionsBig: { flexWrap: 'wrap', justifyContent: 'flex-end' },
  factsBig: { flexBasis: '100%' },
  facts: { flex: 1, minWidth: 0, gap: 0 },
  project: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  cardTopTight: { paddingTop: SPACE.sm, paddingBottom: SPACE.xs },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  what: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, marginTop: (TYPE.subhead.lineHeight! - SPACE.sm) / 2 },
  cmd: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  /** The answers fill the card's width (thumb reach): Deny left, Allow right, each at least 44 pt. */
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingLeft: SPACE.md + SPACE.xs, paddingRight: SPACE.md, paddingBottom: SPACE.md, paddingTop: SPACE.xs },
  /** Compact answers at the right: 44 pt tall, sized to their word. */
  answer: { minWidth: SPACE.xxl * 2, minHeight: HIT, paddingHorizontal: SPACE.lg },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg, borderRadius: RADIUS.card },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
  hit: { minWidth: HIT, minHeight: HIT },
  prChip: { alignSelf: 'flex-start', marginTop: SPACE.xs },
  link: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xs },
  resultsLink: { marginHorizontal: SPACE.lg, marginTop: SPACE.md, borderRadius: RADIUS.card, overflow: 'hidden' },
});
