import { MessageSquareDashed, Sparkles } from 'lucide-react';
import { HISTORY, SEARCH, resolveEndOfTurnLimits } from '#config';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { cn } from '../lib/cn';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages, loadOlderMessages } from '../store/hydrate';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS, NO_HISTORY } from '../store/store';
import { BackgroundWork } from './BackgroundWork';
import { ScheduledWork } from './ScheduledWork';
import { LiveStatusLine } from './LiveStatusLine';
import { LiveItemsContext } from './liveItems';
import { PermissionCard } from './PermissionCard';
import { ChatLinksProvider } from './ChatLinks';
import { ProjectRootContext } from './ToolStep';
import { FoldScopeContext } from '../ui/Fold';
import { DetailLevelContext, useChatDetailLevel } from './detailLevel';
import { useReadingWidth } from '../lib/readingWidth';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';
import { paintMatches } from './find';
import { buildTimeline } from './timeline';
import { usePrefs } from '../theme/prefs';
import { TranscriptRow } from './TranscriptRow';
import { OutgoingRows, useHasOutgoing } from './OutgoingRows';
import { useDelayedFlag, useHistoryPaging } from './useHistoryPaging';
import { chatSwitchPainted } from '../obs/obs';
import { useChatFocused } from '../store/chatScope';
import { latestSummary, RecapCard } from './RecapCard';

export function Transcript({ sessionId }: { sessionId: string | null }) {
  const client = useClient();
  const store = useIdxStore();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const load = useIdx((s) => (sessionId ? s.messagesLoad[sessionId] : undefined));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const sendingOut = useHasOutgoing(sessionId ?? '');
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const width = useReadingWidth();
  const { level } = useChatDetailLevel(sessionId);
  // ticket 217: a pending card takes keyboard focus and the 1/2/3 keys only in the focused column.
  const focused = useChatFocused();
  const history = useIdx((s) => (sessionId ? s.history[sessionId] ?? NO_HISTORY : NO_HISTORY));
  // ticket 402: the end-of-turn card for turns past the Settings thresholds.
  const endSeconds = usePrefs((p) => p.endOfTurnSeconds);
  const endSteps = usePrefs((p) => p.endOfTurnSteps);
  const items = useMemo(() => buildTimeline(messages, working, resolveEndOfTurnLimits(endSeconds, endSteps)), [messages, working, endSeconds, endSteps]);
  const logRef = useRef<HTMLDivElement>(null);
  const loadOlder = useCallback(() => { if (sessionId) void loadOlderMessages(client, store, sessionId); }, [client, store, sessionId]);
  useHistoryPaging({ logRef, sessionId, ready: load?.status === 'ready', messages, canLoadOlder: history.hasMore && !history.loadingOlder, loadOlder });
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

  useEffect(() => {
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [sessionId, client, store]);
  // ticket 67: a chat switch ends when the chosen chat's loaded transcript paints (PERF.budgets.chatSwitchMs).
  const loaded = load?.status === 'ready';
  useEffect(() => { if (sessionId && loaded) chatSwitchPainted(sessionId); }, [sessionId, loaded]);

  // ⌘K message hit: bring the message's first row into view and highlight it (⌘F tokens) for a moment.
  const target = useIdx((s) => (s.transcriptTarget?.sessionId === sessionId ? s.transcriptTarget : null));
  useEffect(() => {
    if (!target) return;
    const at = items.findIndex((i) => i.id === target.messageId || i.id.startsWith(`${target.messageId}-`) || (i.kind === 'files' && i.messageId === target.messageId));
    const rows = logRef.current ? [...logRef.current.children].filter((c) => !c.classList.contains('sr-only')) : [];
    const row = at >= 0 ? rows[at] : undefined;
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    row.setAttribute('data-revealed', 'true');
    const range = document.createRange();
    range.selectNodeContents(row);
    paintMatches([range], range);
    const timer = window.setTimeout(() => { row.removeAttribute('data-revealed'); paintMatches([], undefined); }, SEARCH.revealHighlightMs);
    return () => { window.clearTimeout(timer); row.removeAttribute('data-revealed'); paintMatches([], undefined); };
    // Re-run per request (nonce), not on every streamed delta.
  }, [target?.nonce, target?.messageId]);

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
      empty={<EmptyState icon={MessageSquareDashed} title="No messages yet" description="Your first prompt starts the chat." />}
    >
      {history.loadingOlder ? (
        // Overlaid at the top edge, outside the row flow, so it never shifts the rows being read.
        <div className="pointer-events-none sticky top-0 z-10 h-0">
          <p role="status" className="absolute inset-x-0 top-2 text-center text-xs text-muted-foreground">Loading earlier…</p>
        </div>
      ) : null}
      <ProjectRootContext.Provider value={project?.path ?? ''}>
      <FoldScopeContext.Provider value={sessionId}>
      <DetailLevelContext.Provider value={level}>
      <ChatLinksProvider projectId={project?.id ?? null} root={project?.path ?? ''}>
      <div ref={logRef} role="log" aria-label="Transcript" aria-live="polite" className={cn('mx-auto flex w-full flex-col gap-transcript px-gutter pb-8 pt-6 [overflow-anchor:none]', width)}>
        <h2 className="sr-only">Transcript</h2>
        <LiveItemsContext.Provider value={items}>
          {items.map((item) => <TranscriptRow key={item.id} item={item} sessionId={sessionId} latest={item.id === lastAnswerId} enter={seen !== null && !seen.has(item.id)} />)}
        </LiveItemsContext.Provider>
        {/* ticket 663: what was just sent, on screen before the host has it (the CLI may still be starting). */}
        <OutgoingRows outKey={sessionId} sessionId={sessionId} />
        <BackgroundWork sessionId={sessionId} />
        <ScheduledWork sessionId={sessionId} />
        <LiveStatusLine sessionId={sessionId} items={items} />
        {/* ticket 705: where the chat stands, when it is opened after being idle (one per chat: keyed so the open time is per chat). */}
        <RecapCard key={sessionId} sessionId={sessionId} summary={latestSummary(items)} />
        {pending.map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0 && focused} enter={seen !== null && !seen.has(p.id)} />)}
      </div>
      </ChatLinksProvider>
      </DetailLevelContext.Provider>
      </FoldScopeContext.Provider>
      </ProjectRootContext.Provider>
    </AsyncBoundary>
  );
}
