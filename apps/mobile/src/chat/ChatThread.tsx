import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { FlatList, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { chatRows, pxFromEnd, repairReplays, sticksToEnd, threadItems, toolCardsOf, type ChatRow, type ChatState, type Connection, type OutgoingMessage, type ThreadItem } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Message, Permission } from '@idx/protocol/schemas';
import type { ChatLoad } from '../chatLoad';
import { draftOf, setDraft } from '../drafts';
import { decisionScroll } from '../screens/decisionScroll';
import { useOutgoing } from '../sender';
import { useApp } from '../store';
import { HIT, SPACE } from '../theme';
import { reportMeasure } from '../truncation';
import { EmptyState, Loader, Skeleton } from '../kit';
import { s } from '../ui';
import { Approval } from './Approval';
import { LiveLine, OutgoingRow, PausedCtx, QueuedRows, RunFailed, ThreadRow, useLater, type PausedActions } from './ChatRows';
import { JumpNew } from './JumpNew';
import { NextWaiting } from './NextWaiting';
import { ShipCard } from './ShipCard';

const C = PHONE_CHAT;
type UserItem = Extract<ThreadItem, { kind: 'user' }>;
const NO_MESSAGES: readonly Message[] = [];
const NO_STREAMS: Readonly<Record<string, string>> = {};
/** The first row on screen stays where it is when rows come in above it (older messages, the rest of a chat that opened at its end). */
const KEEP_PLACE = { minIndexForVisible: 0 } as const;

/** Rows mounted per batch while scrolling, the gap between batches (ms), and the list window in screens. */
const LIST_BATCH = 6;
const LIST_BATCH_MS = 32;
const LIST_WINDOW = 11;

/** Text put into the message box after what is there. */
export function addToDraft(id: string, text: string): void {
  const cur = draftOf(id);
  setDraft(id, cur.trim() ? `${cur.trimEnd()}\n${text}` : text);
}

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

export interface ChatThreadProps {
  id: string; conn: Connection; load: ChatLoad; online: boolean; working: boolean; stopping: boolean;
  /** The run ended in an error and nothing runs now. */ failed: boolean; retrying: boolean;
  onRetry: () => void; onAskFix: () => void;
  /** The request that waits, and how many more. `pinned`: it is shown above the message box instead. */ first: Permission | undefined; more: number; pinned: boolean;
  result: ChatResult | null;
  onError: (raw: string | null) => void;
  /** Edit of a message that did not go: its words and pictures go back to the message box. */ onEditOutgoing: (m: OutgoingMessage) => void;
}

/**
 * The messages of a chat, newest at the end. It opens AT its end (its newest rows are drawn first, hidden until the scroll stands there), follows new
 * text only while the reader is at the end, asks for older messages before the top is reached, and draws only the rows that changed.
 */
export const ChatThread = memo(function ChatThread({ id, conn, load, online, working, stopping, failed, retrying, onRetry, onAskFix, first, more, pinned, result, onError, onEditOutgoing }: ChatThreadProps) {
  const chat = usePacedChat(id);
  const outgoing = useOutgoing(id);
  const raw = chat?.messages ?? NO_MESSAGES;
  const messages = useMemo(() => repairReplays(raw).messages, [raw]);
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const streaming = chat?.streaming ?? NO_STREAMS;
  const items = useMemo(() => threadItems(messages, cards, [], false), [messages, cards]);
  const before = useRef<ReadonlyMap<string, ChatRow>>(new Map());
  const { rows, live } = useMemo(() => {
    const partial = new Set(messages.flatMap((m) => (m.partial ? [m.id] : [])));
    const next = chatRows(items, { streams: Object.entries(streaming).map(([key, text]) => ({ id: key, text })), partial, working, prev: before.current });
    before.current = new Map(next.rows.map((r) => [r.key, r]));
    return next;
  }, [items, messages, streaming, working]);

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
  const list = useRef<FlatList<ChatRow>>(null);
  const box = useRef({ contentH: 0, viewH: 0, footerH: 0, cardY: 0, cardH: 0, y: 0 });
  /** At the end: new text moves the thread along. */
  const stick = useRef(true);
  /** Set once a finger has moved the thread: before that, an onScroll at the top must not let go of the end. */
  const dragged = useRef(false);
  /** IDX-1690: a finger drags the thread or its glide runs: nothing else scrolls it meanwhile. */
  const handling = useRef(false);
  const [away, setAway] = useState(false);
  const [news, setNews] = useState(false);
  const [landed, setLanded] = useState(false);
  // The newest rows first; the older ones join above them once the chat stands at its end.
  const [whole, setWhole] = useState(false);
  const data = useMemo(() => (whole ? rows : rows.slice(-C.openRows)), [rows, whole]);

  // IDX-1343: the list's own scrollToEnd uses a cached content length, which misses a footer that grew after it was counted. The native scroll view
  // scrolls to its real end.
  const toEnd = useCallback((animated: boolean) => {
    const native = list.current?.getNativeScrollRef() as { scrollToEnd?: (o: { animated: boolean }) => void } | null | undefined;
    if (native?.scrollToEnd) native.scrollToEnd({ animated });
    else list.current?.scrollToEnd({ animated });
  }, []);
  const goToEnd = useCallback((animated: boolean) => { stick.current = true; setAway(false); setNews(false); toEnd(animated); }, [toEnd]);

  // A request that arrives is the last thing in the thread. When all of it fits, the end shows it; when it does not, its TOP is shown (risk, title,
  // question), never only its buttons.
  const firstId = first?.id;
  const firstNow = useRef(firstId);
  firstNow.current = firstId;
  const shownFor = useRef<string | undefined>(undefined);
  const showDecision = useCallback(() => {
    const b = box.current;
    if (!firstNow.current || !b.cardH || !b.viewH) return;
    // A reader further up stays where they are; the button says there is something new.
    if (dragged.current && !stick.current) { shownFor.current = firstNow.current; setNews(true); return; }
    const to = decisionScroll({ ...b, padBottom: SPACE.lg, margin: SPACE.md });
    stick.current = to.kind === 'end';
    if (to.kind === 'end') toEnd(false);
    else list.current?.scrollToOffset({ offset: to.y, animated: false });
    shownFor.current = firstNow.current;
  }, [toEnd]);
  useEffect(() => {
    if (!firstId) { shownFor.current = undefined; return undefined; }
    const t = setTimeout(showDecision, 120);
    return () => clearTimeout(t);
  }, [firstId, showDecision]);

  const frame = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);
  const follow = useCallback(() => {
    if (firstNow.current && shownFor.current !== firstNow.current) { showDecision(); return; }
    if (handling.current || !stick.current) return;
    toEnd(false);
    // Rows and the footer may still grow in this pass; one more scroll a frame after the last layout stands at the true end.
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { frame.current = null; if (stick.current && !handling.current) toEnd(false); });
  }, [showDecision, toEnd]);

  // Open: hidden until the end is on screen, then the older rows.
  const landing = useRef(false);
  const land = useCallback(() => {
    if (landing.current) return;
    landing.current = true;
    requestAnimationFrame(() => { follow(); requestAnimationFrame(() => { setLanded(true); setTimeout(() => setWhole(true), 0); }); });
  }, [follow]);
  const hasRows = rows.length > 0;
  const hasOther = mine.length > 0 || working || first !== undefined;
  useEffect(() => {
    if (landed || (!hasRows && !hasOther)) return undefined;
    // Something else is already on screen (my first message): rows that come now must not hide it.
    if (!hasRows) { landing.current = true; setLanded(true); setWhole(true); return undefined; }
    const t = setTimeout(() => { landing.current = true; setLanded(true); setWhole(true); }, C.landMaxMs);
    return () => clearTimeout(t);
  }, [landed, hasRows, hasOther]);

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
    goToEnd(true);
  }, [newest, goToEnd]);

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

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const n = e.nativeEvent;
    const contentH = n.contentSize?.height ?? 0;
    const viewH = n.layoutMeasurement?.height ?? 0;
    const y = n.contentOffset?.y ?? 0;
    box.current.y = y;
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
    // The keyboard, or a taller message box, makes the thread's view smaller: a thread at its end stays at its end, and a request nobody scrolled
    // away from is placed again by the same rule.
    const h = e.nativeEvent.layout.height;
    if (box.current.viewH === h) return;
    box.current.viewH = h;
    if (firstNow.current && !dragged.current) showDecision(); else follow();
  }, [showDecision, follow]);
  const onContentSizeChange = useCallback((_w: number, h: number) => {
    box.current.contentH = h;
    follow();
    if (box.current.viewH > 0 && before.current.size > 0) land();
  }, [follow, land]);
  const held = useMemo(() => ({
    onScrollBeginDrag: () => { dragged.current = true; handling.current = true; },
    onScrollEndDrag: () => { handling.current = false; },
    onMomentumScrollBegin: () => { handling.current = true; },
    onMomentumScrollEnd: () => { handling.current = false; },
  }), []);

  // ---- Messages the Mac holds ---------------------------------------------------------------------------------------------------
  const [dropping, setDropping] = useState(false);
  const dropBusy = useRef(false);
  const messagesNow = useRef(messages);
  messagesNow.current = messages;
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
  const remove = useCallback((key: string) => { void drop(key); }, [drop]);
  const resume = useCallback((keys: readonly string[]) => {
    if (dropBusy.current) return;
    dropBusy.current = true;
    setDropping(true);
    onError(null);
    void (async () => {
      try {
        for (const key of keys) {
          const m = messagesNow.current.find((x) => x.id === key);
          if (!m || m.parts.some((p) => p.type === 'image')) return;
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
  const pausedOn = useMemo<PausedActions>(() => ({ resume, edit, remove }), [resume, edit, remove]);
  const pausedKeys = useMemo(() => items.flatMap((x) => (x.kind === 'user' && x.paused ? [x.key] : [])), [items]);
  const off = dropping || !online;
  const paused = useMemo(() => ({ on: pausedOn, off, keys: pausedKeys }), [pausedOn, off, pausedKeys]);
  const waiting = useMemo(() => items.filter((x): x is UserItem => x.kind === 'user' && !!x.queued && !x.paused), [items]);
  const { retry, remove: takeBack } = outgoing;
  const onEditMine = useCallback((clientId: string) => { const m = takeBack(clientId); if (m) onEditOutgoing(m); }, [takeBack, onEditOutgoing]);
  const onRemoveMine = useCallback((clientId: string) => { takeBack(clientId); }, [takeBack]);

  // A message sent to a resting chat is above the live line it started; one sent while the agent works waits under it.
  const work = useRef({ on: working, at: 0 });
  if (work.current.on !== working) work.current = { on: working, at: Date.now() };
  const above = working ? mine.filter((m) => m.at < work.current.at) : mine;
  const below = working ? mine.filter((m) => m.at >= work.current.at) : [];
  const bubble = (m: OutgoingMessage) => <OutgoingRow key={m.clientId} m={m} online={online} onRetry={retry} onEdit={onEditMine} onRemove={onRemoveMine} />;

  // A request was waiting here while the chat was open: once it is answered, "next waiting" may show.
  const answered = useRef(false);
  if (first) answered.current = true;
  // The card under the thread opens with its own head row unless the turn's last line already says what changed.
  const said = useMemo(() => { const last = rows.findLast((r) => r.kind !== 'user'); return last?.kind === 'summary' && last.files > 0; }, [rows]);

  const { ref: cardRef, onLayout: cardLaid } = useCardGap();
  const footer = (
    <View onLayout={(e) => { box.current.footerH = e.nativeEvent.layout.height; }}>
      {above.map(bubble)}
      {working ? <LiveLine messages={messages} cards={live} stopping={stopping} /> : null}
      <QueuedRows items={waiting} off={off} onEdit={edit} onRemove={remove} />
      {below.map(bubble)}
      {failed && mine.length === 0 ? <RunFailed onRetry={onRetry} onAskFix={onAskFix} busy={retrying} /> : null}
      {first ? null : <View style={st.after}><ShipCard id={id} conn={conn} working={working} result={result} noHead={said} /></View>}
      {first && !pinned ? (
        <>
          <View ref={cardRef} style={st.request} testID="flow-approval" onLayout={(e) => { box.current.cardY = e.nativeEvent.layout.y; box.current.cardH = e.nativeEvent.layout.height; showDecision(); cardLaid(); }}>
            <Approval key={first.id} p={first} sessionId={id} conn={conn} more={more} />
          </View>
          <ShipCard id={id} conn={conn} working={working} result={result} compact />
        </>
      ) : !first && answered.current ? <NextWaiting sessionId={id} /> : null}
    </View>
  );

  const renderItem = useCallback(({ item }: { item: ChatRow }) => <ThreadRow row={item} fresh={freshNow.current.has(item.key)} />, []);
  const nothing = !hasRows && !hasOther;
  const slow = useLater(nothing && load.state === 'loading', C.skeleton.afterMs);
  if (nothing && load.state === 'failed') {
    return <View style={[s.fill, st.centre]}><EmptyState testID="chat-load-failed" icon="warn" title={C.copy.loadFailed} actionLabel={C.copy.tryAgain} onAction={load.retry} /></View>;
  }
  return (
    <PausedCtx.Provider value={paused}>
      <View style={st.clip}>
        <FlatList ref={list} style={[s.fill, hasRows && !landed ? st.hidden : null]} data={data} keyExtractor={keyOf} renderItem={renderItem} extraData={fresh}
          ListHeaderComponent={load.hasEarlier && whole ? <View style={st.older}>{load.loadingEarlier ? <Loader testID="chat-older" /> : null}</View> : undefined}
          ListFooterComponent={footer} contentContainerStyle={st.thread} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" testID="chat-thread"
          maintainVisibleContentPosition={KEEP_PLACE}
          initialNumToRender={C.openRows} maxToRenderPerBatch={LIST_BATCH} updateCellsBatchingPeriod={LIST_BATCH_MS} windowSize={LIST_WINDOW}
          {...held} onScrollToTop={onTop} onScroll={onScroll} scrollEventThrottle={32} onLayout={onLayout} onContentSizeChange={onContentSizeChange} />
        {nothing && slow ? <View style={st.bones} pointerEvents="none"><Skeleton testID="chat-loading" rows={C.skeleton.rows} /></View> : null}
        <JumpNew visible={away || news} fresh={news} bottom={SPACE.md} onPress={() => goToEnd(true)} />
      </View>
    </PausedCtx.Provider>
  );
});

const keyOf = (r: ChatRow): string => r.key;

/** IDX-1343 (pictures build only): with the thread at its end, the bottom edge of the request card on the screen. */
function useCardGap() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const onLayout = useCallback(() => {
    if (process.env.EXPO_PUBLIC_PHONE_SHOTS !== '1') return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => ref.current?.measureInWindow((_x, y, _w, h) => { cardBottom = y + h - SPACE.sm; measured(); }), 1000);
  }, []);
  return { ref, onLayout };
}
let cardBottom: number | null = null;
let boxTop: number | null = null;
const measured = (): void => { if (cardBottom !== null && boxTop !== null) reportMeasure('cardToComposer', boxTop - cardBottom); };
/** The message box says where its top edge is (pictures build only). */
export function noteBoxTop(y: number): void { boxTop = y; measured(); }

const st = StyleSheet.create({
  clip: { flex: 1, overflow: 'hidden' },
  hidden: { opacity: 0 },
  thread: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xs, paddingBottom: SPACE.xl },
  older: { height: HIT, alignItems: 'center', justifyContent: 'center' },
  bones: { position: 'absolute', top: SPACE.lg, left: SPACE.lg, right: SPACE.lg },
  centre: { justifyContent: 'center' },
  after: { marginTop: SPACE.md },
  /** Full width of the thread, like every other card in it. */
  request: { marginTop: SPACE.xl, paddingBottom: SPACE.sm },
});
