import { FolderPlus, MessageSquarePlus, Rocket } from 'lucide-react';
import { JumpToLatest, useFollowLatest } from '../chat/JumpToLatest';
import { usePrependOnly } from '../chat/useHistoryPaging';
import { fullHistory } from '../store/hydrate';
import { SessionHeader } from '../chat/SessionHeader';
import { lastAnswerMarkdown, transcriptMarkdown } from '../chat/transcriptMarkdown';
import { useShortcuts } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { useSessionActions } from '../store/sessionActions';
import { Transcript } from '../chat/Transcript';
import { Composer } from '../composer/Composer';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { Button, EmptyState } from '../ui';
import { useRef } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { NewChatHero } from './NewChatHero';
import { useEmptyChat } from './useEmptyChat';

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const sessionId = useIdx(selectActiveSessionId);
  const empty = useEmptyChat(sessionId);
  const actions = useActions();
  const scroller = useRef<HTMLDivElement>(null);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const sessionTitle = useIdx((s) => (sessionId ? s.sessions[sessionId]?.title ?? '' : ''));
  // A history page prepended on scroll-up is not new output: it never lights the Latest pill.
  const olderOnly = usePrependOnly(messages);
  const follow = useFollowLatest(scroller, [messages, pending, empty], sessionId, working, olderOnly);
  const client = useClient();
  const store = useIdxStore();
  const sa = useSessionActions();
  // Session keys from the shortcut table (⌘⇧D/C/M/L); rename (⌘⇧E) is bound by the session header.
  useShortcuts({
    'session.fork': () => { if (sessionId) void sa.forkSession(sessionId); },
    'session.archive': () => { if (sessionId) void sa.archiveSession(sessionId); },
    'answer.copy': () => {
      const md = lastAnswerMarkdown(messages);
      if (md) void copyText(md, 'Answer');
    },
    'session.copyTranscript': () => {
      if (sessionId) void fullHistory(client, store, sessionId).then((all) => copyText(transcriptMarkdown(sessionTitle || 'Session', all), 'Transcript'));
    },
    'transcript.jumpLatest': () => follow.jump(),
  });
  if (!projectId) {
    return (
      <EmptyState icon={Rocket} title="No projects yet" description="Start a chat in a throwaway sandbox, or add a folder you already work in."
        action={<div className="flex gap-2">
          <Button onClick={() => void actions.newChat()}><MessageSquarePlus />New chat</Button>
          <Button variant="outline" onClick={() => void actions.addFolder()}><FolderPlus />Add folder</Button>
        </div>} />
    );
  }
  // One tree for both placements so the Composer keeps its draft, attachments and focus when it docks:
  // an empty chat gives the space below it the same grow as the space above (centred); a chat docks it.
  return (
    // `@container`: the reading width (`max-w-chat-fluid`) is a share of this column, not of the window.
    <div data-placement={empty ? 'center' : 'dock'} className="@container flex min-h-0 flex-1 flex-col">
      {empty ? null : <SessionHeader />}
      <div ref={scroller} data-transcript-scroller className={cn('min-h-0 flex-1 basis-0 overflow-y-auto', empty && 'flex flex-col justify-end')}>
        {empty ? <NewChatHero project={project} /> : <ErrorBoundary label="The transcript"><Transcript sessionId={sessionId} /></ErrorBoundary>}
        {!empty && follow.showJump ? <JumpToLatest onJump={follow.jump} /> : null}
      </div>
      <Composer />
      <div data-testid="chat-below" aria-hidden className={cn('transition-dock basis-0', empty ? 'grow' : 'grow-0')} />
    </div>
  );
}
