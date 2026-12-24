import type { LimitBar } from '@idx/protocol/limit-view';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { Animated, LayoutAnimation, PanResponder, RefreshControl, SectionList, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { allowStep, APPROVAL_TEST_IDS, chatLimitGauge, commandClippedOnCard, commandCutByLayout, dayOf, denyNoteMessage, elapsedText, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, lowRiskBatch, needsSwipeLeft, phoneShip, questionsOf, requestDetail, riskKind, safeBatchOf as coreSafeBatchOf, swipeApprovable, swipeDecision, type Connection } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, RESTART_RESUME, SIDEBAR_NAV } from '@idx/protocol/config';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { Attention, Permission, Project } from '@idx/protocol/schemas';
import { openAnswer } from '../answer';
import { warmChat } from '../chatLoad';
import { unpairMac } from '../cache';
import { cardTitle, tierOf } from '../chat/Approval';
import { Sheet } from '../chat/Sheet';
import { useDrafts } from '../drafts';
import { removeOutgoing, retryOutgoing, sendMessage, sendQueue, useWaitsForMac } from '../sender';
import { hushSilent, useSilentWatch } from '../silent';
import { allowSentHaptic, denyHaptic, holdStartHaptic } from '../haptic';
import { asked, attentionMark, laterFromInbox, loadCards, loadHome, tidyFromInbox } from '../net';
import { macLineOf } from '../macOnly';
import { openNewChat } from '../newChatOpen';
import { TabBar } from '../TabBar';
import { newChatPrefs } from '../newChatPrefs';
import { ProbeLayer, layerIn, useProbe } from '../probe';
import { openReview, reviewed } from '../review';
import { bindAllowSender, PendingAllowToast, pendingAllows, sendAnswer, sendArmedAllow, sendTidy, UndoToast, useArmedAction } from '../safeAllow';
import { usePr } from '../ship';
import { WorkMoreButton } from '../shell';
import { back, go, NO_FILTER, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MOTION, RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Screen, ago, clock, failReason, s, statusWord, useLate } from '../ui';
import { hideRows, markSent, putLast, sameAsSwiped, showRows, undoHidden, useClock, useResultFacts, useWorkLists, useWorkReads } from '../workList';
import { Button, EmptyState, Icon, Loader, MacCard, MenuSheet, NavBar, Press, Row, SearchField, Skeleton, T, Textarea, TextButton, Toast, type MenuItem } from '../kit';
import { MessageHits } from './MessageHits';
import { PutAwayFold } from './PutAway';

/** Ticket 1375: the New chat field at the foot of the page, 52 pt. The toasts and the list's end stay above it. */
const BAR_H = HIT + SPACE.sm;
/** The most projects the New chat field's hold menu offers (most recently opened first). */
const NEW_IN_MAX = 6;
/** The fade above the New chat band: its height and the opacity of each step, top to bottom. */
const FADE_H = SPACE.xl;
const FADE_STEPS = [0.15, 0.35, 0.55, 0.75, 0.9] as const;
/** Every action button on a row has at least this width, so the text beside it does not move when Review becomes Allow. */
const ACTION_W = HIT * 2;
const A = PHONE_REMOTE.app;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
const MC = PHONE_NATIVE.mac;
const PW = PHONE_WORK.copy;
const B = PHONE_WORDS.buttons;
const PUT = PHONE_WORDS.putAway;
const STALL = WORK_COLUMN.copy.stall;
/** List moves (a row leaving, one arriving): between the fast and base motion tokens, about 210 ms. */
const LIST_MS = Math.round((MOTION.fast + MOTION.base) / 2);
/** A command on a list row is one short line: anything longer is read whole before it can be allowed (`rowAllow`). */
const ROW_COMMAND_LINES = PHONE_INBOX.commandLines;
const PI = PHONE_INBOX.inbox;
const ST = PHONE_INBOX.state;
/** Scrolled this far down, rows that arrive above do not push what he reads. */
const DOWN_PT = SPACE.xxl;
const KEEP_PLACE = { minIndexForVisible: 0 } as const;

const SWIPE_PX = SPACE.xxl * 2;
/** A released row settles back quickly and without a bounce (the system list feel), not the default springy overshoot. */
const SWIPE_SPEED = 20;

type SwipeAction = { word: string; run: () => void };

/**
 * A row that moves sideways. Right and left each take an action (or none). The words only show while the row is moving; a tick marks the moment the
 * action is within reach and another confirms it. The action decides what is safe: a swipe here never sends an allow by itself (see `needsSwipeRight`).
 * VoiceOver cannot swipe a row: the row's menu has the same actions, and each entry is a custom action on it.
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
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: c.background }} {...pan.panHandlers} testID="swipe-row">{children}</Animated.View>
    </View>
  );
}

/** The options of a question short enough to be answered from its row: one question, one pick. Null = it is answered on the sheet. */
export function rowChoices(p: Permission | undefined): { question: string; labels: string[] } | null {
  if (!p?.isQuestion || p.elicitation) return null;
  const qs = questionsOf(p.input);
  const q = qs[0];
  if (qs.length !== 1 || !q || q.multiSelect || q.options.length < 2 || q.options.length > PHONE_WORK.choices.max) return null;
  const labels = q.options.map((o) => o.label);
  return labels.every((l) => l.length <= PHONE_WORK.choices.chars) ? { question: q.question, labels } : null;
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
 * "Allow all safe": the requests the batch may carry. A request is in only when BOTH the Mac's verdict and the phone's own shared rating (`tierOf`, the
 * desktop's rule: the command can raise the Mac's level, never lower it) say Low, it is not held, and it is the kind a list may approve. Anything the
 * phone rates above Low (medium, high, held, a question, a plan, no verdict) is left out here, so it cannot reach `pendingAllows.pressAllowAll`.
 */
export function safeBatchOf(sessionIds: readonly string[], waiting: Readonly<Record<string, Permission | undefined>>) {
  // IDX-1529: the one rule, shared with the web phone app (phone-core).
  return lowRiskBatch(coreSafeBatchOf(sessionIds, waiting).map((x) => ({ requestId: x.requestId, sessionId: x.sessionId, risk: 'low' as const })));
}

/** Requests whose own row offers Allow behind Undo now, so their whole command is on the screen. "Allow all safe" takes only these: never one he could not read there. */
const useOneTap = create<{ ids: Readonly<Record<string, true>> }>(() => ({ ids: {} }));
function useOffersAllow(requestId: string | undefined): void {
  useEffect(() => {
    if (!requestId) return undefined;
    useOneTap.setState((x) => ({ ids: { ...x.ids, [requestId]: true } }));
    return () => useOneTap.setState((x) => { const { [requestId]: _gone, ...ids } = x.ids; return { ids }; });
  }, [requestId]);
}

/** What the rows can do. One object per connection, so a row is only drawn again when its own chat changed. */
interface Acts {
  conn: Connection | undefined;
  allow: (id: string, p: Permission, step: Exclude<RowAllow, null>) => void;
  deny: (id: string, p: Permission) => void;
  denyNote: (id: string, p: Permission) => void;
  /** A question's option, tapped on its row. */
  choose: (id: string, p: Permission, question: string, label: string) => void;
  /** A silent chat: one short message asking where it is. */
  check: (id: string) => void;
  stop: (id: string) => void;
  carryOn: (id: string) => void;
  putAway: (id: string) => void;
  archive: (id: string) => void;
  good: (ids: readonly string[]) => void;
}

const openChat = (id: string): void => go({ name: 'chat', id });
/** The project a row names: none on a project's own page, and none for a chat without one. */
const placeOf = (projects: readonly Project[], projectId: string, own: boolean): string | undefined => { const p = own ? undefined : projects.find((x) => x.id === projectId); return p && !p.quick ? p.name : undefined; };
/** An account near or at its limit shows on the row (IDX-1529: the limit of that chat's own account and model). */
function useGauge(id: string): LimitBar | undefined {
  const usage = useApp((x) => x.accountUsage);
  const profileId = useApp((x) => x.sessions[id]?.profileId);
  const model = useApp((x) => x.sessions[id]?.model);
  return useMemo(() => chatLimitGauge({ profileId, model }, usage, Date.now()), [usage, profileId, model]);
}

/**
 * A chat that waits on him: its title, what it asks (amber) with the project and the age, the command where there is one, and under them the next steps,
 * on the right where the thumb is: Deny and Allow (only when the whole command fits its line; Low behind Undo), the options of a short question, Send for
 * a message that did not go, Check on it for a silent chat, else Review or Answer. A tap anywhere else opens the whole of it.
 * Swipe left: Deny, behind Undo. Swipe right: Later, which moves it to the end of the group.
 */
const NeedRow = memo(function NeedRow({ id, kind, since, summary, why, place, online, act }: { id: string; kind: Attention['kind']; since: number; summary: string | undefined; why: string | undefined; place: string | undefined; online: boolean; act: Acts }) {
  const { c } = useTheme();
  const now = useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const p = useApp((x) => x.waiting[id]);
  const unsent = useSyncExternalStore(sendQueue.subscribe, () => (why === 'send' ? sendQueue.items().find((m) => m.chatId === id && m.state === 'failed') : undefined));
  const [measured, setMeasured] = useState<{ text: string; lines: number } | null>(null);
  const error = kind === 'error';
  const quiet = why === 'quiet';
  // A message not sent and a silent turn have no request: nothing is read and nothing is answered for them.
  const stalled = quiet || why === 'send';
  const risk = error || stalled ? null : riskKind(p);
  const command = !error && !stalled && p && risk !== 'question' && risk !== 'plan' ? requestDetail(p.input) ?? p.description ?? null : null;
  const step = error || stalled ? null : rowAllow(p, command === null ? undefined : measured?.text === command ? measured.lines : null);
  useOffersAllow(step === 'undo' ? p?.id : undefined);
  if (!session) return null;
  const title = session.title || GLOSSARY.newChat;
  // Review K-12: an open approval or question is the action; Continue is not offered then.
  const restart = why === 'restart' && !p ? session.restartInterrupt : undefined;
  const question = risk === 'question' && p ? (p.elicitation ? ND.form : questionsOf(p.input)[0]?.question ?? ND.question) : null;
  // A terminal chat stopped at a prompt on the Mac: no request is stored for it, so there is nothing to read here or to answer.
  const terminal = !stalled && !p && !!session.handoff?.terminalId && (kind === 'permission' || kind === 'question');
  const what = quiet ? STALL.silent(elapsedText(now - since)) : why === 'send' ? STALL.unsent
    : terminal ? ND.terminalPrompt : restart ? (restart.held ? RESTART_RESUME.copy.held[restart.held] : RESTART_RESUME.copy.row)
      : error ? failReason(summary ?? session.lastError) ?? PHONE_WORDS.state.failed : question ?? (risk === 'plan' ? ND.plan : p ? cardTitle(p) : summary ?? A.waiting);
  const allow = step === 'undo' || step === 'send';
  // Nothing to answer on a sheet: the chat itself is where it is read.
  const answers = !stalled && !terminal;
  const open = () => { if (answers) openAnswer(id); else openChat(id); };
  const reading = online && !stalled && !p && !terminal && kind === 'permission';
  /** A plain tool request may be denied from the list; a question or a plan is answered on its sheet. */
  const deniable = online && !error && !stalled && needsSwipeLeft(p) === 'deny' ? p : undefined;
  const choices = online && !error && !stalled ? rowChoices(p) : null;
  const word = question ? B.answer : error || !answers ? ND.open : B.review;
  const menu: MenuItem[] = [
    { id: 'open', title: V.openChat, icon: 'open', onPress: () => openChat(id) },
    { id: 'last', title: PW.bar.later, icon: 'later', onPress: () => putLast(id, since) },
    ...(deniable ? [{ id: 'deny', title: B.deny, icon: 'close' as const, onPress: () => act.deny(id, deniable) }, { id: 'deny-note', title: APPROVAL_FLOW.copy.denyNote, icon: 'close' as const, onPress: () => act.denyNote(id, deniable) }] : []),
  ];
  const line = command ? (
    <View>
      <T style={[TYPE.code, { color: c['ink-2'] }]} numberOfLines={ROW_COMMAND_LINES} cutOk testID={`row-command-${id}`}>{command}</T>
      {/* The same text with no line limit, only to read how many lines it needs at this width and text size. */}
      <T style={[TYPE.code, st.measure]} cutOk accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`row-measure-${id}`}
        onTextLayout={(e) => { const lines = e.nativeEvent.lines.length; setMeasured((cur) => (cur?.text === command && cur.lines === lines ? cur : { text: command, lines })); }}>{command}</T>
    </View>
  // The line is kept free while the request is read, so the row does not grow under his thumb.
  ) : reading ? <T style={[TYPE.code, { color: c['ink-3'] }]}>{ND.checking}</T>
    : unsent?.text ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={ROW_COMMAND_LINES} cutOk>{unsent.text}</T> : null;
  const act1 = (testID: string, label: string, run: () => void, o: { primary?: boolean; off?: boolean; spoken?: string } = {}) => (
    <Button key={testID} {...(o.primary ? { variant: 'primary' as const } : {})} label={label} disabled={o.off ?? false} onPress={run} testID={testID} style={st.action} accessibilityLabel={o.spoken ?? `${label}: ${title}`} />
  );
  const steps = quiet ? [
    act1(`row-wait-${id}`, STALL.wait, () => hushSilent(id), { spoken: `${STALL.wait}: ${title}. ${STALL.waitHint}` }),
    act1(`row-stop-${id}`, STALL.stop, () => act.stop(id), { off: !online }),
    act1(`row-check-${id}`, STALL.checkOn, () => act.check(id), { primary: true, off: !online }),
  ] : why === 'send' && unsent ? [
    act1(`row-discard-${id}`, STALL.discard, () => { removeOutgoing(unsent.clientId); }),
    act1(`row-open-${id}`, STALL.edit, open),
    // The same message under the same id: the Mac answers a repeat with the one it has.
    act1(`row-send-${id}`, STALL.send, () => retryOutgoing(unsent.clientId), { primary: true }),
  ] : restart ? [act1(`row-continue-${id}`, PHONE_WEB.copy.needs.restartContinue, () => act.carryOn(id), { primary: true, off: !online })]
    : choices && p ? choices.labels.map((label, i) => act1(`row-choice-${i}-${id}`, label, () => act.choose(id, p, choices.question, label), { spoken: PW.answerAsk(label) }))
      : [
        deniable ? act1(`row-deny-${id}`, B.deny, () => act.deny(id, deniable), { spoken: `${B.deny}: ${what}` }) : null,
        allow && p ? act1(`row-allow-${id}`, B.allow, () => act.allow(id, p, step), { primary: true, off: !online, spoken: `${B.allow}: ${what}` })
          : reading ? null : act1(`row-open-${id}`, word, open),
      ];
  return (
    <Swipe right={{ word: PW.bar.later, run: () => putLast(id, since) }} left={deniable ? { word: B.deny, run: () => act.deny(id, deniable) } : undefined}>
      <Row testID={`needs-${id}`} kind={session.kind} title={title} detailFirst detail={what.replace(/\s+/g, ' ')} detailTone={error ? 'error' : 'needs'} eyebrow={place} age={quiet ? undefined : ago(since)} line={line} footer={<View style={st.acts}>{steps}</View>} onPress={open} menu={menu} accessibilityLabel={[title, what, command, place, quiet ? undefined : ago(since)].filter(Boolean).join(', ')} />
    </Swipe>
  );
});

/** The pull request of a chat, only when its checks fail: the one state a list must not be silent about. */
function usePrFailing(id: string): boolean {
  const { pr, checks } = usePr(id);
  return pr ? phoneShip(pr, checks).kind === 'failing' : false;
}

/** A finished answer nobody has looked at: how old it is, how many files it changed, and in red what did not pass. Swipe right: Good. */
const ReviewRowView = memo(function ReviewRowView({ id, at, place, act }: { id: string; at: number; place: string | undefined; act: Acts }) {
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const profiles = useApp((x) => x.profiles);
  const facts = useResultFacts(act.conn, id, at);
  const prFails = usePrFailing(id);
  const gauge = useGauge(id);
  if (!session) return null;
  const failed = facts?.failed ? PW.checkFailed(facts.failed) : prFails ? PW.checksFailing : undefined;
  const open = () => openReview(id);
  const good = () => act.good([id]);
  return (
    <Swipe right={{ word: PW.good, run: good }} left={{ word: CHAT_ACTIONS.archive.label, run: () => act.archive(id) }}>
      <Row testID={`review-${id}`} kind={session.kind} title={session.title || GLOSSARY.newChat} eyebrow={place} age={ago(at)} note={facts?.files ? PW.files(facts.files) : undefined} detail={failed} detailTone={failed ? 'error' : undefined}
        gauge={gauge} macLine={macLineOf(session, profiles)} onPress={open} onPressIn={() => warmChat(id)}
        menu={[{ id: 'open', title: V.open, icon: 'open', onPress: open }, { id: 'good', title: PW.good, icon: 'check', onPress: good }, { id: 'archive', title: CHAT_ACTIONS.archive.label, icon: 'archive', onPress: () => act.archive(id) }]} />
    </Swipe>
  );
});

/** A working chat: what it does right now and for how long. An older Mac sends no step: "Working" and the time since the turn began. A lead says how many helpers run. */
const WorkingRow = memo(function WorkingRow({ id, helpers, place, act }: { id: string; helpers: number; place: string | undefined; act: Acts }) {
  const now = useClock(PHONE_INBOX.tickMs);
  const session = useApp((x) => x.sessions[id]);
  const profiles = useApp((x) => x.profiles);
  const gauge = useGauge(id);
  const held = useWaitsForMac(id);
  if (!session) return null;
  const since = session.activity?.since ?? session.turnStartedAt ?? session.lastEventAt;
  const step = session.activity?.step ?? (helpers > 0 ? undefined : ST.working);
  const away = () => act.putAway(id);
  return (
    <Swipe left={{ word: PUT.action, run: away }}>
      <Row testID={`chat-${id}`} kind={session.kind} title={session.title || GLOSSARY.newChat} eyebrow={place} age={elapsedText(now - since)} detailFirst detail={held ? PHONE_CHAT.copy.waiting : [helpers > 0 ? PW.helpers(helpers) : null, step].filter(Boolean).join(' \u00b7 ')} gauge={gauge} macLine={macLineOf(session, profiles)}
        onPress={() => openChat(id)} onPressIn={() => warmChat(id)} menu={[{ id: 'open', title: V.open, icon: 'open', onPress: () => openChat(id) }, { id: 'later', title: PUT.action, icon: 'later', onPress: away }]} />
    </Swipe>
  );
});

/** Everything else. Something typed there and not sent is the thing to know about a chat; then a failure. */
const EarlierRow = memo(function EarlierRow({ id, place, act }: { id: string; place: string | undefined; act: Acts }) {
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const profiles = useApp((x) => x.profiles);
  const draft = useDrafts()[id]?.trim();
  const held = useWaitsForMac(id);
  const prFails = usePrFailing(id);
  const gauge = useGauge(id);
  if (!session) return null;
  const failed = session.status === 'error' ? ST.failed : prFails ? PW.checksFailing : undefined;
  const archive = () => act.archive(id);
  return (
    <Swipe left={act.conn ? { word: CHAT_ACTIONS.archive.label, run: archive } : undefined}>
      <Row testID={`chat-${id}`} kind={session.kind} title={session.title || GLOSSARY.newChat} eyebrow={place} age={ago(session.lastEventAt)} detail={held ? PHONE_CHAT.copy.waiting : draft ? ST.draft(draft) : failed ?? statusWord(session.status) ?? undefined} detailTone={!held && !draft && failed ? 'error' : undefined}
        pinned={session.pinned} gauge={gauge} macLine={macLineOf(session, profiles)} onPress={() => openChat(id)} onPressIn={() => warmChat(id)}
        menu={[{ id: 'open', title: V.open, icon: 'open', onPress: () => openChat(id) }, { id: 'archive', title: CHAT_ACTIONS.archive.label, icon: 'archive', onPress: archive }]} />
    </Swipe>
  );
});

/** "Allow all safe (n)": only requests on rows he can see, never one behind "n more". One request has its own button. */
function AllowAll({ ids, online }: { ids: readonly string[]; online: boolean }) {
  const waiting = useApp((x) => x.waiting);
  const oneTap = useOneTap((x) => x.ids);
  const batch = safeBatchOf(ids, waiting).filter((x) => oneTap[x.requestId]);
  if (batch.length < 2) return null;
  return <TextButton align="flex-end" label={ALLOW_ALL_SAFE.copy.button(batch.length)} disabled={!online} onPress={() => { pendingAllows.pressAllowAll(batch); }} testID={APPROVAL_TEST_IDS.allowAll} />;
}

/** One project: its branch and what is not saved there, in one line under the title. */
function ProjectLine({ id }: { id: string }) {
  const { c } = useTheme();
  const card = useApp((x) => x.cards[id]);
  if (!card?.branch) return null;
  const rest = [card.dirty ? PW.changed(card.dirty) : null, card.unpushed ? PW.notPushed(card.unpushed) : null].filter(Boolean).join(' \u00b7 ');
  return (
    <View style={st.projectLine} testID="project-line">
      <T style={[TYPE.secondary, s.shrink, { color: c['ink-2'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{card.branch}</T>
      {rest ? <T style={[TYPE.secondary, TYPE.num, { color: c['ink-3'] }]} numberOfLines={1}>{`\u00b7 ${rest}`}</T> : null}
    </View>
  );
}

type Group = 'needs' | 'review' | 'working' | 'earlier';
type Item =
  | { t: 'needs'; id: string; kind: Attention['kind']; since: number; summary: string | undefined; why: string | undefined; place: string | undefined }
  | { t: 'review'; id: string; at: number; place: string | undefined }
  | { t: 'working'; id: string; helpers: number; place: string | undefined }
  | { t: 'earlier'; id: string; place: string | undefined }
  | { t: 'day'; id: string; label: string }
  | { t: 'more'; id: string; group: Group; label: string; open: boolean };
interface Part { id: Group; title: string; count: number; /** The chats of its drawn rows. */ shown: string[]; data: Item[] }
const NONE_OPEN: Readonly<Record<Group, boolean>> = { needs: false, review: false, working: false, earlier: false };

/**
 * ticket 1904: the app's root, a queue he empties: what needs him, results to judge, what runs, then everything else. With `projectId` it is the same screen for
 * one project. A group with nothing in it is not drawn; a long one shows its first rows and says how many more there are. The title, search (pull down) and the
 * ⋯ menu are the system's header (`workOptions`); without the stack (tests, some pictures) the screen draws its own. It never says "nothing needs you" about
 * lists it does not have.
 */
export function WorkScreen({ conn, native, projectId }: { conn?: Connection; /** The stack draws the header. */ native?: boolean; projectId?: string | undefined }) {
  const viewport = useProbe('viewport', 'inbox-list', 'work');
  const dock = useProbe('chrome', 'inbox-dock', PW.newChat, { strict: true });
  const dockLayer = layerIn(useContext(ProbeLayer), 'inbox-dock');
  const { c } = useTheme();
  const root = projectId === undefined;
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const note = useApp((x) => x.inboxNote);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const query = useApp((x) => (root ? x.inboxQuery : ''));
  const kind = useApp((x) => (root ? x.inboxFilter.kind : null));
  const searching = query.trim() !== '';
  const front = useApp((x) => (root ? x.route.name === 'inbox' : x.route.name === 'project'));
  const hasChats = useApp((x) => Object.values(x.sessions).some((y) => !y.archived && y.kind !== 'shell'));
  const [newIn, setNewIn] = useState(false);
  const [open, setOpen] = useState(NONE_OPEN);
  const [refreshing, setRefreshing] = useState(false);
  const [denyNote, setDenyNote] = useState<{ id: string; permissionId: string } | null>(null);
  const [denyText, setDenyText] = useState('');
  // The tab bar (on the Inbox itself) takes the home indicator's room.
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const bottomInset = root ? 0 : inset;
  const { note: undoNote, cancel, arm } = useArmedAction(PHONE_V2.undoMs);
  useWorkReads(root ? conn : undefined);
  useSilentWatch(root ? conn : undefined);
  const { lists, hold, release } = useWorkLists({ projectId, kind, query });

  // The project's branch line: read when the Mac is there, and again each time it comes back.
  useEffect(() => { if (!root && conn && online) void loadCards(conn); }, [root, conn, online]);
  useEffect(() => { if (conn) bindAllowSender((item) => sendArmedAllow(conn, item)); }, [conn]);
  // A note clears by itself, but only once the person has had it in front of them.
  useEffect(() => {
    if (!note || !front) return undefined;
    const t = setTimeout(() => useApp.setState((x) => (x.inboxNote === note ? { inboxNote: null } : {})), APPROVAL_FLOW.sentLineMs);
    return () => clearTimeout(t);
  }, [note, front]);

  const act = useMemo((): Acts => {
    const answer = (id: string, permissionId: string, message?: string): void => { if (conn) sendAnswer(conn, { sessionId: id, permissionId, decision: 'deny', message }); };
    /** Out of the list at once; the Mac hears of it when Undo is over. */
    const tidy = (id: string, words: string, say: string, run: (c: Connection) => Promise<unknown>, failed: string): void => {
      if (!conn) return;
      hideRows([id]);
      arm(words, () => {
        markSent(id);
        const mark = attentionMark(useApp.getState().attention, id);
        sendTidy(id, say, (wanted, again) => tidyFromInbox(conn, id, mark, () => run(conn), wanted, again), failed);
      });
    };
    return {
      conn,
      allow: (id, p, step) => {
        if (step === 'undo') { pendingAllows.pressAllow(p.id, id); return; }
        if (step !== 'send' || !conn) return;
        allowSentHaptic();
        // `p` = the request as he saw it: one that reads differently by now, or is held or serious, is not allowed.
        sendAnswer(conn, { sessionId: id, permissionId: p.id, decision: 'allow' }, (now) => swipeApprovable(now) && asked(now) === asked(p));
      },
      // Nothing is sent until the Undo time is up. An Allow of the same request still counting down is taken back.
      deny: (id, p) => { pendingAllows.undo(p.id); arm(V.undoDeny, () => answer(id, p.id), { key: p.id, chatId: id }); },
      denyNote: (id, p) => { setDenyText(''); setDenyNote({ id, permissionId: p.id }); },
      // Like Deny: nothing is sent until the Undo time is up, and only while the request still asks what he saw.
      choose: (id, p, question, label) => {
        arm(PW.answerAsk(label), () => { if (conn) sendAnswer(conn, { sessionId: id, permissionId: p.id, decision: 'allow', answers: { [question]: label } }, (now) => asked(now) === asked(p)); }, { key: p.id, chatId: id });
      },
      check: (id) => {
        hushSilent(id);
        const r = sendMessage(id, { text: STALL.checkMessage });
        if (!r.ok && r.message) useApp.setState({ inboxNote: r.message });
      },
      stop: (id) => { conn?.call('session.interrupt', { id }).then(() => hushSilent(id), () => useApp.setState({ inboxNote: STALL.failed })); },
      // Ticket 1382: Continue on a chat a restart cut off (the Mac sends its one restart note; nothing is answered for you).
      carryOn: (id) => {
        if (!conn) return;
        useApp.setState({ inboxNote: null });
        conn.call('session.continueAfterRestart', { id }).catch(() => useApp.setState({ inboxNote: PHONE_WEB.copy.needs.restartFailed }));
      },
      putAway: (id) => tidy(id, PUT.undo, 'later', (k) => laterFromInbox(k, id), PUT.failed),
      archive: (id) => tidy(id, I.undoArchive, 'archive', async (k) => { upsertSession(await k.call('session.archive', { id })); }, V.archiveFailed),
      // A chat that finished again meanwhile has a new result: that one is not judged. Without the Mac nothing is marked, and it says so.
      good: (ids) => {
        if (useApp.getState().conn !== 'online') { useApp.setState({ inboxNote: I.offlineTitle }); return; }
        hideRows(ids);
        arm(PW.cleared(ids.length), () => { for (const id of ids) if (sameAsSwiped(id)) reviewed(conn ?? null, id); showRows(ids); });
      },
    };
  }, [conn, arm]);

  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await Promise.all([loadHome(conn).catch(() => undefined), root ? undefined : loadCards(conn)]);
    setRefreshing(false);
  };
  const pairAgain = () => { if (origin) void unpairMac(origin); };

  const parts = useMemo((): Part[] => {
    const now = Date.now();
    const at = (id: string): string | undefined => placeOf(projects, id, !root);
    const cap = <T,>(group: Group, rows: T[]): T[] => (searching ? (group === 'earlier' ? rows.slice(0, PHONE_WORK.found) : rows) : open[group] ? rows : rows.slice(0, PHONE_WORK.rows[group]));
    const part = <T,>(id: Group, title: string, rows: T[], item: (r: T) => Item): Part => {
      const drawn = cap(id, rows).map(item);
      const more = rows.length - PHONE_WORK.rows[id];
      const fold: Item[] = searching || more <= 0 ? [] : [{ t: 'more', id: `more-${id}`, group: id, open: open[id], label: open[id] ? PW.fewer : id === 'earlier' ? PW.seeAllOf(rows.length) : PW.more(more) }];
      return { id, title, count: rows.length, shown: drawn.map((x) => x.id), data: [...drawn, ...fold] };
    };
    const earlier = part('earlier', PW.earlier, lists.earlier, (x): Item => ({ t: 'earlier', id: x.id, place: at(x.projectId) }));
    // The whole list is long: a small line says where each day starts.
    if (open.earlier && !searching) {
      let was = '';
      const by = new Map(lists.earlier.map((x) => [x.id, x.pinned ? PW.pinned : PW.days[dayOf(x.lastEventAt, now)]]));
      earlier.data = earlier.data.flatMap((x): Item[] => { const label = by.get(x.id); if (x.t !== 'earlier' || !label || label === was) return [x]; was = label; return [{ t: 'day', id: `day-${label}`, label }, x]; });
    }
    return [
      part('needs', PW.needs, lists.needs, (r): Item => ({ t: 'needs', id: r.session.id, kind: r.item.kind, since: r.item.since, summary: r.item.summary ?? undefined, why: r.why, place: at(r.session.projectId) })),
      part('review', PW.review, lists.review, (r): Item => ({ t: 'review', id: r.session.id, at: r.at, place: at(r.projectId) })),
      part('working', PW.working, lists.working, (r): Item => ({ t: 'working', id: r.session.id, helpers: r.helpers, place: at(r.projectId) })),
      earlier,
    ].filter((x) => x.data.length > 0);
  }, [lists, projects, root, open, searching]);

  // IDX-1256: a row that leaves (or arrives) moves the list in about 200 ms instead of jumping. Reduce Motion: no animation.
  const reduce = useReduceMotion();
  const drawn = searching ? '' : parts.map((x) => x.shown.join(',')).join('|');
  const was = useRef(drawn);
  if (was.current !== drawn) {
    was.current = drawn;
    if (!reduce && !searching) LayoutAnimation.configureNext(LayoutAnimation.create(LIST_MS, LayoutAnimation.Types.easeOut, LayoutAnimation.Properties.opacity));
  }
  const [down, setDown] = useState(false);
  const rest = useRef<number | null>(null);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    rest.current ??= y;
    const next = y - Math.min(rest.current, 0) > DOWN_PT;
    setDown((cur) => (cur === next ? cur : next));
  }, []);

  const renderItem = useCallback(({ item }: { item: Item }) => {
    switch (item.t) {
      case 'needs': return <NeedRow id={item.id} kind={item.kind} since={item.since} summary={item.summary} why={item.why} place={item.place} online={online} act={act} />;
      case 'review': return <ReviewRowView id={item.id} at={item.at} place={item.place} act={act} />;
      case 'working': return <WorkingRow id={item.id} helpers={item.helpers} place={item.place} act={act} />;
      case 'earlier': return <EarlierRow id={item.id} place={item.place} act={act} />;
      case 'day': return <T style={[TYPE.meta, st.day, { color: c['ink-3'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>{item.label}</T>;
      case 'more': return <View style={st.more}><TextButton label={item.label} expanded={item.open} onPress={() => setOpen((o) => ({ ...o, [item.group]: !o[item.group] }))} testID={`work-more-${item.group}`} /></View>;
    }
  }, [online, act, c]);
  const first = parts[0]?.id;
  const heading = (part: Part) => (
    <View style={[st.sectionHead, part.id === first ? null : st.sectionNext]} testID={`work-${part.id}`}>
      <T style={[TYPE.section, st.sectionTitle, { color: part.id === 'needs' ? c['attn-text'] : c['ink-2'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
        {part.title}<T style={[TYPE.section, TYPE.num, { color: c['ink-3'] }]}>{`  ${part.count}`}</T>
      </T>
      {part.id === 'needs' ? <AllowAll ids={part.shown} online={online} /> : null}
      {part.id === 'review' && part.count > 1 && !searching ? <TextButton align="flex-end" label={PW.clearAll} onPress={() => act.good(lists.review.map((r) => r.session.id))} testID="work-review-clear" /> : null}
    </View>
  );

  const project = root ? undefined : projects.find((p) => p.id === projectId);
  const total = parts.length + lists.putAway.length;
  const narrowed = searching || !!kind;
  // A first-time person (the Mac answered and has no chats at all, archived ones aside): a welcome with New chat in the middle, and no field at the foot.
  const firstRun = root && loaded && online && !hasChats && !narrowed;
  // Nothing to answer, judge or follow: said once, in a line.
  const calm = parts.every((x) => x.id === 'earlier');
  const top = (
    <>
      {root ? <MacLine /> : <ProjectLine id={projectId} />}
      {native || !root ? null : <View style={st.searchRow}><SearchField value={query} onChange={(t) => useApp.setState({ inboxQuery: t })} placeholder={V.search.placeholder} testID="inbox-search-field" /></View>}
      {kind ? (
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
        : !root && !project ? <EmptyState icon="folder" title={V.projects.empty} testID="project-missing" />
          : firstRun ? <EmptyState icon="compose" title={I.welcomeTitle} hint={I.welcomeHint} actionLabel={I.compose} onAction={() => openNewChat()} testID="inbox-welcome" />
            : total === 0 && narrowed && online ? <EmptyState title={PHONE_REMOTE.native.copy.emptyTitle} hint={PHONE_REMOTE.native.copy.emptyHint} testID="inbox-empty" />
              // Offline it is only true as of the saved lists, so it says when.
              : total === 0 && online ? <EmptyState icon="check" title={root ? PW.allClear : V.projects.noChats} {...(root ? { hint: PW.allClearBody } : {})} testID="needs-you-empty" />
                : root && calm && !narrowed && online ? <View style={st.calm} testID="needs-you-empty"><Icon name="check" color={c['ink-3']} size={SPACE.lg} /><T style={[TYPE.secondary, { color: c['ink-2'] }]}>{PW.allClear}</T></View>
                : parts[0]?.id !== 'needs' && !narrowed && !online && homeAt !== null ? <T style={[TYPE.secondary, st.quiet, { color: c['ink-2'] }]} testID="needs-you-empty">{I.nothingNeededAt(clock(homeAt))}</T> : null}
    </>
  );
  const foot = (
    <>
      {loaded && !firstRun ? <PutAwayFold items={lists.putAway} conn={conn} online={online} profiles={profiles} projectName={(p) => (p ? placeOf(projects, p.id, !root) : undefined)} /> : null}
      {searching ? <MessageHits conn={conn} query={query} /> : null}
    </>
  );

  // The field names the project the new chat starts in: this one, or the one New chat was last started with.
  const recent = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `front`: back from New chat, where the last project may have changed
  const target = useMemo(() => (root ? recent.find((p) => p.id === newChatPrefs().projectId) : project?.quick ? undefined : project), [root, recent, project, front]);
  const into = root || !target ? {} : { projectId: target.id };
  const newInItems: MenuItem[] = recent.slice(0, NEW_IN_MAX).map((p) => ({ id: p.id, title: SIDEBAR_NAV.copy.newChatNamed(p.name), icon: 'folder' as const, testID: `new-in-${p.id}`, onPress: () => openNewChat({ projectId: p.id }) }));
  const holdMenu = root && newInItems.length > 0;
  const showBar = !firstRun && state !== 'unpaired' && (root || project !== undefined);
  // The band's real height (field, its padding, the home indicator), measured; before the first layout, the same sum worked out.
  const [dockH, setDockH] = useState<number | null>(null);
  const bandH = showBar ? dockH ?? SPACE.sm + BAR_H + Math.max(bottomInset, SPACE.md) : 0;
  // The list ends a full fade plus a gap above the band, so its last row always scrolls fully clear of it.
  // The system header insets the list for the home indicator itself.
  const listEnd = (showBar ? bandH + FADE_H + SPACE.lg : SPACE.lg + bottomInset) - (native ? bottomInset : 0);
  const name = project?.quick ? GLOSSARY.chats : project?.name ?? '';
  return (
    <Screen testID={root ? 'screen-inbox' : 'screen-project'} edges={native ? ['left', 'right'] : ['top', 'left', 'right']}>
      <View style={s.grow}>
      {native ? null : root ? (
        <View style={st.head}>
          <T style={[TYPE.title, s.grow, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE} testID="inbox-title">{PW.title}</T>
          <WorkMoreButton />
        </View>
      ) : <NavBar title={name} onBack={back} backLabel={A.back} />}
      <SectionList<Item, Part> ref={viewport as never} style={s.grow} testID="inbox-list" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentInsetAdjustmentBehavior="automatic"
        sections={loaded && !firstRun ? parts : []} keyExtractor={(item) => `${item.t}-${item.id}`} renderItem={renderItem} renderSectionHeader={({ section }) => heading(section)}
        stickySectionHeadersEnabled={false} ListHeaderComponent={top} ListFooterComponent={foot}
        contentContainerStyle={[st.list, firstRun ? st.listFirst : null, { paddingBottom: listEnd }]}
        // Nothing moves under his finger: news is taken in once it has left the list.
        onTouchStart={hold} onTouchEnd={release} onTouchCancel={release} onScrollBeginDrag={hold} onScrollEndDrag={release} onMomentumScrollBegin={hold} onMomentumScrollEnd={release}
        onScroll={onScroll} scrollEventThrottle={32} {...(down ? { maintainVisibleContentPosition: KEEP_PLACE } : {})}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
      {/* The toasts float over the list, just above the New chat field, so a row never jumps while one is up. */}
      <View style={[st.toasts, { bottom: (showBar ? bandH : bottomInset) + SPACE.sm }]} pointerEvents="box-none">
        <PendingAllowToast />
        <Toast variant="error" note={note} testID="inbox-note" />
        <UndoToast note={undoNote} onUndo={() => { cancel(); undoHidden(); }} testID="inbox-undo" />
      </View>
      {showBar ? (
        // The foot of the page, in the thumb zone: it looks like the message box and opens New chat with the keyboard up; the mic opens it recording.
        <View ref={dock} onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); setDockH((cur) => (cur === h ? cur : h)); }}
          style={[st.dock, { paddingBottom: Math.max(bottomInset, SPACE.md), backgroundColor: c.background }]} pointerEvents="box-none" testID="inbox-dock">
          {/* A soft fade above the band (the page colour, steps of rising opacity; no gradient module): a row passing under it fades out instead of being sliced. */}
          <View style={st.fade} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="inbox-dock-fade">
            {FADE_STEPS.map((o) => <View key={o} style={[st.fadeStep, { backgroundColor: c.background, opacity: o }]} />)}
          </View>
          <ProbeLayer.Provider value={dockLayer}>
            <View style={[st.bar, { backgroundColor: c.card, borderColor: c.separator }]}>
              <Press onPress={() => openNewChat(into)} onLongPress={holdMenu ? () => setNewIn(true) : undefined} delayLongPress={350} testID="new-chat" label={target ? PW.newChatIn(target.name) : PW.newChat} hint={holdMenu ? I.newChatHint : undefined} hitSlop={0} style={st.barPress}>
                <T style={[TYPE.body, { color: c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{target ? PW.newChatIn(target.name) : PW.newChat}</T>
              </Press>
              <Press onPress={() => openNewChat({ ...into, record: true })} testID="new-chat-voice" label={PW.speak} hitSlop={0} style={st.mic}>
                <Icon name="mic" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
              </Press>
            </View>
          </ProbeLayer.Provider>
        </View>
      ) : null}
      </View>
      {root ? <TabBar on="inbox" /> : null}
      <MenuSheet visible={newIn} onClose={() => setNewIn(false)} testID="new-in-sheet" title={I.newChatIn} items={newInItems} />
      <Sheet visible={!!denyNote} hug onClose={() => setDenyNote(null)} testID={APPROVAL_TEST_IDS.denyNote}>
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{APPROVAL_FLOW.copy.denyNote}</T>
        <Textarea value={denyText} onChangeText={setDenyText} placeholder={APPROVAL_FLOW.copy.denyNote} accessibilityLabel={APPROVAL_FLOW.copy.denyNote} testID="deny-note-field" />
        <Button size="big" variant="primary" label={B.deny} onPress={() => {
          const row = denyNote;
          setDenyNote(null);
          if (row && conn) { denyHaptic(); sendAnswer(conn, { sessionId: row.id, permissionId: row.permissionId, decision: 'deny', message: denyNoteMessage(denyText) }); }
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
  projectLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  /** The New chat field's band at the foot, in the page colour: the list ends above it (its bottom padding), so no row hides under it. */
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm },
  fade: { position: 'absolute', left: 0, right: 0, top: -FADE_H, height: FADE_H },
  fadeStep: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: BAR_H, borderRadius: RADIUS.composer, borderWidth: HAIRLINE, paddingRight: SPACE.xs },
  barPress: { flex: 1, minHeight: BAR_H, justifyContent: 'center', paddingLeft: SPACE.lg + SPACE.xs },
  mic: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  /** The first-run welcome, a clear step under the title. Not centred: the system counts the title's own room in the list's height, and the middle of that is too low. */
  listFirst: { flexGrow: 0, paddingTop: SPACE.xxl * 3 },
  searchRow: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  filtered: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg },
  list: { flexGrow: 1 },
  calm: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.lg },
  quiet: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  /** At the largest text the action takes a line of its own; the title is never squeezed. */
  sectionTitle: { flexGrow: 1, flexShrink: 0 },
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.lg },
  sectionNext: { marginTop: SPACE.md },
  day: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.xs },
  more: { paddingHorizontal: SPACE.lg },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
  toasts: { position: 'absolute', left: 0, right: 0 },
  measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  /** The next steps of a waiting row: on the right, wrapping at large text. */
  acts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.sm },
  action: { minWidth: ACTION_W, paddingHorizontal: SPACE.lg },
});
