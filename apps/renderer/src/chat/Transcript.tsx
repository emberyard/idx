import { MessageSquareDashed, Sparkles } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { cn } from '../lib/cn';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { PermissionCard } from './PermissionCard';
import { usePrefs } from '../theme/prefs';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';
import { buildTimeline } from './timeline';
import { TranscriptRow } from './TranscriptRow';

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
  const items = useMemo(() => buildTimeline(messages, working), [messages, working]);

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
      skeleton={<div className="mx-auto w-full max-w-chat px-gutter py-6"><SkeletonList rows={3} rowClassName="h-control" label="Loading transcript" /></div>}
      empty={<EmptyState icon={MessageSquareDashed} title="No messages yet" description="Your first prompt starts the conversation." />}
    >
      <div role="log" aria-label="Transcript" aria-live="polite" className={cn('mx-auto flex w-full flex-col gap-5 px-gutter py-6', WIDTH[width])}>
        <h2 className="sr-only">Transcript</h2>
        {items.map((item) => <TranscriptRow key={item.id} item={item} sessionId={sessionId} />)}
        {pending.map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0} />)}
      </div>
    </AsyncBoundary>
  );
}
