import { PictureInPicture2 } from 'lucide-react';
import type { View } from '../host/rpc';
import { preload } from '../host/preload';
import { useActions } from '../store/context';
import { Button, EmptyState } from '../ui';

const WHAT: Record<View['kind'], string> = { session: 'This chat', terminal: 'This terminal', diff: 'The diff', file: 'This file' };

/**
 * ticket 7: what a project window shows in place of a view that is popped out into its own window. One window per view
 * (Confluence 224657557 §3): the chat's composer, the terminal's xterm, are mounted only where the view is.
 */
export function PoppedOutStub({ view, compact = false }: { view: View; compact?: boolean }) {
  const actions = useActions();
  return (
    <div data-testid="popped-out-stub" data-view-kind={view.kind} className="flex min-h-0 flex-1 items-center justify-center p-4">
      <EmptyState compact={compact} icon={PictureInPicture2} title={`${WHAT[view.kind]} is open in its own window`}
        action={(
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => void preload().views.focus(view.id)}>Go there</Button>
            <Button size="sm" onClick={() => void actions.dockBack(view.id)}>Dock back</Button>
          </div>
        )} />
    </div>
  );
}
