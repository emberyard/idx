import type { LimitBar } from '@idx/protocol/limit-view';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, PanResponder, RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { allowStep, APPROVAL_TEST_IDS, attentionLoad, commandClippedOnCard, commandCutByLayout, denyNoteMessage, elapsedText, has, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, inboxV2Of, lowRiskBatch, safeBatchOf as coreSafeBatchOf, needsSwipeLeft, needsSwipeRight, phoneShip, requestDetail, riskKind, swipeApprovable, swipeDecision, chatLimitGauge, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, RESTART_RESUME, SIDEBAR_NAV } from '@idx/protocol/config';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission, Session } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { PrChip } from '../chat/ShipCard';
import { usePr } from '../ship';
import { useNeedsFacts } from '../attention';
import { useDrafts } from '../drafts';
import { Approval, cardTitle, COMMAND_FOLD_LINES, CommandWell, kindInk, RiskLabel, RiskPill, tierOf, type CardKind } from '../chat/Approval';
import { unpairMac } from '../cache';
import { allowSentHaptic, denyHaptic, holdStartHaptic } from '../haptic';
import { asked, attentionMark, laterFromInbox, loadHome, loadWaiting, tidyFromInbox } from '../net';
import { bindAllowSender, onAnswerSettled, pendingAllows, PendingAllowToast, sendAnswer, sendArmedAllow, sendTidy, UndoToast, useArmedAction } from '../safeAllow';
import { narrowInbox } from '../links';
import { InboxMoreButton } from '../shell';
import { go, NO_FILTER, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MEDIUM, MOTION, RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Screen, ago, clock, s, statusWord, useLate } from '../ui';
import { Button, EmptyState, Icon, Loader, MacCard, MenuSheet, Press, Row, SearchField, Skeleton, T, Textarea, TextButton, Toast, type MenuItem } from '../kit';
import { macLineOf } from '../macOnly';
import { PutAwayFold } from './PutAway';
import { MessageHits } from './MessageHits';
import { ProbeLayer, layerIn, useProbe } from '../probe';

/** Ticket 1375: the New chat bar at the foot of the page (a 52 pt field-like capsule), used to keep the toasts and the list's end above it. */
const BAR_H = HIT + SPACE.sm;
/** The most finished chats a search lists. */
const FOUND_MAX = 50;
/** The most projects the New chat bar's hold menu offers (most recently opened first). */
const NEW_IN_MAX = 6;
/** The fade above the New chat band: its height and the opacity of each step, top to bottom. */
const FADE_H = SPACE.xl;
const FADE_STEPS = [0.15, 0.35, 0.55, 0.75, 0.9] as const;
const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
const MC = PHONE_NATIVE.mac;
/** List moves (a card leaving, one arriving): between the fast and base motion tokens, about 210 ms. */
const LIST_MS = Math.round((MOTION.fast + MOTION.base) / 2);
/** A command on a list row is one short line: anything longer is read whole before it can be allowed (`rowAllow`). */
const ROW_COMMAND_LINES = PHONE_INBOX.commandLines;
const PI = PHONE_INBOX.inbox;
const ST = PHONE_INBOX.state;

/** The one clock every working row reads: one timer however many rows there are, and none when there are none. */
const ticks = new Set<(now: number) => void>();
let ticker: ReturnType<typeof setInterval> | undefined;
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    ticks.add(setNow);
    ticker ??= setInterval(() => { const t = Date.now(); ticks.forEach((f) => f(t)); }, PHONE_INBOX.tickMs);
    return () => { ticks.delete(setNow); if (ticks.size === 0) { clearInterval(ticker); ticker = undefined; } };
  }, []);
  return now;
}

const SWIPE_PX = SPACE.xxl * 2;
/** A released row settles back quickly and without a bounce (the system list feel), not the default springy overshoot. */
const SWIPE_SPEED = 20;

/** IDX-1166: a quiet row (Recent). When the Mac has said the chat has a pull request, its chip's words follow the state ("#894 ✕ Checks failing"); nothing is read for the row. */
function DoneRow({ r, word, projectName, gauge, macLine }: { r: { session: { id: string; kind: string; title?: string | null; lastEventAt: number }; project: { name: string; quick?: boolean | undefined } | undefined; unread: boolean; failed: boolean }; word: string | null; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string; gauge?: LimitBar | undefined; macLine?: string | undefined }) {
  const { pr, checks } = usePr(r.session.id);
  const ship = pr ? phoneShip(pr, checks) : null;
  // Something typed there and not sent is the thing to know about that chat.
  const draft = useDrafts()[r.session.id]?.trim();
  const detail = draft ? ST.draft(draft) : r.unread ? A.newReply : r.failed ? ST.failed : word ?? ST.finished;
  return (
    <Row testID={`chat-${r.session.id}`} kind={r.session.kind} strong={r.unread} accessory={null} gauge={gauge} macLine={macLine}
      eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
      detail={detail} detailTone={r.unread ? 'new' : r.failed || ship?.kind === 'failing' ? 'error' : undefined} footer={ship ? <View style={st.prChip}><PrChip ship={ship} /></View> : undefined}
      onPress={() => go({ name: 'chat', id: r.session.id })} />
  );
}

type SwipeAction = { word: string; run: () => void };

/**
 * A row that moves sideways. Right and left each take an action (or none). The words only show while the row is moving; a tick marks the moment the
 * action is within reach and another confirms it. The action decides what is safe: a swipe here never sends an allow by itself (see `needsSwipeRight`).
 * VoiceOver cannot swipe a row: the same actions are custom actions on it (swipe up or down, then double-tap).
 */
function Swipe({ right, left, children }: { right?: SwipeAction | undefined; left?: SwipeAction | undefined; children: React.ReactNode }) {
  const settle = (v: Animated.Value) => Animated.spring(v, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: SWIPE_SPEED }).start();
  const onRight = useRef(right);
  onRight.current = right;
  const onLeft = useRef(left);
  onLeft.current = left;
  const x = useRef(new Animated.Value(0)).current;
  const armedTick = useRef(false);
  const canRight = !!right;
  const canLeft = !!left;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2 && (g.dx > 0 ? canRight : canLeft),
    onPanResponderMove: (_e, g) => {
      x.setValue(g.dx > 0 ? (canRight ? g.dx : 0) : (canLeft ? g.dx : 0));
      const past = Math.abs(g.dx) >= SWIPE_PX;
      if (past && !armedTick.current) holdStartHaptic();
      armedTick.current = past;
    },
    onPanResponderRelease: (_e, g) => {
      armedTick.current = false;
      const goRight = canRight && swipeDecision(g.dx, SWIPE_PX) === 'later';
      const goLeft = canLeft && swipeDecision(-g.dx, SWIPE_PX) === 'later';
      settle(x);
      if (goRight) { denyHaptic(); onRight.current?.run(); } else if (goLeft) { denyHaptic(); onLeft.current?.run(); }
    },
    onPanResponderTerminate: () => { armedTick.current = false; settle(x); },
  }), [x, canRight, canLeft]);
  const { c } = useTheme();
  return (
    <View>
      {right ? (
        <Animated.View style={[st.reveal, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{right.word}</T>
        </Animated.View>
      ) : null}
      {left ? (
        <Animated.View style={[st.reveal, st.revealEnd, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [-SWIPE_PX, -SPACE.lg, 0], outputRange: [1, 0.6, 0], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{left.word}</T>
        </Animated.View>
      ) : null}
      {/* The moving layer paints the page, so the words underneath only show once it has moved. */}
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: c.background }} {...pan.panHandlers} testID="swipe-row"
        accessibilityActions={[...(right ? [{ name: 'swipe-right', label: right.word }] : []), ...(left ? [{ name: 'swipe-left', label: left.word }] : [])]}
        onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'swipe-right') onRight.current?.run(); else if (e.nativeEvent.actionName === 'swipe-left') onLeft.current?.run(); }}>{children}</Animated.View>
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

/** What Allow on a waiting row does (IDX-1343), from the card rule (`cardAction`) and the shared tiers (`allowStep`). */
export type RowAllow = 'undo' | 'send' | 'confirm' | 'review' | null;
export function rowAllow(p: Permission | undefined, measured: number | null | undefined): RowAllow {
  if (!p || needsSwipeLeft(p) === null) return null;
  const tier = p.held ? 'high' : tierOf(p);
  if (tier === 'high') return 'review';
  const action = cardAction(false, p, ROW_COMMAND_LINES, measured);
  if (action.kind === 'checking') return null;
  // A command the row cuts off (or has not measured yet) is read whole first, whatever its tier.
  return action.kind === 'allow' ? allowStep(tier, true) : 'confirm';
}

/**
 * A chat that needs you: the title, one quiet line (project, how long, what it wants in words) and ONE clear action under it, on the title's left
 * edge. A tool request shows its command in one short line with Allow (and a quiet Deny), by the chat card's tiers: Low allows after the 5 s Undo,
 * Medium at once when the whole command fits that line, otherwise the button says Review and opens the whole command first. A question says
 * Answer, a plan Review, a failure Open. A swipe left denies behind its own Undo; a swipe right opens the chat. Long press: Open, Later, Deny with a note.
 */
function NeedsRow({ r, p, online, projectName, onSwipeDeny, onDenyNote, onLater, onAllow, onDeny, onContinue }: { r: NeedsYouRow; p: Permission | undefined; online: boolean; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string; onSwipeDeny: () => void; onDenyNote: () => void; onLater: () => void; onAllow: (step: Exclude<RowAllow, null>) => void; onDeny: () => void; onContinue?: () => void }) {
  const { c } = useTheme();
  const [measured, setMeasured] = useState<number | null>(null);
  const id = r.session.id;
  const error = r.item.kind === 'error';
  const risk = error ? null : riskKind(p);
  const title = r.why === 'checks' ? PHONE_WEB.copy.needs.checks : r.why === 'send' ? PHONE_WEB.copy.needs.sendFailed : (r.session.title || GLOSSARY.newChat);
  const asks = risk === 'question' || risk === 'plan';
  // Review K-12: an open approval or question is the action; Continue is not offered then.
  const restart = r.why === 'restart' && !p ? r.session.restartInterrupt : undefined;
  const what = restart ? (restart.held ? RESTART_RESUME.copy.held[restart.held] : RESTART_RESUME.copy.row)
    : error ? (r.item.summary ?? PHONE_WORDS.state.failed) : asks ? (risk === 'plan' ? ND.review : ND.answer) : p ? cardTitle(p) : (r.item.summary ?? A.waiting);
  const openChat = () => go({ name: 'chat', id });
  const left = needsSwipeLeft(p);
  const swipeLeft: SwipeAction | undefined = !online || left === null || error ? undefined : { word: PHONE_WORDS.buttons.deny, run: onSwipeDeny };
  const swipeRight: SwipeAction = { word: ND.open, run: openChat };
  const menuItems: MenuItem[] = [
    { id: 'open', title: ND.open, icon: 'open', onPress: openChat },
    { id: 'later', title: PHONE_WORDS.putAway.action, icon: 'later', onPress: onLater },
    ...(online && left === 'deny' && !error ? [{ id: 'deny-note', title: APPROVAL_FLOW.copy.denyNote, icon: 'close' as const, onPress: onDenyNote }] : []),
  ];
  const command = !error && p ? requestDetail(p.input) ?? p.description ?? null : null;
  const step = error ? null : rowAllow(p, command ? measured : undefined);
  const allowWord = step === 'review' || step === 'confirm' ? PHONE_WORDS.buttons.review : PHONE_WORDS.buttons.allow;
  // With nothing to allow from the list, the one action opens the chat and says what for.
  const openWord = error ? ND.open : risk === 'question' ? ND.answer : risk === 'plan' ? ND.review : risk === 'unknown' && p ? null : ND.open;
  const footer = (
    <View style={st.rowAnswer} testID={`row-answer-${id}`}>
      {restart && onContinue ? (
        <View style={st.rowButtons}>
          <Button variant="primary" label={PHONE_WEB.copy.needs.restartContinue} disabled={!online} onPress={onContinue} testID={`row-continue-${id}`} style={st.rowButton} accessibilityLabel={`${PHONE_WEB.copy.needs.restartContinue}: ${title}`} />
        </View>
      ) : step && p ? (
        <>
          {command ? (
            <View style={[st.well, { backgroundColor: c.well }]}>
              <View>
                <T style={[TYPE.code, { color: c['well-foreground'] }]} numberOfLines={ROW_COMMAND_LINES} cutOk testID={`row-command-${id}`}>{command}</T>
                {/* The same text with no line limit, only to read how many lines it needs at this width and text size. */}
                <T style={[TYPE.code, st.rowMeasure]} cutOk accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`row-measure-${id}`}
                  onTextLayout={(e) => setMeasured(e.nativeEvent.lines.length)}>{command}</T>
              </View>
            </View>
          ) : null}
          <View style={st.rowButtons}>
            <Button variant="primary" label={allowWord} disabled={!online} onPress={() => onAllow(step)} testID={`row-allow-${id}`} style={st.rowButton} accessibilityLabel={`${allowWord}: ${what}`} />
            <Button variant="quiet" label={PHONE_WORDS.buttons.deny} disabled={!online} onPress={() => { denyHaptic(); onDeny(); }} testID={`row-deny-${id}`} style={st.rowButton} />
          </View>
        </>
      ) : openWord ? (
        <View style={st.rowButtons}>
          <Button label={openWord} onPress={openChat} testID={`row-open-${id}`} style={st.rowButton} accessibilityLabel={`${openWord}: ${title}`} />
        </View>
      ) : null}
    </View>
  );
  return (
    <Swipe right={swipeRight} left={swipeLeft}>
      <Row testID={`needs-${id}`} kind={r.session.kind} eyebrow={projectName(r.project)} age={ago(r.item.since)} title={title} detail={what} detailTone={error ? 'error' : 'needs'} accessory={null} onPress={openChat} menu={menuItems} accessibilityLabel={`${title}, ${what}`} footer={footer} />
    </Swipe>
  );
}

/** A working chat: what it is doing right now in present tense and how long that has gone on. An older Mac sends no step: "Working" and the time since the turn began. */
function RunningRow({ r, projectName, gauge, onLater, macLine }: { r: { session: Session; project: { name: string; quick?: boolean | undefined } | undefined }; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string; gauge: LimitBar | undefined; onLater: () => void; macLine?: string | undefined }) {
  const now = useNow();
  const id = r.session.id;
  const since = r.session.activity?.since ?? r.session.turnStartedAt ?? r.session.lastEventAt;
  const step = r.session.activity?.step ?? ST.working;
  return (
    <Row testID={`chat-${id}`} kind={r.session.kind} eyebrow={projectName(r.project)} age={elapsedText(now - since)} accessory={null} gauge={gauge} macLine={macLine}
      title={r.session.title || GLOSSARY.newChat} detail={step} detailTone="running" onPress={() => go({ name: 'chat', id })}
      menu={[{ id: 'open', title: V.open, icon: 'open', onPress: () => go({ name: 'chat', id }) }, { id: 'later', title: PHONE_WORDS.putAway.action, icon: 'later', onPress: onLater }]} />
  );
}

/**
 * "Allow all safe": the requests the batch may carry. A request is in only when BOTH the Mac's verdict and the phone's own shared rating (`tierOf`, the
 * desktop's rule: the command can raise the Mac's level, never lower it) say Low, it is not held, and it is the kind a list may approve. Anything the
 * phone rates above Low (medium, high, held, a question, a plan, no verdict) is left out here, so it cannot reach `pendingAllows.pressAllowAll`.
 */
export function safeBatchOf(sessionIds: readonly string[], waiting: Readonly<Record<string, Permission | undefined>>) {
  // IDX-1529: the one rule, shared with the web phone app (phone-core).
  return lowRiskBatch(coreSafeBatchOf(sessionIds, waiting).map((x) => ({ requestId: x.requestId, sessionId: x.sessionId, risk: 'low' as const })));
}

/**
 * IDX-1529: a chat row's small gauge is the limit of THAT chat's own account and model (it used to be the fullest window of any account
 * of the same CLI, so a chat on a calm second account showed the other account's 95%). Only near or at the limit, as on the Mac.
 */
function useChatGauge(): (s: { profileId?: string | null | undefined; model?: string | null | undefined }) => LimitBar | undefined {
  const accountUsage = useApp((x) => x.accountUsage);
  return useMemo(() => {
    const now = Date.now();
    return (s: { profileId?: string | null | undefined; model?: string | null | undefined }) => chatLimitGauge(s, accountUsage, now);
  }, [accountUsage]);
}

type Finished = ReturnType<typeof inboxV2Of>['done'][number];
type Item =
  | { kind: 'need'; key: string; r: NeedsYouRow }
  | { kind: 'link'; key: 'results' | 'projects' }
  | { kind: 'run'; key: string; r: ReturnType<typeof inboxV2Of>['running'][number] }
  | { kind: 'done'; key: string; r: Finished };
interface Part { id: 'needs' | 'links' | 'running' | 'done'; title?: string; count?: number; testID?: string; data: Item[] }

/**
 * The Inbox, the app's root (ticket 1375). Ticket 1899: calm and quick to scan. What needs you first, with Finished results and Projects right
 * under it, then what is working, then what finished; one line of title and one quiet line per chat. The title, search and the one More menu are
 * the system's header (`inboxOptions`); without the stack (pictures) the screen draws its own. It never says "nothing needs you" about lists it
 * does not have: loading shows placeholder rows, offline without saved lists says so, offline with saved lists says when they are from.
 */
export function InboxV2({ conn, native }: { conn?: Connection; /** The stack draws the header. */ native?: boolean }) {
  const viewport = useProbe('viewport', 'inbox-list', 'inbox');
  const dock = useProbe('chrome', 'inbox-dock', 'New chat', { strict: true });
  const dockLayer = layerIn(useContext(ProbeLayer), 'inbox-dock');
  const { c } = useTheme();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const profiles = useApp((x) => x.profiles);
  const waiting = useApp((x) => x.waiting);
  const note = useApp((x) => x.inboxNote);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const query = useApp((x) => x.inboxQuery);
  const filter = useApp((x) => x.inboxFilter);
  const searching = query.trim() !== '';
  const onInbox = useApp((x) => x.route.name === 'inbox');
  const [newIn, setNewIn] = useState(false);
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const hasResults = has(useApp((x) => x.compat), 'results.v1');
  const gaugeOf = useChatGauge();
  const facts = useNeedsFacts();
  const [more, setMore] = useState(false);
  const inbox = useMemo(() => {
    // IDX-1529: "See all N" asks for every finished chat (inboxV2Of cut the list to doneMax before, so the button showed nothing new).
    // Ticket 1899: a search looks through every chat that is not archived, however long ago it finished.
    const base = inboxV2Of({ sessions, attention, projects, snoozes }, Date.now(), more || searching ? Number.MAX_SAFE_INTEGER : undefined, facts, searching);
    // The search bar and the Filter menu both narrow every section the same way.
    const pass = <R extends { session: { projectId: string; kind: string } }>(rows: R[]): R[] => rows.filter((r) => (!filter.projectId || r.session.projectId === filter.projectId) && (!filter.kind || r.session.kind === filter.kind));
    const narrow = <R extends { session: { title?: string | null; projectId: string; kind: string } }>(rows: R[]): R[] => pass(narrowInbox(rows, query));
    return { ...base, needsYou: narrow(base.needsYou), running: narrow(base.running), done: narrow(base.done), putAway: narrow(base.putAway) };
  }, [sessions, attention, projects, snoozes, query, searching, filter, facts, more]);
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; p: Permission; command: string; title: string; reason?: string } | null>(null);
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
  // What each row asks for, read again whenever it may have changed: who waits, a request made or answered anywhere, an answer from here.
  const readWaiting = useRef<() => void>(() => undefined);
  readWaiting.current = () => { if (conn && online && ids) void loadWaiting(conn, ids.split(',')); };
  useEffect(() => { readWaiting.current(); }, [conn, ids, online, attention]);
  useEffect(() => {
    const read = () => readWaiting.current();
    const offs = [onAnswerSettled(read), conn?.on?.('session.event', (e) => { if (e.event.type === 'permission') read(); })];
    return () => { for (const off of offs) off?.(); };
  }, [conn]);
  useEffect(() => { if (conn) bindAllowSender((item) => sendArmedAllow(conn, item)); }, [conn]);
  // A note clears by itself, but only once the person has had it in front of them.
  useEffect(() => {
    if (!note || !onInbox) return undefined;
    const t = setTimeout(() => useApp.setState((x) => (x.inboxNote === note ? { inboxNote: null } : {})), APPROVAL_FLOW.sentLineMs);
    return () => clearTimeout(t);
  }, [note, onInbox]);

  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined) => (p && !p.quick ? p.name : GLOSSARY.noProject);
  // `p` = the request as the person saw it: one that reads differently by now, or is held or serious, is not allowed.
  const allow = (id: string, p: Permission) => { if (conn) sendAnswer(conn, { sessionId: id, permissionId: p.id, decision: 'allow' }, (now) => swipeApprovable(now) && asked(now) === asked(p)); };
  const deny = (id: string, permissionId: string, message?: string) => { if (conn) sendAnswer(conn, { sessionId: id, permissionId, decision: 'deny', message }); };
  const later = (id: string) => {
    if (!conn) return;
    const mark = attentionMark(useApp.getState().attention, id);
    sendTidy(id, 'later', (wanted, again) => tidyFromInbox(conn, id, mark, () => laterFromInbox(conn, id), wanted, again), PHONE_WORDS.putAway.failed);
  };
  // Ticket 1382: Continue on a chat a restart cut off (the Mac sends its one restart note; nothing is answered for you).
  const continueRestart = async (id: string) => {
    if (!conn) return;
    useApp.setState({ inboxNote: null });
    try { await conn.call('session.continueAfterRestart', { id }); } catch { useApp.setState({ inboxNote: PHONE_WEB.copy.needs.restartFailed }); }
  };
  const archive = (id: string) => {
    if (!conn) return;
    const mark = attentionMark(useApp.getState().attention, id);
    sendTidy(id, 'archive', (wanted, again) => tidyFromInbox(conn, id, mark, async () => { upsertSession(await conn.call('session.archive', { id })); }, wanted, again), V.archiveFailed);
  };
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await loadHome(conn).catch(() => undefined);
    setRefreshing(false);
  };
  const pairAgain = () => { if (origin) void unpairMac(origin); };
  // The pushed New chat screen opens with the keyboard up.
  const newChat = () => go({ name: 'new-chat' });
  // Hold the New chat bar: the most recently opened projects, the same "New chat in <project>" a project's page starts with.
  const recentProjects = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, NEW_IN_MAX), [projects]);
  const newInItems: MenuItem[] = recentProjects.map((p) => ({ id: p.id, title: SIDEBAR_NAV.copy.newChatNamed(p.name), icon: 'folder' as const, testID: `new-in-${p.id}`, onPress: () => go({ name: 'new-chat', projectId: p.id }) }));

  const lowBatch = safeBatchOf(inbox.needsYou.map((r) => r.session.id), waiting);
  const total = inbox.needsYou.length + inbox.running.length + inbox.done.length + inbox.putAway.length;
  const done = searching ? inbox.done.slice(0, FOUND_MAX) : more ? inbox.done : inbox.done.slice(0, PHONE_V2.doneMax);
  const hasNeeds = inbox.needsYou.length > 0;
  const hasWorking = inbox.running.length > 0;
  const hasDone = done.length > 0;
  // A first-time person (the Mac answered and has no chats at all, archived ones aside): a welcome with New chat in the middle, and no bar.
  const hasChats = useMemo(() => Object.values(sessions).some((x) => !x.archived && x.kind !== 'shell'), [sessions]);
  const narrowed = !!query || !!filter.projectId || !!filter.kind;
  const firstRun = loaded && online && !hasChats && !narrowed;
  const lists = loaded && !firstRun;
  const links: Item[] = [{ kind: 'link', key: 'results' }, { kind: 'link', key: 'projects' }];
  const sections: Part[] = !lists ? [] : ([
    { id: 'needs', ...(hasNeeds ? { title: A.needsYou, count: inbox.needsYou.length, testID: 'needs-heading' } : {}), data: inbox.needsYou.map((r): Item => ({ kind: 'need', key: `need-${r.session.id}`, r })) },
    { id: 'links', data: links },
    { id: 'running', title: PI.working, count: inbox.running.length, testID: 'inbox-running', data: inbox.running.map((r): Item => ({ kind: 'run', key: `run-${r.session.id}`, r })) },
    { id: 'done', title: PI.finished, count: searching ? done.length : inbox.done.length + inbox.doneMore, testID: 'inbox-done', data: done.map((r): Item => ({ kind: 'done', key: `done-${r.session.id}`, r })) },
  ] satisfies Part[]).filter((x) => x.data.length > 0 || x.id === 'needs');

  const needsRow = (r: NeedsYouRow) => {
    const p = waiting[r.session.id];
    const sid = r.session.id;
    return (
      <NeedsRow r={r} p={p} online={online} projectName={projectName}
        // A swipe left is Deny, but nothing is sent until the Undo time is up.
        onSwipeDeny={() => { if (p) { const pid = p.id; pendingAllows.undo(pid); armed.arm(V.undoDeny, () => deny(sid, pid), pid); } }}
        onLater={() => armed.arm(PHONE_WORDS.putAway.undo, () => later(sid))}
        onContinue={() => void continueRestart(sid)}
        onDenyNote={() => { if (p) { setDenyText(''); setDenyNote({ id: sid, permissionId: p.id }); } }}
        onDeny={() => { if (p) deny(sid, p.id); }}
        onAllow={(step) => {
          if (!p) return;
          if (step === 'undo') { pendingAllows.pressAllow(p.id, sid); return; }
          if (step === 'send') { allowSentHaptic(); allow(sid, p); return; }
          if (step === 'review') { setReview({ id: sid, p }); return; }
          setConfirm({ id: sid, p, command: requestDetail(p.input) ?? p.description ?? cardTitle(p), title: cardTitle(p), ...(p.risk?.reason ? { reason: p.risk.reason } : {}) });
        }} />
    );
  };
  const linkRow = (which: 'results' | 'projects') => (which === 'projects'
    ? <Row variant="nav" first title={V.projects.title} onPress={() => go({ name: 'projects' })} testID="home-projects" />
    : (
      <>
        <Row variant="nav" first title={PI.results} onPress={() => go({ name: 'results' })} disabled={!hasResults} testID="open-results" />
        {hasResults ? null : <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="results-needs">{PHONE_COMPAT.copy.needsFeature(featureSince('results.v1'))}</T>}
      </>
    ));
  const render = (item: Item) => {
    if (item.kind === 'need') return needsRow(item.r);
    if (item.kind === 'link') return linkRow(item.key);
    const r = item.r;
    const putAway = { word: PHONE_WORDS.putAway.action, run: () => armed.arm(PHONE_WORDS.putAway.undo, () => later(r.session.id)) };
    if (item.kind === 'run') {
      return (
        <Swipe right={putAway}>
          <RunningRow r={item.r} projectName={projectName} gauge={gaugeOf(r.session)} macLine={macLineOf(r.session, profiles)} onLater={() => later(r.session.id)} />
        </Swipe>
      );
    }
    return (
      <Swipe right={putAway} left={conn ? { word: CHAT_ACTIONS.archive.label, run: () => armed.arm(I.undoArchive, () => archive(r.session.id)) } : undefined}>
        <DoneRow r={item.r} word={statusWord(r.session.status)} projectName={projectName} gauge={gaugeOf(r.session)} macLine={macLineOf(r.session, profiles)} />
      </Swipe>
    );
  };
  const heading = (part: Part) => (part.title ? (
    <View style={st.sectionHead} testID={part.testID}>
      <T style={[TYPE.section, s.grow, { color: part.id === 'needs' ? c['attn-text'] : c['ink-2'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
        {part.title}<T style={[TYPE.section, TYPE.num, { color: c['ink-3'] }]}>{`  ${part.count}`}</T>
      </T>
      {part.id === 'needs' && lowBatch.length > 0 ? <TextButton align="flex-end" label={ALLOW_ALL_SAFE.copy.button(lowBatch.length)} disabled={!online} onPress={() => { if (online) pendingAllows.pressAllowAll(lowBatch); }} testID={APPROVAL_TEST_IDS.allowAll} /> : null}
    </View>
  ) : <View style={st.gap} />);

  const top = (
    <>
      <MacLine />
      {native ? null : (
        <View style={st.searchRow}><SearchField value={query} onChange={(t) => useApp.setState({ inboxQuery: t })} placeholder={V.search.placeholder} testID="inbox-search-field" /></View>
      )}
      {filter.projectId || filter.kind ? (
        <View style={st.filtered}>
          <T style={[TYPE.meta, s.grow, { color: c['ink-2'] }]} testID="inbox-filtered">{PI.filtered}</T>
          <TextButton label={PI.clearFilter} onPress={() => useApp.setState({ inboxFilter: NO_FILTER })} testID="inbox-clear-filter" />
        </View>
      ) : null}
      {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={pairAgain} onOpen={() => go({ name: 'settings' })} />}
      {!loaded ? (state === 'offline'
        // The Mac card above already offers Try again: one next action on the screen, not two.
        ? <EmptyState variant="compact" title={I.offlineTitle} testID="inbox-offline" />
        : state === 'unpaired' ? null : <Skeleton testID="inbox-loading" rows={4} />)
        : firstRun ? <EmptyState icon="compose" title={I.welcomeTitle} hint={I.welcomeHint} actionLabel={I.compose} onAction={newChat} testID="inbox-welcome" />
          : total === 0 && narrowed && online ? <EmptyState title={N.emptyTitle} hint={N.emptyHint} testID="inbox-empty" />
            : total === 0 && online ? <EmptyState icon="check" title={PI.nothingNeeds} hint={PI.emptyHint} testID="inbox-nothing-recent" /> : null}
      {/* Offline, an empty Needs you is only true as of the saved lists, so it says when. */}
      {lists && !hasNeeds && total > 0 ? <T style={[TYPE.secondary, st.quiet, { color: c['ink-2'] }]} testID="needs-you-empty">{online ? PI.nothingNeeds : homeAt === null ? I.nothingNeeds : I.nothingNeededAt(clock(homeAt))}</T> : null}
    </>
  );
  const foot = (
    <>
      {lists && inbox.doneMore > 0 && !more ? <View style={st.link}><TextButton label={`${V.seeAll} ${inbox.done.length + inbox.doneMore}`} onPress={() => setMore(true)} testID="done-see-all" /></View> : null}
      {lists ? <PutAwayFold items={inbox.putAway} conn={conn} online={online} profiles={profiles} projectName={projectName} /> : null}
      {searching ? <MessageHits conn={conn} query={query} /> : null}
    </>
  );

  const showBar = !firstRun && state !== 'unpaired';
  // The band's real height (bar, its padding, the home indicator), measured; before the first layout, the same sum worked out.
  const [dockH, setDockH] = useState<number | null>(null);
  const bandH = showBar ? dockH ?? SPACE.sm + BAR_H + Math.max(bottomInset, SPACE.md) : 0;
  // The list ends a full fade plus a gap above the band, so its last row always scrolls fully clear of it.
  // The system header insets the list for the home indicator itself.
  const listEnd = (showBar ? bandH + FADE_H + SPACE.lg : SPACE.lg + bottomInset) - (native ? bottomInset : 0);
  return (
    <Screen testID="screen-inbox" edges={native ? ['left', 'right'] : ['top', 'left', 'right']}>
      {native ? null : (
        <View style={st.head}>
          <T style={[TYPE.title, s.grow, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE} testID="inbox-title">{I.title}</T>
          <InboxMoreButton />
        </View>
      )}
      <SectionList<Item, Part> ref={viewport as never} style={s.grow} testID="inbox-list" keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic"
        sections={sections} keyExtractor={(item) => item.key} renderItem={({ item }) => render(item)} renderSectionHeader={({ section }) => heading(section)}
        stickySectionHeadersEnabled={false} ListHeaderComponent={top} ListFooterComponent={foot} extraData={[waiting, online]}
        contentContainerStyle={[st.list, firstRun ? st.listCentre : null, { paddingBottom: listEnd }]}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
      {/* The toasts float over the list, just above the New chat bar, so a row never jumps while one is up. */}
      <View style={[st.toasts, { bottom: (showBar ? bandH : bottomInset) + SPACE.sm }]} pointerEvents="box-none">
        <PendingAllowToast />
        <Toast variant="error" note={note} testID="inbox-note" />
        <UndoToast note={armed.note} onUndo={armed.cancel} testID="inbox-undo" />
      </View>
      {showBar ? (
        // The foot of the page, in the thumb zone: one capsule that looks like a message box and opens New chat with the keyboard up.
        <View ref={dock} onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); setDockH((cur) => (cur === h ? cur : h)); }}
          style={[st.dock, { paddingBottom: Math.max(bottomInset, SPACE.md), backgroundColor: c.background }]} pointerEvents="box-none" testID="inbox-dock">
          {/* A soft fade above the band (the page colour, steps of rising opacity; no gradient module): a row passing under it fades out instead of being sliced. */}
          <View style={st.fade} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="inbox-dock-fade">
            {FADE_STEPS.map((o) => <View key={o} style={[st.fadeStep, { backgroundColor: c.background, opacity: o }]} />)}
          </View>
          <ProbeLayer.Provider value={dockLayer}>
            <Press onPress={newChat} onLongPress={newInItems.length > 0 ? () => setNewIn(true) : undefined} delayLongPress={350} testID="new-chat" label={I.compose} hint={newInItems.length > 0 ? I.newChatHint : undefined} hitSlop={0}
              style={[st.bar, { backgroundColor: c.card, borderColor: c.separator }]}>
              <Icon name="compose" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
              <T style={[TYPE.body, MEDIUM, st.barText, { color: c['foreground-strong'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{I.compose}</T>
            </Press>
          </ProbeLayer.Provider>
        </View>
      ) : null}
      <MenuSheet visible={newIn} onClose={() => setNewIn(false)} testID="new-in-sheet" title={I.newChatIn} items={newInItems} />
      <Sheet visible={!!confirm} hug onClose={() => setConfirm(null)} testID="inbox-confirm"
        footer={
          <>
            <Button size="big" variant="secondary" label={PHONE_WORDS.buttons.deny} disabled={!online} onPress={() => { const row = confirm; setConfirm(null); if (row) { denyHaptic(); deny(row.id, row.p.id); } }} testID="inbox-confirm-deny" />
            <Button size="big" variant="primary" label={PHONE_WORDS.buttons.allow} disabled={!online} onPress={() => { const row = confirm; setConfirm(null); if (row) { allowSentHaptic(); allow(row.id, row.p); } }} testID="inbox-confirm-send" />
            <Button size="big" variant="quiet" label={APPROVAL_FLOW.copy.decideLater} onPress={() => setConfirm(null)} testID="inbox-confirm-later" />
          </>
        }>
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{V.confirmTitle}</T>
        <RiskPill risk={confirm ? tierOf(confirm.p) : 'medium'} />
        {confirm?.title ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{confirm.title}</T> : null}
        <CommandWell text={confirm?.command ?? ''} full testID="inbox-confirm-command" />
        {confirm?.reason ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="inbox-confirm-reason">{confirm.reason}</T> : null}
      </Sheet>
      {review && conn ? <Approval key={review.p.id} p={review.p} sessionId={review.id} conn={conn} openSheet="serious" sheet onSheetClose={() => setReview(null)} /> : null}
      <Sheet visible={!!denyNote} hug onClose={() => setDenyNote(null)} testID={APPROVAL_TEST_IDS.denyNote}>
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{APPROVAL_FLOW.copy.denyNote}</T>
        <Textarea value={denyText} onChangeText={setDenyText} placeholder={APPROVAL_FLOW.copy.denyNote} accessibilityLabel={APPROVAL_FLOW.copy.denyNote} testID="deny-note-field" />
        <Button size="big" variant="primary" label={PHONE_WORDS.buttons.deny} onPress={() => {
          const row = denyNote;
          setDenyNote(null);
          if (row) { denyHaptic(); deny(row.id, row.permissionId, denyNoteMessage(denyText)); }
        }} testID="deny-note-send" />
      </Sheet>
    </Screen>
  );
}

/**
 * Ticket 1899: says "Connecting" under the title, and only when it takes a moment; a tap opens Settings. Connected says nothing (Settings
 * names the Mac and the way to it), and the Mac card speaks when the Mac is away or this phone was removed.
 */
export function MacLine() {
  const { c } = useTheme();
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const slow = useLate(useApp((x) => x.conn === 'connecting'), PHONE_INBOX.reconnectingAfterMs);
  if (!slow) return null;
  const name = host?.label ? host.label.replace(/:\d+$/, '') : MC.fallbackName;
  return (
    <Press onPress={() => go({ name: 'settings' })} testID="mac-line-connecting" label={`${name}, ${MC.connecting}`} hint={MC.openSettings} hitSlop={SPACE.xs} style={st.macLine}>
      <Loader size="tiny" />
      <T style={[TYPE.meta, s.shrink, { color: c['ink-2'] }]} numberOfLines={1} cutOk>{`${name}  ·  ${MC.connecting}`}</T>
    </Press>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg, minHeight: HIT + SPACE.md },
  /** The Mac line: quiet, one line, a full touch target tall, lined up with the title. */
  macLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, alignSelf: 'flex-start', maxWidth: '100%', minHeight: HIT - SPACE.md, paddingHorizontal: SPACE.lg, marginBottom: SPACE.xs },
  /** The New chat bar's band at the foot, in the page colour with a hairline above: the list ends above it (its bottom padding), so no row hides under it. */
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm },
  fade: { position: 'absolute', left: 0, right: 0, top: -FADE_H, height: FADE_H },
  fadeStep: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: BAR_H, borderRadius: BAR_H / 2, borderWidth: HAIRLINE, paddingHorizontal: SPACE.lg },
  barText: { flex: 1 },
  /** The first-run welcome sits in the middle of the page. */
  listCentre: { justifyContent: 'center' },
  searchRow: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  filtered: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg },
  list: { flexGrow: 1 },
  note: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm },
  quiet: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, marginTop: SPACE.lg, paddingHorizontal: SPACE.lg },
  gap: { height: SPACE.sm },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
  prChip: { alignSelf: 'flex-start', marginTop: SPACE.xs },
  link: { paddingHorizontal: SPACE.lg },
  toasts: { position: 'absolute', left: 0, right: 0 },
  /** Under a waiting row: the command in one line, then its answers on one line, on the title's left edge. */
  rowAnswer: { gap: SPACE.sm },
  well: { borderRadius: RADIUS.well, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  rowMeasure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  rowButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  rowButton: { minHeight: HIT, minWidth: SPACE.xxl * 3, paddingHorizontal: SPACE.lg },
});
