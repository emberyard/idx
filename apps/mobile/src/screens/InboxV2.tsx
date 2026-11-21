import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, PanResponder, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { APPROVAL_TEST_IDS, attentionLoad, commandClippedOnCard, commandCutByLayout, denyNoteMessage, elapsedText, has, INBOX_COMMAND_CHARS, INBOX_COMMAND_LINES, inboxV2Of, lowRiskBatch, needsSwipeLeft, needsSwipeRight, phoneShip, requestDetail, riskKind, swipeApprovable, swipeDecision, usageView, type Connection, type NeedsYouRow } from '@idx/phone-core';
import { CHAT_ACTIONS, GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission, Session } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { PrChip } from '../chat/ShipCard';
import { usePr } from '../ship';
import { useNeedsFacts } from '../attention';
import { Approval, cardTitle, COMMAND_FOLD_LINES, CommandWell, kindInk, RiskLabel, RiskPill, tierOf, type CardKind } from '../chat/Approval';
import { unpairMac } from '../cache';
import { allowSentHaptic, denyHaptic, holdStartHaptic } from '../haptic';
import { allowFromInbox, denyFromInbox, laterFromInbox, loadHome, loadWaiting } from '../net';
import { bindAllowSender, pendingAllows, PendingAllowToast, UndoToast, useArmedAction } from '../safeAllow';
import { copyText } from './ChatParts';
import { narrowInbox } from '../links';
import { InboxHeaderActions } from '../shell';
import { go, upsertSession, useApp } from '../store';
import { HAIRLINE, HIT, MOTION, RADIUS, SEMIBOLD, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { ConnectionLine, LargeHeader, Screen, UsageGlance, ago, clock, s, statusWord, useCompactHeader } from '../ui';
import { Button, buttonColors, CodeWell, EmptyState, FloatingAction, MacCard, MenuSheet, Press, Row, Section, Skeleton, T, Textarea, TextButton, type MenuItem } from '../kit';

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
function DoneRow({ r, word, first, projectName, gauge }: { r: { session: { id: string; kind: string; title?: string | null; lastEventAt: number }; project: { name: string; quick?: boolean | undefined } | undefined; unread: boolean; failed: boolean }; word: string | null; first: boolean; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string; gauge?: number | undefined }) {
  const { pr, checks } = usePr(r.session.id);
  const ship = pr ? phoneShip(pr, checks) : null;
  const state = r.unread ? A.newReply : word ?? undefined;
  const detail = state || undefined;
  return (
    <Row testID={`chat-${r.session.id}`} first={first} kind={r.session.kind} strong={r.unread} accessory={null} gauge={gauge}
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

/** The compact answer button of a list card: 36 pt tall, with 4 pt of slop each side so the target is still 44 pt. */
function Mini({ label, a11y, variant, onPress, onLongPress, disabled, testID, stretch }: { label: string; a11y: string; variant: 'primary' | 'secondary'; onPress: () => void; onLongPress?: () => void; disabled?: boolean; testID: string; stretch?: boolean }) {
  const { c } = useTheme();
  const { bg, fg } = disabled && variant === 'primary' ? { bg: c.fill, fg: c['ink-3'] } : buttonColors(variant, c);
  return (
    <Press onPress={onPress} {...(onLongPress ? { onLongPress } : {})} testID={testID} label={a11y} disabled={!!disabled} hitSlop={SPACE.xs}
      style={[st.mini, stretch ? st.miniStretch : null, { backgroundColor: bg, opacity: disabled ? 0.38 : 1 }]}>
      <T style={[TYPE.secondary, SEMIBOLD, { color: fg }]} numberOfLines={1}>{label}</T>
    </Press>
  );
}

/**
 * One request as a compact raised card with a 3 pt risk stripe, about 110 pt tall so four or five fit one screen:
 * line 1 the risk (shape and word), project and age; line 2 the chat title on one line; line 3 the plain ask on the left and Deny / Allow on the
 * SAME row at the right (a second button row would add 44 pt and push the card past 132; the ask is cut at the tail, never the buttons).
 * The command is not shown at rest. A tap on the card opens it in place (the whole title, the command in its well, the reason) and a second tap
 * closes it. Low and medium: Deny and Allow (Allow waits on Undo, or a sheet with the whole command). Serious and held: Review. Questions and
 * plans: Answer. Errors: Open. Offline: everything off. A swipe right allows ONLY a Low request, through the same Undo window as the button; a swipe
 * left denies behind its own Undo. Long press: Open, Later, Deny with a note. At large text the ask gets two lines and the buttons stack under it.
 */
function NeedsCard({ r, p, online, commandLines, onAllow, onDeny, onSwipeDeny, onDenyNote, onReview, onLater }: { r: NeedsYouRow; p: Permission | undefined; online: boolean; commandLines: number; onAllow: () => void; onDeny: () => void; onSwipeDeny: () => void; onDenyNote: () => void; onReview: (cut: boolean) => void; onLater: () => void }) {
  const { c } = useTheme();
  const id = r.session.id;
  const error = r.item.kind === 'error';
  const command = p ? requestDetail(p.input) ?? p.description : undefined;
  // How many lines the whole command needs at this card's real width and text size, read from a hidden copy of the same text.
  const [needed, setNeeded] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => { setNeeded(null); setShowAll(false); setOpen(false); }, [command, id]);
  const first = cardAction(error, p, commandLines, command && !error ? needed : undefined);
  // The shared rating can raise the Mac's level (never lower it): a request it rates High is reviewed in the chat, never allowed from the list.
  const action: CardAction = first.kind === 'allow' && p && tierOf(p) === 'high' ? { kind: 'review' } : first;
  const cut = !!command && commandCutByLayout(needed, commandLines);
  const risk = error ? null : riskKind(p);
  const title = r.why === 'checks' ? PHONE_WEB.copy.needs.checks : r.why === 'send' ? PHONE_WEB.copy.needs.sendFailed : (r.session.title || GLOSSARY.newChat);
  const what = error ? (r.item.summary ?? PHONE_WORDS.state.failed) : action.kind === 'answer' ? action.label : p ? cardTitle(p) : (r.item.summary ?? A.waiting);
  const project = r.project && !r.project.quick ? r.project.name : GLOSSARY.noProject;
  const openChat = () => go({ name: 'chat', id });
  // The same rating, words and 3 pt stripe as the card in the chat and on the Mac: said once, in words, with the stripe repeating it for the eye.
  const kind: CardKind | null = error ? 'high' : risk === 'question' || risk === 'plan' ? risk : p && risk !== 'unknown' ? tierOf(p) : null;
  const stripe = kind ? kindInk(c, kind).stripe : c['ink-3'];
  const word = error ? PHONE_WORDS.state.failed : kind ? '' : V.risk.unknown;
  // Large Dynamic Type: the answers stack instead of squeezing.
  const big = useWindowDimensions().fontScale >= STACK_SCALE;
  const toggle = () => setOpen((v) => !v);
  const label = `${title}, ${what}`;
  const right = needsSwipeRight(p, action.kind);
  const left = needsSwipeLeft(p);
  const swipeRight: SwipeAction | undefined = !online || right === null ? undefined
    : right === 'allow' || right === 'confirm' ? { word: PHONE_WORDS.buttons.allow, run: onAllow }
      : right === 'review' ? { word: ND.review, run: () => onReview(cut) }
        : { word: right === 'answer' ? ND.answer : ND.open, run: openChat };
  const swipeLeft: SwipeAction | undefined = !online || left === null || error ? undefined : { word: PHONE_WORDS.buttons.deny, run: onSwipeDeny };
  const buttons = action.kind === 'allow' ? (
    <>
      <Mini variant="secondary" label={PHONE_WORDS.buttons.deny} a11y={`${PHONE_WORDS.buttons.deny}: ${title}`} onPress={() => { denyHaptic(); onDeny(); }} onLongPress={onDenyNote} disabled={!online} testID={`deny-${id}`} stretch={big} />
      <Mini variant="primary" label={PHONE_WORDS.buttons.allow} a11y={`${PHONE_WORDS.buttons.allow}: ${title}`} onPress={onAllow} disabled={!online} testID={`allow-${id}`} stretch={big} />
    </>
  ) : action.kind === 'review' ? (
    <Mini variant="secondary" label={ND.review} a11y={`${ND.review}: ${title}`} onPress={() => onReview(cut)} testID={`review-${id}`} stretch={big} />
  ) : action.kind === 'answer' ? (
    <Mini variant="secondary" label={ND.answer} a11y={`${ND.answer}: ${title}`} onPress={openChat} testID={`answer-${id}`} stretch={big} />
  ) : action.kind === 'open' ? (
    <Mini variant="secondary" label={ND.open} a11y={`${ND.open}: ${title}`} onPress={openChat} testID={`open-${id}`} stretch={big} />
  ) : (
    <T style={[TYPE.meta, { color: c['ink-2'] }]} testID={`checking-${id}`}>{ND.checking}</T>
  );
  const menuItems: MenuItem[] = [
    { id: 'open', title: ND.open, icon: 'open', onPress: openChat },
    { id: 'later', title: V.later, icon: 'later', onPress: onLater },
    ...(online && left === 'deny' && !error ? [{ id: 'deny-note', title: APPROVAL_FLOW.copy.denyNote, icon: 'close' as const, onPress: onDenyNote }] : []),
  ];
  return (
    <Swipe right={swipeRight} left={swipeLeft}>
      <View style={[st.card, { backgroundColor: c.raised }]} testID={`needs-${id}`}>
        <View style={[st.stripe, { backgroundColor: stripe }]} testID="risk-stripe" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        {/* The command's whole length at the card's width, drawn invisibly where the well's text sits when the card is open. */}
        {command && !error ? <T style={[TYPE.code, st.measure]} onTextLayout={(e) => setNeeded(e.nativeEvent.lines.length)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" testID={`needs-measure-${id}`}>{command}</T> : null}
        <Press label={label} state={{ expanded: open }} onPress={toggle} onLongPress={() => { denyHaptic(); setMenu(true); }} testID={`needs-open-${id}`} hitSlop={0} style={st.cardTop}>
          {kind && !error ? <RiskLabel kind={kind} facts={`${project}  ·  ${ago(r.item.since)}`} testID={`risk-${id}`} /> : <T style={[TYPE.metaStrong, { color: error ? c['danger-text'] : c['ink-2'] }]} numberOfLines={1} testID={`risk-${id}`}>{word}<T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ·  ${project}  ·  ${ago(r.item.since)}`}</T></T>}
          <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} numberOfLines={open ? undefined : big ? 2 : 1} cutOk>{title}</T>
        </Press>
        {open ? (
          <View style={st.cardOpen}>
            {command && !error ? (
              <CodeWell text={command} lines={showAll ? undefined : commandLines} testID={`needs-command-${id}`}
                footer={cut && needed ? <TextButton inline align="flex-start" expanded={showAll} label={showAll ? PHONE_NATIVE.approval.showLess : `${PHONE_NATIVE.approval.showAll} · ${ND.moreLines(needed - commandLines)}`} onPress={() => setShowAll((v) => !v)} testID={`needs-more-${id}`} /> : undefined} />
            ) : risk === 'high' && !error && p?.risk?.reason ? (
              <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID={`needs-why-${id}`}>{p.risk.reason}</T>
            ) : null}
            <TextButton inline align="flex-start" label={ND.open} accessibilityLabel={`${ND.open}: ${title}`} onPress={openChat} testID={`needs-chat-${id}`} />
          </View>
        ) : null}
        <View style={[st.answers, big ? st.answersBig : null]}>
          <Press label={label} onPress={toggle} testID={`needs-ask-${id}`} hitSlop={0} style={st.ask}>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={big || open ? 2 : 1} cutOk>{what}</T>
          </Press>
          <View style={[st.buttons, big ? st.buttonsBig : null]}>{buttons}</View>
        </View>
        <MenuSheet visible={menu} onClose={() => setMenu(false)} title={title} items={menuItems} testID={`needs-${id}-menu`} />
      </View>
    </Swipe>
  );
}

/** A working chat: what it is doing right now in present tense and how long that has gone on, ticking each second. An older Mac sends no step: "Working" and the time since the turn began. */
function RunningRow({ r, first, projectName, gauge, onLater }: { r: { session: Session; project: { name: string; quick?: boolean | undefined } | undefined }; first: boolean; projectName: (p: { name: string; quick?: boolean | undefined } | undefined) => string; gauge: number | undefined; onLater: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const id = r.session.id;
  const since = r.session.activity?.since ?? r.session.turnStartedAt ?? r.session.lastEventAt;
  const step = r.session.activity?.step ?? A.working;
  return (
    <Row testID={`chat-${id}`} first={first} kind={r.session.kind} eyebrow={projectName(r.project)} accessory={null} gauge={gauge}
      title={r.session.title || GLOSSARY.newChat} detail={`${step} · ${elapsedText(now - since)}`} detailTone="running" onPress={() => go({ name: 'chat', id })}
      menu={[{ id: 'open', title: 'Open', icon: 'open', onPress: () => go({ name: 'chat', id }) }, { id: 'later', title: V.later, icon: 'later', onPress: onLater }, { id: 'copy', title: 'Copy command', icon: 'copy', onPress: () => void copyText(r.session.title || '') }]} />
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

/** The percent used on each CLI's account that is at or past the near-limit line (80 and up), by CLI kind: a row of that kind shows a small gauge. Nothing when the Mac reports no usage. */
function useNearLimit(): Readonly<Record<string, number>> {
  const usage = useApp((x) => x.usage);
  return useMemo(() => {
    const out: Record<string, number> = {};
    for (const a of usageView(usage)) {
      const worst = Math.max(-1, ...a.windows.map((w) => w.percent ?? -1));
      if (worst >= PHONE_USAGE.nearPercent) out[a.provider] = Math.max(out[a.provider] ?? 0, worst);
    }
    return out;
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
  const near = useNearLimit();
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
                const sid = r.session.id;
                return (
                  <NeedsCard key={sid} r={r} p={p} online={online} commandLines={commandLines} onAllow={press} onDeny={() => { if (p) void deny(sid, p.id); }}
                    // A swipe left is Deny too, but nothing is sent until the Undo time is up.
                    onSwipeDeny={() => { if (p) { const pid = p.id; armed.arm(V.undoDeny, () => void deny(sid, pid)); } }}
                    onLater={() => armed.arm(V.undoLater, () => void later(sid))}
                    onDenyNote={() => { if (p) { setDenyText(''); setDenyNote({ id: sid, permissionId: p.id }); } }}
                    onReview={(cut) => {
                      if (!p) return;
                      if (cut && riskKind(p) !== 'high' && tierOf(p) !== 'high' && !p.held) {
                        setConfirm({ id: sid, permissionId: p.id, command: (requestDetail(p.input) ?? p.description ?? p.title ?? p.tool), title: p.title ?? r.session.title ?? '', ...(p.risk?.reason ? { reason: p.risk.reason } : {}) });
                        return;
                      }
                      setReview({ id: sid, p });
                    }} />
                );
              })}
            </View>
          </Section>
        ) : null}

        {hasWorking ? (
          <Section first={!hasNeeds} title={PHONE_WORDS.groups.working} count={inbox.running.length} testID="inbox-running">
            {inbox.running.map((r, i) => (
              <Swipe key={r.session.id} right={{ word: PHONE_WORDS.buttons.later, run: () => armed.arm(V.undoLater, () => void later(r.session.id)) }}>
                <RunningRow r={r} first={i === 0} projectName={projectName} gauge={near[r.session.kind]} onLater={() => void later(r.session.id)} />
              </Swipe>
            ))}
          </Section>
        ) : null}

        {hasDone ? (
          <Section first={!hasNeeds && !hasWorking} title={N.recent} count={inbox.done.length + inbox.doneMore} testID="inbox-done">
            {done.map((r, i) => {
              const word = statusWord(r.session.status);
              return (
                <Swipe key={r.session.id} right={{ word: PHONE_WORDS.buttons.later, run: () => armed.arm(V.undoLater, () => void later(r.session.id)) }} left={conn ? { word: CHAT_ACTIONS.archive.label, run: () => armed.arm(I.undoArchive, () => void archive(r.session.id)) } : undefined}>
                  <DoneRow r={r} word={word} first={i === 0} projectName={projectName} gauge={near[r.session.kind]} />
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
  cards: { gap: SPACE.sm, marginHorizontal: SPACE.lg },
  /** The compact card: 12 pt around the lines, the stripe's 4 pt added on the left. */
  card: { paddingVertical: SPACE.md, paddingRight: SPACE.md, paddingLeft: SPACE.lg, gap: SPACE.sm, borderRadius: RADIUS.card, overflow: 'hidden' },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: HAIRLINE * 3 },
  /** The part of the card that opens it: the risk line and the title. */
  cardTop: { gap: SPACE.xs },
  cardOpen: { gap: SPACE.sm },
  /** An invisible copy of the command with no line limit, only to read how many lines it needs. It sits where the well's text sits when the card is open. */
  measure: { position: 'absolute', left: SPACE.lg + SPACE.md, right: SPACE.md + SPACE.md, top: 0, opacity: 0 },
  /** Line 3: the ask on the left, the answers on the right. */
  answers: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  answersBig: { flexDirection: 'column', alignItems: 'stretch' },
  ask: { flex: 1, minHeight: SPACE.xl + SPACE.md, justifyContent: 'center' },
  buttons: { flexDirection: 'row', gap: SPACE.sm },
  buttonsBig: { alignSelf: 'stretch' },
  mini: { minHeight: SPACE.xl + SPACE.md, minWidth: SPACE.xxl + SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center' },
  /** Stacked (large text): each answer takes half the row and is a full 44 pt tall. */
  miniStretch: { flex: 1, minHeight: HIT },
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
  prChip: { alignSelf: 'flex-start', marginTop: SPACE.xs },
  link: { paddingHorizontal: SPACE.lg },
  tail: { marginTop: SPACE.xl },
  toasts: { position: 'absolute', left: 0, right: 0 },
});
