import type { LimitBar } from '@idx/protocol/limit-view';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { LayoutAnimation, RefreshControl, SectionList, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { allowStep, allowWordFor, APPROVAL_TEST_IDS, chatLimitGauge, commandClippedOnCard, commandCutByLayout, elapsedText, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, lowRiskBatch, needsSwipeLeft, phoneShip, questionsOf, requestDetail, riskKind, safeBatchOf as coreSafeBatchOf, swipeApprovable, type Connection } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, RESTART_RESUME } from '@idx/protocol/config';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { Attention, Permission, Project } from '@idx/protocol/schemas';
import { openAnswer, useAnswer } from '../answer';
import { warmChat } from '../chatLoad';
import { pairAgain } from '../cache';
import { cardTitle, kindWord, RiskLabel, tierOf, type CardKind } from '../chat/Approval';
import { useStillReading } from '../chat/stillReading';
import { comesBack, keepRemoved, noRoomFor } from '../chat/attach';
import { removeOutgoing, retryOutgoing, sendQueue, useWaitsForMac } from '../sender';
import { allowSentHaptic } from '../haptic';
import { asked, loadHome } from '../net';
import { macLineOf } from '../macOnly';
import { NewChatDock, useDockRoom, useMacAway } from '../NewChatDock';
import { openNewChat } from '../newChatOpen';
import { HeadButton, RootTitle } from '../RootHead';
import { useProbe } from '../probe';
import { openReview, reviewed } from '../review';
import { bindAllowSender, PendingAllowToast, pendingAllows, sendAnswer, sendArmedAllow, UndoToast } from '../safeAllow';
import { useNoteFades, useTidy } from '../chatTidy';
import { Swipe } from '../Swipe';
import { usePr } from '../ship';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { go, useApp } from '../store';
import { CHROME_SCALE, HIT, MOTION, RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Screen, ago, clock, failReason, s, useLate } from '../ui';
import { hideRows, putLast, sameAsSwiped, showRows, undoHidden, useClock, useResultFacts, useWorkLists, useWorkReads } from '../workList';
import { Button, EmptyState, Loader, MacCard, Press, Row, Skeleton, T, TextButton, Toast, type MenuItem } from '../kit';

/** Every action button on a card has at least this width. */
const ACTION_W = HIT * 2;
const A = PHONE_REMOTE.app;
const V = PHONE_V2.copy;
const I = PHONE_NATIVE.inbox;
const ND = PHONE_NATIVE.needs;
const MC = PHONE_NATIVE.mac;
const PW = PHONE_WORK.copy;
const B = PHONE_WORDS.buttons;
const LATER = PHONE_WORDS.later;
const STALL = WORK_COLUMN.copy.stall;
/** A command on a list row is one short line: anything longer is read whole before it can be allowed (`rowAllow`). */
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
/** An account near or at its limit shows on the row (IDX-1529: the limit of that chat's own account and model). */
function useGauge(id: string): LimitBar | undefined {
  const usage = useApp((x) => x.accountUsage);
  const profileId = useApp((x) => x.sessions[id]?.profileId);
  const model = useApp((x) => x.sessions[id]?.model);
  return useMemo(() => chatLimitGauge({ profileId, model }, usage, Date.now()), [usage, profileId, model]);
}

/**
 * A chat that waits on him: its title, what it asks (amber) with the project and the age, the command where there is one, and under them, across the card,
 * the next steps: Deny and Allow (only when the whole command fits its line; Low behind Undo), the options of a short question, Send for
 * a message that did not go, else Review or Answer. A tap anywhere else opens the whole of it.
 * Swipe right: Skip, which moves it to the end of the group. Deny is a button and in the long-press menu, never a swipe (ticket 2010).
 */
const NeedRow = memo(function NeedRow({ id, kind, since, summary, why, place, online, act }: { id: string; kind: Attention['kind']; since: number; summary: string | undefined; why: string | undefined; place: string | undefined; online: boolean; act: Acts }) {
  const { c } = useTheme();
  useClock(PHONE_WORK.ageMs);
  const session = useApp((x) => x.sessions[id]);
  const p = useApp((x) => x.waiting[id]);
  const unsent = useSyncExternalStore(sendQueue.subscribe, () => (why === 'send' ? sendQueue.items().find((m) => m.chatId === id && m.state === 'failed') : undefined));
  const [measured, setMeasured] = useState<{ text: string; lines: number } | null>(null);
  const error = kind === 'error';
  // A message not sent has no request: nothing is read and nothing is answered for it.
  const stalled = why === 'send';
  const risk = error || stalled ? null : riskKind(p);
  const command = !error && !stalled && p && risk !== 'question' && risk !== 'plan' ? requestDetail(p.input) ?? p.description ?? null : null;
  const step = error || stalled ? null : rowAllow(p, command === null ? undefined : measured?.text === command ? measured.lines : null);
  useOffersAllow(step === 'undo' ? p?.id : undefined);
  // Ticket 1994: a question answered from its row is open on the phone while the Inbox is in front, not under another screen or the sheet.
  const inboxFront = useApp((x) => x.route.name === 'inbox');
  const sheetShut = useAnswer((x) => x.chatId === null);
  useStillReading(act.conn, id, online && !error && !stalled && inboxFront && sheetShut && rowChoices(p) !== null);
  if (!session) return null;
  const title = session.title || GLOSSARY.newChat;
  // Review K-12: an open approval or question is the action; Continue is not offered then.
  const restart = why === 'restart' && !p ? session.restartInterrupt : undefined;
  const question = risk === 'question' && p ? (p.elicitation ? ND.form : questionsOf(p.input)[0]?.question ?? ND.question) : null;
  // A terminal chat stopped at a prompt on the Mac: no request is stored for it, so there is nothing to read here or to answer.
  const terminal = !stalled && !p && !!session.handoff?.terminalId && (kind === 'permission' || kind === 'question');
  // A finished chat whose pull request checks fail: there is nothing to answer, the chat is where it is read.
  const checks = why === 'checks';
  const what = why === 'send' ? STALL.unsent
    : checks ? ND.extra.checks : terminal ? ND.terminalPrompt : restart ? (restart.held ? RESTART_RESUME.copy.held[restart.held] : RESTART_RESUME.copy.row)
      : error ? failReason(summary ?? session.lastError) ?? PHONE_WORDS.state.failed : question ?? (risk === 'plan' ? ND.plan : p ? cardTitle(p) : summary ?? A.waiting);
  const allow = step === 'undo' || step === 'send';
  // A question's or an error's words can run to pages and would push the other requests away; a request's own title stays whole.
  const words = error || !!question || (!p && !stalled && !checks && !terminal && !restart);
  // Nothing to answer on a sheet: the chat itself is where it is read.
  const answers = !stalled && !terminal && !checks;
  const open = () => { if (answers) openAnswer(id); else openChat(id); };
  const reading = online && !stalled && !p && !terminal && kind === 'permission';
  /** A plain tool request may be denied from the list; a question or a plan is answered on its sheet. */
  const deniable = !error && !stalled && needsSwipeLeft(p) === 'deny' ? p : undefined;
  const choices = !error && !stalled ? rowChoices(p) : null;
  // Ticket 2020: the risk (or Question, Plan) in words on every row that holds a request. Not read yet = no word, never "Low".
  const asks: CardKind | null = error || stalled || !p ? null : risk === 'question' || risk === 'plan' ? risk : p.held ? 'high' : tierOf(p);
  const word = question ? B.answer : error || !answers ? ND.open : B.review;
  const menu: MenuItem[] = [
    { id: 'open', title: V.openChat, icon: 'open', onPress: () => openChat(id) },
    { id: 'last', title: PW.bar.later, icon: 'skip', onPress: () => putLast(id, since) },
    ...(deniable && online ? [{ id: 'deny', title: B.deny, icon: 'close' as const, onPress: () => act.deny(id, deniable) }, { id: 'deny-note', title: PHONE_WORK.copy.answer.instead, icon: 'rename' as const, onPress: () => { pendingAllows.undo(deniable.id); openAnswer(id, true); } }] : []),
  ];
  // The command stands in a box of its own, set apart from the words about it.
  const box = (inner: React.ReactNode) => <View style={[st.command, { backgroundColor: c.well }]}><View>{inner}</View></View>;
  const line = command ? box(
    <>
      <T style={[TYPE.code, { color: c['well-foreground'] }]} numberOfLines={ROW_COMMAND_LINES} cutOk testID={`row-command-${id}`}>{command}</T>
      {/* The same text with no line limit, only to read how many lines it needs at this width and text size. */}
      <T style={[TYPE.code, st.measure]} cutOk accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`row-measure-${id}`}
        onTextLayout={(e) => { const lines = e.nativeEvent.lines.length; setMeasured((cur) => (cur?.text === command && cur.lines === lines ? cur : { text: command, lines })); }}>{command}</T>
    </>
  // The line is kept free while the request is read, so the row does not grow under his thumb.
  ) : reading ? box(<T style={[TYPE.code, { color: c['well-muted'] }]}>{ND.checking}</T>)
    : unsent?.text ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={ROW_COMMAND_LINES} cutOk>{unsent.text}</T> : null;
  const under = asks || line ? <>{asks ? <RiskLabel kind={asks} testID={`row-risk-${id}`} /> : null}{line}</> : null;
  const act1 = (testID: string, label: string, run: () => void, o: { primary?: boolean; off?: boolean; spoken?: string } = {}) => (
    <Button key={testID} {...(o.primary ? { variant: 'primary' as const } : {})} label={label} disabled={o.off ?? false} onPress={run} testID={testID} style={st.action} accessibilityLabel={o.spoken ?? `${label}: ${title}`} />
  );
  const steps = why === 'send' && unsent ? [
    act1(`row-discard-${id}`, comesBack(unsent) ? PHONE_CONNECTION.sending.copy.toBox : PHONE_CHAT.copy.remove, () => {
      const full = noRoomFor(id, unsent);
      if (full) { useApp.setState({ inboxNote: full }); return; }
      const m = removeOutgoing(unsent.clientId);
      if (m) keepRemoved(id, m);
    }),
    act1(`row-open-${id}`, STALL.edit, open),
    // The same message under the same id: the Mac answers a repeat with the one it has.
    act1(`row-send-${id}`, STALL.send, () => retryOutgoing(unsent.clientId), { primary: true }),
  ] : restart ? [act1(`row-continue-${id}`, PHONE_WEB.copy.needs.restartContinue, () => act.carryOn(id), { primary: true, off: !online })]
    : choices && p ? choices.labels.map((label, i) => act1(`row-choice-${i}-${id}`, label, () => act.choose(id, p, choices.question, label), { spoken: PW.answerAsk(label), off: !online }))
      : [
        deniable ? act1(`row-deny-${id}`, B.deny, () => act.deny(id, deniable), { spoken: `${B.deny}: ${what}`, off: !online }) : null,
        allow && p ? act1(`row-allow-${id}`, allowWordFor(what), () => act.allow(id, p, step), { primary: true, off: !online, spoken: `${allowWordFor(what)}: ${what}` })
          : reading ? null : act1(`row-open-${id}`, word, open),
      ];
  return (
    <Swipe right={{ word: PW.bar.later, run: () => putLast(id, since) }}>
      <Row card testID={`needs-${id}`} kind={session.kind} title={title} detail={what.replace(/\s+/g, ' ')} detailCap={words ? ROW_WORDS_LINES : undefined} detailTone={error ? 'error' : 'needs'} eyebrow={place} age={ago(since)} line={under} footer={<View style={st.acts}>{steps}</View>} onPress={open} menu={menu} accessibilityLabel={[title, asks ? kindWord(asks) : null, what, command, place, ago(since)].filter(Boolean).join(', ')} />
    </Swipe>
  );
});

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
  const failed = facts?.failed ? PW.checkFailed(facts.failed) : prFails ? PW.checksFailing : undefined;
  const open = () => openReview(id);
  const good = () => act.good([id]);
  const later = () => act.later(id);
  return (
    <Swipe right={{ word: PW.good, run: good }} left={{ word: LATER.action, run: later }}>
      <Row testID={`review-${id}`} kind={session.kind} title={session.title || GLOSSARY.newChat} eyebrow={place} age={ago(at)} note={facts?.files ? PW.files(facts.files) : undefined} detail={failed} detailTone={failed ? 'error' : 'new'}
        gauge={gauge} macLine={macLineOf(session, profiles)} onPress={open} onPressIn={() => warmChat(id)}
        line={facts?.said ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={PHONE_INBOX.reviewLines} cutOk testID={`review-said-${id}`}>{facts.said}</T> : undefined}
        menu={[{ id: 'open', title: V.open, icon: 'open', onPress: open }, { id: 'good', title: PW.good, icon: 'check', onPress: good }, { id: 'later', title: LATER.action, icon: 'later', onPress: later }, { id: 'archive', title: CHAT_ACTIONS.archive.label, icon: 'archive', onPress: () => act.archive(id) }]} />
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
  const later = () => act.later(id);
  return (
    <Swipe left={{ word: LATER.action, run: later }}>
      <Row testID={`chat-${id}`} kind={session.kind} title={session.title || GLOSSARY.newChat} eyebrow={place} age={elapsedText(now - since)} detail={held ? PHONE_CHAT.copy.waiting : [helpers > 0 ? PW.helpers(helpers) : null, step].filter(Boolean).join(' \u00b7 ')} detailTone="running" gauge={gauge} macLine={macLineOf(session, profiles)}
        onPress={() => openChat(id)} onPressIn={() => warmChat(id)} menu={[{ id: 'open', title: V.open, icon: 'open', onPress: () => openChat(id) }, { id: 'later', title: LATER.action, icon: 'later', onPress: later }]} />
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
  const [refreshing, setRefreshing] = useState(false);
  const { note: undoNote, cancel, arm, later, archive } = useTidy(conn);
  useWorkReads(conn);
  const { lists, hold, release } = useWorkLists();

  useEffect(() => { if (conn) bindAllowSender((item) => sendArmedAllow(conn, item)); }, [conn]);
  useNoteFades(front);

  const act = useMemo((): Acts => {
    const answer = (id: string, permissionId: string): void => { if (conn) sendAnswer(conn, { sessionId: id, permissionId, decision: 'deny' }); };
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
    const part = <T,>(id: Group, title: string, rows: T[], item: (r: T) => Item, hidden?: (rest: T[], n: number) => string): Part => {
      const drawn = (open[id] ? rows : rows.slice(0, PHONE_WORK.rows[id])).map(item);
      const more = rows.length - PHONE_WORK.rows[id];
      const fold: Item[] = more <= 0 ? [] : [{ t: 'more', id: `more-${id}`, group: id, open: open[id], label: open[id] ? PW.fewer : hidden ? hidden(rows.slice(PHONE_WORK.rows[id]), more) : PW.more(more) }];
      return { id, title, count: rows.length, shown: drawn.map((x) => x.id), data: [...drawn, ...fold] };
    };
    return [
      part('needs', PW.needs, lists.needs, (r): Item => ({ t: 'needs', id: r.session.id, kind: r.item.kind, since: r.item.since, summary: r.item.summary ?? undefined, why: r.why, place: at(r.session.projectId) }),
        // Ticket 2010: the newest stand first, so what the fold hides says how long the longest has waited.
        (rest, n) => PW.moreWaiting(n, ago(Math.min(...rest.map((r) => r.item.since))))),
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
    rest.current ??= y;
    const next = y - Math.min(rest.current, 0) > DOWN_PT;
    setDown((cur) => (cur === next ? cur : next));
  }, []);

  const renderItem = useCallback(({ item }: { item: Item }) => {
    switch (item.t) {
      case 'needs': return <NeedRow id={item.id} kind={item.kind} since={item.since} summary={item.summary} why={item.why} place={item.place} online={online} act={act} />;
      case 'review': return <ReviewRowView id={item.id} at={item.at} place={item.place} act={act} />;
      case 'working': return <WorkingRow id={item.id} helpers={item.helpers} place={item.place} act={act} />;
      case 'more': return <View style={st.more}><TextButton label={item.label} expanded={item.open} onPress={() => setOpen((o) => ({ ...o, [item.group]: !o[item.group] }))} testID={`work-more-${item.group}`} /></View>;
    }
  }, [online, act]);
  const first = parts[0]?.id;
  const heading = (part: Part) => (
    <View style={[st.sectionHead, part.id === first ? null : st.sectionNext]} testID={`work-${part.id}`}>
      <T style={[TYPE.section, st.sectionTitle, { color: part.id === 'needs' ? c['attn-text'] : c['ink-2'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
        {part.title}<T style={[TYPE.section, TYPE.num, { color: c['ink-3'] }]}>{`  ${part.count}`}</T>
      </T>
      {part.id === 'needs' ? <AllowAll ids={part.shown} online={online} /> : null}
      {part.id === 'review' && part.count > 1 ? <TextButton align="flex-end" label={PW.clearAll} onPress={() => act.good(lists.review.map((r) => r.session.id))} testID="work-review-clear" /> : null}
    </View>
  );

  // A first-time person (the Mac answered and has no chats at all, archived ones aside): a welcome with New chat in the middle, and no field at the foot.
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
        : firstRun ? <EmptyState icon="compose" title={I.welcomeTitle} hint={I.welcomeHint} actionLabel={I.compose} onAction={() => openNewChat()} testID="inbox-welcome" />
          // Offline it is only true as of the saved lists, so it says when.
          : parts.length === 0 && online ? <EmptyState icon="check" title={PW.allClear} testID="needs-you-empty" />
            : parts[0]?.id !== 'needs' && !online && homeAt !== null ? <T style={[TYPE.secondary, st.quiet, { color: c['ink-2'] }]} testID="needs-you-empty">{I.nothingNeededAt(clock(homeAt))}</T> : null}
    </>
  );

  const away = useMacAway();
  // The dock is the way to Chats, so it is always there.
  const dock = useDockRoom(true, inset);
  return (
    <Screen testID="screen-inbox" edges={['top', 'left', 'right']}>
      <View style={s.grow}>
      {firstRun ? title : null}
      <SectionList<Item, Part> ref={viewport as never} style={s.grow} testID="inbox-list" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentInsetAdjustmentBehavior="never"
        sections={loaded && !firstRun ? parts : []} keyExtractor={(item) => `${item.t}-${item.id}`} renderItem={renderItem} renderSectionHeader={({ section }) => heading(section)}
        stickySectionHeadersEnabled={false} ListHeaderComponent={top}
        contentContainerStyle={[st.list, firstRun ? st.listFirst : null, { paddingBottom: dock.listEnd }]}
        // Nothing moves under his finger: news is taken in once it has left the list.
        onTouchStart={hold} onTouchEnd={release} onTouchCancel={release} onScrollBeginDrag={hold} onScrollEndDrag={release} onMomentumScrollBegin={hold} onMomentumScrollEnd={release}
        onScroll={onScroll} scrollEventThrottle={32} {...(down ? { maintainVisibleContentPosition: KEEP_PLACE } : {})}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
      {/* The toasts float over the list, just above the New chat field, so a row never jumps while one is up. */}
      <View style={[st.toasts, { bottom: dock.height + SPACE.sm }]} pointerEvents="box-none">
        <PendingAllowToast />
        <Toast variant="error" note={note} testID="inbox-note" />
        <UndoToast note={undoNote} onUndo={() => { cancel(); undoHidden(); }} testID="inbox-undo" />
      </View>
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
  /** The first-run welcome, a clear step under the title. Not centred: the system counts the title's own room in the list's height, and the middle of that is too low. */
  listFirst: { flexGrow: 0, paddingTop: SPACE.xxl * 3 },
  list: { flexGrow: 1 },
  quiet: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  /** At the largest text the action takes a line of its own; the title is never squeezed. */
  sectionTitle: { flexGrow: 1, flexShrink: 0 },
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.lg },
  sectionNext: { marginTop: SPACE.md },
  more: { paddingHorizontal: SPACE.lg },
  toasts: { position: 'absolute', left: 0, right: 0 },
  measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  /** The next steps of a waiting row: on the right, wrapping at large text. */
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  action: { flexGrow: 1, minWidth: ACTION_W, paddingHorizontal: SPACE.lg },
  command: { borderRadius: RADIUS.well, padding: SPACE.sm, marginTop: SPACE.xs },
});
