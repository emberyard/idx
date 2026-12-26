import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { chatRows, failedTests, firstErrorLine, has, mainRows, phoneCard, pxFromEnd, repairReplays, runDidWork, sticksToEnd, threadItems, toolCardsOf, type ChatRow, type ChatState, type Connection, type OutgoingMessage, type ThreadItem, type SendDelivery } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PLAIN_FAILURE } from '@idx/protocol/config-plain-failure';
import { PHONE_GRID } from '@idx/tokens';
import type { ChatResult, Message, Permission } from '@idx/protocol/schemas';
import type { ChatLoad } from '../chatLoad';
import { addToDraft } from '../drafts';
import { sendMessage, useOutgoing } from '../sender';
import { useApp } from '../store';
import { HIT, MAX_SCALE, reduceMotionNow, SPACE, TYPE, useTheme } from '../theme';
import { reportMeasure } from '../truncation';
import { EmptyState, Loader, Skeleton, T, TextButton } from '../kit';
import { echoesStopError, INTERRUPT, STOP_ERROR, WORDS } from '@idx/protocol/config';
import { failReason, s, useKeyboardRef, useKeyboardUp } from '../ui';
import { Approval } from './Approval';
import { useBoxFocus } from './boxFocus';
import { keepRemoved, noRoomFor, putBack, setHeldNotice } from './attach';
import { OutgoingRow, PausedCard, QueuedRows, RunFailed, ThreadRow, useLater, type PausedActions } from './ChatRows';
import { JumpNew } from './JumpNew';
import { useJump } from './jump';
import { Verdict } from './Verdict';
import { WalkBar } from './WalkBar';

const C = PHONE_CHAT;
type UserItem = Extract<ThreadItem, { kind: 'user' }>;
const NO_MESSAGES: readonly Message[] = [];
const NO_STREAMS: Readonly<Record<string, string>> = {};
/** The first row on screen stays where it is when rows come in above it (older messages, the rest of a chat that opened at its end). */
const KEEP_PLACE = { minIndexForVisible: 0 } as const;

/** Rows mounted per batch while scrolling, the gap between batches (ms), and the list window in screens. */
const LIST_BATCH = 6;
const LIST_BATCH_MS = 32;
const LIST_WINDOW = 7;

/** A row of the list: the thread's own, and the result card at the end of the last answer. */
type Drawn = ChatRow | { key: 'verdict'; kind: 'verdict' };
const VERDICT: Drawn = { key: 'verdict', kind: 'verdict' };

/** A result that overflows by less than this (about the arrow's own strip) stands at its end: the arrow would take more room than it saves. */
const END_SLACK = HIT + SPACE.sm;
/** A raw error that only says the agent's process ended. */
const PROCESS_GONE = /\bprocess (exited|stopped|terminated|was killed)( unexpectedly)?( with code \d+)?\.?$/i;
/** Room under the last row. */
const PAD_END = SPACE.xs;
/**
 * A result opens with his request just under the title row: this much of the room above it belongs to the row before (there only once the older rows have
 * joined). Not a scroll: one that crosses with the older rows joining would leave him at the start of the chat.
 */
const ASK_TOP = SPACE.lg + SPACE.xs;

/**
 * Ticket 1899: the chat as the thread draws it. A new message, a request or the first load shows at once; text that is still being written shows at
 * most every `streamPaintMs`, however often the Mac sends it.
 */
export function usePacedChat(id: string): ChatState | undefined {
  const [chat, setChat] = useState(() => useApp.getState().chats[id]);
  useEffect(() => {
    let shown = useApp.getState().chats[id];
    let at = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setChat(shown);
    const show = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      at = Date.now();
      shown = useApp.getState().chats[id];
      setChat(shown);
    };
    const off = useApp.subscribe(() => {
      const next = useApp.getState().chats[id];
      if (next === shown) return;
      const now = !shown || !next || next.messages.length !== shown.messages.length || next.messages.at(-1)?.id !== shown.messages.at(-1)?.id
        || next.pending !== shown.pending || next.loaded !== shown.loaded || Object.keys(next.streaming).length < Object.keys(shown.streaming).length;
      if (now) show();
      else if (!timer) timer = setTimeout(show, Math.max(0, C.streamPaintMs - (Date.now() - at)));
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [id]);
  return chat;
}

/** How long the message a search hit led to stays marked, and how long the list gets to draw it before it is asked again. */
const MARK_MS = 2600;
const FIND_AGAIN_MS = 80;

export interface ChatThreadProps {
  /** A search hit: the thread opens at this message. */ at?: { id: string; ts: number } | undefined;
  id: string; conn: Connection; load: ChatLoad; online: boolean; working: boolean; stopping: boolean;
  /** The run ended in an error and nothing runs now. */ failed: boolean; retrying: boolean;
  onRetry: () => void; onAskFix: () => void; onStop: () => void;
  /** The request that waits, and how many more. */ first: Permission | undefined; more: number;
  /** The last finished answer, and whether the Mac was asked for it yet. */ result: ChatResult | null; resultRead: boolean;
  /** Opened as a finished result: it starts at his request, not at its end. */ asResult: boolean;
  /** The page stands still: older rows may be drawn now. */ settled: boolean;
  /** Drawn over the end of the thread (a short note). */ over?: ReactNode;
  onError: (raw: string | null) => void;
  /** There is no message box now (the agent is off or not installed): Edit is not offered, the message stays. */ boxless?: boolean | undefined;
}

/**
 * The messages of a chat, newest at the end, and the one bar under them. It opens AT its end (its newest rows are drawn first, hidden until the scroll stands
 * there); a finished result opens at his request, with the start of the answer under it, and ends in one card (tickets 1904, 2024). It follows new
 * text only while the reader is at the end, asks for older messages before the top is reached, and draws only the rows that changed.
 */
export const ChatThread = memo(function ChatThread({ id, at, conn, load, online, working, stopping, failed, retrying, onRetry, onAskFix, onStop, first, more, result, resultRead, asResult, settled, over, onError, boxless }: ChatThreadProps) {
  const { c } = useTheme();
  const chat = usePacedChat(id);
  const outgoing = useOutgoing(id);
  const raw = chat?.messages ?? NO_MESSAGES;
  const messages = useMemo(() => mainRows(repairReplays(raw).messages), [raw]);
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const streaming = chat?.streaming ?? NO_STREAMS;
  const items = useMemo(() => threadItems(messages, cards, [], false), [messages, cards]);
  const before = useRef<ReadonlyMap<string, ChatRow>>(new Map());
  const asks = first !== undefined;
  // Some agents write the raw error as their last words: the failed line says it plainly, once.
  const kind = useApp((x) => x.sessions[id]?.kind);
  const stopRaw = useApp((x) => (failed ? x.sessions[id]?.lastError : undefined)) ?? '';
  const { rows, live, failedWith } = useMemo(() => {
    const partial = new Set(messages.flatMap((m) => (m.partial ? [m.id] : [])));
    const next = chatRows(items, { streams: Object.entries(streaming).map(([key, text]) => ({ id: key, text })), partial, working, asks, prev: before.current });
    before.current = new Map(next.rows.map((r) => [r.key, r]));
    const end = next.rows.at(-1);
    const raw = failed && end?.kind === 'prose' && (RAW_ERROR.test(end.text) || (stopRaw !== '' && echoesStopError(end.text, stopRaw))) ? end.text : null;
    return { ...next, rows: (raw === null ? next.rows : next.rows.slice(0, -1)).map(plainRow), failedWith: raw };
  }, [items, messages, streaming, working, asks, failed, stopRaw]);

  // A message of mine whose row has arrived is that row now.
  const arrived = useMemo(() => new Set(messages.flatMap((m) => (m.clientId ? [m.clientId] : []))), [messages]);
  const mine = useMemo(() => outgoing.items.filter((m) => !arrived.has(m.clientId)), [outgoing.items, arrived]);
  const drawnMine = useRef(new Set<string>());
  for (const m of mine) drawnMine.current.add(m.clientId);

  // Rows there when the chat opens, older ones loaded above, and my own messages (their bubble was already on screen) stand at rest; the rest fade in once.
  const seen = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => {
    const was = seen.current;
    const out = new Set<string>();
    if (was) {
      const lastKnown = rows.findLastIndex((r) => was.has(r.key));
      const own = new Set(messages.flatMap((m) => (m.clientId && drawnMine.current.has(m.clientId) ? [m.id] : [])));
      rows.forEach((r, i) => { if (i > lastKnown && !own.has(r.key)) out.add(r.key); });
    }
    if (rows.length > 0) seen.current = new Set(rows.map((r) => r.key));
    return out;
  }, [rows, messages]);
  const freshNow = useRef(fresh);
  freshNow.current = fresh;

  // ---- The scroll -------------------------------------------------------------------------------------------------------------
  const list = useRef<FlatList<Drawn>>(null);
  const box = useRef({ contentH: 0, viewH: 0, y: 0 });
  /** At the end: new text moves the thread along. */
  const stick = useRef(!asResult);
  /** Set once a finger has moved the thread: before that, an onScroll at the top must not let go of the end. */
  const dragged = useRef(false);
  /** IDX-1690: a finger drags the thread or its glide runs: nothing else scrolls it meanwhile. */
  const handling = useRef(false);
  const [away, setAway] = useState(false);
  const [news, setNews] = useState(false);
  const [landed, setLanded] = useState(false);
  // The newest rows first; the older ones join above them once the chat stands at its end.
  const whole = landed && settled;
  // The last answer is judged at its end, on one card (ticket 2024): the turn's own summary line and files are not said again above it.
  // ticket 2038: messages a pause holds are gathered in one card at the end, not drawn where each was written. Every row index below is into `said`.
  const said = useMemo(() => rows.filter((r) => !(r.kind === 'user' && r.item.paused)), [rows]);
  const askAt = said.findLastIndex((r) => r.kind === 'user');
  const askKey = said[askAt]?.key;
  const still = !working && !first && rows.length > 0;
  const verdict = useMemo(() => {
    if (!result) return null;
    // Only the result of THIS turn: a run that ended without an answer, or an answer not read yet, says nothing.
    const from = askKey === undefined ? 0 : messages.findIndex((m) => m.id === askKey) + 1;
    return messages.some((m, i) => i >= from && (m.id === result.replyId || m.id === result.summaryId)) ? result : null;
  }, [result, messages, askKey]);
  const drawn = useMemo((): readonly Drawn[] => {
    if (!still) return said;
    return [...oneWorkLine(said, verdict !== null && phoneCard(verdict) !== null, failed), VERDICT];
  }, [said, still, verdict, failed]);
  const atAsk = asResult && askAt >= 0 && still;
  const stillNow = useRef(still);
  stillNow.current = still;
  const data = useMemo(() => (whole ? drawn : atAsk ? drawn.slice(askAt) : drawn.slice(-C.openRows)), [drawn, whole, atAsk, askAt]);

  // IDX-1343: the list's own scrollToEnd uses a cached content length, which misses a footer that grew after it was counted. The native scroll view
  // scrolls to its real end.
  const toEnd = useCallback((animated: boolean) => {
    const native = list.current?.getNativeScrollRef() as { scrollToEnd?: (o: { animated: boolean }) => void } | null | undefined;
    const glide = animated && !reduceMotionNow();
    if (native?.scrollToEnd) native.scrollToEnd({ animated: glide });
    else list.current?.scrollToEnd({ animated: glide });
  }, []);
  /** With the keyboard up the thread is short: that is no reason to leave its end. */
  const keyboardNow = useKeyboardRef();
  const goToEnd = useCallback((animated: boolean) => { stick.current = true; setAway(false); setNews(false); toEnd(animated); }, [toEnd]);

  const frame = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);
  const follow = useCallback(() => {
    if (handling.current || !stick.current) return;
    toEnd(false);
    // Rows and the footer may still grow in this pass; one more scroll a frame after the last layout stands at the true end.
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { frame.current = null; if (stick.current && !handling.current) toEnd(false); });
  }, [toEnd]);

  // Open: hidden until the end (or his request) is on screen, then the older rows.
  const landing = useRef(false);
  // A result waits (never longer than `landMaxMs`) for the Mac's rows and its verdict, so the first look is the right one.
  const ready = resultRead && load.state !== 'cached' && load.state !== 'loading';
  const opening = useRef({ atAsk, ready, rows: 0 });
  opening.current = { atAsk, ready, rows: data.length };
  const wholeNow = useRef(whole);
  wholeNow.current = whole;
  /** A result that fitted the screen, so it stands at its end. The bar, a card or a late row may still take that room: then his request comes first after all. */
  const fitted = useRef(false);
  const askIndex = useRef(0);
  askIndex.current = whole ? askAt : 0;
  const askFirst = useCallback((): boolean => {
    const b = box.current;
    // Only while the content is this turn alone: once the older rows are in, its height says nothing about the turn, and the thread stays at its end.
    if (!fitted.current || wholeNow.current || dragged.current || !opening.current.atAsk || b.contentH - b.viewH <= END_SLACK || askIndex.current < 0) return false;
    fitted.current = false;
    stick.current = false;
    setAway(true);
    list.current?.scrollToIndex({ index: askIndex.current, animated: false });
    return true;
  }, []);
  const settle = useCallback(() => {
    landing.current = true;
    const b = box.current;
    if (!stick.current) {
      // An answer that (all but) fits the screen with his request stands at its end like any chat; a longer one starts at the request, and the arrow leads to its end.
      if (!opening.current.atAsk || keyboardNow.current || (opening.current.rows <= C.openRows && b.contentH - b.viewH <= END_SLACK)) { fitted.current = opening.current.atAsk; stick.current = true; follow(); }
      // Not at the top of the chat, whatever the list says before its first scroll: older messages are not asked for yet.
      // The list may have moved itself while the card came in above the answer, so it is put at the request.
      else { list.current?.scrollToOffset({ offset: 0, animated: false }); setAway(true); b.y = b.viewH + 1; }
    }
    setLanded(true);
  }, [follow]);
  const land = useCallback(() => {
    // The verdict card is part of the first look at a result: it does not push the answer down a moment later.
    if (landing.current || (opening.current.atAsk && !opening.current.ready)) return;
    landing.current = true;
    requestAnimationFrame(() => { follow(); requestAnimationFrame(settle); });
  }, [follow, settle]);
  useEffect(() => { if (ready && box.current.viewH > 0 && box.current.contentH > 0 && before.current.size > 0) land(); }, [ready, land]);
  // The Mac's rows brought a newer turn after the saved copy was shown, and he has not touched the thread: it opens again at that request.
  const openedAt = useRef<string | undefined>(undefined);
  /** He wrote here since it opened: the thread follows his message, it does not open again. */
  const wrote = useRef(false);
  useEffect(() => {
    if (!asResult || !landed || !still || dragged.current || wrote.current) return;
    if (openedAt.current === undefined) { openedAt.current = askKey; return; }
    if (openedAt.current === askKey) return;
    openedAt.current = askKey;
    stick.current = false;
    landing.current = false;
    setLanded(false);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [asResult, landed, still, askKey]);
  const hasRows = rows.length > 0;
  const hasOther = mine.length > 0 || first !== undefined;
  useEffect(() => {
    if (landed || (!hasRows && !hasOther)) return undefined;
    // Something else is already on screen (my first message): rows that come now must not hide it.
    if (!hasRows) { stick.current = true; landing.current = true; setLanded(true); return undefined; }
    const t = setTimeout(settle, C.landMaxMs);
    return () => clearTimeout(t);
  }, [landed, hasRows, hasOther, settle]);

  // Something new at the end while the reader is further up.
  const lastRow = useRef<ChatRow | undefined>(undefined);
  useEffect(() => {
    const last = rows.at(-1);
    if (lastRow.current && last !== lastRow.current && !stick.current) setNews(true);
    lastRow.current = last;
  }, [rows]);
  // My own message always brings me to the end.
  const newest = mine.at(-1);
  const newestSeen = useRef(newest?.at ?? 0);
  useEffect(() => {
    if (!newest || newest.at <= newestSeen.current) return;
    newestSeen.current = newest.at;
    wrote.current = true;
    fitted.current = false;
    goToEnd(true);
  }, [newest, goToEnd]);

  // ---- A search hit (ticket 1920): older pages are read until the message is there, then the thread stands at it and marks it ------
  const [target, setTarget] = useState<{ id: string; ts: number; /** Picked among the rows the phone holds. */ held?: true } | undefined>(at);
  const seeking = useRef(at !== undefined);
  const found = useRef(-1);
  /** The oldest row when a page was last asked for: one that failed is not asked again in a loop. */
  const askedFrom = useRef<string | undefined>(undefined);
  const [marked, setMarked] = useState<string | null>(null);
  // Find in chat picked a message of the open chat: the same walk as a search hit.
  const jump = useJump((x) => (x.to?.chatId === id ? x.to : null));
  const jumped = useRef(jump?.n);
  useEffect(() => {
    if (!jump || jump.n === jumped.current) return;
    jumped.current = jump.n;
    seeking.current = true;
    askedFrom.current = undefined;
    setTarget({ id: jump.id, ts: jump.ts, held: true });
  }, [jump]);
  useEffect(() => {
    const at = target;
    if (!at || !seeking.current || !whole || rows.length === 0) return undefined;
    const i = messages.findIndex((m) => m.id === at.id);
    // A search hit waits for the Mac's rows. A pick from Find, or a hit the saved copy holds with the Mac away, is here already.
    if (!at.held && (load.state === 'loading' || (load.state === 'cached' && (online || i < 0)))) return undefined;
    if (i < 0 && load.hasEarlier && (messages[0]?.ts ?? 0) >= at.ts) {
      if (online && !load.loadingEarlier && askedFrom.current !== messages[0]?.id) { askedFrom.current = messages[0]?.id; void load.loadEarlier().catch(() => undefined); }
      return undefined;
    }
    // A paused message stands in the card under the last row.
    if (messages[i]?.paused) { seeking.current = false; goToEnd(false); return undefined; }
    // Its own row, else (steps folded into a line, say) the nearest one before it.
    let index = -1;
    for (let k = i; k >= 0 && index < 0; k -= 1) { const key = messages[k]!.id; index = data.findIndex((r) => r.key === key || r.key.startsWith(`${key}:`)); }
    if (index < 0) return undefined;
    const t = setTimeout(() => {
      seeking.current = false;
      stick.current = false;
      dragged.current = true;
      setAway(true);
      setMarked(data[index]!.key);
      found.current = index;
      list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.2 });
    }, FIND_AGAIN_MS);
    return () => clearTimeout(t);
  }, [target, whole, rows, data, messages, load, online, goToEnd]);
  useEffect(() => {
    if (marked === null) return undefined;
    const t = setTimeout(() => setMarked(null), MARK_MS);
    return () => clearTimeout(t);
  }, [marked]);
  /** A row far from what is drawn: the list goes near it first, then to it. */
  const findAgain = useCallback((f: { index: number; averageItemLength: number }) => {
    if (f.index !== found.current) return;
    found.current = -1; // once
    list.current?.scrollToOffset({ offset: f.index * f.averageItemLength, animated: false });
    setTimeout(() => list.current?.scrollToIndex({ index: f.index, animated: false, viewPosition: 0.2 }), FIND_AGAIN_MS);
  }, []);

  // ---- Older messages -----------------------------------------------------------------------------------------------------------
  const loadNow = useRef(load);
  loadNow.current = load;
  const quietUntil = useRef(0);
  const older = useCallback(() => {
    const l = loadNow.current;
    const b = box.current;
    if (!l.hasEarlier || l.loadingEarlier || b.viewH === 0 || b.y > b.viewH || Date.now() < quietUntil.current) return;
    quietUntil.current = Date.now() + C.earlierAgainMs;
    void l.loadEarlier().then((added) => { if (added) quietUntil.current = 0; }, () => undefined);
  }, []);
  useEffect(() => { if (whole && online) older(); }, [whole, online, load.hasEarlier, older]);
  // A page that is all helpers' rows draws nothing, so no scroll can ask for the one before it.
  useEffect(() => { if (!hasRows && raw.length > 0 && online) older(); }, [hasRows, raw, online, load.hasEarlier, older]);

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const n = e.nativeEvent;
    const contentH = n.contentSize?.height ?? 0;
    const viewH = n.layoutMeasurement?.height ?? 0;
    const y = n.contentOffset?.y ?? 0;
    box.current.y = y;
    shownY.current = y;
    if (!dragged.current || contentH <= 0) return;
    const near = sticksToEnd(pxFromEnd(contentH, viewH, y), C.followPx);
    stick.current = near;
    setAway(!near);
    if (near) setNews(false);
    older();
  }, [older]);
  /** A tap on the status bar: no finger drags the thread, and the reader has left the end all the same. */
  const onTop = useCallback(() => { dragged.current = true; stick.current = false; box.current.y = 0; setAway(true); older(); }, [older]);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    // The keyboard, a request on the message box or a taller box makes the thread's view smaller: a thread at its end stays at its end.
    const h = e.nativeEvent.layout.height;
    if (box.current.viewH === h) return;
    box.current.viewH = h;
    // The keyboard over a finished reply: its end stands above the box, unless he has scrolled somewhere himself.
    if (keyboardNow.current && !dragged.current && stillNow.current) { stick.current = true; setAway(false); }
    if (keyboardNow.current || !askFirst()) follow();
  }, [follow, askFirst]);
  // Older rows join above the request he looks at. The list keeps his place itself, but now and then it first draws the new rows without the old ones and
  // stands at the start of the chat (measured: about 1 in 5). What is under the request is `tail` high, so its place is known: it is put back there.
  const joined = useRef<{ tail: number; ours: number } | null>(null);
  const shownY = useRef(0);
  useEffect(() => {
    if (!whole) return undefined;
    const t = setTimeout(() => { joined.current = null; }, C.joinMs);
    return () => clearTimeout(t);
  }, [whole]);
  const keepPlace = useCallback((h: number) => {
    if (!wholeNow.current) { joined.current = opening.current.atAsk && !stick.current ? { tail: h, ours: 0 } : null; return; }
    // Two frames later the list has said where it stands: only a place it did not move to itself is put back.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const j = joined.current;
      if (!j || stick.current || dragged.current || h <= j.tail || Math.abs(shownY.current - j.ours) > 1) return;
      j.ours = h - j.tail;
      list.current?.scrollToOffset({ offset: j.ours, animated: false });
    }));
  }, []);
  const onContentSizeChange = useCallback((_w: number, h: number) => {
    box.current.contentH = h;
    keepPlace(h);
    if (!askFirst()) follow();
    if (box.current.viewH > 0 && before.current.size > 0) land();
  }, [follow, land, keepPlace, askFirst]);
  const hands = useMemo(() => ({
    onTouchStart: () => { joined.current = null; },
    // His own scroll also ends a walk to a message still waiting for the Mac: it must not move him later.
    onScrollBeginDrag: () => { seeking.current = false; dragged.current = true; fitted.current = false; handling.current = true; },
    onScrollEndDrag: () => { handling.current = false; },
    onMomentumScrollBegin: () => { handling.current = true; },
    onMomentumScrollEnd: () => { handling.current = false; },
  }), []);

  // ---- Messages the Mac holds ---------------------------------------------------------------------------------------------------
  const [dropping, setDropping] = useState(false);
  const dropBusy = useRef(false);
  const messagesNow = useRef(messages);
  messagesNow.current = messages;
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const mineNow = useRef(mine);
  mineNow.current = mine;
  const drop = useCallback(async (messageId: string): Promise<boolean> => {
    if (dropBusy.current) return false;
    dropBusy.current = true;
    setDropping(true);
    onError(null);
    try {
      // IDX-1828 N12: only a confirmed take-back counts: `cancelled: false` means the agent already read it, so the row stays.
      const r = await conn.call('session.cancelQueued', { id, messageId }) as { cancelled?: boolean } | undefined;
      if (r?.cancelled !== true) { onError(PHONE_WEB.copy.alreadySent); return false; }
      loadNow.current.retry();
      return true;
    } catch {
      onError(PHONE_WEB.copy.queueChangeFailed);
      return false;
    } finally {
      dropBusy.current = false;
      setDropping(false);
    }
  }, [conn, id, onError]);
  const edit = useCallback((item: UserItem) => { void drop(item.key).then((ok) => { if (ok) addToDraft(id, item.text); }); }, [drop, id]);
  // Ticket 1970: a removed message's words go to the box, as an edited one's do.
  const remove = useCallback((key: string) => {
    const item = itemsNow.current.find((x): x is UserItem => x.kind === 'user' && x.key === key);
    void drop(key).then((ok) => { if (ok && item) putBack(id, { text: item.text }); });
  }, [drop, id]);
  // Ticket 1920: a current Mac sends the pictures it holds itself; an older one would send the words without them.
  const pictureResume = useApp((x) => x.compat !== null && has(x.compat, 'paused.pictures'));
  const withPictures = useRef(pictureResume);
  withPictures.current = pictureResume;
  const resume = useCallback((keys: readonly string[]) => {
    if (dropBusy.current) return;
    dropBusy.current = true;
    setDropping(true);
    onError(null);
    void (async () => {
      try {
        for (const key of keys) {
          const m = messagesNow.current.find((x) => x.id === key);
          if (!m || (!withPictures.current && m.parts.some((p) => p.type === 'image'))) return;
          const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
          const input = { text, resume: true, ...(m.clientId ? { clientId: m.clientId } : {}) };
          await conn.call('session.send', { id, input: input as { text: string } });
        }
        loadNow.current.retry();
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      } finally {
        dropBusy.current = false;
        setDropping(false);
      }
    })();
  }, [conn, id, onError]);
  const pausedOn = useMemo<PausedActions>(() => ({ resume, edit: boxless ? undefined : edit, remove }), [resume, edit, remove, boxless]);
  const held = useMemo(() => items.filter((x): x is UserItem => x.kind === 'user' && !!x.paused), [items]);
  const off = dropping || !online;
  // A waiting message he sent "now" is drawn once, as the one on its way.
  const waiting = useMemo(() => { const over = new Set(mine.flatMap((m) => (m.replaces ? [m.replaces.id] : []))); return items.filter((x): x is UserItem => x.kind === 'user' && !!x.queued && !x.paused && !over.has(x.key)); }, [items, mine]);
  const sendNow = useCallback((item: UserItem, delivery: SendDelivery) => {
    const m = messagesNow.current.find((x) => x.id === item.key);
    if (!m) return;
    onError(null);
    const r = sendMessage(id, { text: item.text, delivery, replaces: { id: m.id, ts: m.ts } });
    if (!r.ok) onError(r.message || null);
  }, [id, onError]);
  const { retry, remove: takeBack } = outgoing;
  const worked = useMemo(() => failed && runDidWork(raw), [failed, raw]);
  const carryOn = useCallback(() => { const r = sendMessage(id, { text: INTERRUPT.continuePrompt }); onError(r.ok ? null : r.message || null); }, [id, onError]);
  // Edit and Remove of a message on this phone: it goes to the box, which must have room for every picture, or it stays where it is.
  const takeMine = useCallback((clientId: string) => {
    const waits = mineNow.current.find((x) => x.clientId === clientId);
    const full = waits ? noRoomFor(id, waits) : null;
    if (full) { setHeldNotice(id, full); return; }
    const m = takeBack(clientId);
    if (m) keepRemoved(id, m);
  }, [takeBack, id]);

  // A message sent to a resting chat stands above the ones that wait; one sent while the agent works stands under them.
  const work = useRef({ on: working, at: 0 });
  if (work.current.on !== working) work.current = { on: working, at: Date.now() };
  const above = working ? mine.filter((m) => m.at < work.current.at) : mine;
  const below = working ? mine.filter((m) => m.at >= work.current.at) : [];
  const bubble = (m: OutgoingMessage) => <OutgoingRow key={m.clientId} m={m} online={online} onRetry={retry} onEdit={boxless ? undefined : takeMine} onRemove={takeMine} />;

  // Why it stopped: a plain sentence, and the program's own line where that sentence only says that it stopped (ticket 2050).
  const stop = failedWith ?? stopRaw;
  const gone = PROCESS_GONE.test(stop);
  const why = gone ? WORDS.held.processStopped : failReason(stop);
  const stopLine = gone || why === STOP_ERROR.fallback || why === PLAIN_FAILURE.crashed ? firstErrorLine(stop.split('\n').filter((l) => !PROCESS_GONE.test(l)).join('\n'), why) : null;
  const carded = failed && mine.length === 0;
  // Which tests failed, for the check line under the reply; a step that failed last says it itself, in the open.
  const tests = useMemo(() => {
    if (!still) return null;
    const from = askKey === undefined ? 0 : messages.findIndex((m) => m.id === askKey) + 1;
    const hit = failedTests(messages.slice(from).flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_use' ? [cards.get(p.id)!] : []))));
    return hit && !said.some((r) => r.kind === 'failed' && r.card.id === hit.cardId) ? hit : null;
  }, [still, messages, cards, askKey, said]);

  const footer = (
    <View>
      <PausedCard sessionId={id} items={held} messages={messages} on={pausedOn} off={off} pictures={pictureResume} />
      {above.map(bubble)}
      <QueuedRows items={waiting} kind={kind} off={off} onNow={working ? sendNow : undefined} onEdit={boxless ? undefined : edit} onRemove={remove} />
      {below.map(bubble)}
      {carded ? <RunFailed why={why} line={stopLine} onRetry={onRetry} onAskFix={onAskFix} busy={retrying} onContinue={worked ? carryOn : undefined} /> : null}
    </View>
  );

  const beforeAsk = said[askAt - 1]?.key;
  const renderItem = useCallback(({ item }: { item: Drawn }) => (item.kind === 'verdict' ? <Verdict id={id} conn={conn} result={verdict} tests={tests} boxless={boxless} />
    : asResult && item.key === beforeAsk ? <View style={st.beforeAsk}><ThreadRow row={item} fresh={false} /></View>
    : asResult && item.key === askKey ? <FoldedAsk><ThreadRow row={item} /></FoldedAsk>
    : item.key === marked ? <View style={{ backgroundColor: c.fill }} testID="found-message"><ThreadRow row={item} fresh={false} /></View>
    : <ThreadRow row={item} fresh={freshNow.current.has(item.key)} />), [id, conn, verdict, tests, boxless, asResult, askKey, beforeAsk, marked, c]);
  const nothing = !hasRows && !hasOther;
  const slow = useLater(nothing && load.state === 'loading', C.skeleton.afterMs);
  const bar = <WalkBar id={id} conn={conn} first={first} working={working} stopping={stopping} onStop={onStop} messages={messages} cards={live} />;
  // The room between the header and the message box: the request takes the form that fits it.
  const [room, setRoom] = useState<number | null>(null);
  const onRoom = useCallback((e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.height), []);
  const ask = first ? <AskFoot p={first} sessionId={id} conn={conn} more={more} room={room} /> : null;
  if (nothing && load.state === 'failed') {
    return <View style={s.fill} onLayout={onRoom} testID="chat-room"><View style={[s.fill, st.centre]}><EmptyState testID="chat-load-failed" icon="warn" title={online ? C.copy.loadFailed : C.copy.notSaved} actionLabel={C.copy.tryAgain} onAction={load.retry} />{over}</View>{ask}{bar}</View>;
  }
  return (
      <View style={s.fill} onLayout={onRoom} testID="chat-room"><View style={st.clip}>
        <FlatList ref={list} style={[s.fill, hasRows && !landed ? st.hidden : null]} data={data} keyExtractor={keyOf} renderItem={renderItem} extraData={marked ?? fresh}
          ListHeaderComponent={load.hasEarlier && whole ? <View style={st.older}>{load.loadingEarlier ? <Loader testID="chat-older" /> : null}</View>
            : !online && whole && (chat?.earlier === true || raw.length >= PHONE_CONNECTION.savedChats.rows) ? <View style={st.older}><T style={[TYPE.meta, { color: c['ink-3'] }]} testID="chat-older-on-mac">{C.copy.olderOnMac}</T></View> : undefined}
          ListFooterComponent={footer} contentContainerStyle={st.thread} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" testID="chat-thread"
          maintainVisibleContentPosition={KEEP_PLACE} onScrollToIndexFailed={findAgain}
          initialNumToRender={C.openRows} maxToRenderPerBatch={LIST_BATCH} updateCellsBatchingPeriod={LIST_BATCH_MS} windowSize={LIST_WINDOW}
          {...hands} onScrollToTop={onTop} onScroll={onScroll} scrollEventThrottle={32} onLayout={onLayout} onContentSizeChange={onContentSizeChange} />
        {nothing && slow ? <View style={st.bones} pointerEvents="none"><Skeleton testID="chat-loading" rows={C.skeleton.rows} /></View> : null}
        <JumpNew visible={away || news} fresh={news} onPress={() => goToEnd(true)} />
        {over}
      </View>{ask}{bar}</View>
  );
});

/**
 * ticket 1929: the request stands just above the message box, where his thumb is, whatever he has scrolled to. It is never taken down for the keyboard
 * (it holds an Allow's Undo): while he types it is the smaller card (ticket 2039).
 * Ticket 2015: it listens to the keyboard itself, so the keyboard coming up draws the card and not the thread.
 */
function AskFoot({ p, sessionId, conn, more, room }: { p: Permission; sessionId: string; conn: Connection; more: number; room: number | null }) {
  const { ref, onLayout } = useCardGap();
  const keyboardUp = useKeyboardUp();
  const typing = useBoxFocus((x) => x.typing === sessionId);
  return (
    <View ref={ref} style={st.request} testID="flow-approval" onLayout={onLayout}>
      <Approval key={p.id} typing={keyboardUp && typing} p={p} sessionId={sessionId} conn={conn} more={more} room={room === null ? null : Math.max(1, room - st.request.paddingTop)} />
    </View>
  );
}

const keyOf = (r: Drawn): string => r.key;
/**
 * ticket 2038: the last reply has one work line, and it starts with the time ("Worked 1m"; the steps are behind the tap). The files are said by the block
 * under the reply; the line counts them only when the run failed or the block has none, and then the opened line also leads to the changes.
 */
function oneWorkLine(said: readonly ChatRow[], filesBelow: boolean, failed: boolean): readonly ChatRow[] {
  const end = said.at(-1);
  if (end?.kind !== 'summary') return said;
  if (end.worked === undefined) return filesBelow ? said.slice(0, -1) : said;
  const W = PHONE_CHAT.copy;
  const text = [W.worked(end.worked), (failed || !filesBelow) && end.files > 0 ? W.editedFiles(end.files) : null].filter(Boolean).join(' \u00b7 ');
  const rows = said.slice(0, -1);
  const from = rows.findLastIndex((r) => r.kind === 'user');
  const at = rows.findIndex((r, i) => i > from && r.kind === 'steps');
  const steps = rows[at];
  if (steps?.kind !== 'steps') return [...rows, { ...end, text }];
  const bad = steps.cards.filter((x) => x.state === 'failed').length;
  return rows.with(at, { ...steps, label: bad > 0 ? `${text} \u00b7 ${W.failedSteps(bad)}` : text, ...(!filesBelow && end.diffOf ? { diffOf: end.diffOf } : {}) });
}
/** An agent's raw error, written as if it were its answer: "API Error: 500 {...}". */
const RAW_ERROR = /^API Error: \d{3}\b/;
const plained = new WeakMap<ChatRow, ChatRow>();
/** An older one of those reads as its plain sentence. The same row gives the same object, so it is not drawn again. */
function plainRow(row: ChatRow): ChatRow {
  if (row.kind !== 'prose' || !RAW_ERROR.test(row.text)) return row;
  const was = plained.get(row);
  if (was) return was;
  const text = failReason(row.text) ?? row.text;
  const plain = { ...row, text, answer: text };
  plained.set(row, plain);
  return plain;
}

/** His request above a result: a long one (a dictated page) shows its start, so the verdict under it is on the first screen. */
function FoldedAsk({ children }: { children: ReactNode }) {
  // The row's own room above and the bubble's padding, then whole lines.
  const max = SPACE.xl + SPACE.xs + SPACE.sm + SPACE.xs / 2 + TYPE.reading.lineHeight! * Math.min(useWindowDimensions().fontScale, MAX_SCALE) * C.askLines;
  const [tall, setTall] = useState(false);
  const [all, setAll] = useState(false);
  return (
    <View style={st.ask}>
      {/* `scroll`, not `hidden`: only then is the text inside measured at its full height. It clips the same and does not scroll. */}
      <View style={all ? null : { maxHeight: max, overflow: 'scroll' }}>
        <View onLayout={(e) => setTall(e.nativeEvent.layout.height > max)}>{children}</View>
      </View>
      {tall && !all ? <TextButton inline align="flex-end" label={PHONE_WEB.copy.changes.showFullMessage} onPress={() => setAll(true)} testID="ask-show-all" /> : null}
    </View>
  );
}

let cardBottom: number | null = null;
/** IDX-1343 (pictures build only): with the thread at its end, the bottom edge of the request card on the screen. */
function useCardGap() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); cardBottom = null; }, []);
  const onLayout = useCallback(() => {
    if (process.env.EXPO_PUBLIC_PHONE_SHOTS !== '1') return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => ref.current?.measureInWindow((_x, y, _w, h) => { cardBottom = y + h; if (askBoxTop) askBoxTop(); else measured(); }), 1000);
  }, []);
  return { ref, onLayout };
}
let boxTop: number | null = null;
const measured = (): void => { if (cardBottom !== null && boxTop !== null) reportMeasure('cardToComposer', boxTop - cardBottom); };
/** The message box says where its top edge is (pictures build only), and how to ask again: a keyboard that goes down moves the box and lays nothing out. */
let askBoxTop: (() => void) | null = null;
export function noteBoxTop(y: number, again: () => void): void { boxTop = y; askBoxTop = again; measured(); }

const st = StyleSheet.create({
  clip: { flex: 1, overflow: 'hidden' },
  hidden: { opacity: 0 },
  ask: { marginTop: -ASK_TOP },
  beforeAsk: { marginBottom: ASK_TOP },
  /** ticket 2038: words start on the one text edge; the rail stands to their left. */
  /* Bottom anchored: a short chat stands on the box, never with a hole under its newest message. */
  thread: { flexGrow: 1, justifyContent: 'flex-end', paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge, paddingTop: SPACE.xs, paddingBottom: PAD_END },
  older: { height: HIT, alignItems: 'center', justifyContent: 'center' },
  bones: { position: 'absolute', top: SPACE.lg, left: SPACE.lg, right: SPACE.lg },
  centre: { justifyContent: 'center' },
  /** Full width of the thread, like every other card in it; the message box keeps its own 8 pt under it. */
  request: { paddingHorizontal: PHONE_GRID.edge, paddingTop: SPACE.sm },
});
