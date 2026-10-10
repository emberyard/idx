import { FolderPlus, MessageSquarePlus, Rocket } from 'lucide-react';
import { Transcript } from '../chat/Transcript';
import { Composer } from '../composer/Composer';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, EmptyState } from '../ui';
import { ErrorBoundary } from './ErrorBoundary';
import { NewChatHero } from './NewChatHero';
import { useEmptyChat } from './useEmptyChat';

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const sessionId = useIdx(selectActiveSessionId);
  const empty = useEmptyChat(sessionId);
  const actions = useActions();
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
      <div className={cn('min-h-0 flex-1 basis-0 overflow-y-auto', empty && 'flex flex-col justify-end')}>
        {empty ? <NewChatHero project={project} /> : <ErrorBoundary label="The transcript"><Transcript sessionId={sessionId} /></ErrorBoundary>}
      </div>
      <Composer />
      <div data-testid="chat-below" aria-hidden className={cn('transition-dock basis-0', empty ? 'grow' : 'grow-0')} />
    </div>
  );
}
