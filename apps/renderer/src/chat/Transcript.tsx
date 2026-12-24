import { turnOpen } from './turnOpen';
import { calmRows, calmTurns, type CalmItem } from './calmTurns';
import { CalmTurn } from './CalmTurn';
import { useCalmScreen } from '../store/calmScreen';
import { useCardShown } from './useCardShown';
import { Sparkles } from 'lucide-react';
import { HISTORY, LONG_CHAT, RENDERER, SEARCH, resolveEndOfTurnLimits } from '#config';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from 'react';
import { cn } from '../lib/cn';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages, loadOlderMessages } from '../store/hydrate';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS, NO_HISTORY } from '../store/store';
import { tailNotes } from './backgroundCount';
import { WorkflowRows } from './WorkflowRows';
import { ScheduledWork } from './ScheduledWork';
import { itemsSig, LiveStatusLine } from './LiveStatusLine';
import { ModelSubstitutedNote } from './ModelSubstitutedNote';
import { LiveItemsContext } from './liveItems';
import { PermissionCard } from './PermissionCard';
import { NextWaitingRow } from '../approval/NextWaitingRow';
import { MemorySuggestions } from '../memory/Suggestions';
import { ChatLinksProvider } from './ChatLinks';
import { ChatKindContext, ProjectRootContext } from './ToolStep';
import { FoldScopeContext } from '../ui/Fold';
import { DetailLevelContext, useChatDetailLevel } from './detailLevel';
import { useReadingWidth } from '../lib/readingWidth';
import { NoMessagesYet } from './EmptyThreadTitle';
import { EarlierParts, useHasEarlier } from './EarlierParts';
import { AsyncBoundary, Button, EmptyState, SkeletonList } from '../ui';
import { findRanges, paintMatches } from './find';
import { buildTimeline, type TimelineItem } from './timeline';
import { useRawTranscript } from './replayRepair';
import { usePrefs } from '../theme/prefs';
import { TranscriptRow } from './TranscriptRow';
import { OutgoingRows, StaleNotSent, useHasOutgoing } from './OutgoingRows';
import { NoAnswerCard } from './NoAnswerCard';
import { TranscriptStopError } from './StopErrorCard';
import { useDelayedFlag, useHistoryPaging } from './useHistoryPaging';
import { chatSwitchPainted } from '../obs/obs';
import { useChatFocused } from '../store/chatScope';
import { latestSummary, RecapCard } from './RecapCard';
import { ReplyCard } from './ReplyCard';
import { FollowContext, followTarget } from './follow';
import { useLab } from '../store/labs';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { groupAgents, itemOwnsMessage, leaveMemory, type QuietItem } from './longChat';
import { rowsWithWords } from './streamedRows';
import { heldStart, tailForIndex, tailStart } from './transcriptWindow';
import { scrollParent } from './useHistoryPaging';

/**
 * ticket 1177 T1: rows of one turn (steps, answer, changed files, notices) sit one step closer than turns do: 12 inside a turn, 24 between turns.
 * A user message, a divider or a shell run starts a new turn.
 */
/** ticket 1579: a finished answer carries an action row; the row after it must never be pulled up over it. */
function hasAnswerActions(it: { kind: string }): boolean {
  return it.kind === 'text' && (it as { answer?: unknown }).answer !== undefined;
}
const INSIDE_TURN = new Set<string>(['turn-fold', 'work', 'text', 'files', 'agent', 'agents-block', 'summary', 'notice']);

/** Keys that scroll the transcript by hand (ticket 400: they pause Follow mode). */
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);

/** Ticket 1259: rows that read the store by session id. The transcript renders on every streamed token; these skip it. */
/** ticket 1925: jumps already shown: a jump is made once, not again on every return to the chat. */
const shownTargets = new WeakSet<object>();
const OutgoingRowsMemo = memo(OutgoingRows);
const StaleNotSentMemo = memo(StaleNotSent);
const WorkflowRowsMemo = memo(WorkflowRows);
const ScheduledWorkMemo = memo(ScheduledWork);
const TranscriptStopErrorMemo = memo(TranscriptStopError);
const LiveStatusLineMemo = memo(LiveStatusLine);

export function Transcript({ sessionId }: { sessionId: string | null }) {
  const client = useClient();
  const store = useIdxStore();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const chatKind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const load = useIdx((s) => (sessionId ? s.messagesLoad[sessionId] : undefined));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const sendingOut = useHasOutgoing(sessionId ?? '');
  const working = useIdx((s) => (sessionId ? turnOpen(s, sessionId) : false));
  const width = useReadingWidth();
  const hasEarlier = useHasEarlier(sessionId);
  const { level } = useChatDetailLevel(sessionId);
  // ticket 217: a pending card takes keyboard focus and the 1/2/3 keys only in the focused column.
  const focused = useChatFocused();
  const history = useIdx((s) => (sessionId ? s.history[sessionId] ?? NO_HISTORY : NO_HISTORY));
  // ticket 402: the end-of-turn card for turns past the Settings thresholds.
  const endSeconds = usePrefs((p) => p.endOfTurnSeconds);
  const endSteps = usePrefs((p) => p.endOfTurnSteps);
  const rawView = useRawTranscript((s) => (sessionId ? s.raw[sessionId] === true : false));
  const agentKind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const items = useMemo(() => buildTimeline(messages, working, resolveEndOfTurnLimits(endSeconds, endSteps), rawView, agentKind), [messages, working, endSeconds, endSteps, rawView, agentKind]);
  // A text token keeps this signature. Follow and the queued-bubble context hold the previous items; the row list still maps `items`.
  const sig = itemsSig(items);
  const stableItems = useMemo(() => items, [sig]);
  const logRef = useRef<HTMLDivElement>(null);
  // ticket 1877: one line per finished turn; the summary card lists what runs (see calmTurns.ts, FactsCard.tsx).
  const calm = useCalmScreen();
  const cardShown = useCardShown(sessionId);
  // Turns that ended while the reader was further up are drawn as they were while running, so what they read does not move.
  const heldTurns = useRef<{ sessionId: string | null; ids: Set<string>; running: string[] }>({ sessionId: null, ids: new Set(), running: [] });
  if (heldTurns.current.sessionId !== sessionId) heldTurns.current = { sessionId: sessionId ?? null, ids: new Set(), running: [] };
  // ticket 1901: a streamed word changes one row; the grouping before it is kept (see streamedRows.ts).
  const lastGroup = useRef<{ from: readonly TimelineItem[]; rows: QuietItem[]; cardShown: boolean } | null>(null);
  const grouped = useMemo(() => {
    const was = lastGroup.current;
    const rows = (was && was.cardShown === cardShown ? rowsWithWords(was.from, was.rows, items) : null)
      ?? groupAgents(items).filter((r) => !(cardShown && r.kind === 'agents-block' && r.items.every((x) => x.live)));
    lastGroup.current = { from: items, rows, cardShown };
    return rows;
  }, [items, cardShown]);
  const lastCalm = useRef<{ from: readonly QuietItem[]; rows: CalmItem[]; working: boolean; sessionId: string | null } | null>(null);
  const calmShown = useMemo<CalmItem[]>(() => {
    if (!calm) { lastCalm.current = null; return grouped; }
    const was = lastCalm.current;
    const same = was && was.working === working && was.sessionId === sessionId ? rowsWithWords(was.from, was.rows, grouped) : null;
    if (same) { lastCalm.current = { from: grouped, rows: same, working, sessionId }; return same; }
    let next = calmTurns(grouped, { working, held: heldTurns.current.ids });
    const ended = heldTurns.current.running.filter((id) => next.some((r) => r.id === id && r.kind === 'turn-fold' && !r.running));
    if (ended.length > 0) {
      // Read before this render reaches the page: where the reader was while the turn still ran.
      const scroller = scrollParent(logRef.current);
      if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > RENDERER.followLatestPx) {
        for (const id of ended) heldTurns.current.ids.add(id);
        next = calmTurns(grouped, { working, held: heldTurns.current.ids });
      }
    }
    heldTurns.current.running = next.flatMap((r) => (r.kind === 'turn-fold' && r.running ? [r.id] : []));
    lastCalm.current = { from: grouped, rows: next, working, sessionId };
    return next;
  }, [grouped, calm, working, sessionId]);
  const shown = calmShown;
  // ticket 802: a chat you were not looking at (another chat, or this window unfocused) keeps a watermark.
  const [winFocus, setWinFocus] = useState(() => typeof document !== 'undefined' && document.hasFocus() && document.visibilityState === 'visible');
  useEffect(() => {
    const onBlur = (): void => setWinFocus(false);
    const onFocus = (): void => setWinFocus(true);
    const onVis = (): void => setWinFocus(document.visibilityState === 'visible' && document.hasFocus());
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => { window.removeEventListener('blur', onBlur); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  // Streaming replaces the messages array every token. The watermark only cares which ids are present, and a token does not change those.
  const idSig = messages.length === 0 ? '' : `${messages.length}\0${messages[0]!.id}\0${messages[messages.length - 1]!.id}`;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const present = focused && winFocus;
  const [mark, setMark] = useState<{ dividerId: string | null; scrolled: boolean } | null>(null);
  // The watermark starts once the history is in. Taken while it was still loading, it read "nothing seen", and a window that
  // gained focus a moment later marked the whole history as new: the divider dropped in and moved every row under the pointer.
  const settled = load !== undefined && load.status !== 'loading';
  useEffect(() => {
    if (!sessionId || !settled) return;
    const list = messagesRef.current;
    const next = leaveMemory(sessionId, present, list.map((m) => m.id));
    setMark({ dividerId: next.dividerId, scrolled: next.scrolled });
  }, [sessionId, present, idSig, settled]);
  // The divider only marks the spot. Coming back never scrolls (it used to jump to the first new line, in the middle of a long chat).
  // ticket 400 Follow mode: on only while a turn works; a hand scroll or a click in the transcript freezes it until the turn ends.
  const followLab = useLab('chats.follow-mode').allows({ projectId: project?.id ?? null });
  const [paused, setPaused] = useState<{ sessionId: string | null; openId: string | null } | null>(null);
  const pausedHere = paused !== null && paused.sessionId === sessionId;
  const follow = useMemo(() => (followLab && working ? followTarget(stableItems, pausedHere ? { openId: paused!.openId } : null) : null), [followLab, working, stableItems, pausedHere, paused]);
  const followNow = useRef(follow);
  followNow.current = follow;
  useEffect(() => { if (!working) setPaused(null); }, [working, sessionId]);
  const following = follow !== null && !pausedHere;
  useEffect(() => {
    const log = logRef.current;
    if (!following || !log) return;
    // User input only (never a scroll event: the app's own scrolling must not pause it).
    let el: HTMLElement | null = log.parentElement;
    while (el && el.scrollHeight <= el.clientHeight && el.parentElement) el = el.parentElement;
    const roots = [log, ...(el && el !== log ? [el] : [])];
    const pause = () => setPaused((p) => p ?? { sessionId, openId: followNow.current?.openId ?? null });
    const key = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; if (SCROLL_KEYS.has(e.key) && (!t || !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName)) && !t?.isContentEditable) pause(); };
    for (const r of roots) { r.addEventListener('wheel', pause, { passive: true }); r.addEventListener('touchmove', pause, { passive: true }); r.addEventListener('pointerdown', pause); }
    window.addEventListener('keydown', key);
    return () => { for (const r of roots) { r.removeEventListener('wheel', pause); r.removeEventListener('touchmove', pause); r.removeEventListener('pointerdown', pause); } window.removeEventListener('keydown', key); };
  }, [following, sessionId]);
  const loadOlder = useCallback(() => { if (sessionId) void loadOlderMessages(client, store, sessionId); }, [client, store, sessionId]);
  // Mount the tail only. A long chat does not build thousands of rows. Scrolling to the top mounts another page.
  const [tail, setTail] = useState<number>(LONG_CHAT.tailRows);
  // Ticket 1869: a reader further up keeps the first mounted row. Measured only when rows arrive; a hidden window (no pin) keeps the last answer.
  const held = useRef<{ sessionId: string | null; id: string | undefined; start: number }>({ sessionId: null, id: undefined, start: 0 });
  const readingUp = useRef(false);
  let start = tailStart(shown.length, tail);
  const last = held.current;
  if (last.sessionId === sessionId && last.id !== undefined) {
    const at = shown.findIndex((i) => i.id === last.id);
    const from = at < 0 ? Math.min(last.start, shown.length) : at;
    if (start > from) {
      const scroller = scrollParent(logRef.current);
      if (scroller && document.visibilityState !== 'hidden') readingUp.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > RENDERER.followLatestPx;
      if (readingUp.current) {
        // Older history arriving above a fully mounted chat still mounts a page of it.
        const keep = last.start === 0 && at > 0 ? Math.max(0, at - LONG_CHAT.tailPage) : from;
        start = heldStart(shown.length, keep, Math.max(tail, LONG_CHAT.heldMaxRows), LONG_CHAT.tailPage, () => {
          const row = rowInView(logRef.current);
          const id = row?.getAttribute('data-row-id');
          return id ? shown.findIndex((i) => i.id === id) : -1;
        });
      }
    }
  }
  const mounted = shown.length - start;
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const startRef = useRef(start);
  startRef.current = start;
  const windowed = start === 0 ? shown : shown.slice(start);
  // ticket 1936: where the screen starts in time, for ⌘F (absent = the whole chat is mounted).
  const firstMounted = shown[start]?.id;
  const findFrom = useMemo(() => {
    if (start === 0) return history.hasMore ? messages[0]?.ts : undefined;
    const at = new Map(messages.map((m) => [m.id, m.ts]));
    for (let k = start; k < shown.length; k++) {
      for (const row of calmRows(shown[k]!)) {
        const ts = at.get(row.id) ?? at.get(row.id.replace(/-[^-]*$/, ''));
        if (ts !== undefined) return ts;
      }
    }
    return undefined;
  }, [start, firstMounted, messages.length, history.hasMore]);
  // Notes under the last answer about work behind the chat (helpers' own commands, jobs that ended) live in the Background work block, not here.
  const notes = useMemo(() => tailNotes(items, working), [items, working]);
  const noteIds = useMemo(() => new Set(notes.map((n) => n.id)), [notes]);
  const shownLen = useRef(shown.length);
  shownLen.current = shown.length;
  const prevStart = useRef(start);
  const heightBefore = useRef(0);
  const tailAnchor = useRef<{ el: Element; top: number } | null>(null);
  // Before the larger tail commits: remember the row in view. A page mounted above must not also add height that arrived below.
  if (start < prevStart.current || (start > prevStart.current && readingUp.current)) {
    const log = logRef.current;
    const scroller = scrollParent(log);
    if (log && scroller) {
      const row = rowInView(log);
      tailAnchor.current = row ? { el: row, top: row.getBoundingClientRect().top } : null;
    }
  }
  useHistoryPaging({ logRef, sessionId, ready: load?.status === 'ready', messages, canLoadOlder: history.hasMore && !history.loadingOlder && start === 0, loadOlder });
  const slowFirstPage = useDelayedFlag(load?.status === 'loading' || load === undefined, HISTORY.skeletonDelayMs);
  // ticket 61: rows present when the transcript first loads (and older pages prepended later) are already there; only
  // rows appended live afterwards get the enter motion.
  const known = useRef<{ sessionId: string | null; ids: Set<string> | null }>({ sessionId: null, ids: null });
  if (known.current.sessionId !== sessionId) known.current = { sessionId: sessionId ?? null, ids: null };
  if (load?.status === 'ready' && !known.current.ids) known.current.ids = new Set([...items.map((i) => i.id), ...pending.map((p) => p.id)]);
  const seen = known.current.ids;
  if (seen) {
    const firstKnown = items.findIndex((i) => seen.has(i.id));
    for (let k = 0; k < firstKnown; k++) seen.add(items[k]!.id);
  }
  const lastAnswerId = useMemo(() => items.findLast((i) => i.kind === 'text' && i.answer)?.id ?? null, [items]);
  useEffect(() => { setTail(LONG_CHAT.tailRows); heightBefore.current = 0; prevStart.current = 0; readingUp.current = false; }, [sessionId]);
  useLayoutEffect(() => { held.current = { sessionId: sessionId ?? null, id: shown[start]?.id, start }; });
  useLayoutEffect(() => {
    const scroller = scrollParent(logRef.current);
    const before = prevStart.current;
    prevStart.current = start;
    const held = tailAnchor.current;
    tailAnchor.current = null;
    if (scroller && start !== before && held?.el.isConnected) {
      const delta = held.el.getBoundingClientRect().top - held.top;
      if (delta) scroller.scrollTop += delta;
    } else if (scroller && start < before && heightBefore.current > 0) {
      scroller.scrollTop += scroller.scrollHeight - heightBefore.current;
    }
    if (scroller) heightBefore.current = scroller.scrollHeight;
  }, [start]);
  const ready = load?.status === 'ready';
  useEffect(() => {
    const scroller = scrollParent(logRef.current);
    if (!scroller) return;
    let release: number | undefined;
    const atBottom = (): boolean => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= RENDERER.followLatestPx;
    const onScroll = (): void => {
      // ticket 1936: back at the bottom for a while = done looking back.
      if (!atBottom()) { window.clearTimeout(release); release = undefined; }
      else if (release === undefined && mountedRef.current > LONG_CHAT.tailRows) {
        release = window.setTimeout(() => { release = undefined; if (atBottom()) setTail(LONG_CHAT.tailRows); }, LONG_CHAT.releaseAfterMs);
      }
      if (scroller.scrollTop > LONG_CHAT.nearTopPx) return;
      if (scroller.scrollHeight <= scroller.clientHeight + 1) return;
      setTail((t) => (mountedRef.current >= shownLen.current ? t : Math.min(shownLen.current, Math.max(t, mountedRef.current) + LONG_CHAT.tailPage)));
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.clearTimeout(release); scroller.removeEventListener('scroll', onScroll); };
  }, [sessionId, ready]);

  useEffect(() => {
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [sessionId, client, store]);
  // ticket 67: a chat switch ends when the chosen chat's loaded transcript paints (PERF.budgets.chatSwitchMs).
  useEffect(() => { if (sessionId && ready) chatSwitchPainted(sessionId); }, [sessionId, ready]);

  // ⌘K message hit: bring the message's first row into view and highlight it (⌘F tokens) for a moment.
  const target = useIdx((s) => (s.transcriptTarget?.sessionId === sessionId ? s.transcriptTarget : null));
  const rowsNow = useRef(shown);
  rowsNow.current = shown;
  // ticket 1877: a jump into a closed turn opens it first; the nonce of the jump whose turn has opened.
  const [revealed, setRevealed] = useState(0);
  const targetNonce = target?.nonce ?? 0;
  const onRevealed = useCallback(() => setRevealed(targetNonce), [targetNonce]);
  const hit = (i: { id: string; kind: string; messageId?: string }): boolean => !!target && (i.id === target.messageId || i.id.startsWith(`${target.messageId}-`) || (i.kind === 'files' && i.messageId === target.messageId));
  const revealFold = target && !shownTargets.has(target) && revealed !== target.nonce ? shown.find((r) => r.kind === 'turn-fold' && r.rows.some(hit))?.id ?? null : null;
  useEffect(() => {
    if (!target || shownTargets.has(target)) return;
    const rows = rowsNow.current;
    const at = rows.findIndex((r) => calmRows(r).some(hit));
    if (at >= 0 && at < startRef.current) {
      setTail(tailForIndex(rows.length, at, LONG_CHAT.tailPage));
      return;
    }
    const found = at >= 0 ? rows[at]! : undefined;
    const rawId = found ? calmRows(found).find(hit)!.id : '';
    const cssId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(rawId) : rawId;
    const row = found ? logRef.current?.querySelector<HTMLElement>(found.kind === 'turn-fold' ? `[data-inner-row="${cssId}"]` : `[data-row-id="${cssId}"]`) : undefined;
    if (!row) return;
    shownTargets.add(target);
    row.scrollIntoView({ block: 'center' });
    row.setAttribute('data-revealed', 'true');
    // ticket 1933: every word searched for is marked, the first one is brought to the middle, and the mark stays until the person moves.
    const ranges = (target.term?.match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => w.length > 1).flatMap((w) => findRanges(row, w));
    ranges.sort((x, y) => x.compareBoundaryPoints(Range.START_TO_START, y));
    const first = ranges[0];
    if (first) first.startContainer.parentElement?.scrollIntoView({ block: 'center' });
    else {
      const range = document.createRange();
      range.selectNodeContents(row);
      ranges.push(range);
    }
    paintMatches(ranges, first ?? ranges[0]);
    const moved = ['wheel', 'keydown', 'pointerdown'] as const;
    const clear = () => {
      row.removeAttribute('data-revealed');
      paintMatches([], undefined);
      for (const type of moved) window.removeEventListener(type, clear, true);
    };
    for (const type of moved) window.addEventListener(type, clear, true);
    return clear;
    // Re-run per request (nonce), not on every streamed delta.
  }, [target?.nonce, target?.messageId, tail, revealed]);

  // The same elements from one streamed word to the next, so a turn line that did not change is not drawn again.
  const innerRow = useCallback((r: QuietItem) => (r.kind === 'agents-block' ? <AgentsBlock items={r.items} sessionId={sessionId ?? ''} /> : <TranscriptRow item={r} sessionId={sessionId ?? ''} latest={false} />), [sessionId]);
  const liveLine = useMemo(() => <LiveStatusLineMemo sessionId={sessionId ?? ''} items={stableItems} slot="turn" />, [sessionId, stableItems]);

  if (!sessionId) {
    return <EmptyState icon={Sparkles} title={`Start a chat in ${project?.name ?? 'this project'}`} description="Type below. ⌘T starts a fresh one." />;
  }
  return (
    <AsyncBoundary
      status={load?.status ?? 'idle'}
      error={load?.error}
      isEmpty={messages.length === 0 && pending.length === 0 && !sendingOut}
      onRetry={() => void loadMessages(client, store, sessionId)}
      errorTitle="This chat didn't load"
      compact={false}
      skeleton={slowFirstPage ? <div className={cn('mx-auto w-full px-gutter py-6', width)}><SkeletonList rows={3} rowClassName="h-control" label="Loading transcript" /></div> : null}
      empty={hasEarlier ? (
        <div role="log" aria-label="Transcript" className={cn('mx-auto flex min-h-full w-full flex-col justify-end gap-transcript px-gutter pb-6 pt-6', width)}><EarlierParts sessionId={sessionId} /></div>
      ) : <NoMessagesYet />}
    >
      {history.loadingOlder ? (
        // Overlaid at the top edge, outside the row flow, so it never shifts the rows being read.
        <div className="pointer-events-none sticky top-0 layer-sticky h-0">
          <p role="status" className="absolute inset-x-0 top-2 text-center text-xs text-muted-foreground">Loading earlier…</p>
        </div>
      ) : null}
      <ProjectRootContext.Provider value={project?.path ?? ''}>
      <ChatKindContext.Provider value={chatKind}>
      <FoldScopeContext.Provider value={sessionId}>
      <DetailLevelContext.Provider value={level}>
      <ChatLinksProvider projectId={project?.id ?? null} root={project?.path ?? ''}>
      {start > 0 ? (
        <div className={cn('mx-auto flex w-full justify-center px-gutter pt-4', width)}>
          <Button variant="quiet" size="sm" onClick={() => setTail((t) => Math.min(shownLen.current, Math.max(t, mountedRef.current) + LONG_CHAT.tailPage))} className="text-muted-foreground">
            {LONG_CHAT.showEarlier}
          </Button>
        </div>
      ) : null}
      {/* ticket 1738: shrink-0. A short chat's scroller is a flex column (bottom-aligned); this column used to shrink to the window's height while a
          tall card overflowed it, so the sticky bottom fade (placed after it) sat in the middle of the card as a hard band. */}
      <div ref={logRef} data-transcript-log data-find-from={findFrom} role="log" aria-label="Transcript" aria-relevant="additions" aria-atomic="false" className={cn('mx-auto flex min-h-full w-full shrink-0 flex-col justify-start gap-transcript px-gutter pb-6 pt-6 [overflow-anchor:none] [&>:empty]:hidden', width)}>
        <div aria-hidden className="pointer-events-none sticky top-0 layer-sticky -mb-4 h-4 shrink-0 bg-linear-to-b from-background to-transparent" />
        <h2 className="sr-only">Transcript</h2>
        {/* ticket 1266: the earlier part of a chat that went on in another agent, as it was, above this chat's own messages. */}
        {start === 0 ? <EarlierParts sessionId={sessionId} /> : null}
        <LiveItemsContext.Provider value={stableItems}>
          <FollowContext.Provider value={follow}>
          {(() => {
            // Queued messages are always the trailing items; the live line sits between the steps and them.
            const firstQueued = windowed.findIndex((it) => it.kind === 'user' && it.queued && !it.paused);
            const split = firstQueued < 0 ? windowed.length : firstQueued;
            // Ticket 1659: the fold of old failed sends sits directly above the last user row of the host's turns.
            const lastUserId = windowed.findLast((it) => it.kind === 'user' && !it.queued)?.id ?? null;
            // Ticket 1659: one divider per chat view, at the first row that owns the message (a compaction row splits one message into two).
            const dividerItemId = mark?.dividerId ? windowed.find((it) => calmRows(it).some((r) => itemOwnsMessage(r.id, mark.dividerId!)))?.id ?? null : null;
            const row = (item: (typeof windowed)[number], i: number) => noteIds.has(item.id) ? null : (
              <div key={item.id} data-row-id={item.id} className={cn(i > 0 && INSIDE_TURN.has(item.kind) && INSIDE_TURN.has(windowed[i - 1]!.kind) && !hasAnswerActions(windowed[i - 1]!) && '-mt-3')}>
                {item.id === lastUserId ? <StaleNotSentMemo outKey={sessionId} sessionId={sessionId} /> : null}
                {item.id === dividerItemId ? <NewSinceDivider /> : null}
                {item.kind === 'turn-fold'
                  ? <CalmTurn item={item} sessionId={sessionId} live={item.live ? liveLine : undefined} reveal={item.id === revealFold} onRevealed={onRevealed} row={innerRow} />
                  : item.kind === 'agents-block'
                  ? <AgentsBlock items={item.items} sessionId={sessionId} />
                  : <TranscriptRow item={item} sessionId={sessionId} latest={item.id === lastAnswerId} actionsInFlow={windowed[i + 1] !== undefined && windowed[i + 1]!.kind !== 'user'} enter={seen !== null && !seen.has(item.id)} />}
              </div>
            );
            return (
              <>
                {windowed.slice(0, split).map((item, i) => row(item, i))}
                {/* The live line sits directly under the turn while a reply runs: step, its elapsed time, last output age. */}
                {windowed.some((it) => it.kind === 'turn-fold' && it.live) ? null : liveLine}
                {windowed.slice(split).map((item, i) => row(item, split + i))}
              </>
            );
          })()}
          </FollowContext.Provider>
        </LiveItemsContext.Provider>
        {/* ticket 663: what was just sent, on screen before the host has it (the CLI may still be starting). */}
        <OutgoingRowsMemo outKey={sessionId} sessionId={sessionId} />
        <WorkflowRowsMemo sessionId={sessionId} />
        <ScheduledWorkMemo sessionId={sessionId} />
        {/* ticket 705: where the chat stands, when it is opened after being idle (one per chat: keyed so the open time is per chat). */}
        {/* ticket 926: a chat that stopped with an error ends with what went wrong and Retry, where the reader's eye already is. */}
        <TranscriptStopErrorMemo sessionId={sessionId} />
        {/* ticket 1642: the last message got nothing back: said in words, with Retry. */}
        {sessionId ? <NoAnswerCard key={`noanswer-${sessionId}`} sessionId={sessionId} /> : null}
        <LiveStatusLineMemo sessionId={sessionId} items={stableItems} slot="after" />
        <ModelSubstitutedNote sessionId={sessionId} />
        {cardShown ? null : <RecapCard key={`recap-${sessionId}`} sessionId={sessionId} summary={latestSummary(items)} />}
        {sessionId ? <ReplyCard key={`reply-${sessionId}`} sessionId={sessionId} /> : null}
        {pending.filter((p) => p.sessionId === sessionId).map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0 && focused} enter={seen !== null && !seen.has(p.id)} />)}
        {/* ticket 1163: once the last request of this chat is answered, one row offers the next chat that needs you. */}
        {sessionId ? <NextWaitingRow key={`next-${sessionId}`} sessionId={sessionId} /> : null}
        {sessionId ? <MemorySuggestions key={`memory-${sessionId}`} sessionId={sessionId} /> : null}
      </div>
      </ChatLinksProvider>
      </DetailLevelContext.Provider>
      </FoldScopeContext.Provider>
      </ChatKindContext.Provider>
      </ProjectRootContext.Provider>
    </AsyncBoundary>
  );
}

/** The first row the reader can see: the first one of the log that reaches below the scroller's top edge. */
function rowInView(log: HTMLElement | null): Element | undefined {
  const scroller = scrollParent(log);
  if (!log || !scroller) return undefined;
  const edge = scroller.getBoundingClientRect().top;
  // Rows only: the sticky fade at the top always reaches below the edge and never moves.
  return [...log.querySelectorAll(':scope > [data-row-id]')].find((c) => c.getBoundingClientRect().bottom > edge + 1);
}

/** ticket 802: a quiet line above the first message that arrived while you were away. It does not move. */
function NewSinceDivider() {
  return (
    <div data-new-since role="separator" className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
      <span aria-hidden className="h-px min-w-0 flex-1 bg-border" />
      <span>{LONG_CHAT.newSince}</span>
      <span aria-hidden className="h-px min-w-0 flex-1 bg-border" />
    </div>
  );
}
