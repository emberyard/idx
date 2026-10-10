import { RENDERER } from '#config';
import { MessageSquareDashed, Sparkles } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { fileUrl } from '../lib/fileUrl';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { PermissionCard } from './PermissionCard';
import { usePrefs } from '../theme/prefs';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';
import { AnswerActions } from './AnswerActions';
import { FilesChangedCard } from './FilesChangedCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { buildTimeline } from './timeline';
import { WorkRow } from './WorkRow';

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
  const now = useNow(RENDERER.clockTickMs);
  const items = useMemo(() => buildTimeline(messages, working), [messages, working]);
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
      skeleton={<div className="mx-auto w-full max-w-chat px-gutter py-6"><SkeletonList rows={3} rowClassName="h-control" label="Loading transcript" /></div>}
      empty={<EmptyState icon={MessageSquareDashed} title="No messages yet" description="Your first prompt starts the conversation." />}
    >
      <div role="log" aria-label="Transcript" aria-live="polite" className={cn('mx-auto flex w-full flex-col gap-5 px-gutter py-6', WIDTH[width])}>
        <h2 className="sr-only">Transcript</h2>
        {items.map((item) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={item.id} className="flex justify-end">
                  <div data-bubble className="flex max-w-bubble-max flex-col gap-2 rounded-2xl bg-message p-3 text-sm">
                    {item.images.map((p) => <img key={p} src={fileUrl(p)} alt="Attached screenshot" className="max-h-composer-max rounded-lg" />)}
                    <p className="whitespace-pre-wrap">{item.text}</p>
                  </div>
                </div>
              );
            case 'work':
              return <WorkRow key={item.id} item={item} now={now} />;
            case 'text':
              return item.answer ? (
                <div key={item.id} className="group/answer stream-in">
                  <Markdown text={item.text} />
                  <AnswerActions sessionId={sessionId} answer={item.answer} latest={item.id === lastAnswerId} />
                </div>
              ) : <div key={item.id} data-streaming={item.streaming || undefined} className="stream-in"><Markdown text={item.text} /></div>;
            case 'files':
              return <FilesChangedCard key={item.id} sessionId={sessionId} messageId={item.messageId} files={item.files} diffAvailable={item.diff} />;
          }
        })}
        {pending.map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0} />)}
      </div>
    </AsyncBoundary>
  );
}
