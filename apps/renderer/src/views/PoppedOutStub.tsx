import { PictureInPicture2 } from 'lucide-react';
import type { View } from '../host/rpc';
import { preload } from '../host/preload';
import { useActions } from '../store/context';
import { Button, EmptyState, useEnterMotion } from '../ui';
import { cn } from '../lib/cn';

const WHAT: Record<View['kind'], string> = { session: 'This chat', terminal: 'This terminal', diff: 'The diff', file: 'This file', browser: 'This browser tab' };

/**
 * ticket 7: what a project window shows in place of a view that is popped out into its own window. One window per view
 * (Confluence 224657557 §3): the chat's composer, the terminal's xterm, are mounted only where the view is.
 */
export function PoppedOutStub({ view }: { view: View }) {
  const actions = useActions();
  // Fades in when a view pops out; a window restored with the view already out just shows it.
  const enter = useEnterMotion('animate-fade-in');
  return (
    // ticket 59: one look for every popped-out view (chat, terminal, diff, file): same surface, size and buttons.
    <div data-testid="popped-out-stub" data-view-kind={view.kind} className={cn('flex min-h-0 flex-1 items-center justify-center bg-background p-4', enter)}>
      <EmptyState icon={PictureInPicture2} title={`${WHAT[view.kind]} is open in its own window`}
        action={(
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => void preload().views.focus(view.id)}>Go there</Button>
            <Button size="sm" onClick={() => void actions.dockBack(view.id)}>Dock back</Button>
          </div>
        )} />
    </div>
  );
}
