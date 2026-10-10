import { FolderPlus, MessageSquarePlus, Rocket } from 'lucide-react';
import { Transcript } from '../chat/Transcript';
import { Composer } from '../composer/Composer';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, EmptyState } from '../ui';
import { ErrorBoundary } from './ErrorBoundary';

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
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
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ErrorBoundary label="The transcript"><Transcript sessionId={sessionId} /></ErrorBoundary>
      </div>
      <Composer />
    </div>
  );
}
