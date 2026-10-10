import { MessageSquareDashed, Sparkles } from 'lucide-react';
import { HISTORY } from '#config';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { cn } from '../lib/cn';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages, loadOlderMessages } from '../store/hydrate';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS, NO_HISTORY } from '../store/store';
import { PermissionCard } from './PermissionCard';
import { usePrefs } from '../theme/prefs';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';
import { buildTimeline } from './timeline';
import { TranscriptRow } from './TranscriptRow';
import { useDelayedFlag, useHistoryPaging } from './useHistoryPaging';

const WIDTH = { normal: 'max-w-chat', wide: 'max-w-chat-wide', full: 'max-w-none' } as const;

export function Transcript({ sessionId }: { sessionId: string | null }) {
  const client = useClient();
  const store = useIdxStore();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const load = useIdx((s) => (sessionId ? s.messagesLoad[sessionId] : undefined));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const width = usePrefs((p) => p.chatWidth);
  const history = useIdx((s) => (sessionId ? s.history[sessionId] ?? NO_HISTORY : NO_HISTORY));
  const items = useMemo(() => buildTimeline(messages, working), [messages, working]);
  const logRef = useRef<HTMLDivElement>(null);
  const loadOlder = useCallback(() => { if (sessionId) void loadOlderMessages(client, store, sessionId); }, [client, store, sessionId]);
  useHistoryPaging({ logRef, sessionId, ready: load?.status === 'ready', messages, canLoadOlder: history.hasMore && !history.loadingOlder, loadOlder });
  const slowFirstPage = useDelayedFlag(load?.status === 'loading' || load === undefined, HISTORY.skeletonDelayMs);
  const lastAnswerId = useMemo(() => items.findLast((i) => i.kind === 'text' && i.answer)?.id ?? null, [items]);

  useEffect(() => {
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [sessionId, client, store]);

  if (!sessionId) {
    return <EmptyState icon={Sparkles} title={`Start a session in ${project?.name ?? 'this project'}`} description="Type below. ⌘T starts a fresh one." />;
  }
  return (
    <AsyncBoundary
      status={load?.status ?? 'idle'}
      error={load?.error}
      isEmpty={messages.length === 0 && pending.length === 0}
      onRetry={() => void loadMessages(client, store, sessionId)}
      errorTitle="This session didn't load"
      compact={false}
      skeleton={slowFirstPage ? <div className="mx-auto w-full max-w-chat px-gutter py-6"><SkeletonList rows={3} rowClassName="h-control" label="Loading transcript" /></div> : null}
      empty={<EmptyState icon={MessageSquareDashed} title="No messages yet" description="Your first prompt starts the conversation." />}
    >
      {history.loadingOlder ? (
        // Overlaid at the top edge, outside the row flow, so it never shifts the rows being read.
        <div className="pointer-events-none sticky top-0 z-10 h-0">
          <p role="status" className="absolute inset-x-0 top-2 text-center text-xs text-muted-foreground">Loading earlier…</p>
        </div>
      ) : null}
      <div ref={logRef} role="log" aria-label="Transcript" aria-live="polite" className={cn('mx-auto flex w-full flex-col gap-5 px-gutter py-6 [overflow-anchor:none]', WIDTH[width])}>
        <h2 className="sr-only">Transcript</h2>
        {items.map((item) => <TranscriptRow key={item.id} item={item} sessionId={sessionId} latest={item.id === lastAnswerId} />)}
        {pending.map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0} />)}
      </div>
    </AsyncBoundary>
  );
}
