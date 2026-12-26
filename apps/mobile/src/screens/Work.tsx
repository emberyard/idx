import type { LimitBar } from '@idx/protocol/limit-view';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { LayoutAnimation, RefreshControl, SectionList, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import { allowStep, allowWordFor, APPROVAL_TEST_IDS, chatLimitGauge, commandClippedOnCard, commandCutByLayout, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, lowRiskBatch, needsSwipeLeft, phoneShip, questionsOf, requestDetail, riskKind, safeBatchOf as coreSafeBatchOf, rpcReason, stackAnswers, swipeApprovable, titleOverLoss, unbrokenWords, chatLimitView, type Connection } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, RESTART_RESUME, WORDS } from '@idx/protocol/config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { requestReason } from '@idx/protocol/approval-tier';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { Attention, Permission, Project } from '@idx/protocol/schemas';
import { CARD_RAIL, PHONE_GRID } from '@idx/tokens';
import { openAnswer, useAnswer } from '../answer';
import { warmChat } from '../chatLoad';
import { pairAgain } from '../cache';
import { cardTitle, kindInk, kindWord, Place, tierOf, type CardKind } from '../chat/Approval';
import { useStillReading } from '../chat/stillReading';
import { comesBack, keepRemoved, noRoomFor } from '../chat/attach';
import { removeOutgoing, retryOutgoing, sendQueue, useWaitsForMac } from '../sender';
import { allowSentHaptic } from '../haptic';
import { asked, loadHome } from '../net';
import { macLineOf } from '../macOnly';
import { NewChatDock, useDockRoom } from '../NewChatDock';
import { FirstRun } from './FirstRun';
import { HeadButton, RootTitle } from '../RootHead';
import { useProbe } from '../probe';
import { openReview, reviewed } from '../review';
import { bindAllowSender, PendingAllowToast, pendingAllows, sendAnswer, sendArmedAllow, UndoToast } from '../safeAllow';
import { useNoteFades, useTidy } from '../chatTidy';
import { Swipe } from '../Swipe';
import { usePr } from '../ship';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useShotSheet } from '../shotFixture';
import { go, useApp, useMacAway } from '../store';
import { CHROME_SCALE, HIT, MAX_SCALE, MOTION, RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Screen, clock, failReason, s, useLate } from '../ui';
import { drawnCommand, hideRows, putLast, rowAge, sameAsSwiped, showRows, undoHidden, useClock, useResultFacts, useWorkLists, useWorkReads } from '../workList';
import { Button, HeldMenu, Icon, limitTone, limitWords, Loader, MacCard, menuAccess, Meter, Press, Rail, Row, Sheet, Skeleton, T, TextButton, Toast, type MenuItem, type RailColor } from '../kit';
import { heldOnly } from '../kit/ContextMenu';

const A = PHONE_REMOTE.app;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
const MC = PHONE_NATIVE.mac;
const PW = PHONE_WORK.copy;
const B = PHONE_WORDS.buttons;
const LATER = PHONE_WORDS.later;
const STALL = WORK_COLUMN.copy.stall;
/** The most lines of a command a card draws; a longer one is read whole on the sheet before it can be allowed (`rowAllow`). */
const ROW_COMMAND_LINES = PHONE_INBOX.commandLines;
/** The most lines of a question or an error on its Inbox card; the whole of it is one tap away. */
const ROW_WORDS_LINES = 4;
const ST = PHONE_INBOX.state;
/** Scrolled this far down, rows that arrive above do not push what he reads. */
const DOWN_PT = SPACE.xxl;
const KEEP_PLACE = { minIndexForVisible: 0 } as const;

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
export type RowAllow = 'undo' | 'send' | 'review' | null;
export function rowAllow(p: Permission | undefined, measured: number | null | undefined): RowAllow {
  if (!p || needsSwipeLeft(p) === null) return null;
  const tier = p.held ? 'high' : tierOf(p);
  if (tier === 'high') return 'review';
  const action = cardAction(false, p, ROW_COMMAND_LINES, measured);
  if (action.kind === 'checking') return null;
  // A command the row cuts off (or has not measured yet) is read whole first, whatever its tier.
  return allowStep(tier, action.kind === 'allow');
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
 * The cards on the screen now, the requests whose row offers Allow behind Undo, and of those the ones that have been on the screen. "Allow all safe"
 * takes only a request in both of the last two: never a command he could not have read. The list draws far below the fold, so drawn is not seen.
 */
const useCards = create<{ inView: ReadonlySet<string>; offers: Readonly<Record<string, true>>; seen: Readonly<Record<string, true>>; /** The height a card can be read in; 0 = not known yet. */ room: number }>(() => ({ inView: new Set(), offers: {}, seen: {}, room: 0 }));
function useOffersAllow(requestId: string | undefined, onScreen: boolean): void {
  useEffect(() => {
    if (!requestId) return undefined;
    useCards.setState((x) => ({ offers: { ...x.offers, [requestId]: true } }));
    return () => useCards.setState((x) => { const { [requestId]: _gone, ...offers } = x.offers; return { offers }; });
  }, [requestId]);
  useEffect(() => {
    if (requestId && onScreen) useCards.setState((x) => ({ seen: { ...x.seen, [requestId]: true } }));
  }, [requestId, onScreen]);
}
/**
 * Which cards are on the screen: the whole of the card, between the top of the list and the top of the dock (the list runs under the dock, so the list's own
 * count of what is visible would take a card behind it), and for a moment: one flung past is not read. A card whose place is not known does not count.
 */
export function cardsInView() {
  const places = new Map<string, { y: number; height: number }>();
  const since = new Map<string, number>();
  let top = 0;
  let room = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const look = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    const now = Date.now();
    for (const [id, p] of places) {
      if (p.height > 0 && p.y >= top && p.y + p.height <= top + room) { if (!since.has(id)) since.set(id, now); } else since.delete(id);
    }
    for (const id of since.keys()) if (!places.has(id)) since.delete(id);
    const inView = [...since].filter(([, at]) => now - at >= PHONE_INBOX.seenAfterMs).map(([id]) => id);
    const was = useCards.getState().inView;
    if (inView.length !== was.size || inView.some((id) => !was.has(id))) useCards.setState({ inView: new Set(inView) });
    const next = [...since.values()].filter((at) => now - at < PHONE_INBOX.seenAfterMs);
    if (next.length > 0) timer = setTimeout(look, Math.min(...next) + PHONE_INBOX.seenAfterMs - now);
  };
  return {
    /** `y` = how far the list is scrolled. */
    scrolled: (y: number): void => { top = y; look(); },
    /** The height a card can be read in: the list's, less what the dock covers. */
    sized: (height: number): void => { room = height; if (useCards.getState().room !== height) useCards.setState({ room: height }); look(); },
    placed: (id: string, place: { y: number; height: number } | null): void => { if (place) places.set(id, place); else places.delete(id); look(); },
    stop: (): void => { if (timer) clearTimeout(timer); timer = null; since.clear(); useCards.setState({ inView: new Set() }); },
  };
}
const InView = createContext<ReturnType<typeof cardsInView> | null>(null);
interface CellProps extends ViewProps { item?: unknown }
/** One cell of the list. A request's cell says where it stands in the list, and that it is gone. */
function Cell({ item, onLayout, children, style, onFocusCapture }: CellProps) {
  const view = useContext(InView);
  const card = item as Partial<Item> | undefined;
  const id = card?.t === 'needs' ? card.id : undefined;
  useEffect(() => () => { if (id) view?.placed(id, null); }, [view, id]);
  return <View style={style} onFocusCapture={onFocusCapture} onLayout={(e) => { onLayout?.(e); if (id) view?.placed(id, e.nativeEvent.layout); }}>{children}</View>;
}

/** What the rows can do. One object per connection, so a row is only drawn again when its own chat changed. */
interface Acts {
  conn: Connection | undefined;
  allow: (id: string, p: Permission, step: Exclude<RowAllow, null>) => void;
  deny: (id: string, p: Permission) => void;
  /** A question's option, tapped on its row. */
  choose: (id: string, p: Permission, question: string, label: string) => void;
  carryOn: (id: string) => void;
  later: (id: string) => void;
  archive: (id: string) => void;
  good: (ids: readonly string[]) => void;
}

const openChat = (id: string): void => go({ name: 'chat', id });
/** The project a row names: none for a chat without one. */
const placeOf = (projects: readonly Project[], projectId: string): string | undefined => { const p = projects.find((x) => x.id === projectId); return p && !p.quick ? p.name : undefined; };
/** An account near or at its limit shows on the row (IDX-1529: the limit of that chat's own account and model), with the window it is. */
function useGauge(id: string): { name: string; bar: LimitBar } | undefined {
  const usage = useApp((x) => x.accountUsage);
  const profileId = useApp((x) => x.sessions[id]?.profileId);
  const model = useApp((x) => x.sessions[id]?.model);
  return useMemo(() => {
    const now = Date.now();
    const bar = chatLimitGauge({ profileId, model }, usage, now);
    const window = bar ? chatLimitView({ profileId, model }, usage, now)?.tightest : undefined;
    return bar && window ? { name: window.short, bar } : undefined;
  }, [usage, profileId, model]);
}
/** "Week 19% left" and its short bar, on a line of its own under a row. */
function Gauge({ g, testID }: { g: { name: string; bar: LimitBar }; testID: string }) {
  const { c } = useTheme();
  const away = useMacAway();
  return (
    <View style={st.gauge} accessible accessibilityLabel={`${g.name} ${limitWords(g.bar)}`} testID={testID}>
      <T style={[TYPE.meta, TYPE.num, { color: limitTone(c, g.bar.state, away).text }]}>{PHONE_CHAT.copy.limitChip(g.name, g.bar.figure, g.bar.state === 'reached')}</T>
      <Meter bar={g.bar} label={g.name} chip />
    </View>
  );
}

/** The command in its box: whole, each step of a chain on its own line. Read out as the command itself. */
function Command({ text, drawn, lines, testID }: { text: string; drawn: string; lines?: number; testID: string }) {
  const { c } = useTheme();
  return <T style={[TYPE.code, { color: c.foreground }]} numberOfLines={lines} cutOk={lines !== undefined} accessibilityLabel={text} testID={testID}>{unbrokenWords(drawn)}</T>;
}

/**
 * A chat that waits on him, as a card: the risk (or what it is) in words and since when, what it asks, which chat, what it loses, the whole command,
 * and under them the next steps: Deny and Allow (only when the whole command is on the card; Low behind Undo, Medium after a second step), the options
 * of a short question, Send for a message that did not go, else Review or Answer. A tap anywhere above the buttons opens the whole of it.
 * Swipe right: Skip, which moves it to the end of the group. Deny is a button and in the long-press menu, never a swipe (ticket 2010).
 */
const NeedRow = memo(function NeedRow({ id, kind, since, summary, why, place, online, act }: { id: string; kind: Attention['kind']; since: number; summary: string | undefined; why: string | undefined; place: string | undefined; online: boolean; act: Acts }) {
  const { c } = useTheme();
  const { fontScale, width: screen } = useWindowDimensions();
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const p = useApp((x) => x.waiting[id]);
  const unsent = useSyncExternalStore(sendQueue.subscribe, () => (why === 'send' ? sendQueue.items().find((m) => m.chatId === id && m.state === 'failed') : undefined));
  const pr = usePr(id).pr;
  const [measured, setMeasured] = useState<{ text: string; lines: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [full, setFull] = useState<{ key: string; height: number } | null>(null);
  const room = useCards((x) => x.room);
  const error = kind === 'error';
  // A message not sent has no request: nothing is read and nothing is answered for it.
  const stalled = why === 'send';
  const risk = error || stalled ? null : riskKind(p);
  const command = !error && !stalled && p && risk !== 'question' && risk !== 'plan' ? requestDetail(p.input) ?? p.description ?? null : null;
  const drawn = command === null ? null : drawnCommand(command);
  const step = error || stalled ? null : rowAllow(p, command === null ? undefined : measured?.text === drawn ? measured.lines : null);
  // On the screen = in the list's viewport, with the Inbox in front and no sheet over it.
  const inView = useCards((x) => x.inView.has(id));
  const inboxFront = useApp((x) => x.route.name === 'inbox');
  const sheetShut = useAnswer((x) => x.chatId === null);
  const onScreen = inView && inboxFront && sheetShut;
  useOffersAllow(step === 'undo' ? p?.id : undefined, onScreen);
  // Ticket 1994: a question answered from its row is open on the phone only while its card is on the screen.
  useStillReading(act.conn, id, online && !error && !stalled && onScreen && rowChoices(p) !== null);
  const title = session?.title || GLOSSARY.newChat;
  if (!session) return null;
  // Review K-12: an open approval or question is the action; Continue is not offered then.
  const restart = why === 'restart' && !p ? session.restartInterrupt : undefined;
  const question = risk === 'question' && p ? (p.elicitation ? ND.form : questionsOf(p.input)[0]?.question ?? ND.question) : null;
  // A terminal chat stopped at a prompt on the Mac: no request is stored for it, so there is nothing to read here or to answer.
  const terminal = !stalled && !p && !!session.handoff?.terminalId && (kind === 'permission' || kind === 'question');
  // A finished chat whose pull request checks fail: there is nothing to answer, the chat is where it is read.
  const checks = why === 'checks';
  const what = stalled ? (unsent?.text ? `\u201c${unsent.text}\u201d` : STALL.unsent)
    : checks ? (pr ? WORDS.inbox.checksFail(pr.number) : ND.extra.checks) : terminal ? WORDS.inbox.terminal : restart ? (restart.held ? RESTART_RESUME.copy.held[restart.held] : WORDS.inbox.cutOffBy)
      : error ? failReason(summary ?? session.lastError) ?? PHONE_WORDS.state.failed : question ?? (risk === 'plan' ? ND.plan : p ? cardTitle(p) : summary ?? A.waiting);
  const allow = step === 'undo' || step === 'send';
  // Ticket 2020: the risk (or Question, Plan) in words on every card that holds a request. Not read yet = no word, never "Low".
  const asks: CardKind | null = error || stalled || !p ? null : risk === 'question' || risk === 'plan' ? risk : p.held ? 'high' : tierOf(p);
  const head: { word: string | null; ink: string; rail: RailColor } = asks
    ? { word: kindWord(asks), ink: kindInk(c, asks).text, rail: asks === 'question' ? CARD_RAIL.ask : CARD_RAIL[asks] }
    : stalled ? { word: WORDS.held.notSent, ink: c['attn-text'], rail: CARD_RAIL.unsent }
      : checks ? { word: PHONE_INBOX.label.checks, ink: c['danger-text'], rail: CARD_RAIL.checks }
        : error ? { word: WORDS.state.failed, ink: c['danger-text'], rail: CARD_RAIL.failed }
          : { word: terminal ? PHONE_INBOX.label.terminal : restart ? PHONE_INBOX.label.cutOff : null, ink: c['attn-text'], rail: CARD_RAIL.ask };
  // What is lost, from the Mac's own sentence. A low risk loses nothing worth a line.
  const loses = stalled ? (unsent?.error ? rpcReason(unsent.error).text : null)
    : asks === 'medium' || asks === 'high' ? (p!.held ? p!.held.reason : requestReason(p!)) : null;
  // Nothing to answer on a sheet: the chat itself is where it is read.
  const answers = !stalled && !terminal && !checks;
  const open = () => { if (answers) openAnswer(id); else openChat(id); };
  const reading = online && !stalled && !p && !terminal && kind === 'permission';
  /** A plain tool request may be denied from the list; a question or a plan is answered on its sheet. */
  const deniable = !error && !stalled && needsSwipeLeft(p) === 'deny' ? p : undefined;
  const choices = !error && !stalled ? rowChoices(p) : null;
  const word = question ? B.answer : error || !answers ? ND.open : B.review;
  const menu: MenuItem[] = [
    { id: 'open', title: V.openChat, icon: 'open', onPress: () => openChat(id) },
    { id: 'last', title: PW.bar.later, icon: 'skip', onPress: () => putLast(id, since) },
    ...(deniable && online ? [{ id: 'deny', title: B.deny, icon: 'close' as const, onPress: () => act.deny(id, deniable) }, { id: 'deny-note', title: PHONE_WORK.copy.answer.instead, icon: 'rename' as const, onPress: () => { pendingAllows.undo(deniable.id); openAnswer(id, true); } }] : []),
  ];
  // The command stands in a box of its own, set apart from the words about it. A high risk is allowed only from Review, which shows all of it: where
  // its row, measured with the command, would not leave Deny and Review on the screen, it goes without, as its card in the chat does.
  const well = (inner: React.ReactNode) => <View style={[st.command, { backgroundColor: c.background }]}><View>{inner}</View></View>;
  const key = [id, drawn, what, loses, fontScale, screen].join('\n');
  const reviewed = asks === 'high' && room > 0 && full?.key === key && full.height > room * PHONE_CHAT.request.largeShare;
  const box = reviewed ? null : command !== null && drawn !== null ? well(
    <>
      <Command text={command} drawn={drawn} lines={ROW_COMMAND_LINES} testID={`row-command-${id}`} />
      {/* The same text with no line limit, only to read how many lines it needs at this width and text size. */}
      <T style={[TYPE.code, st.measure]} cutOk accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`row-measure-${id}`}
        onTextLayout={(e) => { const lines = e.nativeEvent.lines.length; setMeasured((cur) => (cur?.text === drawn && cur.lines === lines ? cur : { text: drawn, lines })); }}>{unbrokenWords(drawn)}</T>
    </>
  // The line is kept free while the request is read, so the card does not grow under his thumb.
  ) : reading ? well(<T style={[TYPE.code, { color: c['well-muted'] }]}>{ND.checking}</T>) : null;
  type Step = { testID: string; label: string; run: () => void; primary?: boolean; off?: boolean; spoken?: string };
  const steps: Step[] = stalled && unsent ? [
    { testID: `row-discard-${id}`, label: comesBack(unsent) ? PHONE_CONNECTION.sending.copy.toBox : STALL.discard, run: () => {
      const full = noRoomFor(id, unsent);
      if (full) { useApp.setState({ inboxNote: full }); return; }
      const m = removeOutgoing(unsent.clientId);
      if (m) keepRemoved(id, m);
    } },
    { testID: `row-open-${id}`, label: STALL.edit, run: open },
    // The same message under the same id: the Mac answers a repeat with the one it has.
    { testID: `row-send-${id}`, label: STALL.send, run: () => retryOutgoing(unsent.clientId), primary: true },
  ] : restart ? [{ testID: `row-continue-${id}`, label: PHONE_WEB.copy.needs.restartContinue, run: () => act.carryOn(id), primary: true, off: !online }]
    : choices && p ? choices.labels.map((label, i): Step => ({ testID: `row-choice-${i}-${id}`, label, run: () => act.choose(id, p, choices.question, label), spoken: PW.answerAsk(label), off: !online }))
      : [
        ...(deniable ? [{ testID: `row-deny-${id}`, label: B.deny, run: () => act.deny(id, deniable), spoken: `${B.deny}: ${what}`, off: !online }] : []),
        ...(allow && p ? [{ testID: `row-allow-${id}`, label: allowWordFor(what), run: () => act.allow(id, p, step), primary: true, off: !online, spoken: `${allowWordFor(what)}: ${what}` }]
          : reading ? [] : [{ testID: `row-open-${id}`, label: word, run: open, off: !online && answers && !error }]),
      ];
  // Three side by side stand closer and narrower, so each word keeps one line.
  const tight = steps.length > 2 && !choices;
  const gap = tight ? SPACE.sm : SPACE.md;
  // One under the other: a question's options, and words that would not fit side by side at this width and text size.
  // Side by side each takes the same share, so each share must hold the longest word.
  const longest = steps.reduce((x, y) => (y.label.length > x.length ? y.label : x), '');
  const stacked = !!choices || stackAnswers({ width, labels: steps.map(() => longest), fontScale: Math.min(fontScale, MAX_SCALE), gap, pad: tight ? SPACE.sm : SPACE.md });
  const shown = steps.map((o) => (
    <Button key={o.testID} {...(o.primary ? { variant: 'primary' as const } : {})} label={o.label} disabled={o.off ?? false} onPress={o.run} testID={o.testID} {...(stacked ? {} : { style: tight ? st.actionTight : st.action })} accessibilityLabel={o.spoken ?? `${o.label}: ${title}`} />
  ));
  const large = fontScale >= PHONE_INBOX.stackScale;
  const age = rowAge(since);
  return (
    <Swipe right={{ word: PW.bar.later, run: () => putLast(id, since) }}>
      <View style={[st.card, { backgroundColor: c.raised }]} onLayout={(e) => { const height = e.nativeEvent.layout.height; if (!reviewed && asks === 'high') setFull((cur) => (cur?.key === key && cur.height === height ? cur : { key, height })); }}>
        <Press label={[title, head.word, what, loses, command, place, age].filter(Boolean).join(', ')} {...menuAccess(menu)} onLongPress={heldOnly} onPress={open} testID={`needs-${id}`} style={st.cardOpen}>
          <View style={large ? st.cardTopStack : st.cardTop}>
            <T style={[TYPE.metaStrong, st.shrink, { color: head.ink }]} {...(asks ? { testID: `row-risk-${id}` } : {})}>{head.word ?? ''}</T>
            <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{age}</T>
          </View>
          {/* A request's own title stays whole; a question's, a message's or an error's words can run to pages and would push the other requests away. */}
          <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} numberOfLines={error || stalled || question ? ROW_WORDS_LINES : undefined} cutOk={error || stalled || !!question}>{(loses && p && !question ? titleOverLoss(p, what) : what).replace(/\s+/g, ' ')}</T>
          <Place id={id} title={title} place={place} />
          {loses ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID={`row-why-${id}`}>{loses}</T> : null}
          {box}
          <HeldMenu items={menu} testID={`needs-${id}-menu`} />
        </Press>
        {shown.length > 0 ? <View style={stacked ? st.actsStack : [st.acts, { gap }]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>{shown}</View> : null}
        {/* Low needs the least care: its bar is the drawing's faint edge, not ink. */}
        <Rail role={head.rail} {...(asks === 'low' ? { color: c.border } : {})} testID="card-rail" />
      </View>
    </Swipe>
  );
});

/**
 * Medium risk from the Inbox: the second step before Allow. It names the chat, shows the whole command again and allows only the request as he saw it.
 * It closes by itself when the request is gone or has changed.
 */
function ConfirmSheet({ id, p, online, onClose, onAllow, onDeny }: { id: string; p: Permission; online: boolean; onClose: () => void; onAllow: () => void; onDeny: () => void }) {
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const now = useApp((x) => x.waiting[id]);
  const projects = useApp((x) => x.projects);
  const stale = !session || !now || now.id !== p.id || asked(now) !== asked(p);
  useEffect(() => { if (stale) onClose(); }, [stale, onClose]);
  if (!session) return null;
  const place = placeOf(projects, session.projectId);
  const what = cardTitle(p);
  const reason = requestReason(p);
  const command = requestDetail(p.input) ?? p.description ?? what;
  return (
    <Sheet visible hug onClose={onClose} title={kindWord('medium')} titleInk={kindInk(c, 'medium').text} testID="inbox-confirm"
      footer={
        <View style={st.confirmActs}>
          <Button label={B.deny} disabled={!online} onPress={onDeny} testID="inbox-confirm-deny" style={st.confirmAction} />
          <Button variant="primary" label={allowWordFor(what)} disabled={!online || stale} onPress={onAllow} testID="inbox-confirm-allow" style={st.confirmAction} />
        </View>
      }>
      <View style={st.confirmWords}>
        <Place id={id} title={session.title || GLOSSARY.newChat} place={place} />
        <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>{what}</T>
        {reason ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{reason}</T> : null}
      </View>
      <View style={[st.command, { backgroundColor: c.background }]}><Command text={command} drawn={drawnCommand(command)} testID="inbox-confirm-command" /></View>
    </Sheet>
  );
}

/** The pull request of a chat, only when its checks fail: the one state a list must not be silent about. */
function usePrFailing(id: string): boolean {
  const { pr, checks } = usePr(id);
  return pr ? phoneShip(pr, checks).kind === 'failing' : false;
}

/** A finished answer nobody has looked at: what it says it did, how old it is, how many files it changed, and in red what did not pass. Swipe right: Done; left: Later. */
const ReviewRowView = memo(function ReviewRowView({ id, at, place, act }: { id: string; at: number; place: string | undefined; act: Acts }) {
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const profiles = useApp((x) => x.profiles);
  const facts = useResultFacts(act.conn, id, at);
  const prFails = usePrFailing(id);
  const gauge = useGauge(id);
  const { c } = useTheme();
  if (!session) return null;
  const failed = facts?.failed ? (facts.failedName ? CALM_SCREEN.copy.checkFailed(facts.failedName) : PW.checkFailed(facts.failed)) : prFails ? PW.checksFailing : undefined;
  const open = () => openReview(id);
  const good = () => act.good([id]);
  const later = () => act.later(id);
  return (
    <Swipe right={{ word: PW.good, run: good }} left={{ word: LATER.action, run: later }}>
      <Row testID={`review-${id}`} kind={session.kind} marked title={session.title || GLOSSARY.newChat} eyebrow={place} age={rowAge(at)} note={facts?.files ? PW.files(facts.files) : undefined} detail={WORDS.state.reply} detailTone="new" bad={failed}
        macLine={macLineOf(session, profiles)} onPress={open} onPressIn={() => warmChat(id)}
        line={facts?.said || gauge ? (
          <>
            {facts?.said ? <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={PHONE_INBOX.reviewLines} cutOk testID={`review-said-${id}`}>{facts.said}</T> : null}
            {gauge ? <Gauge g={gauge} testID={`review-${id}-gauge`} /> : null}
          </>
        ) : undefined}
        menu={[{ id: 'open', title: V.open, icon: 'open', onPress: open }, { id: 'good', title: PW.good, icon: 'check', onPress: good }, { id: 'later', title: LATER.action, icon: 'later', onPress: later }, { id: 'archive', title: CHAT_ACTIONS.archive.label, icon: 'archive', onPress: () => act.archive(id) }]} />
    </Swipe>
  );
});

/** A working chat: what it does right now and for how long. An older Mac sends no step: "Working" and the time since the turn began. A lead says how many helpers run. */
const WorkingRow = memo(function WorkingRow({ id, helpers, place, act }: { id: string; helpers: number; place: string | undefined; act: Acts }) {
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const profiles = useApp((x) => x.profiles);
  const gauge = useGauge(id);
  const held = useWaitsForMac(id);
  if (!session) return null;
  const since = session.activity?.since ?? session.turnStartedAt ?? session.lastEventAt;
  const step = session.activity?.step ?? (helpers > 0 ? undefined : ST.working);
  const later = () => act.later(id);
  return (
    <Swipe left={{ word: LATER.action, run: later }}>
      <Row testID={`chat-${id}`} kind={session.kind} marked title={session.title || GLOSSARY.newChat} eyebrow={place} age={rowAge(since)} detail={held ? PHONE_CHAT.copy.waiting : [helpers > 0 ? PW.helpers(helpers) : null, step].filter(Boolean).join(' \u00b7 ')} detailTone="running" macLine={macLineOf(session, profiles)}
        line={gauge ? <Gauge g={gauge} testID={`chat-${id}-gauge`} /> : undefined}
        onPress={() => openChat(id)} onPressIn={() => warmChat(id)} menu={[{ id: 'open', title: V.open, icon: 'open', onPress: () => openChat(id) }, { id: 'later', title: LATER.action, icon: 'later', onPress: later }]} />
    </Swipe>
  );
});

/** A heading's link: regular weight on the heading's own line, with the rest of a finger's height above it, so no row moves when it comes or goes. */
function HeadLink({ label, onPress, testID, disabled }: { label: string; onPress: () => void; testID: string; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={label} disabled={disabled} hitSlop={{ top: HIT - PHONE_GRID.text, bottom: 0 }} style={[st.headLink, disabled ? st.headLinkOff : null]}>
      <T style={[TYPE.secondary, st.headLinkWord, { color: c.link }]}>{label}</T>
    </Press>
  );
}

/** "Allow all safe (n)": only requests whose card has been on the screen (`useCards`). One request has its own button. */
function AllowAll({ ids, online }: { ids: readonly string[]; online: boolean }) {
  const waiting = useApp((x) => x.waiting);
  const offers = useCards((x) => x.offers);
  const seen = useCards((x) => x.seen);
  const batch = safeBatchOf(ids, waiting).filter((x) => offers[x.requestId] && seen[x.requestId]);
  if (batch.length < 2) return null;
  return <HeadLink label={WORDS.inbox.allowAllSafe(batch.length)} disabled={!online} onPress={() => { pendingAllows.pressAllowAll(batch); }} testID={APPROVAL_TEST_IDS.allowAll} />;
}

type Group = 'needs' | 'review' | 'working';
type Item =
  | { t: 'needs'; id: string; kind: Attention['kind']; since: number; summary: string | undefined; why: string | undefined; place: string | undefined }
  | { t: 'review'; id: string; at: number; place: string | undefined }
  | { t: 'working'; id: string; helpers: number; place: string | undefined }
  | { t: 'more'; id: string; group: Group; label: string; open: boolean };
interface Part { id: Group; title: string; count: number; /** The chats of its drawn rows. */ shown: string[]; data: Item[] }
const NONE_OPEN: Readonly<Record<Group, boolean>> = { needs: false, review: false, working: false };

/**
 * ticket 1904: the Inbox, a queue he empties: what needs him, results to judge, what runs, and nothing else (ticket 1943). A group with nothing in it is
 * not drawn; a long one shows its first rows and says how many more there are. The title is the system's header (`workOptions`); without the stack (tests,
 * some pictures) the screen draws its own. It never says "nothing needs you" about lists it does not have.
 */
export function WorkScreen({ conn }: { conn?: Connection }) {
  const viewport = useProbe('viewport', 'inbox-list', 'work');
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const note = useApp((x) => x.inboxNote);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const front = useApp((x) => x.route.name === 'inbox');
  const hasChats = useApp((x) => Object.values(x.sessions).some((y) => !y.archived && y.kind !== 'shell'));
  const [open, setOpen] = useState(NONE_OPEN);
  const [confirm, setConfirm] = useState<{ id: string; p: Permission } | null>(() => { const id = useShotSheet.getState().confirm; const p = id ? useApp.getState().waiting[id] : undefined; return id && p ? { id, p } : null; });
  const closeConfirm = useCallback(() => setConfirm(null), []);
  const [refreshing, setRefreshing] = useState(false);
  const { note: undoNote, cancel, arm, later, archive } = useTidy(conn);
  useWorkReads(conn);
  const { lists, hold, release } = useWorkLists();

  useEffect(() => { if (conn) bindAllowSender((item) => sendArmedAllow(conn, item)); }, [conn]);
  useNoteFades(front);
  const [view] = useState(cardsInView);
  // A list drawn again says afresh what is on its screen.
  useEffect(() => view.stop, [view]);

  const act = useMemo((): Acts => {
    const answer = (id: string, permissionId: string): void => { if (conn) sendAnswer(conn, { sessionId: id, permissionId, decision: 'deny' }); };
    return {
      conn,
      allow: (id, p, step) => {
        if (step === 'undo') { pendingAllows.pressAllow(p.id, id); return; }
        // Medium asks twice: the second step names it and shows the command again.
        if (step === 'send' && conn) setConfirm({ id, p });
      },
      // Nothing is sent until the Undo time is up. An Allow of the same request still counting down is taken back.
      deny: (id, p) => { pendingAllows.undo(p.id); arm(V.undoDeny, () => answer(id, p.id), { key: p.id, chatId: id }); },
      // Like Deny: nothing is sent until the Undo time is up, and only while the request still asks what he saw.
      choose: (id, p, question, label) => {
        arm(PW.answerAsk(label), () => { if (conn) sendAnswer(conn, { sessionId: id, permissionId: p.id, decision: 'allow', answers: { [question]: label } }, (now) => asked(now) === asked(p)); }, { key: p.id, chatId: id });
      },
      // Ticket 1382: Continue on a chat a restart cut off (the Mac sends its one restart note; nothing is answered for you).
      carryOn: (id) => {
        if (!conn) return;
        useApp.setState({ inboxNote: null });
        conn.call('session.continueAfterRestart', { id }).catch(() => useApp.setState({ inboxNote: PHONE_WEB.copy.needs.restartFailed }));
      },
      later,
      archive,
      // A chat that finished again meanwhile has a new result: that one is not judged. Without the Mac nothing is marked, and it says so.
      good: (ids) => {
        if (useApp.getState().conn !== 'online') { useApp.setState({ inboxNote: I.offlineTitle }); return; }
        hideRows(ids);
        arm(PW.cleared(ids.length), () => { for (const id of ids) if (sameAsSwiped(id)) reviewed(conn ?? null, id); showRows(ids); });
      },
    };
  }, [conn, arm, later, archive]);

  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await loadHome(conn).catch(() => undefined);
    setRefreshing(false);
  };
  const again = () => { if (origin) void pairAgain(origin); };

  const parts = useMemo((): Part[] => {
    const at = (id: string): string | undefined => placeOf(projects, id);
    const part = <T,>(id: Group, title: string, rows: T[], item: (r: T) => Item): Part => {
      const most = id === 'needs' ? rows.length : PHONE_WORK.rows[id];
      const drawn = (open[id] ? rows : rows.slice(0, most)).map(item);
      const more = rows.length - most;
      const fold: Item[] = more <= 0 ? [] : [{ t: 'more', id: `more-${id}`, group: id, open: open[id], label: open[id] ? PW.fewer : PW.more(more) }];
      return { id, title, count: rows.length, shown: drawn.map((x) => x.id), data: [...drawn, ...fold] };
    };
    return [
      part('needs', PW.needs, lists.needs, (r): Item => ({ t: 'needs', id: r.session.id, kind: r.item.kind, since: r.item.since, summary: r.item.summary ?? undefined, why: r.why, place: at(r.session.projectId) })),
      part('review', PW.review, lists.review, (r): Item => ({ t: 'review', id: r.session.id, at: r.at, place: at(r.projectId) })),
      part('working', PW.working, lists.working, (r): Item => ({ t: 'working', id: r.session.id, helpers: r.helpers, place: at(r.projectId) })),
    ].filter((x) => x.data.length > 0);
  }, [lists, projects, open]);

  // IDX-1256: a row that leaves (or arrives) moves the list instead of jumping. Reduce Motion: no animation.
  const reduce = useReduceMotion();
  const drawn = parts.map((x) => x.shown.join(',')).join('|');
  const was = useRef(drawn);
  if (was.current !== drawn) {
    was.current = drawn;
    if (!reduce) LayoutAnimation.configureNext(LayoutAnimation.create(MOTION.base, LayoutAnimation.Types.easeOut, LayoutAnimation.Properties.opacity));
  }
  const [down, setDown] = useState(false);
  const rest = useRef<number | null>(null);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    view.scrolled(y);
    rest.current ??= y;
    const next = y - Math.min(rest.current, 0) > DOWN_PT;
    setDown((cur) => (cur === next ? cur : next));
  }, [view]);

  const renderItem = useCallback(({ item }: { item: Item }) => {
    switch (item.t) {
      case 'needs': return <NeedRow id={item.id} kind={item.kind} since={item.since} summary={item.summary} why={item.why} place={item.place} online={online} act={act} />;
      case 'review': return <ReviewRowView id={item.id} at={item.at} place={item.place} act={act} />;
      case 'working': return <WorkingRow id={item.id} helpers={item.helpers} place={item.place} act={act} />;
      case 'more': return <View style={st.more}><TextButton label={item.label} expanded={item.open} onPress={() => setOpen((o) => ({ ...o, [item.group]: !o[item.group] }))} testID={`work-more-${item.group}`} /></View>;
    }
  }, [online, act]);
  const heading = (part: Part) => (
    <View style={st.sectionHead} testID={`work-${part.id}`}>
      <T style={[TYPE.metaStrong, st.sectionTitle, { color: c['ink-3'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
        {part.title}<T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ${part.count}`}</T>
      </T>
      {part.id === 'needs' ? <AllowAll ids={part.shown} online={online} /> : null}
      {part.id === 'review' && part.count > 1 ? <HeadLink label={PW.clearAll} onPress={() => act.good(lists.review.map((r) => r.session.id))} testID="work-review-clear" /> : null}
    </View>
  );

  // A first-time person (the Mac answered and has no chats at all, archived ones aside): the same first page as Chats, over the dock.
  const firstRun = loaded && online && !hasChats;
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const title = (
    <RootTitle title={PHONE_WORK.copy.title} right={(
      <>
        <HeadButton icon="search" label={PHONE_V2.copy.search.title} testID="inbox-search" onPress={() => { useApp.setState({ chatsSearching: true }); go({ name: 'chats' }); }} />
        <HeadButton icon="gear" label={PHONE_REMOTE.v2.settings.title} testID="tab-settings" onPress={() => go({ name: 'settings' })} />
      </>
    )} />
  );
  const top = (
    <>
      {firstRun ? null : title}
      <MacLine />
      {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={again} onOpen={() => go({ name: 'settings' })} />}
      {!loaded
        // Away or removed, the Mac card above says so and offers the one next step.
        ? (state === 'offline' || state === 'unpaired' ? null : <Skeleton testID="inbox-loading" rows={4} />)
        : firstRun ? <FirstRun testID="inbox-welcome" />
          // Offline it is only true as of the saved lists, so it says when.
          : parts[0]?.id !== 'needs' && online ? (
            <View style={st.nothing} testID="needs-you-empty">
              <Rail color={c['ok-text']} x={PHONE_GRID.edge} inset={SPACE.sm} testID="nothing-rail" />
              <Icon name="check" color={c['ok-text']} size={SPACE.lg + SPACE.xs / 2} />
              <T style={[TYPE.title3, st.shrink, { color: c['foreground-strong'] }]}>{PW.allClear}</T>
            </View>
          )
            : parts[0]?.id !== 'needs' && !online && homeAt !== null ? <T style={[TYPE.secondary, st.quiet, { color: c['ink-2'] }]} testID="needs-you-empty">{I.nothingNeededAt(clock(homeAt))}</T> : null}
    </>
  );

  // The dock is the way to Chats, so it is always there.
  const dock = useDockRoom(true, inset);
  const [listHeight, setListHeight] = useState(0);
  useEffect(() => { view.sized(listHeight - dock.height); }, [view, listHeight, dock.height]);
  return (
    <Screen testID="screen-inbox" edges={['top', 'left', 'right']}>
      <View style={s.grow}>
      {firstRun ? title : null}
      <InView.Provider value={view}>
      <SectionList<Item, Part> ref={viewport as never} style={s.grow} testID="inbox-list" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentInsetAdjustmentBehavior="never"
        sections={loaded && !firstRun ? parts : []} keyExtractor={(item) => `${item.t}-${item.id}`} renderItem={renderItem} renderSectionHeader={({ section }) => heading(section)}
        stickySectionHeadersEnabled={false} ListHeaderComponent={top}
        CellRendererComponent={Cell} onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
        contentContainerStyle={[st.list, { paddingBottom: dock.listEnd }]}
        // Nothing moves under his finger: news is taken in once it has left the list.
        onTouchStart={hold} onTouchEnd={release} onTouchCancel={release} onScrollBeginDrag={hold} onScrollEndDrag={release} onMomentumScrollBegin={hold} onMomentumScrollEnd={release}
        onScroll={onScroll} scrollEventThrottle={32} {...(down ? { maintainVisibleContentPosition: KEEP_PLACE } : {})}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
      </InView.Provider>
      {/* The toasts float over the list, just above the New chat field, so a row never jumps while one is up. */}
      <View style={[st.toasts, { bottom: dock.height + SPACE.sm }]} pointerEvents="box-none">
        <PendingAllowToast />
        <Toast variant="error" note={note} testID="inbox-note" />
        <UndoToast note={undoNote} onUndo={() => { cancel(); undoHidden(); }} testID="inbox-undo" />
      </View>
      {confirm ? (
        <ConfirmSheet id={confirm.id} p={confirm.p} online={online} onClose={closeConfirm}
          onDeny={() => { closeConfirm(); act.deny(confirm.id, confirm.p); }}
          onAllow={() => {
            const { id, p } = confirm;
            closeConfirm();
            if (!conn) return;
            allowSentHaptic();
            // `p` = the request as he saw it: one that reads differently by now, or is held or serious, is not allowed.
            sendAnswer(conn, { sessionId: id, permissionId: p.id, decision: 'allow' }, (now) => swipeApprovable(now) && asked(now) === asked(p));
          }} />
      ) : null}
      <NewChatDock other="chats" onHeight={dock.onHeight} />
      </View>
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
  /** The Mac line: quiet, one line, a full touch target tall, lined up with the title. */
  macLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, alignSelf: 'flex-start', maxWidth: '100%', minHeight: HIT - SPACE.md, paddingHorizontal: SPACE.lg, marginBottom: SPACE.xs },
  list: { flexGrow: 1 },
  quiet: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  /** At the largest text the action takes a line of its own; the title is never squeezed. */
  sectionTitle: { flexGrow: 1, flexShrink: 0, lineHeight: PHONE_GRID.text },
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', alignContent: 'flex-end', columnGap: SPACE.sm, minHeight: PHONE_GRID.text + SPACE.sm, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  more: { paddingHorizontal: PHONE_GRID.text - SPACE.sm },
  toasts: { position: 'absolute', left: 0, right: 0 },
  measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  shrink: { flexShrink: 1 },
  /** A request's card: 8 pt under what is above it, its words on the screen's text edge. */
  card: { marginHorizontal: PHONE_GRID.edge, marginTop: PHONE_GRID.gap, borderRadius: RADIUS.card, overflow: 'hidden', paddingBottom: SPACE.md },
  cardOpen: { paddingTop: SPACE.sm, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, gap: SPACE.sm - SPACE.xs / 2 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: SPACE.sm, marginBottom: -SPACE.xs },
  cardTopStack: { gap: SPACE.xs / 2 },
  command: { borderRadius: RADIUS.well, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.md },
  /** The next steps, 8 pt clear of the area that opens the chat: side by side, or one under the other when a word would not fit. */
  acts: { flexDirection: 'row', paddingTop: SPACE.sm, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  actsStack: { gap: SPACE.sm, paddingTop: SPACE.sm, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  /** Side by side the two share the width evenly. */
  action: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  actionTight: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingHorizontal: SPACE.sm },
  headLink: { minHeight: PHONE_GRID.text, justifyContent: 'center', alignSelf: 'flex-end' },
  headLinkOff: { opacity: 0.38 },
  headLinkWord: { lineHeight: TYPE.body.lineHeight },
  confirmWords: { gap: SPACE.md, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  confirmActs: { flexDirection: 'row', gap: SPACE.md },
  confirmAction: { flex: 1, minHeight: PHONE_GRID.buttonTall },
  gauge: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  nothing: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge, paddingVertical: SPACE.md, marginVertical: SPACE.sm },
});
